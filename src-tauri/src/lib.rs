//! Envoltorio de escritorio (ADR-001): ventana, diálogos y ficheros. Nada de lógica de PDF.

use std::io::Write;
use std::path::{Path, PathBuf};

use tauri::ipc::{InvokeBody, Request, Response};

/// Lee un fichero entero y lo devuelve en binario por el IPC (sin pasar por JSON).
#[tauri::command]
fn read_file(path: String) -> Result<Response, String> {
    std::fs::read(&path)
        .map(Response::new)
        .map_err(|e| e.to_string())
}

/// Por qué no se pudo guardar. La interfaz pone el texto (i18n) a partir del código.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
enum WriteErrorCode {
    /// El destino está marcado como de solo lectura.
    ReadOnly,
    /// Otro programa tiene el destino abierto y no deja sustituirlo.
    Locked,
    /// Sin permiso para escribir en la carpeta.
    PermissionDenied,
    Other,
}

#[derive(Debug, serde::Serialize)]
struct WriteError {
    code: WriteErrorCode,
    /// Detalle técnico para el registro, no para la interfaz.
    detail: String,
}

impl WriteError {
    fn new(code: WriteErrorCode, target: &Path, cause: impl std::fmt::Display) -> Self {
        Self {
            code,
            detail: format!("{}: {cause}", target.display()),
        }
    }
}

impl std::fmt::Display for WriteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.code, self.detail)
    }
}

/// Escribe los bytes del cuerpo en la ruta de la cabecera `x-path` (codificada como URI) de forma
/// atómica: temporal junto al destino, volcado a disco y renombrado (constitución §3).
#[tauri::command]
fn write_atomic(request: Request<'_>) -> Result<(), WriteError> {
    let other = |cause: &str| WriteError {
        code: WriteErrorCode::Other,
        detail: cause.into(),
    };
    let InvokeBody::Raw(data) = request.body() else {
        return Err(other("se esperaba un cuerpo binario"));
    };
    let path = request
        .headers()
        .get("x-path")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| other("falta la cabecera x-path"))?;
    let path = percent_encoding::percent_decode_str(path)
        .decode_utf8()
        .map_err(|e| other(&e.to_string()))?;
    write_atomically(Path::new(path.as_ref()), data)
}

fn write_atomically(target: &Path, data: &[u8]) -> Result<(), WriteError> {
    write_atomically_with(target, data, |_| Ok(()))
}

/// `before_rename` recibe el temporal ya escrito y volcado a disco. Solo los tests lo usan,
/// para simular un fallo justo antes de sustituir el original.
fn write_atomically_with(
    target: &Path,
    data: &[u8],
    before_rename: impl FnOnce(&Path) -> std::io::Result<()>,
) -> Result<(), WriteError> {
    use WriteErrorCode::*;
    // En Linux y macOS, renombrar sustituye aunque el destino sea de solo lectura: se comprueba
    // antes, para que el resultado sea el mismo en todas las plataformas.
    if let Ok(meta) = std::fs::metadata(target) {
        if meta.permissions().readonly() {
            return Err(WriteError::new(
                ReadOnly,
                target,
                "el fichero es de solo lectura",
            ));
        }
    }
    let folder = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let name = target
        .file_name()
        .ok_or_else(|| WriteError::new(Other, target, "ruta sin nombre de fichero"))?;
    let mut temp_name = std::ffi::OsString::from(".");
    temp_name.push(name);
    temp_name.push(format!(".{}.tmp", std::process::id()));
    let temp: PathBuf = folder.join(temp_name);

    let written = (|| {
        let mut file = std::fs::File::create(&temp)?;
        file.write_all(data)?;
        file.sync_all()?;
        drop(file);
        before_rename(&temp)
    })();
    let result = match written {
        Err(e) => {
            let code = if e.kind() == std::io::ErrorKind::PermissionDenied {
                PermissionDenied
            } else {
                Other
            };
            Err(WriteError::new(code, target, e))
        }
        Ok(()) => std::fs::rename(&temp, target)
            .map_err(|e| WriteError::new(if in_use(&e) { Locked } else { Other }, target, e)),
    };
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result
}

