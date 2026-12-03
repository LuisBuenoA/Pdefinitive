/**
 * Plataforma web: el PDF se lee en el navegador y nunca sale de él (constitución §1).
 * Abrir usa <input type="file">; «guardar como» descarga una copia. La File System Access API
 * para guardar en el sitio llega con F-11 (ADR-003).
 */
import { pendientes, type FicheroAbierto, type Plataforma } from './plataforma';

function eligeFichero(): Promise<File | null> {
  return new Promise((resolver) => {
    const entrada = document.createElement('input');
    entrada.type = 'file';
    entrada.accept = '.pdf,application/pdf';
    entrada.hidden = true;
    const termina = (fichero: File | null) => {
      entrada.remove();
      resolver(fichero);
    };
    entrada.addEventListener('change', () => termina(entrada.files?.[0] ?? null), { once: true });
    entrada.addEventListener('cancel', () => termina(null), { once: true });
    document.body.append(entrada);
    entrada.click();
  });
}

export function creaPlataformaWeb(): Plataforma {
  return {
    tipo: 'web',
    ...pendientes,
    async abrir(): Promise<FicheroAbierto | null> {
      const fichero = await eligeFichero();
      if (!fichero) return null;
      return { nombre: fichero.name, datos: new Uint8Array(await fichero.arrayBuffer()) };
    },
    async ficheroDeArranque() {
      return null;
    },
    async guardarComo(datos, nombreSugerido) {
      const url = URL.createObjectURL(new Blob([datos.slice()], { type: 'application/pdf' }));
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = nombreSugerido;
      enlace.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return true;
    },
  };
}
