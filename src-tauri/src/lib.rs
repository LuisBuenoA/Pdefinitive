//! Envoltorio de escritorio (ADR-001): ventana, diálogos y ficheros. Nada de lógica de PDF.

use std::io::Write;
use std::path::{Path, PathBuf};

use tauri::ipc::{InvokeBody, Request, Response};

/// Lee un fichero entero y lo devuelve en binario por el IPC (sin pasar por JSON).
#[tauri::command]
fn leer_fichero(ruta: String) -> Result<Response, String> {
    std::fs::read(&ruta)
        .map(Response::new)
        .map_err(|e| e.to_string())
}

/// Por qué no se pudo guardar. La interfaz pone el texto (i18n) a partir del código.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
enum CodigoEscritura {
    /// El destino está marcado como de solo lectura.
    SoloLectura,
    /// Otro programa tiene el destino abierto y no deja sustituirlo.
    Bloqueado,
    /// Sin permiso para escribir en la carpeta.
    SinPermiso,
    Otro,
}

#[derive(Debug, serde::Serialize)]
struct ErrorEscritura {
    codigo: CodigoEscritura,
    /// Detalle técnico para el registro, no para la interfaz.
    detalle: String,
}

impl ErrorEscritura {
    fn nuevo(codigo: CodigoEscritura, destino: &Path, causa: impl std::fmt::Display) -> Self {
        Self {
            codigo,
            detalle: format!("{}: {causa}", destino.display()),
        }
    }
}

impl std::fmt::Display for ErrorEscritura {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.codigo, self.detalle)
    }
}

/// Escribe los bytes del cuerpo en la ruta de la cabecera `x-ruta` (codificada como URI) de forma
/// atómica: temporal junto al destino, volcado a disco y renombrado (constitución §3).
#[tauri::command]
fn escribir_atomico(request: Request<'_>) -> Result<(), ErrorEscritura> {
    let otro = |causa: &str| ErrorEscritura {
        codigo: CodigoEscritura::Otro,
        detalle: causa.into(),
    };
    let InvokeBody::Raw(datos) = request.body() else {
        return Err(otro("se esperaba un cuerpo binario"));
    };
    let ruta = request
        .headers()
        .get("x-ruta")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| otro("falta la cabecera x-ruta"))?;
    let ruta = percent_encoding::percent_decode_str(ruta)
        .decode_utf8()
        .map_err(|e| otro(&e.to_string()))?;
    escribe_atomico(Path::new(ruta.as_ref()), datos)
}

fn escribe_atomico(destino: &Path, datos: &[u8]) -> Result<(), ErrorEscritura> {
    escribe_atomico_con(destino, datos, |_| Ok(()))
}

/// `antes_de_renombrar` recibe el temporal ya escrito y volcado a disco. Solo los tests lo usan,
/// para simular un fallo justo antes de sustituir el original.
fn escribe_atomico_con(
    destino: &Path,
    datos: &[u8],
    antes_de_renombrar: impl FnOnce(&Path) -> std::io::Result<()>,
) -> Result<(), ErrorEscritura> {
    use CodigoEscritura::*;
    // En Linux y macOS, renombrar sustituye aunque el destino sea de solo lectura: se comprueba
    // antes, para que el resultado sea el mismo en todas las plataformas.
    if let Ok(meta) = std::fs::metadata(destino) {
        if meta.permissions().readonly() {
            return Err(ErrorEscritura::nuevo(
                SoloLectura,
                destino,
                "el fichero es de solo lectura",
            ));
        }
    }
    let carpeta = destino
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let nombre = destino
        .file_name()
        .ok_or_else(|| ErrorEscritura::nuevo(Otro, destino, "ruta sin nombre de fichero"))?;
    let mut temporal_nombre = std::ffi::OsString::from(".");
    temporal_nombre.push(nombre);
    temporal_nombre.push(format!(".{}.tmp", std::process::id()));
    let temporal: PathBuf = carpeta.join(temporal_nombre);

    let escrito = (|| {
        let mut fichero = std::fs::File::create(&temporal)?;
        fichero.write_all(datos)?;
        fichero.sync_all()?;
        drop(fichero);
        antes_de_renombrar(&temporal)
    })();
    let resultado = match escrito {
        Err(e) => {
            let codigo = if e.kind() == std::io::ErrorKind::PermissionDenied {
                SinPermiso
            } else {
                Otro
            };
            Err(ErrorEscritura::nuevo(codigo, destino, e))
        }
        Ok(()) => std::fs::rename(&temporal, destino).map_err(|e| {
            ErrorEscritura::nuevo(if en_uso(&e) { Bloqueado } else { Otro }, destino, e)
        }),
    };
    if resultado.is_err() {
        let _ = std::fs::remove_file(&temporal);
    }
    resultado
}

/// ¿Falló el renombrado porque otro programa tiene el destino abierto? En Windows: violación de
/// uso compartido (32), de bloqueo (33) o acceso denegado (5) sobre un destino que no es de solo
/// lectura (ya comprobado antes). En Linux y macOS no hay bloqueos obligatorios.
fn en_uso(e: &std::io::Error) -> bool {
    cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32 | 33))
}

