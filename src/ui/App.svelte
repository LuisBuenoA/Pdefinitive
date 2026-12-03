<script lang="ts">
  import { onMount } from 'svelte';
  import { ErrorMotor, type IdDocumento, type Motor, type Tamano } from '../motor/motor';
  import type { FicheroAbierto, Plataforma } from '../plataforma/plataforma';
  import { i18n, t, type Valores } from './i18n/i18n.svelte';
  import { MARCA_ABRIR, MARCA_PRIMERA_PAGINA, MEDIDA_PRIMERA_PAGINA } from './marcas';
  import Visor from './visor/Visor.svelte';

  let {
    plataforma,
    motor,
    arnes = false,
  }: { plataforma: Plataforma; motor: Motor; arnes?: boolean } = $props();

  interface Abierto {
    id: IdDocumento;
    nombre: string;
    tamanos: Tamano[];
  }

  let documento = $state.raw<Abierto | null>(null);
  let aviso = $state.raw<{ clave: string; valores?: Valores } | null>(null);
  let abriendo = $state(false);
  let primeraPintada = false;

  const CLAVES_ERROR: Record<string, string> = {
    formato: 'error.formato',
    contrasena: 'error.contrasena',
    seguridad: 'error.seguridad',
    motor_caido: 'error.motor_caido',
  };

  $effect(() => {
    document.documentElement.lang = i18n.idioma;
  });

  /** Cada apertura invalida las anteriores que sigan en marcha. */
  let generacion = 0;

  async function abre(fichero: FicheroAbierto) {
    const mia = ++generacion;
    performance.clearMarks(MARCA_ABRIR);
    performance.clearMarks(MARCA_PRIMERA_PAGINA);
    performance.clearMeasures(MEDIDA_PRIMERA_PAGINA);
    performance.mark(MARCA_ABRIR);
    abriendo = true;
    aviso = null;
    primeraPintada = false;
    const anterior = documento;
    documento = null;
    if (anterior) motor.cerrar(anterior.id).catch(() => {});
    let id: IdDocumento | null = null;
    try {
      id = (await motor.abrir(fichero.datos)).id;
      const tamanos = await motor.tamanos(id);
      if (mia !== generacion) throw new Error('obsoleta');
      documento = { id, nombre: fichero.nombre, tamanos };
    } catch (error) {
      if (id !== null) motor.cerrar(id).catch(() => {});
      if (mia !== generacion) return;
      const codigo = error instanceof ErrorMotor ? error.codigo : 'desconocido';
      aviso = { clave: CLAVES_ERROR[codigo] ?? 'error.desconocido', valores: { nombre: fichero.nombre } };
    } finally {
      if (mia === generacion) abriendo = false;
    }
  }

  async function abreDialogo() {
    let fichero: FicheroAbierto | null;
    try {
      fichero = await plataforma.abrir();
    } catch {
      aviso = { clave: 'error.lectura' };
      return;
    }
    if (fichero) await abre(fichero);
  }

  function alPintar(indice: number) {
    if (primeraPintada || indice !== 0) return;
    primeraPintada = true;
    performance.mark(MARCA_PRIMERA_PAGINA);
    performance.measure(MEDIDA_PRIMERA_PAGINA, MARCA_ABRIR, MARCA_PRIMERA_PAGINA);
  }

  function alPulsar(evento: KeyboardEvent) {
    if ((evento.ctrlKey || evento.metaKey) && !evento.altKey && evento.key.toLowerCase() === 'o') {
      evento.preventDefault();
      void abreDialogo();
    }
  }

  onMount(() => {
    motor.onCaida = () => {
      generacion++;
      documento = null;
      abriendo = false;
      aviso = { clave: 'error.motor_caido' };
    };
    plataforma.ficheroDeArranque().then(
      (fichero) => fichero && abre(fichero),
      () => (aviso = { clave: 'error.lectura' }),
    );
    if (arnes) {
      // Solo con `?arnes` en la URL (tests de extremo a extremo): la API del motor, el documento
      // actual y la plataforma (para guardar en el escritorio por la misma ruta que la app).
      Object.assign(window, { __arnes: { motor, plataforma, documento: () => documento?.id ?? null } });
    }
  });
</script>

<svelte:window onkeydown={alPulsar} />

<div class="app">
  <header class="barra">
    <button type="button" onclick={abreDialogo} title={t('barra.abrir_ayuda')} aria-keyshortcuts="Control+O">
      {t('barra.abrir')}
    </button>
    {#if documento}
      <span class="nombre">{documento.nombre}</span>
    {:else if abriendo}
      <span class="nombre" aria-live="polite">{t('estado.abriendo')}</span>
    {/if}
  </header>

  {#if aviso}
    <div class="aviso" role="alert">
      <span>{t(aviso.clave, aviso.valores)}</span>
      <button type="button" onclick={() => (aviso = null)} aria-label={t('aviso.cerrar')}>×</button>
    </div>
  {/if}

  {#if documento}
    {#key documento.id}
      <Visor
        {motor}
        id={documento.id}
        nombre={documento.nombre}
        tamanos={documento.tamanos}
        onpintada={alPintar}
      />
    {/key}
  {:else if !abriendo}
    <p class="vacio">{t('vacio.mensaje')}</p>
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
  .barra {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    height: 2.5rem;
    padding: 0 0.5rem;
    border-bottom: 1px solid #ccc;
    flex-shrink: 0;
  }
  .nombre {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .aviso {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
    padding: 0.5rem 0.75rem;
    background: #fde8e8;
    color: #7a1010;
    border-bottom: 1px solid #e0b4b4;
  }
  .vacio {
    margin: auto;
  }
</style>
