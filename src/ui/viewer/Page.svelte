<script lang="ts" module>
  /**
   * Píxeles de un ImageBitmap, por un lienzo de trabajo en memoria normal. Uno nuevo por página: con
   * uno compartido, la memoria del renderizador subía en dientes de sierra al recorrer el PDF de
   * 1.005 páginas (pico total de 654 MB); así se queda plana (413–423 MB, medido en WebView2).
   */
  function pixelsOf(bitmap: ImageBitmap): ImageData | null {
    const { width, height } = bitmap;
    const scratch =
      typeof OffscreenCanvas === 'function'
        ? new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
        : Object.assign(document.createElement('canvas'), { width, height }).getContext('2d', {
            willReadFrequently: true,
          });
    if (!scratch) return null;
    scratch.drawImage(bitmap, 0, 0);
    return scratch.getImageData(0, 0, width, height);
  }
</script>

<script lang="ts">
  import { EngineError, type DocumentId, type Engine } from '../../engine/engine';
  import { t } from '../i18n/i18n.svelte';

  let {
    engine,
    id,
    index,
    top,
    left,
    width,
    height,
    scale,
    onpainted,
  }: {
    engine: Engine;
    id: DocumentId;
    index: number;
    /** Caja en px CSS, alineada a píxel de dispositivo (layout.ts). */
    top: number;
    left: number;
    width: number;
    height: number;
    /** Píxeles de dispositivo por punto PDF. */
    scale: number;
    onpainted?: (index: number) => void;
  } = $props();

  let canvasEl: HTMLCanvasElement | undefined;
  let status = $state<'pending' | 'painted' | 'error'>('pending');

  function draw(canvas: HTMLCanvasElement, bitmap: ImageBitmap) {
    // El lienzo mide lo que el mapa de bits: con la caja de layout.ts, CSS × devicePixelRatio, y el
    // navegador lo pinta 1:1.
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    // Los píxeles entran con putImageData, que los sube directamente al lienzo. Con `bitmaprenderer`
    // o drawImage, Chromium sube cada página por la caché de imágenes de la GPU (unos 250 MB que no
    // suelta hasta 30 s después de parar): al recorrer el PDF de 1.005 páginas con devicePixelRatio
    // 1,25, pico de 662–664 MB frente a 413–423 MB así (RNF-03).
    const pixels = pixelsOf(bitmap);
    if (pixels) canvas.getContext('2d')?.putImageData(pixels, 0, 0);
    else canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
    bitmap.close();
  }

  /** Suelta ya los píxeles del lienzo, sin esperar al recolector: lienzo a 0×0. */
  function clear(canvas: HTMLCanvasElement) {
    canvas.width = 0;
    canvas.height = 0;
  }

  // Pinta, y vuelve a pintar si cambia la escala (otra pantalla): mientras llega el nuevo, se ve el
  // anterior, sin parpadeo.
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
    return () => controller.abort();
  });

  // Al desmontar, el lienzo se vacía.
  $effect(() => {
    const canvas = canvasEl;
    if (!canvas) return;
    return () => clear(canvas);
  });
</script>

<div
  class="page"
  data-page={index + 1}
  data-state={status}
  style:top="{top}px"
  style:left="{left}px"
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
    /* Sin transform para centrar: con anchos impares dejaba la página en medio píxel. */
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
