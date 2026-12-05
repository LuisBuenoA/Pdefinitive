<script lang="ts">
  import { EngineError, type DocumentId, type Engine, type RenderedPage } from '../../engine/engine';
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

  function draw(canvas: HTMLCanvasElement, page: RenderedPage) {
    // El lienzo mide lo que el mapa de bits: con la caja de layout.ts, CSS × devicePixelRatio, y el
    // navegador lo pinta 1:1.
    canvas.width = page.width;
    canvas.height = page.height;
    // Un solo paso (ADR-007): los píxeles del Worker, sin copiar, entran con putImageData, que los
    // sube directamente al lienzo. Con `bitmaprenderer` o drawImage, Chromium sube cada página por
    // la caché de imágenes de la GPU (unos 250 MB que no suelta hasta 30 s después de parar): al
    // recorrer el PDF de 1.005 páginas con devicePixelRatio 1,25, pico de 662–664 MB frente a unos
    // 400 MB así (RNF-03).
    const pixels = new ImageData(new Uint8ClampedArray(page.pixels), page.width, page.height);
    canvas.getContext('2d')?.putImageData(pixels, 0, 0);
    // putImageData ya los ha copiado: el búfer vuelve al Worker para la página siguiente.
    engine.recycle(page.pixels);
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
      (rendered) => {
        // Llegó tarde (página desmontada o pintado cancelado): los píxeles vuelven al Worker.
        if (controller.signal.aborted) return engine.recycle(rendered.pixels);
        draw(canvas, rendered);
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
