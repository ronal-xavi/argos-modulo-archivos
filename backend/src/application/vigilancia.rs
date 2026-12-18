//! Lote C (Kiro): vigilar cambios en disco con `notify` y avisar a la interfaz.
//!
//! La interfaz indica qué carpetas del árbol están abiertas; se vigila cada una
//! sin recursión y los cambios se agrupan en una ventana corta antes de avisar,
//! para que guardar un archivo o `git checkout` no dispare decenas de eventos.

use crate::adapters::fs::rutas::resolver_existente;
use crate::domain::workspace::Workspace;
use crate::error::{ArgosError, Resultado};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

/// Nombre del evento que recibe la interfaz.
pub const EVENTO: &str = "carpeta-cambiada";

/// Una carpeta del workspace cambió: la interfaz debe volver a listarla.
#[derive(Debug, Clone, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct Cambio {
    pub workspace: String,
    /// Ruta relativa de la carpeta; vacía para la raíz.
    pub ruta: String,
}

type Vigiladas = HashMap<PathBuf, Cambio>;

pub struct Vigilancia {
    watcher: Mutex<RecommendedWatcher>,
    vigiladas: Arc<Mutex<Vigiladas>>,
}

fn bloquear<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl Vigilancia {
    /// `emitir` se llama desde un hilo propio con cada cambio ya agrupado.
    pub fn nueva(emitir: impl Fn(Cambio) + Send + 'static, ventana: Duration) -> Resultado<Self> {
        let vigiladas: Arc<Mutex<Vigiladas>> = Arc::default();
        let (envio, recepcion) = mpsc::channel::<Cambio>();

        let mapa = Arc::clone(&vigiladas);
        let watcher = notify::recommended_watcher(move |evento: notify::Result<Event>| {
            let Ok(evento) = evento else { return };
            if matches!(evento.kind, EventKind::Access(_)) {
                return;
            }
            let mapa = bloquear(&mapa);
            for ruta in &evento.paths {
                // Cambió algo dentro de una carpeta vigilada, o la propia carpeta.
                let candidatas = [ruta.parent(), Some(ruta.as_path())];
                for carpeta in candidatas.into_iter().flatten() {
                    if let Some(cambio) = mapa.get(carpeta) {
                        let _ = envio.send(cambio.clone());
                    }
                }
            }
        })
        .map_err(|_| ArgosError::Io("no se pudo iniciar la vigilancia".into()))?;

        std::thread::spawn(move || {
            while let Ok(primero) = recepcion.recv() {
                let mut pendientes = HashSet::from([primero]);
                loop {
                    match recepcion.recv_timeout(ventana) {
                        Ok(otro) => {
                            pendientes.insert(otro);
                        }
                        Err(RecvTimeoutError::Timeout) => break,
                        Err(RecvTimeoutError::Disconnected) => break,
                    }
                }
                for cambio in pendientes {
                    emitir(cambio);
                }
            }
        });

        Ok(Self {
            watcher: Mutex::new(watcher),
            vigiladas,
        })
    }

    /// Reemplaza el conjunto de carpetas vigiladas por `rutas` (relativas al
    /// workspace; `""` es la raíz). Las que no existen o quedan fuera se omiten.
    pub fn establecer(&self, ws: &Workspace, rutas: &[String]) {
        let mut deseadas: Vigiladas = HashMap::new();
        for ruta in rutas {
            if let Ok(abs) = resolver_existente(&ws.raiz, ruta)
                && abs.is_dir()
            {
                deseadas.insert(
                    abs,
                    Cambio {
                        workspace: ws.id.clone(),
                        ruta: ruta.clone(),
                    },
                );
            }
        }
        let mut watcher = bloquear(&self.watcher);
        let mut actuales = bloquear(&self.vigiladas);
        let sobran: Vec<PathBuf> = actuales
            .keys()
            .filter(|k| !deseadas.contains_key(*k))
            .cloned()
            .collect();
        for ruta in sobran {
            let _ = watcher.unwatch(&ruta);
            actuales.remove(&ruta);
        }
        for (abs, cambio) in deseadas {
            if !actuales.contains_key(&abs)
                && watcher.watch(&abs, RecursiveMode::NonRecursive).is_err()
            {
                continue;
            }
            actuales.insert(abs, cambio);
        }
    }

    #[cfg(test)]
    fn cantidad(&self) -> usize {
        bloquear(&self.vigiladas).len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::mpsc::Receiver;
    use tempfile::TempDir;

    const ESPERA: Duration = Duration::from_secs(10);

    fn preparar() -> (TempDir, Workspace, Vigilancia, Receiver<Cambio>) {
        let tmp = TempDir::new().unwrap();
        let raiz = tmp.path().canonicalize().unwrap().join("raiz");
        fs::create_dir_all(raiz.join("sub")).unwrap();
        let ws = Workspace {
            id: "ws".into(),
            nombre: "raiz".into(),
            raiz,
        };
        let (tx, rx) = mpsc::channel();
        let vigilancia = Vigilancia::nueva(
            move |c| {
                let _ = tx.send(c);
            },
            Duration::from_millis(100),
        )
        .unwrap();
        (tmp, ws, vigilancia, rx)
    }

    fn esperar(rx: &Receiver<Cambio>, ruta: &str) -> bool {
        let limite = std::time::Instant::now() + ESPERA;
        while let Some(resto) = limite.checked_duration_since(std::time::Instant::now()) {
            match rx.recv_timeout(resto) {
                Ok(c) if c.ruta == ruta => return true,
                Ok(_) => {}
                Err(_) => return false,
            }
        }
        false
    }

    #[test]
    fn avisa_cuando_aparece_un_archivo_en_una_carpeta_vigilada() {
        let (_t, ws, v, rx) = preparar();
        v.establecer(&ws, &["".into(), "sub".into()]);
        fs::write(ws.raiz.join("sub/nuevo.txt"), "x").unwrap();
        assert!(esperar(&rx, "sub"));
        fs::write(ws.raiz.join("raiz.txt"), "x").unwrap();
        assert!(esperar(&rx, ""));
    }

    #[test]
    fn deja_de_avisar_de_las_carpetas_que_se_quitan() {
        let (_t, ws, v, rx) = preparar();
        v.establecer(&ws, &["sub".into()]);
        assert_eq!(v.cantidad(), 1);
        v.establecer(&ws, &[]);
        assert_eq!(v.cantidad(), 0);
        fs::write(ws.raiz.join("sub/ignorado.txt"), "x").unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(800)).is_err());
    }

    #[test]
    fn omite_rutas_inexistentes_o_fuera_del_workspace() {
        let (_t, ws, v, _rx) = preparar();
        v.establecer(&ws, &["no-existe".into(), "../otra".into(), "sub".into()]);
        assert_eq!(v.cantidad(), 1);
    }

    #[test]
    fn agrupa_varios_cambios_en_un_solo_aviso() {
        let (_t, ws, v, rx) = preparar();
        v.establecer(&ws, &["sub".into()]);
        for i in 0..5 {
            fs::write(ws.raiz.join(format!("sub/{i}.txt")), "x").unwrap();
        }
        assert!(esperar(&rx, "sub"));
        // Tras el primer aviso agrupado no llegan cinco más seguidos.
        let mut extra = 0;
        while rx.recv_timeout(Duration::from_millis(500)).is_ok() {
            extra += 1;
        }
        assert!(extra < 4, "llegaron {extra} avisos extra");
    }
}
