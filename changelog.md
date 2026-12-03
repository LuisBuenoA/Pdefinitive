# Changelog

## 2026-12-03 — H0: RNF-03 redactado y medido, ADR-006 aceptada, identifier nuevo (spec 000)

**Hecho.**
- ADR-006 (Unicode-3.0) pasa a ACEPTADA.
- RNF-03 redactado de nuevo en `brief.md`: < 400 MB en reposo, 60 s después de la última interacción, con picos de la caché del motor web acotados (< 700 MB) y que no crecen.
- `mide-escritorio.mjs` recorre el PDF de 1.005 páginas de ida y de vuelta. Falla si el reposo a 60 s llega a 400 MB, si algún pico llega a 700 MB o si el pico de la vuelta supera al de la ida en más de un 10 %. Sin `corpus/`, la fase de rendimiento se salta.
- `pnpm test` tiene un paso más, «escritorio» (plazo 420 s), que solo corre en Windows y se salta en la CI.
- El identifier de la app pasa de `org.pdefinitive.lector` a `io.github.luisbuenoa.pdefinitive`. WebView2 guarda sus datos en `%LOCALAPPDATA%\io.github.luisbuenoa.pdefinitive\EBWebView`, y `mide-escritorio.mjs` lo comprueba en la app que corre. No hay nada publicado, así que no se migran datos.
- Deuda D-03: el gancho de pruebas fuera del binario publicado, antes de H5.

**Probado.**
- `pnpm test` completo en verde, con «escritorio» (353 s).
- RNF-03 en release: abierto 240 MB, pico de la ida 631 MB, pico de la vuelta 625 MB (−1 %), reposo a 20 s 521 MB, reposo a 60 s 235 MB.
- `cargo test` 4/4.

**Abierto.**
- CA6: origin no tiene commits, así que no hay ningún run, y `gh` no está instalado. Se comprueba tras el push.
- RNF-03 «no crece con el tamaño del documento»: no se mide, porque solo hay un PDF grande en el corpus.
- La carpeta de datos antigua (`%LOCALAPPDATA%\org.pdefinitive.lector`) quedó de las pruebas de desarrollo. Se puede borrar a mano.

## 2026-12-03 — H0: cierre de CA3, CA5 y CA7; memoria del escritorio (spec 000)

**Hecho.**
- ADR-006 (PROPUESTA): admite Unicode-3.0. `tools/licencias.mjs` la acepta y evalúa AND/OR completos.
- `pnpm-workspace.yaml` con `minimumReleaseAge: 1440` explícito y estricto, sin exclusiones. El valor por defecto de pnpm 12 es el mismo, pero no estricto: añadía en silencio las versiones jóvenes a `minimumReleaseAgeExclude`.
- Escritura atómica en Rust con códigos de error (`solo_lectura`, `bloqueado`, `sin_permiso`, `otro`), que llegan a TypeScript como `ErrorEscritura`.
- `mide-escritorio.mjs` tiene dos fases. Rendimiento: reposo a 20 s y a 60 s, y volcado `memory-infra` opcional. Escritura: CA3 y CA5 en la app de release, por CDP.
- Al desmontar una página, el lienzo se vacía (0×0) y se cierra todo bitmap pendiente.

**Probado.**
- `pnpm test:rapido` 34/34. `pnpm test` completo en verde (149 s; Playwright 20/20; licencias OK). `cargo test` 4/4: fallo simulado entre el temporal y el renombrado, solo lectura y bloqueado.
- CA3 en escritorio: guardado por `Plataforma.guardarComo` → IPC → Rust. El prefijo original queda intacto, no quedan temporales, pdf.js lee el Highlight y la app lo ve al reabrir. Solo se sustituye la respuesta del diálogo nativo.
- CA5 en escritorio: 32 peticiones al abrir, recorrer, anotar, guardar y reabrir, todas a `tauri.localhost` o `ipc.localhost` (también las del Worker).
- RNF-03, dos intentos sin éxito:
  - Higiene del lienzo: sin efecto.
  - Bitmaps en la GPU (OffscreenCanvas): peor, con un pico de 1,5 GB y sin liberar; revertido.
  - Del pico, ~254 MB son la caché de imágenes de Chromium (`gpu/transfer_cache`) y el resto, imágenes compartidas de las teselas. Chromium la purga sola: a los 60 s de reposo, 237 MB.

**Abierto.**
- RNF-03: pico de 633 MB y 537 MB a los 20 s tras recorrer deprisa; 237 MB a los 60 s. Decide el mantenedor.
- CA6 sin ejecutar: no hay commit ni push, y `gh` no está instalado.
- Deuda D-01 (`x-ruta`) y D-02 (guardado desde un documento aparte, con un PDF firmado como criterio), en `specs/000-viabilidad/tasks.md`.

## 2026-12-02 — H0: viabilidad y esqueleto (spec 000)

**Hecho.** Esqueleto Tauri 2 + Svelte 5 + TypeScript + Vite + pnpm. Motor en un Worker con `@embedpdf/pdfium` (abrir, tamaños, pintar a `ImageBitmap` con cancelación, Highlight con apariencia generada, leer anotaciones, guardado incremental, cerrar; reinicio del Worker si muere). `Plataforma` con `web.ts` y `tauri.ts` (abrir, guardar como, fichero de arranque por argumento; el resto declarado). Visor con desplazamiento continuo virtualizado e i18n es/en. Rust mínimo: leer, escritura atómica y fichero de arranque. CSP sin orígenes remotos en web y escritorio. `tools/`: fixtures (pdf-lib), `con-plazo.mjs`, licencias (ADR-005), `suite.mjs`, `mide-escritorio.mjs`. Workflow de GitHub Actions.

**Probado.** `pnpm test:rapido` 29/29 (18 s). Playwright sobre el build web, Chromium y WebKit: 20/20 (1,5 min). `cargo test` 1/1. `pnpm tauri build --no-bundle` y `pnpm tauri dev` arrancan y abren fixtures y el PDF de 1.005 páginas por argumento.
- Primera página, PDF de 1.005 páginas: Chromium 62–87 ms, WebKit 101–150 ms, escritorio (release) 150–161 ms; en frío, nada más arrancar, ≤ 313 ms.
- Recorrido completo: las 1.005 páginas pasan por el DOM y nunca hay más de 4 a la vez (Chromium, WebKit y escritorio).
- Memoria del escritorio (Private Bytes del árbol): 230–239 MB con el PDF abierto; 582–631 MB tras recorrerlo entero deprisa, 527 MB en reposo. El exceso está en el proceso GPU de WebView2 (≈ 390 MB, meseta, no fuga).
- La sombra (`box-shadow`) de las páginas triplicaba el coste de cada cuadro en WebKit: retirada.
- `svelte` 5.59.1 y `vite` 8.4.0, no las del mismo día: la política de antigüedad mínima de pnpm las rechazaba y no se le han puesto excepciones.

**Abierto.**
- CA7 falla: 19 crates del árbol de Tauri (ICU4X vía `url`, y `unicode-ident`) son Unicode-3.0, que ADR-005 no admite. Necesita decisión (ADR nueva).
- CA6 sin ejecutar: no hay push.
- RNF-03: el objetivo de 400 MB se cumple con el PDF abierto, no tras recorrerlo entero (GPU de WebView2).
- El guardado incremental de PDFium reescribe todo objeto que haya leído: tras recorrer el PDF de 1.005 páginas, el anexo es el 97 % del original. A resolver en H2 (documento de edición aparte) y a comprobar con un PDF firmado.
- `.arnes\h0-anotado.pdf`: falta abrirlo en Edge (mantenedor).
