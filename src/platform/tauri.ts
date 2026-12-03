/**
 * Plataforma de escritorio (Tauri 2). Diálogos del sistema; leer y escribir lo hacen dos órdenes
 * de Rust mínimas (`src-tauri/src/lib.rs`), con los bytes en binario por el IPC. La escritura es
 * atómica: temporal junto al destino y renombrado (constitución §3).
 */
import { invoke } from '@tauri-apps/api/core';
import { basename } from '@tauri-apps/api/path';
import { open, save } from '@tauri-apps/plugin-dialog';
import { WriteError, notYetImplemented, type OpenedFile, type Platform } from './platform';

const PDF_FILTER = [{ name: 'PDF', extensions: ['pdf'] }];

async function load(path: string): Promise<OpenedFile> {
  const bytes = await invoke<ArrayBuffer>('read_file', { path });
  return { name: await basename(path), data: new Uint8Array(bytes), ref: path };
}

export function createTauriPlatform(): Platform {
  return {
    kind: 'desktop',
    ...notYetImplemented,
    async open() {
      const path = await open({ multiple: false, directory: false, filters: PDF_FILTER });
      return path ? load(path) : null;
    },
    async startupFile() {
      const path = await invoke<string | null>('startup_file');
      return path ? load(path) : null;
    },
    async saveAs(data, suggestedName) {
      const path = await save({ defaultPath: suggestedName, filters: PDF_FILTER });
      if (!path) return false;
      try {
        await invoke('write_atomic', data, { headers: { 'x-path': encodeURIComponent(path) } });
      } catch (error) {
        throw WriteError.from(error); // solo lectura, bloqueado… (src-tauri/src/lib.rs)
      }
      return true;
    },
  };
}
