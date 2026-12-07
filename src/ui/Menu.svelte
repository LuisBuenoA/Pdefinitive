<script lang="ts">
  import { tick } from 'svelte';
  import type { RecentFile } from '../platform/platform';
  import { t } from './i18n/i18n.svelte';
  import type { KeyLabel } from './shortcuts';

  let {
    recents,
    openKey,
    closeKey,
    viewKeys,
    canClose,
    onshow,
    onopen,
    onrecent,
    onclosetab,
    ongotopage,
    ontogglepanel,
    onrotate,
  }: {
    recents: readonly RecentFile[];
    openKey: KeyLabel;
    closeKey: KeyLabel;
    /** Atajos del grupo de la vista. */
    viewKeys: { goToPage: KeyLabel; togglePanel: KeyLabel; rotateRight: KeyLabel; rotateLeft: KeyLabel };
    /** Hay un documento abierto: la vista y cerrar pestaña se pueden usar. */
    canClose: boolean;
    /** El menú se va a abrir: momento de refrescar los recientes. */
    onshow: () => void;
    onopen: () => void;
    onrecent: (entry: RecentFile) => void;
    onclosetab: () => void;
    ongotopage: () => void;
    ontogglepanel: () => void;
    onrotate: (step: 1 | -1) => void;
  } = $props();

  let expanded = $state(false);
  let submenu = $state(false);
  let root: HTMLDivElement;
  let button: HTMLButtonElement;
  let menu = $state<HTMLDivElement>();
  let recentItem = $state<HTMLButtonElement>();
  let recentMenu = $state<HTMLDivElement>();

  const items = (container: HTMLElement | undefined) =>
    container
      ? Array.from(
          container.querySelectorAll<HTMLButtonElement>(
            ':scope > [role="menuitem"], :scope > [role="none"] > [role="menuitem"]',
          ),
        ).filter((b) => !b.disabled)
      : [];

  async function show() {
    onshow();
    expanded = true;
    submenu = false;
    await tick();
    items(menu)[0]?.focus();
  }

  function hide(restoreFocus: boolean) {
    expanded = false;
    submenu = false;
    if (restoreFocus) button.focus();
  }

  async function openSubmenu() {
    submenu = true;
    await tick();
    items(recentMenu)[0]?.focus();
  }

  function closeSubmenu() {
    submenu = false;
    recentItem?.focus();
  }

  /** Cada acción cierra el menú antes de ejecutarse, en el mismo gesto del usuario (el diálogo de
   *  abrir de la web lo necesita). */
  function run(action: () => void) {
    hide(false);
    action();
  }

  function onKeyDown(event: KeyboardEvent) {
    const inSubmenu = submenu && recentMenu?.contains(document.activeElement);
    const list = items(inSubmenu ? recentMenu : menu);
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (k: number) => list[(k + list.length) % list.length]?.focus();
    switch (event.key) {
      case 'ArrowDown':
        focus(i + 1);
        break;
      case 'ArrowUp':
        focus(i - 1);
        break;
      case 'Home':
        focus(0);
        break;
      case 'End':
        focus(list.length - 1);
        break;
      case 'ArrowLeft':
      case 'ArrowRight':
        // El submenú se despliega a la izquierda: cualquiera de las dos flechas entra en él y sale.
        if (inSubmenu) closeSubmenu();
        else if (document.activeElement === recentItem) void openSubmenu();
        break;
      case 'Escape':
        if (inSubmenu) closeSubmenu();
        else hide(true);
        break;
      case 'Tab':
        hide(false);
        return;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  function onWindowPointerDown(event: PointerEvent) {
    if (expanded && !root.contains(event.target as Node)) hide(false);
  }
</script>

<svelte:window onpointerdown={onWindowPointerDown} />

<div class="menu-root" bind:this={root}>
  <button
    type="button"
    class="menu-button"
    bind:this={button}
    aria-label={t('menu.label')}
    aria-haspopup="menu"
    aria-expanded={expanded}
    onclick={() => (expanded ? hide(true) : show())}
  >
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
    </svg>
  </button>

  {#if expanded}
    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <div class="menu" role="menu" aria-label={t('menu.label')} bind:this={menu} onkeydown={onKeyDown}>
      <button type="button" role="menuitem" aria-keyshortcuts={openKey.aria} onclick={() => run(onopen)}>
        <span>{t('menu.open')}</span><kbd>{openKey.text}</kbd>
      </button>
      <div role="none" class="has-submenu">
        <button
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={submenu}
          bind:this={recentItem}
          onclick={() => (submenu ? closeSubmenu() : openSubmenu())}
        >
          <span>{t('menu.recent')}</span><span class="chevron" aria-hidden="true">›</span>
        </button>
        {#if submenu}
          <div class="menu submenu" role="menu" aria-label={t('menu.recent')} bind:this={recentMenu}>
            {#each recents as entry (entry.key)}
              <button
                type="button"
                role="menuitem"
                title={entry.folder ?? entry.name}
                onclick={() => run(() => onrecent(entry))}
              >
                <span class="recent-name">{entry.name}</span>
              </button>
            {:else}
              <button type="button" role="menuitem" disabled>{t('menu.recent_empty')}</button>
            {/each}
          </div>
        {/if}
      </div>
      <div role="separator"></div>
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={viewKeys.goToPage.aria}
        disabled={!canClose}
        onclick={() => run(ongotopage)}
      >
        <span>{t('menu.go_to_page')}</span><kbd>{viewKeys.goToPage.text}</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={viewKeys.togglePanel.aria}
        disabled={!canClose}
        onclick={() => run(ontogglepanel)}
      >
        <span>{t('menu.panel')}</span><kbd>{viewKeys.togglePanel.text}</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={viewKeys.rotateRight.aria}
        disabled={!canClose}
        onclick={() => run(() => onrotate(1))}
      >
        <span>{t('menu.rotate_right')}</span><kbd>{viewKeys.rotateRight.text}</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={viewKeys.rotateLeft.aria}
        disabled={!canClose}
        onclick={() => run(() => onrotate(-1))}
      >
        <span>{t('menu.rotate_left')}</span><kbd>{viewKeys.rotateLeft.text}</kbd>
      </button>
      <div role="separator"></div>
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={closeKey.aria}
        disabled={!canClose}
        onclick={() => run(onclosetab)}
      >
        <span>{t('menu.close_tab')}</span><kbd>{closeKey.text}</kbd>
      </button>
    </div>
  {/if}
</div>

<style>
  .menu-root {
    position: relative;
    display: flex;
    align-items: center;
    height: 100%;
  }
  .menu-button {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text);
  }
  .menu-button:hover,
  .menu-button[aria-expanded='true'] {
    background: var(--reading);
  }
  .menu {
    position: absolute;
    top: calc(100% - 2px);
    right: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    min-width: 15rem;
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 6px 20px rgb(0 0 0 / 18%);
  }
  .has-submenu {
    position: relative;
    display: flex;
    flex-direction: column;
  }
  .submenu {
    top: -5px;
    right: calc(100% + 4px);
    max-width: 22rem;
  }
  [role='menuitem'] {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.5rem;
    padding: 0.4rem 0.6rem;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    white-space: nowrap;
  }
  [role='menuitem']:hover:not(:disabled),
  [role='menuitem']:focus-visible {
    background: var(--reading);
    outline: none;
  }
  [role='menuitem']:disabled {
    color: var(--text-secondary);
  }
  .recent-name {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  kbd,
  .chevron {
    color: var(--text-secondary);
    font: inherit;
  }
  [role='separator'] {
    height: 1px;
    margin: 4px 0;
    background: var(--border);
  }
</style>
