//! Backend de Archivos. Core lo lanza al abrir el módulo y le habla por stdin y stdout.
//!
//! Los métodos se llaman igual que los antiguos comandos de Tauri y reciben los mismos
//! parámetros, así la interfaz conserva sus llamadas. Cada método comprueba que el
//! workspace pedido sea el activo y que el módulo tenga el permiso necesario.

// El código de `application`, `adapters` y `domain` se copió de Core: algunas funciones
// solo las usan las pruebas o Core.
#![allow(dead_code)]

mod adapters;
mod application;
mod domain;
mod error;

use application::archivos::{self, Contenido, Entrada};
use application::buscar::{self, Coincidencia};
use application::comparar;
use application::editar::{self, ErrorEdicion, GuardarArgs};
use application::marcas_git::{self, MarcaGit};
use application::operaciones;
use application::vigilancia::{EVENTO, Vigilancia};
use application::visores;
use argos_sidecar::{Contexto, Error, Modulo};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use domain::workspace::Workspace;
use error::ArgosError;
use serde::Deserialize;
use std::process::Command;
use std::sync::OnceLock;
use std::time::Duration;

const LEER: &str = "workspace.read";
const ESCRIBIR: &str = "workspace.write";
const PROCESOS: &str = "process.spawn";

fn convertir(error: ArgosError) -> Error {
    let codigo = match &error {
        ArgosError::Modulo { codigo, .. } => codigo.clone(),
        otro => otro.codigo().to_owned(),
    };
    Error::new(codigo, error.to_string())
}

fn de_edicion(error: ErrorEdicion) -> Error {
    match error {
        ErrorEdicion::Archivo(e) => convertir(e),
        ErrorEdicion::CambioExterno => Error::new("cambio_externo", error.to_string()),
        ErrorEdicion::Codificacion => Error::new("codificacion", error.to_string()),
    }
}

/// El workspace activo, si es el pedido y el módulo tiene `permiso` en él.
fn workspace(ctx: &Contexto, pedido: &str, permiso: &str) -> Result<Workspace, Error> {
    let ws = ctx.exigir_workspace()?;
    if ws.id != pedido {
        return Err(Error::new(
            "workspace_inactivo",
            "Archivos solo trabaja con el workspace activo",
        ));
    }
    ctx.exigir(LEER)?;
    if permiso != LEER {
        ctx.exigir(permiso).map_err(|_| {
            if permiso == ESCRIBIR {
                Error::new(
                    "permiso_denegado",
                    "Solo lectura. Concede la escritura en Configuración > Archivos.",
                )
            } else {
                Error::permiso(permiso)
            }
        })?;
    }
    // Core entrega la ruta canónica del workspace registrado.
    Ok(Workspace {
        id: ws.id.clone(),
        nombre: ws.nombre.clone(),
        raiz: ws.ruta.clone(),
    })
}

#[derive(Deserialize)]
struct Ruta {
    workspace: String,
    ruta: String,
}

#[derive(Deserialize)]
struct EnCarpeta {
    workspace: String,
    carpeta: String,
    nombre: String,
}

#[derive(Deserialize)]
struct Renombrar {
    workspace: String,
    ruta: String,
    nombre: String,
}

#[derive(Deserialize)]
struct Destino {
    workspace: String,
    ruta: String,
    carpeta: String,
}

#[derive(Deserialize)]
struct Buscar {
    workspace: String,
    consulta: String,
}

#[derive(Deserialize)]
struct Guardar {
    args: GuardarArgs,
}

#[derive(Deserialize)]
struct Vigilar {
    workspace: String,
    rutas: Vec<String>,
}

#[derive(Deserialize)]
struct Solo {
    workspace: String,
}

#[derive(Deserialize)]
struct AbrirCon {
    workspace: String,
    ruta: String,
    aplicacion: String,
}

fn listar_carpeta(ctx: &Contexto, p: Ruta) -> Result<Vec<Entrada>, Error> {
    let ws = workspace(ctx, &p.workspace, LEER)?;
    archivos::listar_carpeta(&ws, &p.ruta).map_err(convertir)
}

fn leer_archivo(ctx: &Contexto, p: Ruta) -> Result<Contenido, Error> {
    let ws = workspace(ctx, &p.workspace, LEER)?;
    archivos::leer_archivo(&ws, &p.ruta).map_err(convertir)
}

fn leer_certificado_local(ctx: &Contexto, p: Ruta) -> Result<String, Error> {
    let ws = workspace(ctx, &p.workspace, LEER)?;
    archivos::leer_certificado_local(&ws, &p.ruta).map_err(convertir)
}

fn leer_archivo_comparable(ctx: &Contexto, p: Ruta) -> Result<Contenido, Error> {
    let ws = workspace(ctx, &p.workspace, LEER)?;
    comparar::leer_comparable(&ws, &p.ruta).map_err(convertir)
}

fn buscar_archivos(ctx: &Contexto, p: Buscar) -> Result<Vec<Coincidencia>, Error> {
    let ws = workspace(ctx, &p.workspace, LEER)?;
    Ok(buscar::buscar(&ws, &p.consulta, 50))
}

/// Los bytes viajan en base64: el protocolo es JSON. La interfaz los convierte en `ArrayBuffer`.
fn leer_imagen(ctx: &Contexto, p: Ruta) -> Result<String, Error> {
    let ws = workspace(ctx, &p.workspace, LEER)?;
    let binario = visores::leer_imagen(&ws, &p.ruta).map_err(convertir)?;
    Ok(STANDARD.encode(visores::empaquetar(binario)))
}

