//! Lote C (Kiro): entregar imágenes y PDF como bytes a la interfaz.
//!
//! No se usa el `asset protocol` ni `tauri-plugin-fs`: el comando lee el archivo
//! después de validar la ruta y lo devuelve empaquetado (ver [`empaquetar`]).

use crate::adapters::fs::rutas::{exigir_legible, resolver_existente};
use crate::domain::workspace::Workspace;
use crate::error::{ArgosError, Resultado};
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

/// Límite para abrir una imagen en el visor.
pub const LIMITE_IMAGEN: u64 = 25 * 1024 * 1024;
/// Límite para abrir un PDF en el visor.
pub const LIMITE_PDF: u64 = 50 * 1024 * 1024;

/// Archivo binario ya validado, con su tipo MIME.
#[derive(Debug, PartialEq, Eq)]
pub struct Binario {
    pub mime: &'static str,
    pub bytes: Vec<u8>,
}

/// Lee una imagen PNG, JPG, GIF o WebP del workspace. El SVG no pasa por aquí:
/// es texto y lo muestra el visor de texto.
pub fn leer_imagen(ws: &Workspace, ruta: &str) -> Resultado<Binario> {
    leer_imagen_en_raiz(&ws.raiz, ruta)
}

/// Variante global de lectura de imagen, validada respecto a una raíz.
pub fn leer_imagen_en_raiz(raiz: &Path, ruta: &str) -> Resultado<Binario> {
    leer_imagen_con_limite_en_raiz(raiz, ruta, LIMITE_IMAGEN)
}

pub fn leer_pdf(ws: &Workspace, ruta: &str) -> Resultado<Binario> {
    leer_pdf_con_limite(&ws.raiz, ruta, LIMITE_PDF)
}

/// Variante global de lectura de PDF, validada respecto a una raíz (la de una wiki).
pub fn leer_pdf_en_raiz(raiz: &Path, ruta: &str) -> Resultado<Binario> {
    leer_pdf_con_limite(raiz, ruta, LIMITE_PDF)
}

#[cfg(test)]
fn leer_imagen_con_limite(ws: &Workspace, ruta: &str, limite: u64) -> Resultado<Binario> {
    let mime = mime_de_imagen(ruta)?;
    let bytes = leer_limitado(&ws.raiz, ruta, limite)?;
    if !coincide_firma(mime, &bytes) {
        return Err(ArgosError::RutaInvalida(
            "el contenido no corresponde a una imagen de ese formato".into(),
        ));
    }
    Ok(Binario { mime, bytes })
}

fn leer_imagen_con_limite_en_raiz(raiz: &Path, ruta: &str, limite: u64) -> Resultado<Binario> {
    let mime = mime_de_imagen(ruta)?;
    let bytes = leer_limitado(raiz, ruta, limite)?;
    if !coincide_firma(mime, &bytes) {
        return Err(ArgosError::RutaInvalida(
            "el contenido no corresponde a una imagen de ese formato".into(),
        ));
    }
    Ok(Binario { mime, bytes })
}

fn leer_pdf_con_limite(raiz: &Path, ruta: &str, limite: u64) -> Resultado<Binario> {
    if !ruta.to_lowercase().ends_with(".pdf") {
        return Err(ArgosError::RutaInvalida("no es un archivo PDF".into()));
    }
    let bytes = leer_limitado(raiz, ruta, limite)?;
    if !bytes.starts_with(b"%PDF-") {
        return Err(ArgosError::RutaInvalida(
            "el contenido no corresponde a un PDF".into(),
        ));
    }
    Ok(Binario {
        mime: "application/pdf",
        bytes,
    })
}

/// Tipo MIME según la extensión; rechaza lo que no sea PNG, JPG, GIF o WebP.
pub fn mime_de_imagen(ruta: &str) -> Resultado<&'static str> {
    let ext = ruta.rsplit_once('.').map_or("", |(_, e)| e).to_lowercase();
    match ext.as_str() {
        "png" => Ok("image/png"),
        "jpg" | "jpeg" => Ok("image/jpeg"),
        "gif" => Ok("image/gif"),
        "webp" => Ok("image/webp"),
        _ => Err(ArgosError::RutaInvalida(
            "formato de imagen no admitido".into(),
        )),
    }
}

fn coincide_firma(mime: &str, b: &[u8]) -> bool {
    match mime {
        "image/png" => b.starts_with(&[0x89, b'P', b'N', b'G']),
        "image/jpeg" => b.starts_with(&[0xFF, 0xD8, 0xFF]),
        "image/gif" => b.starts_with(b"GIF8"),
        "image/webp" => b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP",
        _ => false,
    }
}

