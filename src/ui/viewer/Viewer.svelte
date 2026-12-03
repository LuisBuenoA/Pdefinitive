<script lang="ts">
  import type { DocumentId, Engine, Size } from '../../engine/engine';
  import { t } from '../i18n/i18n.svelte';
  import { computeLayout, mountedPages } from './layout';
  import Page from './Page.svelte';

  let {
    engine,
    id,
    name,
    sizes,
    onpainted,
  }: {
    engine: Engine;
    id: DocumentId;
    name: string;
    sizes: Size[];
    onpainted?: (index: number) => void;
  } = $props();

  let container: HTMLDivElement;
  let width = $state(0);
  let height = $state(0);
  let scrollTop = $state(0);
  let framePending = false;
  const dpr = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;

  const layout = $derived(computeLayout(sizes, width));
  const mounted = $derived.by(() => {
    const r = mountedPages(layout, scrollTop, height);
    return r ? Array.from({ length: r.end - r.start + 1 }, (_, k) => r.start + k) : [];
  });

  function onScroll() {
    if (framePending) return;
    framePending = true;
    requestAnimationFrame(() => {
      framePending = false;
      scrollTop = container.scrollTop;
    });
  }
</script>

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
        width={layout.widths[index]}
        height={layout.heights[index]}
        scale={layout.scale * dpr}
        {onpainted}
      />
    {/each}
  </div>
</div>

<style>
  .viewer {
    flex: 1;
    overflow: auto;
    background: #6b6b6b;
  }
  .track {
    position: relative;
    width: 100%;
  }
</style>
