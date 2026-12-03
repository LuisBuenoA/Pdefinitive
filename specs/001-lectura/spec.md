# 001 — Lectura (H1)

> **Estado:** borrador (2026-12-03), pendiente de aprobación. Antes, la pregunta abierta P1 (maqueta).
> **Hito:** H1 (brief §6): F-01 a F-08, más la deuda D-01, D-04 y D-05 de `specs/000-viabilidad/tasks.md`.

## Objetivo
Leer uno o varios PDF con comodidad, igual en la web y en el escritorio:
- abrirlos de cualquiera de las formas habituales;
- moverse por ellos, buscar y copiar texto;
- volver a cada documento donde se dejó.

A primera vista, solo el documento y una barra fina.

## Requisitos

### F-01 Abrir
- Formas de abrir:
  - por el diálogo (Ctrl+O);
  - arrastrando y soltando sobre la ventana, en la web y en el escritorio;
  - en el escritorio, con «Abrir con». Con la app cerrada, el fichero llega por argumento, como en H0. Con la app abierta, se abre como pestaña nueva en la ventana que ya está, sin lanzar una segunda instancia. En macOS el fichero llega por un evento del sistema, no por argumento.
- Asociación con `.pdf` en el escritorio (ver P3).
- PDF con contraseña:
  - la app la pide;
  - si es incorrecta, lo dice y deja reintentar;
  - cancelar no abre nada;
  - la contraseña no se guarda en ningún sitio.
- Si lo que se elige o se suelta no es un PDF legible, sale un aviso y la app sigue (RNF-05).
- Abrir un fichero que ya está abierto activa su pestaña. Se considera el mismo fichero si tiene la misma ruta (escritorio) o el mismo nombre, tamaño y fecha (web).

### F-02 Ver
- Desplazamiento continuo virtualizado, como en H0: nunca más de 10 páginas en el DOM.
- Zum:
  - ajustar al ancho;
  - ajustar a la página;
  - porcentaje, de una lista (50, 75, 100, 125, 150, 200, 300, 400) o escrito, entre 25 % y 400 %;
  - Ctrl++ y Ctrl+−;
  - Ctrl+rueda;
  - pellizco (trackpad, pantalla táctil).
- 100 % es el tamaño real: 1 pt PDF = 1/72 de pulgada = 4/3 px CSS.
- Al abrir un documento por primera vez, el zum es ajustar al ancho sin pasar del 150 %, como en H0.
- Al cambiar el zum, no salta la vista:
  - con rueda o pellizco, el punto bajo el puntero queda donde estaba;
  - con teclado o con la lista, se mantiene el centro de la vista.
- Girar la vista 90° a la derecha o a la izquierda. Gira todas las páginas, solo en la vista: girar páginas en el fichero es F-14.
- Ir a página (Ctrl+G), por número de página física, de 1 a N. Con un número fuera de rango, la app lo dice y la vista no se mueve.
- Mientras se desplaza aparece «página n de N», que se recoge al parar.

### F-03 Navegar
- Panel lateral izquierdo, plegado al abrir. Se despliega y se pliega con F4 o desde el menú (ver P2).
- El panel tiene dos vistas, Miniaturas e Índice. La de Anotaciones llega con H2.
- Miniaturas:
  - virtualizadas, nunca más de 30 en el DOM;
  - la de la página actual, marcada;
  - un clic va a esa página.
- Índice:
  - árbol plegable con los marcadores del PDF;
  - un clic va al destino: la página y, si el marcador la trae, la posición;
  - si el PDF no tiene marcadores, la vista lo dice.
- Enlace interno (destino en el documento): un clic va al destino.
- Enlace externo (URI): un clic pide confirmación mostrando la dirección completa.
  - Al aceptar, en el escritorio se abre en el navegador del sistema; en la web, en una pestaña nueva del navegador, sin acceso a la app.
  - La petición nunca la hace la app (RNF-04).
