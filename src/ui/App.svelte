<script lang="ts">
  import { onMount } from 'svelte';
  import { EngineError, type DocumentId, type Engine, type Size } from '../engine/engine';
  import type { OpenedFile, Platform } from '../platform/platform';
  import { i18n, t, type Values } from './i18n/i18n.svelte';
  import { MARK_FIRST_PAGE, MARK_OPEN, MEASURE_FIRST_PAGE } from './marks';
  import Viewer from './viewer/Viewer.svelte';

  let {
    platform,
    engine,
    harness = false,
  }: { platform: Platform; engine: Engine; harness?: boolean } = $props();

  interface OpenDoc {
    id: DocumentId;
    name: string;
    sizes: Size[];
  }

  let doc = $state.raw<OpenDoc | null>(null);
  let notice = $state.raw<{ key: string; values?: Values } | null>(null);
  let opening = $state(false);
  let firstPainted = false;

  const ERROR_KEYS: Record<string, string> = {
    format: 'error.format',
    password: 'error.password',
    security: 'error.security',
    engine_crashed: 'error.engine_crashed',
  };

  $effect(() => {
    document.documentElement.lang = i18n.locale;
  });

  /** Cada apertura invalida las anteriores que sigan en marcha. */
  let generation = 0;

  async function openFile(file: OpenedFile) {
    const mine = ++generation;
    performance.clearMarks(MARK_OPEN);
    performance.clearMarks(MARK_FIRST_PAGE);
    performance.clearMeasures(MEASURE_FIRST_PAGE);
    performance.mark(MARK_OPEN);
    opening = true;
    notice = null;
    firstPainted = false;
    const previous = doc;
    doc = null;
    if (previous) engine.close(previous.id).catch(() => {});
    let id: DocumentId | null = null;
    try {
      id = (await engine.open(file.data)).id;
      const sizes = await engine.pageSizes(id);
      if (mine !== generation) throw new Error('obsoleta');
      doc = { id, name: file.name, sizes };
    } catch (error) {
      if (id !== null) engine.close(id).catch(() => {});
      if (mine !== generation) return;
      const code = error instanceof EngineError ? error.code : 'unknown';
      notice = { key: ERROR_KEYS[code] ?? 'error.unknown', values: { name: file.name } };
    } finally {
      if (mine === generation) opening = false;
    }
  }

  async function openDialog() {
    let file: OpenedFile | null;
    try {
      file = await platform.open();
    } catch {
      notice = { key: 'error.read' };
      return;
    }
    if (file) await openFile(file);
  }

  function onPainted(index: number) {
    if (firstPainted || index !== 0) return;
    firstPainted = true;
    performance.mark(MARK_FIRST_PAGE);
    performance.measure(MEASURE_FIRST_PAGE, MARK_OPEN, MARK_FIRST_PAGE);
  }

  function onKeyDown(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'o') {
      event.preventDefault();
      void openDialog();
    }
  }

  onMount(() => {
    engine.onCrash = () => {
      generation++;
      doc = null;
      opening = false;
      notice = { key: 'error.engine_crashed' };
    };
    platform.startupFile().then(
      (file) => file && openFile(file),
      () => (notice = { key: 'error.read' }),
    );
    if (harness) {
      // Solo con `?harness` en la URL (tests de extremo a extremo): la API del motor, el documento
      // actual y la plataforma (para guardar en el escritorio por la misma ruta que la app).
      Object.assign(window, { __harness: { engine, platform, docId: () => doc?.id ?? null } });
    }
  });
</script>

<svelte:window onkeydown={onKeyDown} />

<div class="app">
  <header class="toolbar">
    <button type="button" onclick={openDialog} title={t('toolbar.open_hint')} aria-keyshortcuts="Control+O">
      {t('toolbar.open')}
    </button>
    {#if doc}
      <span class="name">{doc.name}</span>
    {:else if opening}
      <span class="name" aria-live="polite">{t('status.opening')}</span>
    {/if}
  </header>

  {#if notice}
    <div class="notice" role="alert">
      <span>{t(notice.key, notice.values)}</span>
      <button type="button" onclick={() => (notice = null)} aria-label={t('notice.dismiss')}>×</button>
    </div>
  {/if}

  {#if doc}
    {#key doc.id}
      <Viewer {engine} id={doc.id} name={doc.name} sizes={doc.sizes} onpainted={onPainted} />
    {/key}
  {:else if !opening}
    <p class="empty">{t('empty.message')}</p>
  {/if}
</div>

<style>
  :global(html),
  :global(body) {
    margin: 0;
    height: 100%;
    font-family: system-ui, sans-serif;
  }
  :global(#app) {
    height: 100%;
  }
  .app {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .toolbar {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    height: 2.5rem;
    padding: 0 0.5rem;
    border-bottom: 1px solid #ccc;
    flex-shrink: 0;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .notice {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
    padding: 0.5rem 0.75rem;
    background: #fde8e8;
    color: #7a1010;
    border-bottom: 1px solid #e0b4b4;
  }
  .empty {
    margin: auto;
  }
</style>