fn leer_limitado(raiz: &Path, ruta: &str, limite: u64) -> Resultado<Vec<u8>> {
    let abs = resolver_existente(raiz, ruta)?;
    exigir_legible(&abs)?;
    let meta = fs::metadata(&abs)?;
    if !meta.is_file() {
        return Err(ArgosError::NoEsArchivo);
    }
    if meta.len() > limite {
        return Err(ArgosError::DemasiadoGrande {
            tamano: meta.len(),
            limite,
        });
    }
    // `take` protege de un archivo que crezca entre la consulta y la lectura.
    let mut bytes = Vec::with_capacity(usize::try_from(meta.len()).unwrap_or(0));
    File::open(&abs)?.take(limite + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limite {
        return Err(ArgosError::DemasiadoGrande {
            tamano: bytes.len() as u64,
            limite,
        });
    }
    Ok(bytes)
}

/// Une tipo y bytes en un solo búfer: `[largo del MIME: u8][MIME][bytes]`.
/// La interfaz lo separa con el mismo formato.
pub fn empaquetar(binario: Binario) -> Vec<u8> {
    let mime = binario.mime.as_bytes();
    let mut salida = Vec::with_capacity(1 + mime.len() + binario.bytes.len());
    // Los tipos MIME admitidos miden menos de 255 bytes.
    salida.push(u8::try_from(mime.len()).unwrap_or(0));
    salida.extend_from_slice(mime);
    salida.extend_from_slice(&binario.bytes);
    salida
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;
    use tempfile::TempDir;

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];

    fn escenario() -> (TempDir, Workspace) {
        let tmp = TempDir::new().unwrap();
        let base = tmp.path().canonicalize().unwrap();
        let raiz = base.join("raiz");
        fs::create_dir_all(raiz.join("img")).unwrap();
        fs::create_dir_all(base.join("fuera")).unwrap();
        fs::write(raiz.join("img/foto.png"), PNG).unwrap();
        fs::write(raiz.join("img/Foto Año.JPG"), [0xFF, 0xD8, 0xFF, 0xE0, 0]).unwrap();
        fs::write(raiz.join("img/falsa.png"), "no soy una imagen").unwrap();
        fs::write(raiz.join("doc.pdf"), b"%PDF-1.7\n...").unwrap();
        fs::write(raiz.join("falso.pdf"), "texto").unwrap();
        fs::write(raiz.join("llave.pem"), PNG).unwrap();
        fs::write(base.join("fuera/secreto.png"), PNG).unwrap();
        symlink(base.join("fuera"), raiz.join("enlace")).unwrap();
        let ws = Workspace {
            id: "ws".into(),
            nombre: "raiz".into(),
            raiz,
        };
        (tmp, ws)
    }

    #[test]
    fn devuelve_bytes_y_mime_de_cada_formato() {
        let (_t, ws) = escenario();
        let png = leer_imagen(&ws, "img/foto.png").unwrap();
        assert_eq!(png.mime, "image/png");
        assert_eq!(png.bytes, PNG);
        let jpg = leer_imagen(&ws, "img/Foto Año.JPG").unwrap();
        assert_eq!(jpg.mime, "image/jpeg");
        assert_eq!(mime_de_imagen("a.gif").unwrap(), "image/gif");
        assert_eq!(mime_de_imagen("a.WEBP").unwrap(), "image/webp");
    }

    #[test]
    fn rechaza_formatos_que_no_son_suyos() {
        let (_t, ws) = escenario();
        for ruta in ["a.svg", "a.txt", "sin-extension"] {
            assert_eq!(
                leer_imagen(&ws, ruta).unwrap_err().codigo(),
                "ruta_invalida",
                "{ruta}"
            );
        }
        assert_eq!(
            leer_imagen(&ws, "img/falsa.png").unwrap_err().codigo(),
            "ruta_invalida"
        );
    }

    #[test]
    fn respeta_el_limite_de_tamano() {
        let (_t, ws) = escenario();
        let err = leer_imagen_con_limite(&ws, "img/foto.png", 5).unwrap_err();
        assert_eq!(err.codigo(), "demasiado_grande");
        assert!(leer_imagen_con_limite(&ws, "img/foto.png", PNG.len() as u64).is_ok());
        assert_eq!(
            leer_pdf_con_limite(&ws.raiz, "doc.pdf", 3)
                .unwrap_err()
                .codigo(),
            "demasiado_grande"
        );
    }

    #[test]
    fn rechaza_rutas_fuera_del_workspace() {
        let (_t, ws) = escenario();
        for ruta in [
            "../fuera/secreto.png",
            "enlace/secreto.png",
            "/etc/passwd",
            "img/../../fuera/secreto.png",
        ] {
            let codigo = leer_imagen(&ws, ruta).unwrap_err().codigo();
            assert!(
                ["ruta_invalida", "fuera_del_workspace"].contains(&codigo),
                "{ruta}: {codigo}"
            );
        }
        assert_eq!(
            leer_imagen(&ws, "img/no-existe.png").unwrap_err().codigo(),
            "no_encontrado"
        );
    }

    #[test]
    fn los_protegidos_no_se_leen() {
        let (_t, ws) = escenario();
        let err = leer_imagen(&ws, "llave.pem").unwrap_err();
        // La extensión no es de imagen: igualmente nunca llega a leerse.
        assert_eq!(err.codigo(), "ruta_invalida");
        assert_eq!(
            leer_pdf(&ws, "llave.pem").unwrap_err().codigo(),
            "ruta_invalida"
        );
    }

    #[test]
    fn lee_pdf_y_valida_la_firma() {
        let (_t, ws) = escenario();
        let pdf = leer_pdf(&ws, "doc.pdf").unwrap();
        assert_eq!(pdf.mime, "application/pdf");
        assert!(pdf.bytes.starts_with(b"%PDF-"));
        assert_eq!(
            leer_pdf(&ws, "falso.pdf").unwrap_err().codigo(),
            "ruta_invalida"
        );
        assert_eq!(
            leer_pdf(&ws, "img/foto.png").unwrap_err().codigo(),
            "ruta_invalida"
        );
    }

    #[test]
    fn una_carpeta_no_es_un_archivo() {
        let (_t, ws) = escenario();
        fs::create_dir(ws.raiz.join("carpeta.png")).unwrap();
        assert_eq!(
            leer_imagen(&ws, "carpeta.png").unwrap_err().codigo(),
            "no_es_archivo"
        );
    }

    #[test]
    fn empaqueta_el_mime_antes_de_los_bytes() {
        let paquete = empaquetar(Binario {
            mime: "image/png",
            bytes: vec![9, 8, 7],
        });
        assert_eq!(paquete[0] as usize, "image/png".len());
        assert_eq!(&paquete[1..10], b"image/png");
        assert_eq!(&paquete[10..], &[9, 8, 7]);
    }
}