- Cualquier otra acción de enlace no se ejecuta nunca: abrir otro fichero, lanzar un programa, JavaScript.

### F-04 Buscar
- Ctrl+F lleva al campo de búsqueda de la barra.
- Se busca en todo el documento activo, sin distinguir mayúsculas ni acentos: «busqueda» encuentra «Búsqueda».
- Resultados:
  - todas las coincidencias de las páginas a la vista, resaltadas, y la actual con un resaltado distinto;
  - «n de m»;
  - siguiente con Enter o F3, anterior con Shift+Enter o Shift+F3, con vuelta al principio;
  - Esc cierra la búsqueda y quita los resaltados.
- La búsqueda corre en el Worker y por partes:
  - los resultados llegan mientras busca;
  - la interfaz no se congela (constitución §5);
  - cambiar el texto cancela la búsqueda anterior.
- En un PDF sin texto (escaneado), el resultado es «sin coincidencias».

### F-05 Seleccionar y copiar texto
- El texto se selecciona arrastrando, dentro de una página o entre páginas seguidas que estén a la vista a la vez. Un doble clic selecciona una palabra.
- Ctrl+C, o «Copiar» en la pastilla flotante, copia el texto seleccionado en orden de lectura y con sus saltos de línea.
- La pastilla aparece junto a la selección y se recoge al quitarla.
  - En H1 solo tiene «Copiar».
  - Resaltar, subrayar y nota llegan con H2 (brief §5).

### F-06 Pestañas
- Una pestaña por documento, en la tira de la izquierda de la barra.
  - Muestra el nombre, recortado con puntos suspensivos; el nombre completo sale como texto de ayuda.
  - Tiene su botón de cerrar.
- Cambiar de pestaña: clic, o Ctrl+Tab y Ctrl+Shift+Tab.
- Cerrar: la × de la pestaña, Ctrl+W o clic central.
  - Al cerrar una, se activa la de al lado.
  - Al cerrar la última, vuelve la pantalla vacía.
- Cada pestaña conserva su posición, su zum, su giro y su búsqueda.
- Solo la pestaña activa tiene páginas en el DOM. Cerrar una pestaña cierra su documento en el motor.
- En la web, el navegador se reserva Ctrl+W, Ctrl+Tab y Ctrl+Shift+Tab: allí son Alt+W, Alt+AvPág y Alt+RePág. Es la única diferencia de atajos entre plataformas (constitución §6).
- RNF-05: un PDF que falla al abrir o al pintar falla solo en su pestaña, con un aviso; las demás siguen. La caída del Worker entero, en P5.

### F-07 Recientes y posición
- Lista de recientes: los 10 últimos, del más reciente al más antiguo, en la pantalla vacía y en el menú.
- Cada documento se reabre donde se dejó: página, posición dentro de la página y zum. La posición se guarda al cambiar de pestaña, al cerrarla y al cerrar la app.
- Según ADR-004:
  - el documento se identifica por el `/ID` del PDF o, si no lo tiene, por ruta, tamaño y fecha;
  - los datos van en JSON versionado (`"version": 1`), en el directorio de datos de la app (escritorio) o en IndexedDB (web), siempre a través de `Platform`.
- Escritorio: un clic en un reciente lo abre sin diálogo. Si el fichero ya no existe, la app lo dice y lo quita de la lista.
- Web: el navegador no deja reabrir un fichero sin que el usuario lo elija.
  - Un clic en un reciente abre el diálogo. Si se elige ese documento, vuelve a la posición guardada (ver P4).
  - Es una diferencia declarada (constitución §6).
- Un fichero de datos ilegible, o de otra versión, no impide arrancar: la app empieza con la lista vacía y los ajustes por defecto.