/// El PDF con que se lanzó la app («Abrir con» en Windows y Linux): el primer argumento que no es
/// una opción.
#[tauri::command]
fn fichero_de_arranque() -> Option<String> {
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
            leer_fichero,
            escribir_atomico,
            fichero_de_arranque
        ])
        .run(tauri::generate_context!())
        .expect("error al arrancar Pdefinitive");
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORIGINAL: &[u8] = b"%PDF-1.7 original \x00\xff bytes";

    /// Carpeta temporal propia de cada test, con un `documento á.pdf` que contiene ORIGINAL.
    fn prepara(test: &str) -> (PathBuf, PathBuf) {
        let carpeta =
            std::env::temp_dir().join(format!("pdefinitive-{}-{test}", std::process::id()));
        let _ = std::fs::remove_dir_all(&carpeta);
        std::fs::create_dir_all(&carpeta).unwrap();
        let destino = carpeta.join("documento á.pdf");
        std::fs::write(&destino, ORIGINAL).unwrap();
        (carpeta, destino)
    }

    fn contenido(carpeta: &Path) -> Vec<String> {
        let mut nombres: Vec<String> = std::fs::read_dir(carpeta)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        nombres.sort();
        nombres
    }

    fn quita_solo_lectura(ruta: &Path) {
        let mut permisos = std::fs::metadata(ruta).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        permisos.set_readonly(false);
        std::fs::set_permissions(ruta, permisos).unwrap();
    }

    #[test]
    fn escritura_atomica_sustituye_y_no_deja_temporales() {
        let (carpeta, destino) = prepara("sustituye");
        escribe_atomico(&destino, b"nuevo").unwrap();
        assert_eq!(std::fs::read(&destino).unwrap(), b"nuevo");
        assert_eq!(contenido(&carpeta), ["documento á.pdf"]);
        std::fs::remove_dir_all(&carpeta).unwrap();
    }

    #[test]
    fn fallo_entre_temporal_y_renombrado_deja_el_original_intacto() {
        let (carpeta, destino) = prepara("fallo");
        let mut temporal_visto = None;
        let resultado = escribe_atomico_con(&destino, b"nuevo contenido", |temporal| {
            // El fallo llega con el temporal ya escrito y volcado a disco.
            temporal_visto = Some(std::fs::read(temporal).unwrap());
            Err(std::io::Error::other("fallo simulado antes de renombrar"))
        });
        assert_eq!(temporal_visto.as_deref(), Some(&b"nuevo contenido"[..]));
        let error = resultado.unwrap_err();
        assert_eq!(error.codigo, CodigoEscritura::Otro);
        assert!(error.detalle.contains("fallo simulado"), "{error}");
        assert_eq!(
            std::fs::read(&destino).unwrap(),
            ORIGINAL,
            "original byte a byte"
        );
        assert_eq!(
            contenido(&carpeta),
            ["documento á.pdf"],
            "sin temporales huérfanos"
        );
        std::fs::remove_dir_all(&carpeta).unwrap();
    }

    #[test]
    fn destino_de_solo_lectura_error_claro_y_original_intacto() {
        let (carpeta, destino) = prepara("solo-lectura");
        let mut permisos = std::fs::metadata(&destino).unwrap().permissions();
        permisos.set_readonly(true);
        std::fs::set_permissions(&destino, permisos).unwrap();

        let error = escribe_atomico(&destino, b"nuevo").unwrap_err();
        assert_eq!(error.codigo, CodigoEscritura::SoloLectura);
        assert!(
            error.detalle.contains("documento á.pdf") && error.detalle.contains("solo lectura"),
            "{error}"
        );
        assert_eq!(std::fs::read(&destino).unwrap(), ORIGINAL);
        assert_eq!(contenido(&carpeta), ["documento á.pdf"]);
        // Serializado para la interfaz: código estable en snake_case.
        assert!(serde_json::to_string(&error)
            .unwrap()
            .contains(r#""codigo":"solo_lectura""#));

        quita_solo_lectura(&destino);
        std::fs::remove_dir_all(&carpeta).unwrap();
    }

    /// Otro programa tiene el PDF abierto sin compartirlo (como hacen algunos lectores en Windows).
    #[cfg(windows)]
    #[test]
    fn destino_bloqueado_error_claro_y_original_intacto() {
        use std::os::windows::fs::OpenOptionsExt;
        let (carpeta, destino) = prepara("bloqueado");
        let bloqueo = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&destino)
            .unwrap();

        let error = escribe_atomico(&destino, b"nuevo").unwrap_err();
        assert_eq!(error.codigo, CodigoEscritura::Bloqueado, "{error}");
        assert_eq!(
            contenido(&carpeta),
            ["documento á.pdf"],
            "sin temporales huérfanos"
        );

        drop(bloqueo);
        assert_eq!(std::fs::read(&destino).unwrap(), ORIGINAL);
        std::fs::remove_dir_all(&carpeta).unwrap();
    }
}
