# Cambios

## 2.1.0

- Clic derecho en el espacio vacío del explorador: Nuevo archivo, Nueva carpeta y Refrescar en la raíz del workspace, como en VS Code.
- Clic en el espacio vacío quita la selección: lo nuevo se crea en la raíz.
- ⌘N con el foco en el explorador despliega la barra de Crear con el foco en «Archivo».

## 2.0.0

- Archivos deja de estar integrado en Core y pasa a la API 2: elemento `<argos-archivos>` y sidecar propio.
- Los workspaces donde estaba activo y su permiso de escritura se conservan al instalarlo en Core 0.3.
- Las pestañas ya no se mueven a una ventana propia y el módulo todavía no se puede desacoplar: Core 0.3 no desacopla módulos de la API 2.
- Las pruebas de Rust pasan en el repo del módulo. Las de Angular siguen en el historial de Core y no se han portado.