### F-08 Modo noche
- Tema de la interfaz: Sistema (por defecto, sigue `prefers-color-scheme`), Claro u Oscuro. Se elige desde el menú o con su atajo.
- Invertir los colores de las páginas, aparte del tema, también desde el menú o con su atajo.
- Las dos opciones se guardan en los ajustes (ADR-004) y se conservan al reiniciar.

### Común
- Todo texto nuevo pasa por i18n, en español y en inglés (F-16).
- Teclado (constitución §4; base de F-17):
  - toda acción de H1 tiene atajo y se puede hacer sin ratón;
  - el menú muestra el atajo junto a cada acción;
  - los atajos que esta spec no fija (tema, invertir páginas) se fijan en `tasks.md` y no pueden chocar con los que se reservan el navegador o el sistema operativo.
- El botón «Abrir» de H0 sale de la barra. Sigue en la pantalla vacía, en el menú y en Ctrl+O.
- RNF-02:
  - la primera página sigue por debajo de 1 s (humo, < 2 s);
  - zum y desplazamiento, sin tirones;
  - el motor sigue en el Worker.
- RNF-03 se sigue cumpliendo con el panel de miniaturas abierto y a cualquier zum.
- RNF-04: la CSP no cambia (ningún origen remoto) y la app no hace ninguna petición de red.

### Deuda de H0 que se resuelve en H1
- **D-01:** `write_atomic` solo escribe en una ruta que el usuario eligió: en el diálogo de abrir o de guardar, por argumento, con «Abrir con», soltándola o desde un reciente. Cualquier otra ruta se rechaza sin escribir nada.
- **D-04:** el guardado de escritorio comprueba que el temporal se abre con el motor antes de renombrar.
  - Si no abre: el destino queda intacto, el temporal se borra y `saveAs` falla con un código propio.
  - Rust sigue sin leer PDF (ADR-001): la comprobación la hace el motor.
- **D-05:** ejecutar una vez la app de escritorio en Linux real (WSLg, WebKitGTK). Playwright WebKit no es WebKitGTK.

## Interfaz nueva (constitución §4)

| Elemento | Cuándo se ve | Por qué tiene que estar a la vista |
|---|---|---|
| Tira de pestañas (izquierda de la barra) | Fijo, con algún documento abierto | Dice qué documento se está leyendo y es la única forma visible de cambiar entre varios. Brief §5. |
| Buscar (derecha de la barra) | Fijo, con documento | Se usa en casi todas las sesiones. Brief §5. El contador y anterior/siguiente solo aparecen al buscar. |
| Zum (derecha de la barra) | Fijo, con documento | Se cambia en casi todas las sesiones y muestra el zum actual. Brief §5. |
| Menú (derecha de la barra) | Fijo | Recoge todo lo que no se usa en casi todas las sesiones. Brief §5. Contiene: abrir, recientes, ir a página, girar, panel lateral, tema, invertir páginas y cerrar pestaña. |
| Pantalla vacía: zona para soltar, «Abrir» y recientes | Sin documento | Sin documento no hay otra cosa que hacer. Brief §5. |
| Indicación de soltar | Mientras se arrastra un fichero sobre la ventana | Dice que se puede soltar y que se abrirá. |
| Diálogo de contraseña | Al abrir un PDF protegido | Sin la contraseña, el PDF no se puede abrir. |
| Panel lateral (Miniaturas, Índice) | Plegado; se abre con F4 o desde el menú | Para navegar por un documento largo. Brief §5. Botón fijo para abrirlo: ver P2. |
| «Página n de N» | Mientras se desplaza | En un documento largo, para saber dónde se está sin un contador fijo en la barra. |
| Ir a página | Con Ctrl+G o desde el menú | Para saltar a una página concreta. Solo aparece cuando se pide. |
| Pastilla «Copiar» | Con texto seleccionado | Para copiar sin saber el atajo. Brief §5. |
| Confirmación de enlace externo | Al pulsar un enlace externo | El enlace saca de la app: hay que ver adónde lleva antes de ir. |
| Aviso de error | Cuando algo falla | RNF-05. Ya existe en H0. |

