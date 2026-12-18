use super::archivos::{self, Contenido};
use crate::adapters::fs::rutas::{canonicalizar_raiz, exigir_legible};
use crate::domain::workspace::Workspace;
use crate::error::{ArgosError, Resultado};
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Serialize)]
pub struct ArchivoExterno {
    nombre: String,
    texto: String,
}

pub fn leer_externo(elegido: &Path) -> Resultado<ArchivoExterno> {
    exigir_legible(elegido)?;
    let padre = elegido
        .parent()
        .ok_or_else(|| ArgosError::RutaInvalida("falta la carpeta del archivo".into()))?;
    let nombre = elegido
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| ArgosError::RutaInvalida("nombre de archivo no compatible".into()))?;
    // El selector concede acceso solo al archivo elegido. Su carpeta sirve de
    // límite para resolver enlaces en esta lectura y no se registra.
    let contexto = Workspace {
        id: String::new(),
        nombre: String::new(),
        raiz: canonicalizar_raiz(padre)?,
    };
    Ok(ArchivoExterno {
        nombre: nombre.into(),
        texto: leer_comparable(&contexto, nombre)?.texto,
    })
}

pub fn leer_comparable(ws: &Workspace, relativa: &str) -> Resultado<Contenido> {
    let ruta = archivos::resolver_texto(ws, relativa)?;
    for nombre in [Path::new(relativa), ruta.as_path()] {
        if nombre
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| {
                matches!(
                    ext.to_ascii_lowercase().as_str(),
                    "pdf"
                        | "png"
                        | "jpg"
                        | "jpeg"
                        | "gif"
                        | "webp"
                        | "svg"
                        | "bmp"
                        | "tif"
                        | "tiff"
                        | "ico"
                        | "heic"
                        | "heif"
                        | "avif"
                )
            })
        {
            return Err(ArgosError::NoEsTexto);
        }
    }
    let (bytes, meta) = archivos::leer_bytes(&ruta)?;
    if bytes.starts_with(b"%PDF-") || bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Err(ArgosError::NoEsTexto);
    }
    let (texto, codificacion) = archivos::decodificar(&bytes);
    Ok(archivos::contenido(texto, codificacion, &bytes, &meta))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink};
    use tempfile::TempDir;

    #[test]
    fn conserva_codificacion_y_rechaza_protegidos_formatos_y_exceso() {
        let tmp = TempDir::new().unwrap();
        let raiz = tmp.path();
        fs::write(raiz.join("dato.txt"), b"caf\xe9\r\n").unwrap();
        let externo = leer_externo(&raiz.join("dato.txt")).unwrap();
        assert_eq!(externo.nombre, "dato.txt");
        assert_eq!(externo.texto, "café\r\n");

        for (nombre, datos, codigo) in [
            ("llave.pem", "sensible", "protegido"),
            ("dibujo.SVG", "<svg/>", "no_es_texto"),
            ("documento.txt", "%PDF-1.7", "no_es_texto"),
        ] {
            let ruta = raiz.join(nombre);
            fs::write(&ruta, datos).unwrap();
            assert_eq!(leer_externo(&ruta).unwrap_err().codigo(), codigo);
        }
        let alias = raiz.join("alias.txt");
        symlink("llave.pem", &alias).unwrap();
        assert_eq!(leer_externo(&alias).unwrap_err().codigo(), "protegido");

        let grande = raiz.join("grande.txt");
        fs::File::create(&grande)
            .unwrap()
            .set_len(archivos::LIMITE_TEXTO + 1)
            .unwrap();
        assert_eq!(
            leer_externo(&grande).unwrap_err().codigo(),
            "demasiado_grande"
        );
    }

    #[test]
    fn rechaza_un_enlace_fuera_de_la_carpeta_elegida() {
        let tmp = TempDir::new().unwrap();
        let carpeta = tmp.path().join("seleccion");
        fs::create_dir(&carpeta).unwrap();
        fs::write(tmp.path().join("fuera.txt"), "fuera").unwrap();
        let ruta = carpeta.join("alias.txt");
        symlink("../fuera.txt", &ruta).unwrap();
        assert_eq!(
            leer_externo(&ruta).unwrap_err().codigo(),
            "fuera_del_workspace"
        );
    }
}
