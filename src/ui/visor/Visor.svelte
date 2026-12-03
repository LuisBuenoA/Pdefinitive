<script lang="ts">
  import type { IdDocumento, Motor, Tamano } from '../../motor/motor';
  import { t } from '../i18n/i18n.svelte';
  import { calculaDisposicion, paginasMontadas } from './disposicion';
  import Pagina from './Pagina.svelte';

  let {
    motor,
    id,
    nombre,
    tamanos,
    onpintada,
  }: {
    motor: Motor;
    id: IdDocumento;
    nombre: string;
    tamanos: Tamano[];
    onpintada?: (indice: number) => void;
  } = $props();

  let contenedor: HTMLDivElement;
  let ancho = $state(0);
  let alto = $state(0);
  let desplazamiento = $state(0);
  let enEspera = false;
  const ppp = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;

  const disposicion = $derived(calculaDisposicion(tamanos, ancho));
  const montadas = $derived.by(() => {
    const r = paginasMontadas(disposicion, desplazamiento, alto);
    return r ? Array.from({ length: r.fin - r.inicio + 1 }, (_, k) => r.inicio + k) : [];
  });

  function alDesplazar() {
    if (enEspera) return;
    enEspera = true;
    requestAnimationFrame(() => {
      enEspera = false;
      desplazamiento = contenedor.scrollTop;
    });
  }
</script>

<!-- Región desplazable: necesita foco para desplazarse con el teclado (F-17). -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class="visor"
  bind:this={contenedor}
  bind:clientWidth={ancho}
  bind:clientHeight={alto}
  onscroll={alDesplazar}
  role="region"
  aria-label={t('visor.etiqueta', { nombre })}
  tabindex="0"
>
  <div class="lienzo" style:height="{disposicion.altoTotal}px">
    {#each montadas as indice (indice)}
      <Pagina
        {motor}
        {id}
        {indice}
        arriba={disposicion.arriba[indice]}
        ancho={disposicion.anchos[indice]}
        alto={disposicion.altos[indice]}
        escala={disposicion.escala * ppp}
        {onpintada}
      />
    {/each}
  </div>
</div>

<style>
  .visor {
    flex: 1;
    overflow: auto;
    background: #6b6b6b;
  }
  .lienzo {
    position: relative;
    width: 100%;
  }
</style>
