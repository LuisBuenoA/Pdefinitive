/**
 * Plataforma web: el PDF se lee en el navegador y nunca sale de él (constitución §1).
 * Abrir usa <input type="file">; «guardar como» descarga una copia. La File System Access API
 * para guardar en el sitio llega con F-11 (ADR-003).
 */
import { notYetImplemented, type OpenedFile, type Platform } from './platform';

function pickFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pdf,application/pdf';
    input.hidden = true;
    const finish = (file: File | null) => {
      input.remove();
      resolve(file);
    };
    input.addEventListener('change', () => finish(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => finish(null), { once: true });
    document.body.append(input);
    input.click();
  });
}

export function createWebPlatform(): Platform {
  return {
    kind: 'web',
    ...notYetImplemented,
    async open(): Promise<OpenedFile | null> {
      const file = await pickFile();
      if (!file) return null;
      return { name: file.name, data: new Uint8Array(await file.arrayBuffer()) };
    },
    async startupFile() {
      return null;
    },
    async saveAs(data, suggestedName) {
      const url = URL.createObjectURL(new Blob([data.slice()], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = suggestedName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return true;
    },
  };
}