## Criterios de aceptación

**Cómo se comprueban, salvo que el criterio diga otra cosa:**
- Con Playwright sobre el build web, en Chromium y WebKit.
- Con fixtures nuevos generados por `tools/generate-fixtures.mjs`:
  - uno con contraseña;
  - uno con índice anidado;
  - uno con enlaces internos, externos y de otros tipos;
  - uno con un texto conocido.
- Lo que depende de la plataforma (abrir, soltar, «Abrir con», recientes, enlaces externos, guardado) se ejerce también en la app de escritorio de Windows: por CDP, como `tools/measure-desktop.mjs`, o a mano donde se indica.
- Los criterios con el PDF de 1.000 páginas se saltan si no existe `corpus/`.

**Criterios:**
- **CA1 (F-01):** el diálogo (Ctrl+O, el botón de la pantalla vacía y el menú) y soltar un PDF sobre la ventana, con o sin documento abierto, lo abren en una pestaña nueva. Soltar un fichero que no es PDF muestra un aviso y no abre pestaña. Abrir otra vez un fichero ya abierto activa su pestaña.
- **CA2 (F-01, escritorio):**
  - `pdefinitive.exe <pdf>` abre ese PDF.
  - Lanzarlo otra vez con otro PDF, con la app abierta, lo abre como segunda pestaña en la misma ventana, y no queda un segundo proceso de la app.
  - Soltar un PDF desde el Explorador de Windows: a mano, una vez.
- **CA3 (F-01):** al abrir un PDF con contraseña, la app la pide. Si es incorrecta, lo dice y deja reintentar; con la correcta, lo abre; cancelar no abre pestaña.
- **CA4 (F-02):**
  - Con ajustar al ancho, ajustar a la página, 100 %, un porcentaje escrito, Ctrl++ / Ctrl+− y Ctrl+rueda, la página se pinta del tamaño esperado (± 1 px), y la que estaba en el centro de la vista sigue en el centro.
  - Girar la vista pone la página apaisada; cuatro giros la dejan como estaba.
  - En el PDF de 1.000 páginas, Ctrl+G con 500 deja arriba la página 500. Un número fuera de rango no mueve la vista.
  - Pellizco en un trackpad: a mano, una vez, en el escritorio.
- **CA5 (F-02, RNF-02, RNF-03):**
  - Al recorrer 50 páginas seguidas del PDF de 1.000 a 400 %, nunca hay más de 10 páginas en el DOM.
  - En la app de escritorio, una vez, con zum máximo y con el panel de miniaturas abierto y recorrido: pico < 700 MB y reposo a 60 s < 400 MB, medidos con `measure-desktop.mjs`.
- **CA6 (F-03):**
  - El panel está plegado al abrir y F4 lo despliega.
  - Miniaturas: al recorrer las 1.000, nunca hay más de 30 en el DOM. Un clic en la miniatura 10 lleva a la página 10, y esa miniatura queda marcada.
  - Índice: el fixture muestra su árbol anidado, y un clic lleva al destino. En un PDF sin marcadores, la vista lo dice.
- **CA7 (F-03):**
  - Un enlace interno lleva a su página de destino.
  - Un enlace externo pide confirmación mostrando la URL. Cancelar no hace nada. Aceptar abre una ventana nueva con esa URL (web), sin que la página de la app haga la petición.
  - Un enlace con acción de lanzar un programa no hace nada.
  - En el escritorio, aceptar abre el navegador del sistema: a mano, una vez.
- **CA8 (F-04):**
  - Ctrl+F y «busqueda» encuentran en el fixture las apariciones de «Búsqueda» y «búsqueda», con «n de m» correcto.
  - Enter y Shift+Enter las recorren, con vuelta al principio, y las coincidencias de la página a la vista quedan resaltadas.
  - Esc lo quita todo.
  - En el PDF de 1.000 páginas, el primer resultado se ve en menos de 2 s (humo). Mientras busca, ningún hueco entre fotogramas (`requestAnimationFrame`) pasa de 200 ms. El tiempo total real va al reporte.
