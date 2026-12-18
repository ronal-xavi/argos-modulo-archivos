//! Escritura atómica de texto dentro de un workspace.
use super::archivos::{self, Contenido, LIMITE_TEXTO};
use crate::domain::workspace::Workspace;
use crate::error::ArgosError;
use serde::{Deserialize, Serialize, Serializer};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Debug, Deserialize)]
pub struct GuardarArgs {
    pub workspace: String,
    pub ruta: String,
    pub texto: String,
    pub version: String,
    pub codificacion: Option<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum ErrorEdicion {
    #[error(transparent)]
    Archivo(#[from] ArgosError),
    #[error("El archivo cambió en disco desde que se abrió")]
    CambioExterno,
    #[error("El texto contiene caracteres que la codificación original no puede representar")]
    Codificacion,
}

impl From<io::Error> for ErrorEdicion {
    fn from(error: io::Error) -> Self {
        Self::Archivo(error.into())
    }
}

impl Serialize for ErrorEdicion {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        if let Self::Archivo(error) = self {
            return error.serialize(serializer);
        }
        let codigo = match self {
            Self::CambioExterno => "cambio_externo",
            _ => "codificacion",
        };
        let mut salida = serializer.serialize_struct("ErrorEdicion", 2)?;
        salida.serialize_field("codigo", codigo)?;
        salida.serialize_field("mensaje", &self.to_string())?;
        salida.end()
    }
}

static GUARDADO: Mutex<()> = Mutex::new(());
static SIGUIENTE_TEMPORAL: AtomicU64 = AtomicU64::new(0);

pub fn guardar_archivo(ws: &Workspace, args: &GuardarArgs) -> Result<Contenido, ErrorEdicion> {
    guardar_en_raiz(&ws.raiz, args)
}

/// Guarda texto bajo una raíz validada, compartiendo el control de versión y
/// la escritura atómica usados por los workspaces.
pub fn guardar_en_raiz(raiz: &Path, args: &GuardarArgs) -> Result<Contenido, ErrorEdicion> {
    let _turno = GUARDADO
        .lock()
        .map_err(|_| ArgosError::Io("guardado interrumpido".into()))?;
    let ruta = archivos::resolver_texto_en_raiz(raiz, &args.ruta)?;
    let (original, meta) = archivos::leer_bytes(&ruta)?;
    if archivos::version(&original, &meta) != args.version {
        return Err(ErrorEdicion::CambioExterno);
    }
    // Una codificación monobyte puede representar hasta tres bytes de UTF-8 por byte.
    if args.texto.len() as u64 > LIMITE_TEXTO * 3 {
        archivos::exigir_tamano(args.texto.len() as u64)?;
    }
    if args.texto.contains('\0') {
        return Err(ArgosError::NoEsTexto.into());
    }
    let (previo, detectada) = archivos::decodificar(&original);
    let codificacion = args.codificacion.as_deref().unwrap_or(&detectada);
    let codificacion = encoding_rs::Encoding::for_label(codificacion.as_bytes())
        .filter(|encoding| encoding.is_ascii_compatible())
        .ok_or(ErrorEdicion::Codificacion)?;
    // El estado de la pestaña conserva la codificación incluso tras un guardado solo ASCII.
    let codificacion = codificacion.name().to_string();
    let texto = restaurar_saltos(&args.texto, &previo);
    let bytes = codificar(&texto, &codificacion, original.starts_with(b"\xEF\xBB\xBF"))?;
    archivos::exigir_tamano(bytes.len() as u64)?;

    let carpeta = ruta.parent().ok_or(ArgosError::NoEsArchivo)?;
    let (temporal, mut archivo) = Temporal::crear(carpeta)?;
    archivo.write_all(&bytes)?;
    archivo.set_permissions(meta.permissions())?;
    archivo.sync_all()?;

    if archivos::resolver_texto_en_raiz(raiz, &args.ruta)? != ruta {
        return Err(ErrorEdicion::CambioExterno);
    }
    let (actual, meta_actual) = archivos::leer_bytes(&ruta)?;
    if archivos::version(&actual, &meta_actual) != args.version {
        return Err(ErrorEdicion::CambioExterno);
    }
    let meta_guardada = archivo.metadata()?;
    temporal.reemplazar(&ruta)?;
    Ok(archivos::contenido(
        texto,
        codificacion,
        &bytes,
        &meta_guardada,
    ))
}

fn codificar(texto: &str, nombre: &str, bom: bool) -> Result<Vec<u8>, ErrorEdicion> {
    let codificacion =
        encoding_rs::Encoding::for_label(nombre.as_bytes()).ok_or(ErrorEdicion::Codificacion)?;
    let (bytes, _, errores) = codificacion.encode(texto);
    if errores {
        return Err(ErrorEdicion::Codificacion);
    }
    if bom {
        let mut con_bom = b"\xEF\xBB\xBF".to_vec();
        con_bom.extend_from_slice(&bytes);
        Ok(con_bom)
    } else {
        Ok(bytes.into_owned())
    }
}

fn separadores(texto: &str) -> impl Iterator<Item = &str> {
    texto.match_indices(['\r', '\n']).filter_map(move |(i, s)| {
        let bytes = texto.as_bytes();
        match s {
            "\r" if bytes.get(i + 1) == Some(&b'\n') => Some("\r\n"),
            "\n" if i > 0 && bytes[i - 1] == b'\r' => None,
            _ => Some(s),
        }
    })
}

fn restaurar_saltos(nuevo: &str, previo: &str) -> String {
    let normalizado = nuevo.replace("\r\n", "\n").replace('\r', "\n");
    let mut originales = separadores(previo);
    let predeterminado = match archivos::fin_de_linea(previo) {
        "CRLF" => "\r\n",
        "CR" => "\r",
        "mixto" => separadores(previo).next().unwrap_or("\n"),
        _ => return normalizado,
    };
    let mut lineas = normalizado.split('\n');
    let mut texto = String::with_capacity(normalizado.len());
    if let Some(primera) = lineas.next() {
        texto.push_str(primera);
    }
    for linea in lineas {
        texto.push_str(originales.next().unwrap_or(predeterminado));
        texto.push_str(linea);
    }
    texto
}

struct Temporal(Option<PathBuf>);

impl Temporal {
    fn crear(carpeta: &Path) -> io::Result<(Self, File)> {
        loop {
            let id = SIGUIENTE_TEMPORAL.fetch_add(1, Ordering::Relaxed);
            let ruta = carpeta.join(format!(".argos-guardar-{}-{id}.tmp", std::process::id()));
            match OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&ruta)
            {
                Ok(archivo) => return Ok((Self(Some(ruta)), archivo)),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error),
            }
        }
    }

    fn reemplazar(mut self, destino: &Path) -> io::Result<()> {
        if let Some(temporal) = &self.0 {
            fs::rename(temporal, destino)?;
            self.0 = None;
        }
        Ok(())
    }
}

