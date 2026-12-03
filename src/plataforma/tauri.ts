/**
 * Plataforma de escritorio (Tauri 2). Diálogos del sistema; leer y escribir lo hacen dos órdenes
 * de Rust mínimas (`src-tauri/src/lib.rs`), con los bytes en binario por el IPC. La escritura es
 * atómica: temporal junto al destino y renombrado (constitución §3).
 */
import { invoke } from '@tauri-apps/api/core';
import { basename } from '@tauri-apps/api/path';
import { open, save } from '@tauri-apps/plugin-dialog';
import { ErrorEscritura, pendientes, type FicheroAbierto, type Plataforma } from './plataforma';

const FILTRO_PDF = [{ name: 'PDF', extensions: ['pdf'] }];

async function lee(ruta: string): Promise<FicheroAbierto> {
  const bytes = await invoke<ArrayBuffer>('leer_fichero', { ruta });
  return { nombre: await basename(ruta), datos: new Uint8Array(bytes), referencia: ruta };
}

export function creaPlataformaTauri(): Plataforma {
  return {
    tipo: 'escritorio',
    ...pendientes,
    async abrir() {
      const ruta = await open({ multiple: false, directory: false, filters: FILTRO_PDF });
      return ruta ? lee(ruta) : null;
    },
    async ficheroDeArranque() {
      const ruta = await invoke<string | null>('fichero_de_arranque');
      return ruta ? lee(ruta) : null;
    },
    async guardarComo(datos, nombreSugerido) {
      const ruta = await save({ defaultPath: nombreSugerido, filters: FILTRO_PDF });
      if (!ruta) return false;
      try {
        await invoke('escribir_atomico', datos, { headers: { 'x-ruta': encodeURIComponent(ruta) } });
      } catch (error) {
        throw ErrorEscritura.desde(error); // solo lectura, bloqueado… (src-tauri/src/lib.rs)
      }
      return true;
    },
  };
}
