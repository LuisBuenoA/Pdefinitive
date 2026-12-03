import { mount } from 'svelte';
import { Motor } from './motor/motor';
import type { Plataforma } from './plataforma/plataforma';
import { creaPlataformaWeb } from './plataforma/web';
import App from './ui/App.svelte';
import { MARCA_MOTOR_LISTO } from './ui/marcas';

const enTauri = '__TAURI_INTERNALS__' in window;
const plataforma: Plataforma = enTauri
  ? (await import('./plataforma/tauri')).creaPlataformaTauri()
  : creaPlataformaWeb();

// El motor arranca ya: cuando llegue el primer PDF, PDFium está cargado.
const motor = new Motor();
motor.preparado.then(
  () => performance.mark(MARCA_MOTOR_LISTO),
  () => {},
);

mount(App, {
  target: document.getElementById('app')!,
  props: { plataforma, motor, arnes: new URLSearchParams(location.search).has('arnes') },
});