impl Drop for Temporal {
    fn drop(&mut self) {
        if let Some(ruta) = &self.0 {
            let _ = fs::remove_file(ruta);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{PermissionsExt, symlink};
    use tempfile::TempDir;

    fn workspace() -> (TempDir, Workspace) {
        let dir = TempDir::new().unwrap();
        let ws = Workspace {
            id: "prueba".into(),
            nombre: "Prueba".into(),
            raiz: dir.path().canonicalize().unwrap(),
        };
        (dir, ws)
    }

    fn args(ws: &Workspace, ruta: &str, texto: &str) -> GuardarArgs {
        GuardarArgs {
            workspace: ws.id.clone(),
            ruta: ruta.into(),
            texto: texto.into(),
            version: archivos::leer_archivo(ws, ruta).unwrap().version,
            codificacion: None,
        }
    }

    #[test]
    fn guarda_y_devuelve_version_para_volver_a_guardar() {
        let (_dir, ws) = workspace();
        let ruta = ws.raiz.join("a.txt");
        fs::write(&ruta, "antes").unwrap();
        fs::set_permissions(&ruta, fs::Permissions::from_mode(0o640)).unwrap();
        let mut cambio = args(&ws, "a.txt", "después\n");
        let guardado = guardar_archivo(&ws, &cambio).unwrap();
        assert_eq!(fs::read_to_string(&ruta).unwrap(), "después\n");
        assert_eq!(
            fs::metadata(&ruta).unwrap().permissions().mode() & 0o777,
            0o640
        );
        assert_eq!(fs::read_dir(&ws.raiz).unwrap().count(), 1);
        assert!(guardado.modificado.is_some());
        cambio.version = guardado.version;
        cambio.texto = "otra vez\n".into();
        guardar_archivo(&ws, &cambio).unwrap();
    }

    #[test]
    fn conserva_crlf_latin1_bom_y_saltos_mixtos() {
        let (_dir, ws) = workspace();
        for (original, nuevo, esperado) in [
            (
                &b"Configuraci\xf3n de t\xfaneles\r\n"[..],
                "Configuración nueva\nlínea\n",
                &b"Configuraci\xf3n nueva\r\nl\xednea\r\n"[..],
            ),
            (
                &b"\xEF\xBB\xBFa\r\nb\nc\r"[..],
                "x\ny\nz\n",
                &b"\xEF\xBB\xBFx\r\ny\nz\r"[..],
            ),
        ] {
            let ruta = ws.raiz.join("a.txt");
            fs::write(&ruta, original).unwrap();
            guardar_archivo(&ws, &args(&ws, "a.txt", nuevo)).unwrap();
            assert_eq!(fs::read(&ruta).unwrap(), esperado);
        }
    }

    #[test]
    fn mantiene_la_codificacion_al_guardar_temporalmente_solo_ascii() {
        let (_dir, ws) = workspace();
        let ruta = ws.raiz.join("a.txt");
        fs::write(&ruta, b"Configuraci\xf3n de t\xfaneles\n").unwrap();
        let mut cambio = args(&ws, "a.txt", "ASCII");
        let guardado = guardar_archivo(&ws, &cambio).unwrap();
        assert_eq!(guardado.codificacion, "windows-1252");
        cambio.version = guardado.version;
        cambio.codificacion = Some(guardado.codificacion);
        cambio.texto = "Configuración".into();
        guardar_archivo(&ws, &cambio).unwrap();
        assert_eq!(fs::read(&ruta).unwrap(), b"Configuraci\xf3n");
    }

    #[test]
    fn rechaza_cambios_externos_y_conversion_con_perdida() {
        let (_dir, ws) = workspace();
        let ruta = ws.raiz.join("a.txt");
        fs::write(&ruta, b"uno").unwrap();
        let cambio = args(&ws, "a.txt", "nuevo");
        fs::write(&ruta, b"dos").unwrap();
        assert!(matches!(
            guardar_archivo(&ws, &cambio),
            Err(ErrorEdicion::CambioExterno)
        ));
        assert_eq!(fs::read(&ruta).unwrap(), b"dos");
        let latin = b"Configuraci\xf3n de t\xfaneles\n";
        fs::write(&ruta, latin).unwrap();
        assert!(matches!(
            guardar_archivo(&ws, &args(&ws, "a.txt", "漢")),
            Err(ErrorEdicion::Codificacion)
        ));
        assert_eq!(fs::read(&ruta).unwrap(), latin);
    }

    #[test]
    fn rechaza_protegidos_y_rutas_externas() {
        let (_dir, ws) = workspace();
        let (_fuera, externo) = workspace();
        fs::write(ws.raiz.join("llave.key"), "fixture").unwrap();
        fs::write(ws.raiz.join("normal.txt"), "fixture").unwrap();
        fs::write(externo.raiz.join("fuera.txt"), "fixture").unwrap();
        symlink(ws.raiz.join("llave.key"), ws.raiz.join("alias.txt")).unwrap();
        symlink(ws.raiz.join("normal.txt"), ws.raiz.join("alias.pem")).unwrap();
        symlink(externo.raiz.join("fuera.txt"), ws.raiz.join("fuera.txt")).unwrap();
        for (ruta, codigo) in [
            ("llave.key", "protegido"),
            ("alias.txt", "protegido"),
            ("alias.pem", "protegido"),
            ("fuera.txt", "fuera_del_workspace"),
            ("../fuera.txt", "ruta_invalida"),
        ] {
            let mut cambio = args(&ws, "normal.txt", "otro");
            cambio.ruta = ruta.into();
            let error = guardar_archivo(&ws, &cambio).unwrap_err();
            assert_eq!(serde_json::to_value(error).unwrap()["codigo"], codigo);
        }
    }
}
