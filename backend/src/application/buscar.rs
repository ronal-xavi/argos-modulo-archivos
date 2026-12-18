//! Búsqueda de archivos por nombre para la paleta (`⌘P`). Respeta `.gitignore`
//! y salta las carpetas ocultas del árbol (`.git`, `node_modules`, `target`...).

use crate::application::archivos::OCULTAS;
use crate::domain::workspace::Workspace;
use serde::Serialize;

/// Tope de archivos recorridos, para que un workspace enorme no congele la paleta.
const MAX_RECORRIDOS: usize = 200_000;

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Coincidencia {
    pub ruta: String,
    pub nombre: String,
    /// Posiciones (en caracteres) de la ruta que coinciden, para resaltarlas.
    pub posiciones: Vec<usize>,
}

/// Devuelve hasta `limite` archivos cuya ruta contiene las letras de `consulta`
/// en orden (no hace falta que sean seguidas), los mejores primero.
pub fn buscar(ws: &Workspace, consulta: &str, limite: usize) -> Vec<Coincidencia> {
    let consulta: Vec<char> = consulta
        .to_lowercase()
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    let recorrido = ignore::WalkBuilder::new(&ws.raiz)
        .hidden(false)
        .git_ignore(true)
        .require_git(false)
        .filter_entry(|e| !OCULTAS.contains(&e.file_name().to_string_lossy().as_ref()))
        .build();

    let mut encontrados: Vec<(i64, Coincidencia)> = Vec::new();
    for entrada in recorrido.filter_map(Result::ok).take(MAX_RECORRIDOS) {
        if !entrada.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        let Ok(relativa) = entrada.path().strip_prefix(&ws.raiz) else {
            continue;
        };
        let ruta = relativa.to_string_lossy().replace('\\', "/");
        if let Some((puntaje, posiciones)) = puntuar(&ruta, &consulta) {
            let nombre = entrada.file_name().to_string_lossy().into_owned();
            encontrados.push((
                puntaje,
                Coincidencia {
                    ruta,
                    nombre,
                    posiciones,
                },
            ));
        }
    }
    encontrados.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.ruta.len().cmp(&b.1.ruta.len()))
    });
    encontrados
        .into_iter()
        .take(limite)
        .map(|(_, c)| c)
        .collect()
}

/// Puntaje de coincidencia aproximada. Premia letras seguidas, coincidencias
/// en el nombre del archivo y al inicio de una palabra.
fn puntuar(ruta: &str, consulta: &[char]) -> Option<(i64, Vec<usize>)> {
    let letras: Vec<char> = ruta.to_lowercase().chars().collect();
    let inicio_nombre = letras.iter().rposition(|c| *c == '/').map_or(0, |i| i + 1);
    let mut posiciones = Vec::with_capacity(consulta.len());
    let mut desde = 0;
    for buscada in consulta {
        let i = (desde..letras.len()).find(|&i| letras[i] == *buscada)?;
        posiciones.push(i);
        desde = i + 1;
    }
    let mut puntaje: i64 = 0;
    for (n, &i) in posiciones.iter().enumerate() {
        if i >= inicio_nombre {
            puntaje += 10;
        }
        if n > 0 && posiciones[n - 1] + 1 == i {
            puntaje += 15;
        }
        if i == 0 || matches!(letras[i - 1], '/' | '-' | '_' | '.' | ' ') {
            puntaje += 8;
        }
    }
    Some((puntaje, posiciones))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    fn preparar() -> (TempDir, Workspace) {
        let tmp = TempDir::new().unwrap();
        let raiz = tmp.path().canonicalize().unwrap();
        for rel in [
            "obsidian-recursos/PENDIENTES.md",
            "obsidian-recursos/06-TAREAS/DAILY.md",
            "proyecto/src/pendientes_service.ts",
            "node_modules/pendientes/index.js",
            "proyecto/dist/pendientes.js",
            ".claude/settings.json",
        ] {
            let ruta = raiz.join(rel);
            fs::create_dir_all(ruta.parent().unwrap()).unwrap();
            fs::write(ruta, "x").unwrap();
        }
        fs::write(raiz.join(".gitignore"), "dist/\n").unwrap();
        let ws = Workspace {
            id: "t".into(),
            nombre: "t".into(),
            raiz,
        };
        (tmp, ws)
    }

    #[test]
    fn encuentra_por_letras_en_orden_y_prioriza_el_nombre() {
        let (_tmp, ws) = preparar();
        let r = buscar(&ws, "pendientes", 10);
        let rutas: Vec<_> = r.iter().map(|c| c.ruta.as_str()).collect();
        assert_eq!(rutas[0], "obsidian-recursos/PENDIENTES.md");
        assert!(rutas.contains(&"proyecto/src/pendientes_service.ts"));
        assert_eq!(r[0].posiciones.len(), "pendientes".len());
    }

    #[test]
    fn respeta_gitignore_y_ocultas_pero_muestra_carpetas_con_punto() {
        let (_tmp, ws) = preparar();
        let rutas: Vec<_> = buscar(&ws, "", 100).into_iter().map(|c| c.ruta).collect();
        assert!(!rutas.iter().any(|r| r.starts_with("node_modules")));
        assert!(!rutas.iter().any(|r| r.contains("/dist/")));
        assert!(rutas.contains(&".claude/settings.json".to_string()));
    }

    #[test]
    fn coincidencia_aproximada() {
        let (_tmp, ws) = preparar();
        let r = buscar(&ws, "dly", 10);
        assert_eq!(r[0].ruta, "obsidian-recursos/06-TAREAS/DAILY.md");
        assert!(buscar(&ws, "zzz", 10).is_empty());
    }
}
