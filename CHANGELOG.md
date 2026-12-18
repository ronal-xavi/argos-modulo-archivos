# Cambios

## 2.0.0

- Archivos deja de estar integrado en Core y pasa a la API 2: elemento `<argos-archivos>` y sidecar propio.
- Los workspaces donde estaba activo y su permiso de escritura se conservan al instalarlo en Core 0.3.
- Las pestañas ya no se mueven a una ventana propia y el módulo todavía no se puede desacoplar: Core 0.3 no desacopla módulos de la API 2.
- Las pruebas de Rust pasan en el repo del módulo. Las de Angular siguen en el historial de Core y no se han portado.
