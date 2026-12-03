<script lang="ts">
  import { EngineError, type DocumentId, type Engine } from '../../engine/engine';
  import { t } from '../i18n/i18n.svelte';

  let {
    engine,
    id,
    index,
    top,
    width,
    height,
    scale,
    onpainted,
  }: {
    engine: Engine;
    id: DocumentId;
    index: number;
    top: number;
    width: number;
    height: number;
    /** Píxeles de dispositivo por punto PDF. */
    scale: number;
    onpainted?: (index: number) => void;
  } = $props();

  let canvasEl: HTMLCanvasElement | undefined;
  let status = $state<'pending' | 'painted' | 'error'>('pending');

  function draw(canvas: HTMLCanvasElement, bitmap: ImageBitmap) {
    const context = canvas.getContext('bitmaprenderer');
    if (context) {
      context.transferFromImageBitmap(bitmap); // sin copia; el bitmap queda vacío
      return;
    }
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
    bitmap.close();
  }

  /** Suelta ya los píxeles del lienzo, sin esperar al recolector: bitmap fuera y lienzo a 0×0. */
  function clear(canvas: HTMLCanvasElement) {
    canvas.getContext('bitmaprenderer')?.transferFromImageBitmap(null);
    canvas.width = 0;
    canvas.height = 0;
  }

  $effect(() => {
    const canvas = canvasEl;
    if (!canvas) return;
    const controller = new AbortController();
    engine.render(id, index, scale, controller.signal).then(
      (bitmap) => {
        // Llegó tarde (página desmontada o pintado cancelado): se cierra, nada lo retiene.
        if (controller.signal.aborted) return bitmap.close();
        draw(canvas, bitmap);
        status = 'painted';
        onpainted?.(index);
      },
      (error: unknown) => {
        if (controller.signal.aborted || (error instanceof EngineError && error.code === 'cancelled')) return;
        status = 'error';
      },
    );
    // Al desmontar o repintar: cancela lo pendiente y vacía el lienzo.
    return () => {
      controller.abort();
      clear(canvas);
    };
  });
</script>

<div
  class="page"
  data-page={index + 1}
  data-state={status}
  style:top="{top}px"
  style:width="{width}px"
  style:height="{height}px"
  role="img"
  aria-label={t('page.label', { number: index + 1 })}
>
  <canvas bind:this={canvasEl}></canvas>
  {#if status === 'error'}
    <p class="failure">{t('error.page', { number: index + 1 })}</p>
  {/if}
</div>

<style>
  .page {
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
  .failure {
    position: absolute;
    inset: 0;
    margin: auto;
    height: fit-content;
    text-align: center;
  }
</style>
