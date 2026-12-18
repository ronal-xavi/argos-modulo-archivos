//! Marcas de Git del árbol de Archivos (ronda 3, frente G).
//!
//! Reúne el `git status` de los repos que hay dentro de un workspace y lo
//! traduce a una marca por archivo: `A` (nuevo o sin seguimiento) o `M`
//! (modificado, renombrado o con cambios en staging). Los borrados no llevan
//! marca porque ya no están en el árbol.

use crate::adapters::git::Git;
use crate::adapters::git::cambios::{self, Archivo};
use crate::application::repos::buscar_repos;
use crate::domain::workspace::Workspace;
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::Path;
use std::thread;
use std::time::Duration;

/// Tiempo máximo por repo. Si un repo tarda más, se omite y los demás siguen.
const TIEMPO_POR_REPO: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MarcaGit {
    /// Relativa a la raíz del workspace, unida con `/`.
    pub ruta: String,
    pub marca: char,
}

/// Cuántos `git status` corren a la vez (un workspace puede tener cientos de repos).
const EN_PARALELO: usize = 8;

/// Marcas de todos los repos del workspace (la raíz misma puede ser un repo).
pub fn marcas(ws: &Workspace) -> Vec<MarcaGit> {
    let repos = buscar_repos(&ws.raiz);
    let mut todas: Vec<MarcaGit> = Vec::new();
    for tanda in repos.chunks(EN_PARALELO) {
        thread::scope(|s| {
            let hilos: Vec<_> = tanda
                .iter()
                .map(|repo| s.spawn(|| marcas_de_repo(&ws.raiz, repo)))
                .collect();
            for hilo in hilos {
                todas.extend(hilo.join().unwrap_or_default());
            }
        });
    }
    todas.sort_by(|a, b| a.ruta.cmp(&b.ruta));
    todas
}

/// Un repo que falla (o agota su tiempo) no aporta marcas.
fn marcas_de_repo(raiz: &Path, repo: &Path) -> Vec<MarcaGit> {
    let Ok(relativa) = repo.strip_prefix(raiz) else {
        return Vec::new();
    };
    let prefijo: String = relativa
        .components()
        .map(|c| format!("{}/", c.as_os_str().to_string_lossy()))
        .collect();
    let git = Git::nuevo(repo).con_tiempo(TIEMPO_POR_REPO);
    let Ok(estado) = cambios::estado(&git) else {
        return Vec::new();
    };
    traducir(&estado.archivos)
        .into_iter()
        // Las carpetas (repos anidados sin seguimiento y submódulos) no llevan
        // marca: sus archivos los aporta su propio repo.
        .filter(|(ruta, _)| !ruta.ends_with('/') && !repo.join(ruta).is_dir())
        .map(|(ruta, marca)| MarcaGit {
            ruta: format!("{prefijo}{ruta}"),
            marca,
        })
        .collect()
}