fn leer_pdf(ctx: &Contexto, p: Ruta) -> Result<String, Error> {
    let ws = workspace(ctx, &p.workspace, LEER)?;
    let binario = visores::leer_pdf(&ws, &p.ruta).map_err(convertir)?;
    Ok(STANDARD.encode(binario.bytes))
}

fn guardar_archivo(ctx: &Contexto, p: Guardar) -> Result<Contenido, Error> {
    let ws = workspace(ctx, &p.args.workspace, ESCRIBIR)?;
    editar::guardar_archivo(&ws, &p.args).map_err(de_edicion)
}

fn crear_archivo(ctx: &Contexto, p: EnCarpeta) -> Result<String, Error> {
    let ws = workspace(ctx, &p.workspace, ESCRIBIR)?;
    operaciones::crear_archivo(&ws, &p.carpeta, &p.nombre).map_err(convertir)
}

fn crear_carpeta(ctx: &Contexto, p: EnCarpeta) -> Result<String, Error> {
    let ws = workspace(ctx, &p.workspace, ESCRIBIR)?;
    operaciones::crear_carpeta(&ws, &p.carpeta, &p.nombre).map_err(convertir)
}

fn renombrar(ctx: &Contexto, p: Renombrar) -> Result<String, Error> {
    let ws = workspace(ctx, &p.workspace, ESCRIBIR)?;
    operaciones::renombrar(&ws, &p.ruta, &p.nombre).map_err(convertir)
}

fn mover(ctx: &Contexto, p: Destino) -> Result<String, Error> {
    let ws = workspace(ctx, &p.workspace, ESCRIBIR)?;
    operaciones::mover(&ws, &p.ruta, &p.carpeta).map_err(convertir)
}

fn copiar(ctx: &Contexto, p: Destino) -> Result<String, Error> {
    let ws = workspace(ctx, &p.workspace, ESCRIBIR)?;
    operaciones::copiar(&ws, &p.ruta, &p.carpeta).map_err(convertir)
}

fn mover_a_papelera(ctx: &Contexto, p: Ruta) -> Result<(), Error> {
    let ws = workspace(ctx, &p.workspace, ESCRIBIR)?;
    operaciones::mover_a_papelera(&ws, &p.ruta).map_err(convertir)
}

/// `open -a <app> <ruta>`: abre el archivo con VS Code, IntelliJ o Terminal.
fn abrir(programa: &str, ruta: &std::path::Path) -> Result<(), Error> {
    let estado = Command::new("/usr/bin/open")
        .arg("-a")
        .arg(programa)
        .arg(ruta)
        .status()
        .map_err(|_| Error::new("io", format!("No se pudo abrir con {programa}")))?;
    if !estado.success() {
        return Err(Error::new("io", format!("No se pudo abrir con {programa}")));
    }
    Ok(())
}

fn abrir_con(ctx: &Contexto, p: AbrirCon) -> Result<(), Error> {
    let ws = workspace(ctx, &p.workspace, PROCESOS)?;
    let programa = operaciones::aplicacion(&p.aplicacion).map_err(convertir)?;
    let ruta = operaciones::ruta_para_abrir(&ws, &p.ruta).map_err(convertir)?;
    abrir(programa, &ruta)
}

fn abrir_terminal(ctx: &Contexto, p: Ruta) -> Result<(), Error> {
    let ws = workspace(ctx, &p.workspace, PROCESOS)?;
    let carpeta = operaciones::carpeta_para_terminal(&ws, &p.ruta).map_err(convertir)?;
    abrir("Terminal", &carpeta)
}

fn git_marcas(ctx: &Contexto, p: Solo) -> Result<Vec<MarcaGit>, Error> {
    let ws = workspace(ctx, &p.workspace, LEER)?;
    Ok(marcas_git::marcas(&ws))
}

static VIGILANCIA: OnceLock<Vigilancia> = OnceLock::new();

/// Vigila exactamente las carpetas abiertas en el árbol. El primer uso crea el vigilante,
/// que emite `carpeta-cambiada` por el canal del módulo.
fn vigilar_carpetas(ctx: &Contexto, p: Vigilar) -> Result<(), Error> {
    let ws = workspace(ctx, &p.workspace, LEER)?;
    if VIGILANCIA.get().is_none() {
        let emisor = ctx.emisor();
        let nueva = Vigilancia::nueva(
            move |cambio| emisor.emitir(EVENTO, cambio),
            Duration::from_millis(150),
        )
        .map_err(convertir)?;
        // Si dos llamadas llegan a la vez, la segunda descarta su vigilante.
        let _ = VIGILANCIA.set(nueva);
    }
    if let Some(v) = VIGILANCIA.get() {
        v.establecer(&ws, &p.rutas);
    }
    Ok(())
}

fn main() -> std::io::Result<()> {
    Modulo::new()
        .metodo("listar_carpeta", listar_carpeta)
        .metodo("leer_archivo", leer_archivo)
        .metodo("leer_certificado_local", leer_certificado_local)
        .metodo("leer_archivo_comparable", leer_archivo_comparable)
        .metodo("buscar_archivos", buscar_archivos)
        .metodo("leer_imagen", leer_imagen)
        .metodo("leer_pdf", leer_pdf)
        .metodo("guardar_archivo", guardar_archivo)
        .metodo("crear_archivo", crear_archivo)
        .metodo("crear_carpeta", crear_carpeta)
        .metodo("renombrar", renombrar)
        .metodo("mover", mover)
        .metodo("copiar", copiar)
        .metodo("mover_a_papelera", mover_a_papelera)
        .metodo("abrir_con", abrir_con)
        .metodo("abrir_terminal", abrir_terminal)
        .metodo("git_marcas", git_marcas)
        .metodo("vigilar_carpetas", vigilar_carpetas)
        .servir()
}