/// ¿Falló el renombrado porque otro programa tiene el destino abierto? En Windows: violación de
/// uso compartido (32), de bloqueo (33) o acceso denegado (5) sobre un destino que no es de solo
/// lectura (ya comprobado antes). En Linux y macOS no hay bloqueos obligatorios.
fn in_use(e: &std::io::Error) -> bool {
    cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32 | 33))
}

/// El PDF con que se lanzó la app («Abrir con» en Windows y Linux): el primer argumento que no es
/// una opción.
#[tauri::command]
fn startup_file() -> Option<String> {
    std::env::args_os()
        .skip(1)
        .map(|a| a.to_string_lossy().into_owned())
        .find(|a| !a.starts_with('-'))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            read_file,
            write_atomic,
            startup_file
        ])
        .run(tauri::generate_context!())
        .expect("error al arrancar Pdefinitive");
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORIGINAL: &[u8] = b"%PDF-1.7 original \x00\xff bytes";

    /// Carpeta temporal propia de cada test, con un `documento á.pdf` que contiene ORIGINAL.
    fn setup(test: &str) -> (PathBuf, PathBuf) {
        let folder =
            std::env::temp_dir().join(format!("pdefinitive-{}-{test}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        let target = folder.join("documento á.pdf");
        std::fs::write(&target, ORIGINAL).unwrap();
        (folder, target)
    }

    fn listing(folder: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(folder)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn clear_read_only(path: &Path) {
        let mut permissions = std::fs::metadata(path).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        permissions.set_readonly(false);
        std::fs::set_permissions(path, permissions).unwrap();
    }

    #[test]
    fn atomic_write_replaces_and_leaves_no_temp_files() {
        let (folder, target) = setup("sustituye");
        write_atomically(&target, b"nuevo").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"nuevo");
        assert_eq!(listing(&folder), ["documento á.pdf"]);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn failure_between_temp_and_rename_leaves_original_intact() {
        let (folder, target) = setup("fallo");
        let mut temp_seen = None;
        let result = write_atomically_with(&target, b"nuevo contenido", |temp| {
            // El fallo llega con el temporal ya escrito y volcado a disco.
            temp_seen = Some(std::fs::read(temp).unwrap());
            Err(std::io::Error::other("fallo simulado antes de renombrar"))
        });
        assert_eq!(temp_seen.as_deref(), Some(&b"nuevo contenido"[..]));
        let error = result.unwrap_err();
        assert_eq!(error.code, WriteErrorCode::Other);
        assert!(error.detail.contains("fallo simulado"), "{error}");
        assert_eq!(
            std::fs::read(&target).unwrap(),
            ORIGINAL,
            "original byte a byte"
        );
        assert_eq!(
            listing(&folder),
            ["documento á.pdf"],
            "sin temporales huérfanos"
        );
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn read_only_target_clear_error_and_original_intact() {
        let (folder, target) = setup("solo-lectura");
        let mut permissions = std::fs::metadata(&target).unwrap().permissions();
        permissions.set_readonly(true);
        std::fs::set_permissions(&target, permissions).unwrap();

        let error = write_atomically(&target, b"nuevo").unwrap_err();
        assert_eq!(error.code, WriteErrorCode::ReadOnly);
        assert!(
            error.detail.contains("documento á.pdf") && error.detail.contains("solo lectura"),
            "{error}"
        );
        assert_eq!(std::fs::read(&target).unwrap(), ORIGINAL);
        assert_eq!(listing(&folder), ["documento á.pdf"]);
        // Serializado para la interfaz: código estable en snake_case.
        assert!(serde_json::to_string(&error)
            .unwrap()
            .contains(r#""code":"read_only""#));

        clear_read_only(&target);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    /// Otro programa tiene el PDF abierto sin compartirlo (como hacen algunos lectores en Windows).
    #[cfg(windows)]
    #[test]
    fn locked_target_clear_error_and_original_intact() {
        use std::os::windows::fs::OpenOptionsExt;
        let (folder, target) = setup("bloqueado");
        let lock = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&target)
            .unwrap();

        let error = write_atomically(&target, b"nuevo").unwrap_err();
        assert_eq!(error.code, WriteErrorCode::Locked, "{error}");
        assert_eq!(
            listing(&folder),
            ["documento á.pdf"],
            "sin temporales huérfanos"
        );

        drop(lock);
        assert_eq!(std::fs::read(&target).unwrap(), ORIGINAL);
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
