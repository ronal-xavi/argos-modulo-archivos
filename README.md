# Archivos

Módulo de Argos Core (`argos.archivos`): explorador de carpetas, editor de texto con pestañas y grupos, comparación, búsqueda (⌘P) y visores de Markdown, imágenes, PDF, SVG y draw.io.

Hasta Core 0.2 venía integrado. Desde la versión 2.0.0 se instala desde el catálogo y no comparte código compilado con Core.

## Estructura

| Ruta | Contenido |
| --- | --- |
| `argos.json` | Manifiesto: interfaz, backend, barra lateral y permisos |
| `ui/` | Interfaz Angular compilada como elemento `<argos-archivos>` |
| `ui/src/app/features/archivos/` | El código de Archivos, igual que en Core |
| `ui/src/app/{core,shared,shell}/` | Copias de Core y adaptadores (`IpcService`, `WorkspacesService`, `AvisosService`, `VentanasService`, `ConfiguracionService`) que llevan las llamadas a `argos.*` |
| `backend/` | Sidecar en Rust con los antiguos comandos de Core (`listar_carpeta`, `guardar_archivo`, `vigilar_carpetas`…) |
| `recursos/` | Icono del módulo |

`IpcService` manda al sidecar los métodos propios (`argos.invocar`) y a Core los comandos generales (`preferencias_*`, `imprimir_vista`, `leer_archivo_externo`). Las imágenes y los PDF viajan en base64. Las preferencias de Archivos (ver ocultos, confirmar eliminar, modo Markdown) siguen en Configuración de Core; el módulo las relee cuando Core las aplica.

## Permisos

- `workspace.read`: listar, leer, buscar y vigilar carpetas del workspace activo.
- `workspace.write`: crear, guardar, renombrar, mover, copiar y mandar a la Papelera. Se concede por workspace en los ajustes del módulo.
- `process.spawn`: abrir con VS Code, IntelliJ o Terminal.

## Compilar y empaquetar

```sh
npm install
npm run preparar
npm run build
npm run empaquetar
```

`npm run empaquetar` genera `dist/argos.archivos-<versión>-aarch64-apple-darwin.argos` firmado con `~/.config/argos-sdk/editor.pem`.

## Publicar

1. Sube la versión en `argos.json` y `backend/Cargo.toml`, y anota el cambio en `CHANGELOG.md`.
2. Empaqueta y crea el release: `gh release create v<versión> dist/*.argos`.
3. En `argos-catalogo`, añade la versión a `modulos/argos.archivos.json` y ejecuta `npm run generar`.
