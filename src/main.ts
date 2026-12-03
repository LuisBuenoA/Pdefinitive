import { mount } from 'svelte';
import { Engine } from './engine/engine';
import type { Platform } from './platform/platform';
import { createWebPlatform } from './platform/web';
import App from './ui/App.svelte';
import { MARK_ENGINE_READY } from './ui/marks';
import { installThemeCss } from './ui/theme/apply';

const inTauri = '__TAURI_INTERNALS__' in window;
const platform: Platform = inTauri
  ? (await import('./platform/tauri')).createTauriPlatform()
  : createWebPlatform();

// El motor arranca ya: cuando llegue el primer PDF, PDFium está cargado.
const engine = new Engine();
engine.ready.then(
  () => performance.mark(MARK_ENGINE_READY),
  () => {},
);

// Las variables de los dos temas; `App` elige cuál se ve antes de pintar nada.
installThemeCss();

mount(App, {
  target: document.getElementById('app')!,
  props: { platform, engine, harness: new URLSearchParams(location.search).has('harness') },
});
