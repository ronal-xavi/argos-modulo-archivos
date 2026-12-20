# Cambios

## 2.1.5

- Si una carpeta abierta en el explorador se renombra, se mueve o se borra fuera de Argos, el explorador la olvida en silencio (con lo que tenía dentro) y relee su carpeta padre. Antes mostraba «No se pudo leer «carpeta»» por cada una.

## 2.1.4

- El menú contextual se recorre con las flechas de verdad: la opción resaltada ya no depende del foco del navegador, que WebKit no siempre pintaba ni conservaba al abrir con ⌘N. ↑↓ (con vuelta), Inicio/Fin, → y ← para los submenús, Enter o Espacio para elegir, Tab o Esc para cerrar. El ratón y el teclado comparten el mismo resaltado.

## 2.1.3

- Buscar (⌘F) en la Vista de un markdown ya no pasa al modo Dividido: busca en el documento renderizado, resalta las coincidencias y salta entre ellas con Enter, ⇧Enter, ⌘G y ⇧⌘G. Reemplazar (⌥⌘F) sigue abriendo el código, porque necesita el editor.

## 2.1.2

- Las flechas recorren el menú contextual aunque el foco siga en la fila que lo abrió (⌘N, ⇧F10). Con un menú abierto, el árbol ya no mueve la selección con las flechas.

## 2.1.1

- ⌘N (o Ctrl+N) con el foco en el explorador abre el menú contextual del elemento seleccionado, el mismo del clic derecho, y se recorre con las flechas. Sin selección, abre el del espacio vacío. Sustituye a la barra de Crear de la 2.1.0.
- `arbol.ts` y `arbol.html` recuperan el formato del repositorio (la 2.1.0 los reformateó por completo).

## 2.1.0

- Clic derecho en el espacio vacío del explorador: Nuevo archivo, Nueva carpeta y Refrescar en la raíz del workspace, como en VS Code.
- Clic en el espacio vacío quita la selección: lo nuevo se crea en la raíz.
- ⌘N con el foco en el explorador despliega la barra de Crear con el foco en «Archivo».

## 2.0.0

- Archivos deja de estar integrado en Core y pasa a la API 2: elemento `<argos-archivos>` y sidecar propio.
- Los workspaces donde estaba activo y su permiso de escritura se conservan al instalarlo en Core 0.3.
- Las pestañas ya no se mueven a una ventana propia y el módulo todavía no se puede desacoplar: Core 0.3 no desacopla módulos de la API 2.
- Las pruebas de Rust pasan en el repo del módulo. Las de Angular siguen en el historial de Core y no se han portado.
