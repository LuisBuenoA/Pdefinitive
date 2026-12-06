<script lang="ts">
  import { untrack } from 'svelte';
  import { EngineError, type DocumentId, type Engine, type RenderedPage } from '../../engine/engine';
  import { t } from '../i18n/i18n.svelte';
  import type { Resolution } from './layout';

  let {
    engine,
    id,
    index,
    top,
    left,
    width,
    height,
    scale,
    lowScale,
    resolution,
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
    /** Píxeles de dispositivo por punto PDF, a resolución completa. */
    scale: number;
    /** Lo mismo, a baja resolución (como mucho 1 MP). */
    lowScale: number;
    /** Lo que debe guardar el lienzo (layout.ts, `resolutionFor`). */
    resolution: Resolution;
    onpainted?: (index: number) => void;
  } = $props();

  let canvasEl: HTMLCanvasElement | undefined;
  let status = $state<'pending' | 'painted' | 'error'>('pending');
  /** Lo que guarda el lienzo ahora, y a qué escala. */
  let held = $state<Resolution>('none');
  let heldScale = 0;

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

  // Pinta a la resolución pedida (tasks.md, «Pintado a zum alto»), y vuelve a pintar si cambia la
  // escala (otra pantalla). Mientras llega el nuevo mapa de bits, se ve el anterior, sin parpadeo.
  $effect(() => {
    const canvas = canvasEl;
    if (!canvas) return;
    const want = resolution;
    const target = want === 'full' ? scale : lowScale;
    const has = untrack(() => held);
    if (want === 'none') {
      // En reposo, lo que no se ve suelta sus píxeles.
      clear(canvas);
      heldScale = 0;
      held = 'none';
      if (untrack(() => status) === 'painted') status = 'pending';
      return;
    }
    // La baja resolución solo sirve para rebajar una página que tenía la completa; sin nada, se queda
    // sin nada hasta que haga falta verla.
    if (want === 'low' && has !== 'full') return;
    if (has === want && heldScale === target) return;
    const controller = new AbortController();
    engine.render(id, index, target, controller.signal, want === 'full' ? 'high' : 'low').then(
      (rendered) => {
        // Llegó tarde (página desmontada o pintado cancelado): los píxeles vuelven al Worker.
        if (controller.signal.aborted) return engine.recycle(rendered.pixels);
        draw(canvas, rendered);
        heldScale = target;
        held = want;
        status = 'painted';
        if (want === 'full') onpainted?.(index);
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
  data-resolution={held}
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
  }
  /* El borde fino (::before, 1 px por fuera) y el fondo blanco (::after) son capas de un solo
     color, que el compositor pinta sin teselas. Con `outline` y `background` en la propia página,
     el contorno se pintaba encima del lienzo (que va en su capa) y obligaba a una capa de teselas
     del tamaño de la página, y el fondo y el borde llenaban de teselas el área desplazable: con
     escala 2 y ventana de 2.880 × 1.800 px, unos 200 MB más en reposo (RNF-03). Sin box-shadow:
     en WebKit repintar las sombras al desplazar triplica el coste de cada cuadro (49 ms frente a
     16 ms, medido en H0). */
  .page::before,
  .page::after {
    content: '';
    position: absolute;
    z-index: 0;
    will-change: transform;
  }
  .page::before {
    inset: -1px;
    background: rgb(0 0 0 / 25%);
  }
  .page::after {
    inset: 0;
    background: #fff;
  }
  canvas {
    position: relative;
    z-index: 1;
    display: block;
    width: 100%;
    height: 100%;
  }
  .failure {
    position: absolute;
    z-index: 1;
    inset: 0;
    margin: auto;
    height: fit-content;
    text-align: center;
  }
</style>
