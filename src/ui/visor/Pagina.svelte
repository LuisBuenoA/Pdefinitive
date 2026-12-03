<script lang="ts">
  import { ErrorMotor, type IdDocumento, type Motor } from '../../motor/motor';
  import { t } from '../i18n/i18n.svelte';

  let {
    motor,
    id,
    indice,
    arriba,
    ancho,
    alto,
    escala,
    onpintada,
  }: {
    motor: Motor;
    id: IdDocumento;
    indice: number;
    arriba: number;
    ancho: number;
    alto: number;
    /** Píxeles de dispositivo por punto PDF. */
    escala: number;
    onpintada?: (indice: number) => void;
  } = $props();

  let lienzo: HTMLCanvasElement | undefined;
  let estado = $state<'pendiente' | 'pintada' | 'error'>('pendiente');

  function dibuja(canvas: HTMLCanvasElement, bitmap: ImageBitmap) {
    const contexto = canvas.getContext('bitmaprenderer');
    if (contexto) {
      contexto.transferFromImageBitmap(bitmap); // sin copia; el bitmap queda vacío
      return;
    }
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
    bitmap.close();
  }

  /** Suelta ya los píxeles del lienzo, sin esperar al recolector: bitmap fuera y lienzo a 0×0. */
  function vacia(canvas: HTMLCanvasElement) {
    canvas.getContext('bitmaprenderer')?.transferFromImageBitmap(null);
    canvas.width = 0;
    canvas.height = 0;
  }

  $effect(() => {
    const canvas = lienzo;
    if (!canvas) return;
    const control = new AbortController();
    motor.pintar(id, indice, escala, control.signal).then(
      (bitmap) => {
        // Llegó tarde (página desmontada o pintado cancelado): se cierra, nada lo retiene.
        if (control.signal.aborted) return bitmap.close();
        dibuja(canvas, bitmap);
        estado = 'pintada';
        onpintada?.(indice);
      },
      (error: unknown) => {
        if (control.signal.aborted || (error instanceof ErrorMotor && error.codigo === 'cancelado')) return;
        estado = 'error';
      },
    );
    // Al desmontar o repintar: cancela lo pendiente y vacía el lienzo.
    return () => {
      control.abort();
      vacia(canvas);
    };
  });
</script>

<div
  class="pagina"
  data-pagina={indice + 1}
  data-estado={estado}
  style:top="{arriba}px"
  style:width="{ancho}px"
  style:height="{alto}px"
  role="img"
  aria-label={t('pagina.etiqueta', { numero: indice + 1 })}
>
  <canvas bind:this={lienzo}></canvas>
  {#if estado === 'error'}
    <p class="fallo">{t('error.pagina', { numero: indice + 1 })}</p>
  {/if}
</div>

<style>
  .pagina {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    background: #fff;
    /* Sin box-shadow: en WebKit repintar las sombras al desplazar triplica el coste de cada
       cuadro (49 ms frente a 16 ms, medido en H0). */
    outline: 1px solid rgb(0 0 0 / 25%);
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
  .fallo {
    position: absolute;
    inset: 0;
    margin: auto;
    height: fit-content;
    text-align: center;
  }
</style>