- **CA9 (F-05):**
  - Seleccionar arrastrando una línea conocida del fixture y pulsar Ctrl+C deja en el portapapeles exactamente ese texto.
  - «Copiar», en la pastilla, hace lo mismo; la pastilla desaparece al quitar la selección.
  - Una selección que cruza dos páginas seguidas copia el texto de las dos, en orden.
- **CA10 (F-06):** con tres PDF abiertos y los atajos de cada plataforma:
  - al cambiar de pestaña con clic o con el atajo, cada una conserva su página y su zum;
  - solo la pestaña activa tiene páginas en el DOM;
  - cerrar la activa activa la de al lado, y cerrar la última devuelve la pantalla vacía;
  - el motor ya no tiene abierto el documento de una pestaña cerrada.
- **CA11 (RNF-05):** con dos pestañas abiertas, abrir `fixtures/corrupto.pdf` da un aviso y no deja ninguna pestaña rota. Las otras dos siguen desplazándose y pintando.
- **CA12 (F-07):**
  - Web: abrir el fixture, ir a la página 3 a 150 %, cerrar la pestaña y recargar. El fixture aparece el primero en recientes; al abrirlo otra vez, está en la página 3 a 150 %.
  - Escritorio, por CDP: lo mismo, cerrando y relanzando la app y abriendo desde el reciente, sin diálogo.
  - Un reciente borrado del disco da un aviso y sale de la lista.
  - Un fichero de datos corrupto no impide arrancar.
- **CA13 (F-08):**
  - Oscuro cambia los colores de la barra, el panel y el menú, y no cambia las páginas.
  - Invertir oscurece el fondo blanco de la página (un píxel de muestra) y no cambia el tema.
  - Con Sistema, el tema sigue a `prefers-color-scheme`, emulado en el test.
  - Tras recargar, las dos opciones siguen como estaban.
- **CA14 (común):** un test recorre la tabla de atajos y cada acción de H1 se ejecuta con el suyo. Todo texto nuevo está en español y en inglés (`i18n.test.ts`).
- **CA15 (RNF-04):** el test de red cubre el recorrido de CA16, y toda petición es del mismo origen. La CSP de Tauri no cambia.
- **CA16 (recorrido de extremo a extremo, brief §6):** un solo test, en Chromium y WebKit, con estos pasos:
  1. pantalla vacía;
  2. abrir dos PDF, uno por el diálogo y otro soltándolo, uno de ellos con contraseña;
  3. índice, miniatura y enlace interno;
  4. buscar;
  5. seleccionar y copiar;
  6. zum, girar e ir a página;
  7. cambiar de pestaña;
  8. tema oscuro e invertir páginas;
  9. cerrar y recargar;
  10. reabrir desde recientes en la misma posición.
- **CA17 (D-01):** en `cargo test` y en la app de escritorio, `write_atomic` a una ruta que el usuario no eligió falla sin crear ni tocar el fichero. A una ruta que se abrió por argumento, escribe.
- **CA18 (D-04):** en la app de escritorio, con el gancho de pruebas:
  - guardar unos bytes que el motor no abre deja el destino intacto y sin temporal, y `saveAs` da su error propio;
  - guardar unos bytes válidos sustituye el destino, y el resultado se reabre.
- **CA19 (D-05):** una vez, la app de escritorio en Ubuntu (WSLg, WebKitGTK):
  - abre el PDF de 1.000 páginas y se recorre entero;
  - se crea un Highlight con el gancho de pruebas, porque la herramienta llega con H2;
  - se guarda, y lo guardado se reabre con la anotación.

  El tiempo de primera página va al reporte. Es una comprobación puntual, fuera de la suite.
