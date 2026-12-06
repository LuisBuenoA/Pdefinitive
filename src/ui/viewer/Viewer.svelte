<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { DocumentId, Engine, Size } from '../../engine/engine';
  import { t } from '../i18n/i18n.svelte';
  import {
    REST_MS,
    computeLayout,
    lowScale,
    mountedPages,
    positionAt,
    resolutionFor,
    scrollTopFor,
    visiblePages,
    type Layout,
  } from './layout';
  import Page from './Page.svelte';
  import { currentPixelRatio, watchPixelRatio } from './pixelRatio';

  type Place = { page: number; offset: number };

  let {
    engine,
    id,
    name,
    sizes,
    initial = null,
    autofocus = false,
    onpainted,
    onposition,
  }: {
    engine: Engine;
    id: DocumentId;
    name: string;
    sizes: Size[];
    /** Dónde empieza la vista: la posición guardada o la de la pestaña (F-07). */
    initial?: Place | null;
    /** Lleva el foco al área de lectura al montarse (al abrir un documento o cambiar de pestaña). */
    autofocus?: boolean;
    onpainted?: (index: number) => void;
    /** La posición cambió al desplazarse (como mucho una vez por fotograma). */
    onposition?: (place: Place) => void;
  } = $props();

  let container: HTMLDivElement;
  let width = $state(0);
  let height = $state(0);
  let scrollTop = $state(0);
  let framePending = false;
  let destroyed = false;
  /** Cambia con la pantalla: la maquetación y el pintado lo siguen (CA4). */
  let dpr = $state(currentPixelRatio());

  const layout = $derived(computeLayout(sizes, width, dpr));
  const mounted = $derived.by(() => {
    const r = mountedPages(layout, scrollTop, height);
    return r ? Array.from({ length: r.end - r.start + 1 }, (_, k) => r.start + k) : [];
  });

  // Resolución de cada página (tasks.md, «Pintado a zum alto»): se desplaza mientras llegan `scroll`
  // y hasta REST_MS después; el sentido es el del último cambio.
  let scrolling = $state(false);
  let direction = $state<1 | -1>(1);
  let restTimer: ReturnType<typeof setTimeout> | undefined;
  const visible = $derived(visiblePages(layout, scrollTop, height));

  /** Ya se conoce el ancho y se aplicó (o se pidió) la posición inicial. */
  let started = false;
  /** Dónde está la vista, en páginas: no cambia aunque cambie la maquetación. */
  let anchor: Place | null = null;
  /** Posición pedida que se aplica en cuanto el DOM tenga el alto de la maquetación actual. */
  let pending: Place | null = null;
  let anchoredLayout: Layout | null = null;

  /** Posición actual, leída del DOM: vale aunque el último `scroll` no se haya procesado aún. */
  export function currentPosition(): Place {
    if (pending) return pending; // pedida pero aún sin aplicar (un cambio de pestaña muy rápido)
    if (!started) return initial ?? { page: 0, offset: 0 };
    return positionAt(layout, container.scrollTop);
  }

  /** Lleva la vista a `place` tras `tick`, cuando el DOM ya tiene el alto de la maquetación actual:
   *  antes, el navegador recortaría el desplazamiento al alto anterior. */
  function goTo(place: Place) {
    pending = place;
    void tick().then(() => {
      if (destroyed || pending !== place) return;
      container.scrollTop = scrollTopFor(layout, place);
      scrollTop = container.scrollTop;
      anchor = place;
      pending = null;
    });
  }

  // La posición inicial se aplica cuando se conoce el ancho, que decide el alto de cada página. Si
  // luego cambia la maquetación (aparece la barra de desplazamiento y el ancho baja, o se
  // redimensiona la ventana), la vista vuelve a la misma posición en el documento.
  $effect(() => {
    const current = layout;
    if (width <= 0 || current === anchoredLayout) return;
    const first = !started;
    started = true;
    anchoredLayout = current;
    const target = first ? initial : (pending ?? anchor);
    if (target) goTo(target);
  });

  onMount(() => {
    if (autofocus) container.focus({ preventScroll: true });
    const stopWatching = watchPixelRatio((ratio) => (dpr = ratio));
    return () => {
      destroyed = true;
      stopWatching();
      clearTimeout(restTimer);
    };
  });

  function onScroll() {
    if (framePending) return;
    framePending = true;
    requestAnimationFrame(() => {
      framePending = false;
      // Desmontada entre el `scroll` y este fotograma (cambio de pestaña): fuera del DOM,
      // `scrollTop` vale 0 y pisaría la posición de la pestaña que se deja.
      if (destroyed || !container.isConnected) return;
      const top = container.scrollTop;
      if (top !== scrollTop) direction = top > scrollTop ? 1 : -1;
      scrollTop = top;
      scrolling = true;
      clearTimeout(restTimer);
      restTimer = setTimeout(() => (scrolling = false), REST_MS);
      if (pending || !started) return; // la vista va a otra posición: esta no cuenta
      anchor = positionAt(layout, scrollTop);
      onposition?.(anchor);
    });
  }
</script>

<div class="frame">
  <!-- Región desplazable: necesita foco para desplazarse con el teclado (F-17). -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    class="viewer"
    bind:this={container}
    bind:clientWidth={width}
    bind:clientHeight={height}
    onscroll={onScroll}
    role="region"
    aria-label={t('viewer.label', { name })}
    tabindex="0"
  >
    <div class="track" style:height="{layout.totalHeight}px">
      {#each mounted as index (index)}
        <Page
          {engine}
          {id}
          {index}
          top={layout.tops[index]}
          left={layout.lefts[index]}
          width={layout.widths[index]}
          height={layout.heights[index]}
          scale={layout.renderScales[index]}
          lowScale={lowScale(sizes[index], layout.renderScales[index])}
          resolution={visible ? resolutionFor(index, visible, scrolling, direction) : 'none'}
          {onpainted}
        />
      {/each}
    </div>
  </div>
  <!-- Anillo de foco del área de lectura: cuatro barras encima, fuera del área desplazable. -->
  <div class="ring" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
</div>

<style>
  .frame {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
  .viewer {
    flex: 1;
    min-height: 0;
    overflow: auto;
    background: var(--reading);
  }
  /* El anillo de foco (2 px de acento por dentro) no es un `outline` del área desplazable: ese
     se pintaba encima de las páginas, en una capa de teselas del tamaño de la ventana (con
     escala 2 y ventana de 2.880 × 1.800 px, unos 35 MB, RNF-03). Son cuatro barras, cada una una
     capa de un solo color, sin teselas. */
  .viewer:focus-visible {
    outline: none;
  }
  .ring {
    display: none;
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .viewer:focus-visible + .ring {
    display: block;
  }
  .ring i {
    position: absolute;
    background: var(--accent);
    will-change: transform;
  }
  .ring i:nth-child(1) {
    inset: 0 0 auto;
    height: 2px;
  }
  .ring i:nth-child(2) {
    inset: auto 0 0;
    height: 2px;
  }
  .ring i:nth-child(3) {
    inset: 0 auto 0 0;
    width: 2px;
  }
  .ring i:nth-child(4) {
    inset: 0 0 0 auto;
    width: 2px;
  }
  .track {
    position: relative;
    width: 100%;
  }
</style>
