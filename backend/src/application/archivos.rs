//! Listar carpetas y leer archivos de texto dentro de un workspace.

use crate::adapters::fs::rutas::{exigir_legible, resolver_existente};
use crate::domain::protegidos::es_llave;
use crate::domain::workspace::Workspace;
use crate::error::{ArgosError, Resultado};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use std::fs::{self, File, Metadata};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Read;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// Tamaño máximo que se abre como texto. Los archivos mayores (logs enormes)
/// necesitarán una vista parcial.
pub const LIMITE_TEXTO: u64 = 5 * 1024 * 1024;

/// Carpetas pesadas o generadas que el árbol esconde salvo que se pida ver los
/// ocultos. La búsqueda por nombre tampoco entra en ellas. Además, el árbol
/// esconde todo lo que empieza con punto (ver `es_oculto`).
pub const OCULTAS: &[&str] = &[
    ".git",
    "build",
    "node_modules",
    "target",
    ".gradle",
    ".angular",
    ".DS_Store",
];

/// Oculto en el árbol: lo que empieza con punto (`.claude`, `.gitignore`, `.env`...)
/// y las carpetas de `OCULTAS`. Con «Ocultos» activo se ven y se abren y editan
/// como cualquier otro; la visibilidad en el árbol no altera los permisos de lectura.
pub fn es_oculto(nombre: &str) -> bool {
    nombre.starts_with('.') || OCULTAS.contains(&nombre)
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TipoEntrada {
    Carpeta,
    Archivo,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entrada {
    pub nombre: String,
    /// Relativa a la raíz del workspace, con `/` como separador.
    pub ruta: String,
    pub tipo: TipoEntrada,
    pub tamano: u64,
    /// Milisegundos desde 1970, si el sistema lo informa.
    pub modificado: Option<u64>,
    pub oculto: bool,
    pub protegido: bool,
    pub enlace: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Contenido {
    pub texto: String,
    pub codificacion: String,
    pub fin_de_linea: &'static str,
    pub tamano: u64,
    pub lineas: usize,
    pub modificado: Option<u64>,
    pub version: String,
}

/// Contenido de una carpeta: carpetas primero y luego archivos, por nombre
/// sin distinguir mayúsculas.
pub fn listar_carpeta(ws: &Workspace, relativa: &str) -> Resultado<Vec<Entrada>> {
    let carpeta = resolver_existente(&ws.raiz, relativa)?;
    if !carpeta.is_dir() {
        return Err(ArgosError::NoEsCarpeta);
    }
    let base = carpeta.strip_prefix(&ws.raiz).unwrap_or(Path::new(""));
    let mut entradas = Vec::new();
    for item in fs::read_dir(&carpeta)? {
        let item = item?;
        let nombre = item.file_name().to_string_lossy().into_owned();
        let propio = item.metadata()?;
        let enlace = item.file_type()?.is_symlink();
        // Un enlace se muestra con el tipo de su destino; si está roto, como archivo.
        let meta = if enlace {
            fs::metadata(item.path()).unwrap_or(propio)
        } else {
            propio
        };
        let tipo = if meta.is_dir() {
            TipoEntrada::Carpeta
        } else {
            TipoEntrada::Archivo
        };
        entradas.push(Entrada {
            ruta: unir(base, &nombre),
            oculto: es_oculto(&nombre),
            protegido: tipo == TipoEntrada::Archivo && es_llave(&nombre),
            tamano: if tipo == TipoEntrada::Archivo {
                meta.len()
            } else {
                0
            },
            modificado: meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .and_then(|d| u64::try_from(d.as_millis()).ok()),
            nombre,
            tipo,
            enlace,
        });
    }
    entradas.sort_by(|a, b| {
        (a.tipo != TipoEntrada::Carpeta, a.nombre.to_lowercase())
            .cmp(&(b.tipo != TipoEntrada::Carpeta, b.nombre.to_lowercase()))
    });
    Ok(entradas)
}

/// Lee un archivo de texto. Rechaza protegidos, binarios y archivos mayores
/// que [`LIMITE_TEXTO`]. Detecta la codificación si no es UTF-8.
pub fn leer_archivo(ws: &Workspace, relativa: &str) -> Resultado<Contenido> {
    leer_en_raiz(&ws.raiz, relativa)
}

/// Lectura explícita para el visor local de certificados y llaves.
pub fn leer_certificado_local(ws: &Workspace, relativa: &str) -> Resultado<String> {
    let ruta = resolver_existente(&ws.raiz, relativa)?;
    let extension = |ruta: &Path| {
        ruta.extension()
            .and_then(|ext| ext.to_str())
            .map(str::to_ascii_lowercase)
            .filter(|ext| matches!(ext.as_str(), "pem" | "key" | "crt"))
    };
    let solicitada = extension(Path::new(relativa));
    let resuelta = extension(&ruta);
    if solicitada.is_none() || solicitada != resuelta {
        return Err(ArgosError::RutaInvalida(
            "el visor admite archivos .pem, .key y .crt".into(),
        ));
    }

    let (bytes, _) = leer_bytes_acotados(&ruta)?;
    let es_crt = resuelta.as_deref() == Some("crt");
    if !parece_binario(&bytes) {
        let sin_bom = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
        if let Ok(texto) = std::str::from_utf8(sin_bom) {
            return Ok(texto.to_owned());
        }
    }
    if es_crt {
        let base64 = STANDARD.encode(bytes);
        let mut texto = String::from("Certificado binario (Base64)\n\n");
        for inicio in (0..base64.len()).step_by(64) {
            texto.push_str(&base64[inicio..(inicio + 64).min(base64.len())]);
            texto.push('\n');
        }
        return Ok(texto);
    }
    Err(ArgosError::NoEsTexto)
}

/// Lee texto limitado bajo una raíz validada, sin requerir un `Workspace`.
/// Lo usan módulos globales como Wiki y mantiene las mismas protecciones.
pub fn leer_en_raiz(raiz: &Path, relativa: &str) -> Resultado<Contenido> {
    let ruta = resolver_texto_en_raiz(raiz, relativa)?;
    let (bytes, meta) = leer_bytes(&ruta)?;
    let (texto, codificacion) = decodificar(&bytes);
    Ok(contenido(texto, codificacion, &bytes, &meta))
}

pub(super) fn resolver_texto(ws: &Workspace, relativa: &str) -> Resultado<PathBuf> {
    resolver_texto_en_raiz(&ws.raiz, relativa)
}

pub(super) fn resolver_texto_en_raiz(raiz: &Path, relativa: &str) -> Resultado<PathBuf> {
    let ruta = resolver_existente(raiz, relativa)?;
    exigir_legible(Path::new(relativa))?;
    exigir_legible(&ruta)?;
    Ok(ruta)
}

pub(super) fn leer_bytes(ruta: &Path) -> Resultado<(Vec<u8>, Metadata)> {
    let (bytes, meta) = leer_bytes_acotados(ruta)?;
    if parece_binario(&bytes) {
        return Err(ArgosError::NoEsTexto);
    }
    Ok((bytes, meta))
}

fn leer_bytes_acotados(ruta: &Path) -> Resultado<(Vec<u8>, Metadata)> {
    let meta = fs::metadata(ruta)?;
    if !meta.is_file() {
        return Err(ArgosError::NoEsArchivo);
    }
    exigir_tamano(meta.len())?;
    let archivo = File::open(ruta)?;
    let meta = archivo.metadata()?;
    if !meta.is_file() {
        return Err(ArgosError::NoEsArchivo);
    }
    exigir_tamano(meta.len())?;
    let mut bytes = Vec::new();
    (&archivo).take(LIMITE_TEXTO + 1).read_to_end(&mut bytes)?;
    exigir_tamano(bytes.len() as u64)?;
    Ok((bytes, meta))
}

pub(super) fn exigir_tamano(tamano: u64) -> Resultado<()> {
    if tamano > LIMITE_TEXTO {
        return Err(ArgosError::DemasiadoGrande {
            tamano,
            limite: LIMITE_TEXTO,
        });
    }
    Ok(())
}

pub(super) fn version(bytes: &[u8], meta: &Metadata) -> String {
    let mut hash = DefaultHasher::new();
    bytes.hash(&mut hash);
    (
        meta.dev(),
        meta.ino(),
        meta.mode(),
        meta.len(),
        meta.mtime(),
        meta.mtime_nsec(),
    )
        .hash(&mut hash);
    format!("{:016x}", hash.finish())
}

pub(super) fn contenido(
    texto: String,
    codificacion: String,
    bytes: &[u8],
    meta: &Metadata,
) -> Contenido {
    Contenido {
        fin_de_linea: fin_de_linea(&texto),
        lineas: texto.lines().count().max(1),
        tamano: bytes.len() as u64,
        modificado: meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .and_then(|d| u64::try_from(d.as_millis()).ok()),
        version: version(bytes, meta),
        texto,
        codificacion,
    }
}

fn unir(base: &Path, nombre: &str) -> String {
    let ruta = base.join(nombre);
    ruta.components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

fn parece_binario(bytes: &[u8]) -> bool {
    bytes.iter().take(8000).any(|b| *b == 0)
}

pub(super) fn decodificar(bytes: &[u8]) -> (String, String) {
    let sin_bom = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    if let Ok(texto) = std::str::from_utf8(sin_bom) {
        return (texto.to_string(), "UTF-8".into());
    }
    let mut detector = chardetng::EncodingDetector::new();
    detector.feed(bytes, true);
    let codificacion = detector.guess(None, true);
    let (texto, _, _) = codificacion.decode(bytes);
    (texto.into_owned(), codificacion.name().to_string())
}

pub(super) fn fin_de_linea(texto: &str) -> &'static str {
    let crlf = texto.matches("\r\n").count();
    let lf = texto.matches('\n').count() - crlf;
    let cr = texto.matches('\r').count() - crlf;
    match (crlf, lf, cr) {
        (0, 0, 0) => "ninguno",
        (0, _, 0) => "LF",
        (_, 0, 0) => "CRLF",
        (0, 0, _) => "CR",
        _ => "mixto",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use tempfile::TempDir;

    fn ws(tmp: &TempDir) -> Workspace {
        let raiz = tmp.path().canonicalize().unwrap();
        Workspace {
            id: "t".into(),
            nombre: "t".into(),
            raiz,
        }
    }

    fn escribir(tmp: &TempDir, rel: &str, contenido: &[u8]) -> PathBuf {
        let ruta = tmp.path().join(rel);
        fs::create_dir_all(ruta.parent().unwrap()).unwrap();
        fs::write(&ruta, contenido).unwrap();
        ruta
    }

    #[test]
    fn lista_carpetas_primero_y_marca_ocultos_y_protegidos() {
        let tmp = TempDir::new().unwrap();
        escribir(&tmp, "zeta.md", b"z");
        escribir(&tmp, "Alfa.md", b"a");
        escribir(&tmp, ".env.sonar", b"TOKEN=x");
        escribir(&tmp, "llave.pem", b"x");
        escribir(&tmp, "src/main.rs", b"fn main() {}");
        fs::create_dir(tmp.path().join("node_modules")).unwrap();

        let e = listar_carpeta(&ws(&tmp), "").unwrap();
        let nombres: Vec<_> = e.iter().map(|x| x.nombre.as_str()).collect();
        assert_eq!(
            nombres,
            [
                "node_modules",
                "src",
                ".env.sonar",
                "Alfa.md",
                "llave.pem",
                "zeta.md"
            ]
        );
        assert!(e[0].oculto && !e[1].oculto);
        // Solo las llaves son protegidas; los `.env` se leen.
        assert!(!e[2].protegido && !e[3].protegido && e[4].protegido);
        // Lo que empieza con punto también es oculto.
        assert!(e[2].oculto && !e[3].oculto);
        assert_eq!(e[3].tamano, 1);
        assert!(e[3].modificado.is_some());

        let sub = listar_carpeta(&ws(&tmp), "src").unwrap();
        assert_eq!(sub[0].ruta, "src/main.rs");
    }

    #[test]
    fn listar_un_archivo_falla() {
        let tmp = TempDir::new().unwrap();
        escribir(&tmp, "a.md", b"a");
        assert_eq!(
            listar_carpeta(&ws(&tmp), "a.md").unwrap_err().codigo(),
            "no_es_carpeta"
        );
    }

    #[test]
    fn lee_utf8_y_detecta_fin_de_linea() {
        let tmp = TempDir::new().unwrap();
        escribir(&tmp, "lf.md", "# Túneles\nlínea\n".as_bytes());
        escribir(&tmp, "crlf.txt", b"a\r\nb\r\n");
        escribir(&tmp, "bom.txt", b"\xEF\xBB\xBFhola");
        let w = ws(&tmp);
        let lf = leer_archivo(&w, "lf.md").unwrap();
        assert_eq!(
            (
                lf.texto.as_str(),
                lf.codificacion.as_str(),
                lf.fin_de_linea,
                lf.lineas
            ),
            ("# Túneles\nlínea\n", "UTF-8", "LF", 2)
        );
        assert_eq!(leer_archivo(&w, "crlf.txt").unwrap().fin_de_linea, "CRLF");
        assert_eq!(leer_archivo(&w, "bom.txt").unwrap().texto, "hola");
    }

    #[test]
    fn detecta_otras_codificaciones() {
        let tmp = TempDir::new().unwrap();
        // "Configuración de túneles" en Latin-1 (windows-1252)
        escribir(
            &tmp,
            "latin1.properties",
            b"Configuraci\xf3n de t\xfaneles\n",
        );
        let c = leer_archivo(&ws(&tmp), "latin1.properties").unwrap();
        assert_eq!(c.texto, "Configuración de túneles\n");
        assert_eq!(c.codificacion, "windows-1252");
    }

    #[test]
    fn el_visor_local_lee_las_extensiones_admitidas() {
        let tmp = TempDir::new().unwrap();
        let workspace = ws(&tmp);
        for ruta in ["ejemplo.PEM", "ejemplo.key", "ejemplo.crt"] {
            escribir(&tmp, ruta, b"texto de prueba\r\n");
            assert_eq!(
                leer_certificado_local(&workspace, ruta).unwrap(),
                "texto de prueba\r\n"
            );
        }
        assert_eq!(
            leer_archivo(&workspace, "ejemplo.key")
                .unwrap_err()
                .codigo(),
            "protegido"
        );
        escribir(&tmp, "binario.crt", &[48, 0]);
        assert_eq!(
            leer_certificado_local(&workspace, "binario.crt").unwrap(),
            "Certificado binario (Base64)\n\nMAA=\n"
        );
    }

    #[test]
    fn el_visor_local_rechaza_rutas_y_archivos_no_admitidos() {
        use std::os::unix::fs::symlink;

        let tmp = TempDir::new().unwrap();
        let externo = TempDir::new().unwrap();
        let workspace = ws(&tmp);
        let archivo_externo = escribir(&externo, "fuera.key", b"texto de prueba");
        symlink(archivo_externo, tmp.path().join("fuera.key")).unwrap();
        let otro = escribir(&tmp, "otro.pfx", b"texto de prueba");
        symlink(otro, tmp.path().join("otro.key")).unwrap();
        for (ruta, codigo) in [
            ("fuera.key", "fuera_del_workspace"),
            ("otro.key", "ruta_invalida"),
            ("otro.pfx", "ruta_invalida"),
        ] {
            assert_eq!(
                leer_certificado_local(&workspace, ruta)
                    .unwrap_err()
                    .codigo(),
                codigo
            );
        }
        let grande = escribir(&tmp, "grande.pem", b"");
        File::options()
            .write(true)
            .open(grande)
            .unwrap()
            .set_len(LIMITE_TEXTO + 1)
            .unwrap();
        assert_eq!(
            leer_certificado_local(&workspace, "grande.pem")
                .unwrap_err()
                .codigo(),
            "demasiado_grande"
        );
    }

    #[test]
    fn rechaza_protegidos_binarios_grandes_y_carpetas() {
        let tmp = TempDir::new().unwrap();
        escribir(&tmp, ".env.sonar", b"TOKEN=x");
        escribir(&tmp, "llave.pem", b"x");
        escribir(&tmp, "imagen.png", b"\x89PNG\r\n\x1a\n\0\0\0");
        let grande = escribir(&tmp, "enorme.log", b"");
        fs::File::options()
            .write(true)
            .open(&grande)
            .unwrap()
            .set_len(LIMITE_TEXTO + 1)
            .unwrap();
        fs::create_dir(tmp.path().join("carpeta")).unwrap();
        let w = ws(&tmp);
        assert_eq!(
            leer_archivo(&w, "llave.pem").unwrap_err().codigo(),
            "protegido"
        );
        assert_eq!(leer_archivo(&w, ".env.sonar").unwrap().texto, "TOKEN=x");
        assert_eq!(
            leer_archivo(&w, "imagen.png").unwrap_err().codigo(),
            "no_es_texto"
        );
        assert_eq!(
            leer_archivo(&w, "enorme.log").unwrap_err().codigo(),
            "demasiado_grande"
        );
        assert_eq!(
            leer_archivo(&w, "carpeta").unwrap_err().codigo(),
            "no_es_archivo"
        );
    }
}