- **CA20 (suite):** `pnpm test` completo sigue por debajo de 10 min (constitución §7), y la CI sigue en verde.

## Fuera de alcance
- Subrayar, notas y guardar desde la interfaz (H2: F-09 a F-11), incluida la vista de Anotaciones del panel lateral. El gancho de pruebas se mantiene para CA18 y CA19.
- Otros hitos:
  - formularios y firma (H3);
  - organizar y girar páginas en el fichero (H4);
  - imprimir (F-15, H5);
  - instaladores (H5).
- F-16 y F-17 completos, que son de H5: selector de idioma, lector de pantalla, contraste comprobado y reducción de movimiento. En H1, solo textos por i18n y teclado para lo nuevo.
- Etiquetas de página (`/PageLabels`): «ir a página» usa el número de página física.
- Buscar en varios documentos a la vez, con expresiones regulares o por palabra completa.
- OCR, no-objetivo de la fase 1: en un PDF escaneado no hay texto que buscar ni que copiar.
- Seleccionar texto más allá de las páginas que están a la vista.
- La deuda D-02 (F-11, H2) y D-03 (antes de H5).

## Preguntas abiertas
- **P1. Maqueta.** El brief (§5) pide revisar la propuesta visual en una maqueta antes de la spec de F-02, que está en H1. No consta que esa revisión se haya hecho. ¿Se hace la maqueta antes de aprobar esta spec, o se aprueba la spec y la maqueta solo fija el aspecto?
- **P2. Elementos fijos fuera de la lista del brief.** El brief (§5) dice que en la barra solo van pestañas, buscar, zum y menú («nada más fijo»), y que el panel lateral está plegado por defecto. Con esta spec:
  - el panel solo se abre con F4 o desde el menú;
  - un segundo PDF solo se abre con Ctrl+O, desde el menú o soltándolo.

  ¿Se admite un botón fijo para el panel y un «+» al final de las pestañas, o se queda como está?
- **P3. Asociación con `.pdf` y macOS.** Hay dos problemas:
  - La asociación (F-01, H1) solo existe en una app instalada, y los instaladores son de H5; la CI compila con `--no-bundle`. ¿Se adelanta a H1 un instalador de Windows solo para probar la asociación a mano, o la asociación pasa a H5?
  - En macOS, «Abrir con» llega por un evento del sistema, y no hay ningún Mac donde ejercerlo. ¿Se acepta sin ejercerlo hasta tener un Mac?
- **P4. Recientes en la web.** Un navegador no reabre un fichero sin que el usuario lo elija, con una excepción:
  - Chromium sí puede, si se guarda el «handle» de la File System Access API en IndexedDB y se vuelve a pedir permiso al reabrir. ADR-003 ya cuenta con esa API para guardar.
  - Firefox y Safari no pueden.

  ¿Se guardan los handles donde existan, o en la web un reciente siempre abre el diálogo, como propone esta spec?
- **P5. Caída del Worker con varias pestañas.** ADR-002 pone todos los documentos en un solo Worker que se reinicia si muere; RNF-05 pide que falle solo la pestaña. Si el Worker muere, se pierden todos los documentos. ¿Qué se hace?
  - Reabrir solos los demás tras el reinicio, con sus bytes guardados en memoria o leyéndolos otra vez del disco.
  - Basta con un aviso en cada pestaña para reabrirla.
  - Un Worker por pestaña, con más memoria y cambiando ADR-002.
- **P6. Firefox.** RNF-01 incluye Firefox, pero Playwright solo corre en Chromium y WebKit. ¿Se añade Firefox en H1, aunque alargue la suite completa, o en H5?
- **P7. Lectura sin límite.** D-01 limita la escritura, pero `read_file` sigue leyendo cualquier ruta que le pida la interfaz, y con los recientes la app leerá rutas guardadas en sesiones anteriores. ¿Se limita también la lectura a las rutas que eligió el usuario?