/// Un archivo puede aparecer varias veces (staging y árbol de trabajo).
/// Nuevo gana a todo; borrado sin ser nuevo no lleva marca; lo demás es `M`.
fn traducir(archivos: &[Archivo]) -> Vec<(String, char)> {
    let mut estados: BTreeMap<&str, (bool, bool)> = BTreeMap::new();
    for a in archivos {
        let (nuevo, borrado) = estados.entry(a.ruta.as_str()).or_default();
        match a.estado {
            '?' | 'A' => *nuevo = true,
            'D' => *borrado = true,
            _ => {}
        }
    }
    estados
        .into_iter()
        .filter_map(|(ruta, (nuevo, borrado))| match (nuevo, borrado) {
            (true, _) => Some((ruta.to_string(), 'A')),
            (false, true) => None,
            (false, false) => Some((ruta.to_string(), 'M')),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::adapters::git::pruebas::repo_temporal;
    use std::fs;
    use tempfile::TempDir;

    fn workspace(raiz: &Path) -> Workspace {
        Workspace {
            id: "ws".into(),
            nombre: "ws".into(),
            raiz: raiz.to_path_buf(),
        }
    }

    fn marca(lista: &[MarcaGit], ruta: &str) -> Option<char> {
        lista.iter().find(|m| m.ruta == ruta).map(|m| m.marca)
    }

    #[test]
    fn marca_modificados_y_nuevos_y_omite_borrados() {
        let (_tmp, git) = repo_temporal();
        let raiz = git.carpeta();
        fs::create_dir(raiz.join("src")).unwrap();
        fs::write(raiz.join("src/borrar.txt"), "uno").unwrap();
        fs::write(raiz.join("src/staging.txt"), "uno").unwrap();
        git.ejecutar(&["add", "."]).unwrap();
        git.ejecutar(&["commit", "-q", "-m", "test: preparar"])
            .unwrap();

        fs::write(raiz.join("README.md"), "cambiado\n").unwrap();
        fs::write(raiz.join("src/staging.txt"), "dos").unwrap();
        git.ejecutar(&["add", "src/staging.txt"]).unwrap();
        fs::remove_file(raiz.join("src/borrar.txt")).unwrap();
        fs::write(raiz.join("src/nuevo.txt"), "nuevo").unwrap();
        fs::write(raiz.join("agregado.txt"), "nuevo").unwrap();
        git.ejecutar(&["add", "agregado.txt"]).unwrap();
        fs::write(raiz.join("agregado.txt"), "otra vez").unwrap();

        let lista = marcas(&workspace(raiz));
        assert_eq!(marca(&lista, "README.md"), Some('M'));
        assert_eq!(marca(&lista, "src/staging.txt"), Some('M'));
        assert_eq!(marca(&lista, "src/nuevo.txt"), Some('A'));
        assert_eq!(marca(&lista, "agregado.txt"), Some('A'));
        assert_eq!(marca(&lista, "src/borrar.txt"), None);
        assert_eq!(lista.len(), 4);
    }

    #[test]
    fn un_renombrado_es_modificado() {
        let (_tmp, git) = repo_temporal();
        git.ejecutar(&["mv", "README.md", "LEEME.md"]).unwrap();
        let lista = marcas(&workspace(git.carpeta()));
        assert_eq!(
            lista,
            vec![MarcaGit {
                ruta: "LEEME.md".into(),
                marca: 'M'
            }]
        );
    }

    #[test]
    fn incluye_repos_anidados_con_rutas_relativas_al_workspace() {
        let tmp = TempDir::new().unwrap();
        let raiz = tmp.path().canonicalize().unwrap();
        let (repo, _git) = repo_temporal();
        let destino = raiz.join("proyectos/uno");
        fs::create_dir_all(raiz.join("proyectos")).unwrap();
        fs::rename(repo.path(), &destino).unwrap();
        fs::write(destino.join("README.md"), "cambiado\n").unwrap();
        fs::write(destino.join("nuevo.md"), "nuevo\n").unwrap();
        fs::write(raiz.join("suelto.txt"), "fuera de un repo").unwrap();

        let lista = marcas(&workspace(&raiz));
        assert_eq!(marca(&lista, "proyectos/uno/README.md"), Some('M'));
        assert_eq!(marca(&lista, "proyectos/uno/nuevo.md"), Some('A'));
        assert_eq!(marca(&lista, "suelto.txt"), None);
    }

    #[test]
    fn la_raiz_repo_no_marca_la_carpeta_de_un_repo_anidado() {
        let (_tmp, git) = repo_temporal();
        let anidado = git.carpeta().join("anidado");
        fs::create_dir(&anidado).unwrap();
        let interno = Git::nuevo(&anidado);
        interno.ejecutar(&["init", "-q", "-b", "main"]).unwrap();
        fs::write(anidado.join("dentro.txt"), "dato").unwrap();

        let lista = marcas(&workspace(git.carpeta()));
        assert_eq!(marca(&lista, "anidado"), None);
        assert_eq!(marca(&lista, "anidado/"), None);
        assert_eq!(marca(&lista, "anidado/dentro.txt"), Some('A'));
    }

    #[test]
    fn un_workspace_sin_repos_no_tiene_marcas() {
        let tmp = TempDir::new().unwrap();
        fs::create_dir(tmp.path().join("carpeta")).unwrap();
        fs::write(tmp.path().join("carpeta/a.txt"), "a").unwrap();
        let raiz = tmp.path().canonicalize().unwrap();
        assert!(marcas(&workspace(&raiz)).is_empty());
    }

    #[test]
    fn un_repo_roto_se_omite_y_los_demas_siguen() {
        let tmp = TempDir::new().unwrap();
        let raiz = tmp.path().canonicalize().unwrap();
        fs::create_dir_all(raiz.join("roto/.git")).unwrap();
        let (repo, _git) = repo_temporal();
        let destino = raiz.join("sano");
        fs::rename(repo.path(), &destino).unwrap();
        fs::write(destino.join("nuevo.txt"), "dato").unwrap();

        let lista = marcas(&workspace(&raiz));
        assert_eq!(
            lista,
            vec![MarcaGit {
                ruta: "sano/nuevo.txt".into(),
                marca: 'A'
            }]
        );
    }
}
