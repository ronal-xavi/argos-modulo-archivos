import type { EditorState, Text } from '@codemirror/state';
import { cargarEditor, motorEditor } from './editor/cargar-editor';
import { argumentosDeGuardado, ContenidoEditable } from './editor/guardar';
import {
  Injectable,
  computed,
  effect,
  inject,
  PendingTasks,
  signal,
  untracked,
} from '@angular/core';
import { IpcService } from '../../core/ipc/ipc.service';
import { Entrada, ErrorArgos } from '../../core/ipc/tipos';
import { PreferenciasService } from '../../core/preferencias/preferencias.service';
import { WorkspacesService } from '../../core/workspaces/workspaces.service';
import { AvisosService } from '../../shell/avisos.service';

import { Direccion, EstadoGrupos, GruposStore } from './grupos/grupos.store';
import { SesionEditor } from './grupos/sesion-editor';
import { editarJson } from './json/documento-json';

export interface Fila {
  entrada: Entrada;
  nivel: number;
  abierta: boolean;
  cargando: boolean;
}

export interface Pestana {
  ruta: string;
  nombre: string;
  /** Vista previa: la reemplaza el siguiente archivo que se abra con un clic. */
  previa: boolean;
  /** Fijada: va al inicio y no se cierra con «Cerrar todas». */
  fijada: boolean;
  /** Pestaña de carpeta: muestra su contenido (cuadrícula o columnas), no se lee. */
  carpeta?: boolean;
}

/** Cómo se muestra un archivo. Imágenes y PDF tienen visor propio (lote C) y no se leen como texto. */
export type TipoVista = 'texto' | 'imagen' | 'pdf';

export function tipoVista(ruta: string): TipoVista {
  const ext = ruta.toLowerCase().split('.').pop() ?? '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) return 'imagen';
  if (ext === 'pdf') return 'pdf';
  return 'texto';
}

export function esCertificadoLocal(ruta: string): boolean {
  return /\.(pem|key|crt)$/i.test(ruta);
}

export type EstadoContenido =
  | { estado: 'cargando' }
  | {
      estado: 'listo';
      contenido: ContenidoEditable;
      editor: EditorState;
      guardado: Text;
      guardando: boolean;
      errorGuardado?: string;
    }
  | { estado: 'error'; error: ErrorArgos };

interface SesionEdicion {
  pestanas: Pestana[];
  activa: string | null;
  grupos: EstadoGrupos;
  contenidos: Record<string, EstadoContenido>;
}

/** Modo de los archivos que tienen vista: Vista (o Árbol, o Imagen), Código o Dividido. */
export type ModoVista = 'vista' | 'codigo' | 'dividido';

/** Tipos de archivo con más de un modo; el modo elegido se recuerda por tipo (CA-07). */
export type TipoConModos = 'md' | 'json' | 'svg' | 'drawio';

/**
 * Nombre de cada modo según el tipo (`MODE_LBL` de la maqueta), en el orden Vista, Código,
 * Dividido. draw.io no tiene Dividido: el editor de diagramas ya ocupa todo el panel.
 */
export const ETIQUETAS_MODO: Record<TipoConModos, readonly string[]> = {
  md: ['Vista', 'Código', 'Dividido'],
  json: ['Árbol', 'Código', 'Dividido'],
  svg: ['Imagen', 'Código', 'Dividido'],
  drawio: ['Diagrama', 'Código'],
};

export const MODOS: readonly ModoVista[] = ['vista', 'codigo', 'dividido'];

export function tipoConModos(ruta: string): TipoConModos | null {
  const ext = ruta.toLowerCase().split('.').pop() ?? '';
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (ext === 'json') return 'json';
  if (ext === 'svg') return 'svg';
  if (ext === 'drawio') return 'drawio';
  return null;
}

/** Acción que la cabecera del visor le pide al árbol (ver `ArchivosStore.pedidoArbol`). */
export interface PedidoArbol {
  accion: 'renombrar' | 'papelera' | 'nuevo-archivo' | 'nueva-carpeta';
  ruta: string;
}

/** Estado del módulo Archivos para el workspace activo. */
@Injectable({ providedIn: 'root' })
export class ArchivosStore {
  private readonly ipc = inject(IpcService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly prefs = inject(PreferenciasService);
  private readonly avisos = inject(AvisosService);
  readonly grupos = inject(GruposStore);

  private readonly hijos = signal<Record<string, Entrada[]>>({});
  private readonly expandidas = signal<ReadonlySet<string>>(new Set());
  private readonly cargando = signal<ReadonlySet<string>>(new Set());
  readonly erroresCarpeta = signal<Record<string, string>>({});

  readonly seleccion = signal<string | null>(null);
  readonly pestanas = signal<Pestana[]>([]);
  readonly activa = signal<string | null>(null);
  /** Archivos vistos, el más reciente primero (`⌘E`). Sin carpetas. */
  readonly recientes = signal<string[]>([]);
  /** Pestañas cerradas, la última al final, para reabrirlas con `⌘⇧T`. */
  private cerradas: { ruta: string; grupo: number; carpeta: boolean }[] = [];
  /** Carpeta de la pestaña activa del grupo con el foco, o `null` si es un archivo. */
  readonly carpetaVista = computed(() => this.carpetaDeGrupo(this.grupos.vista().actual));
  private readonly contenidos = signal<Record<string, EstadoContenido>>({});
  private readonly borradoresPorWorkspace = new Map<string, SesionEdicion>();
  private workspaceMostrado: string | null = null;

  readonly workspaceId = computed(() => this.workspaces.actual()?.id ?? null);
  readonly raizCargada = computed(() => '' in this.hijos());

  /** Filas visibles del árbol: se recorren solo las carpetas abiertas. */
  readonly filas = computed<Fila[]>(() => {
    const hijos = this.hijos();
    const abiertas = this.expandidas();
    const cargando = this.cargando();
    const verOcultos = this.prefs.valores().verOcultos;
    const filas: Fila[] = [];
    const recorrer = (ruta: string, nivel: number) => {
      for (const entrada of hijos[ruta] ?? []) {
        if (entrada.oculto && !verOcultos) continue;
        const abierta = entrada.tipo === 'carpeta' && abiertas.has(entrada.ruta);
        filas.push({ entrada, nivel, abierta, cargando: cargando.has(entrada.ruta) });
        if (abierta) recorrer(entrada.ruta, nivel + 1);
      }
    };
    recorrer('', 0);
    return filas;
  });

  readonly conteo = computed(() => {
    let carpetas = 0;
    let archivos = 0;
    for (const lista of Object.values(this.hijos())) {
      for (const e of lista) {
        if (e.tipo === 'carpeta') carpetas++;
        else archivos++;
      }
    }
    return { carpetas, archivos };
  });

  readonly contenidoActivo = computed<EstadoContenido | null>(() => {
    const ruta = this.activa();
    return ruta ? (this.estadoDe(ruta) ?? null) : null;
  });

  private readonly pendientesCierre = signal<string[]>([]);
  readonly confirmacionCierre = computed(() => this.pendientesCierre()[0] ?? null);

  readonly sucias = computed(() => {
    const sucias = new Set<string>();
    for (const [ruta, archivo] of Object.entries(this.contenidos())) {
      if (archivo.estado === 'listo' && !archivo.editor.doc.eq(archivo.guardado)) sucias.add(ruta);
    }
    return sucias;
  });

  private readonly tareas = inject(PendingTasks);

  constructor() {
    effect(() => {
      const id = this.workspaceId();
      untracked(() => this.reiniciar(id));
    });
    // Al alternar «Ocultos» (árbol, Configuración o paleta) las carpetas ocultas
    // que se abrieron sin verse aparecen cerradas.
    let ocultosAntes: boolean | undefined;
    effect(() => {
      const ver = this.prefs.valores().verOcultos;
      if (ocultosAntes !== undefined && ver !== ocultosAntes)
        untracked(() => this.contraerOcultas());
      ocultosAntes = ver;
    });
    let anteriores = this.prefs.valores();
    effect(() => {
      const preferencias = this.prefs.valores();
      const actualizar = (contenidos: Record<string, EstadoContenido>) => {
        let resultado = contenidos;
        for (const [ruta, archivo] of Object.entries(contenidos)) {
          if (archivo.estado !== 'listo') continue;
          const editor = motorEditor().actualizarPreferenciasEditor(
            archivo.editor,
            anteriores,
            preferencias,
          );
          if (editor !== archivo.editor) {
            if (resultado === contenidos) resultado = { ...contenidos };
            resultado[ruta] = { ...archivo, editor };
          }
        }
        return resultado;
      };
      untracked(() => {
        this.contenidos.update(actualizar);
        for (const sesion of this.borradoresPorWorkspace.values()) {
          sesion.contenidos = actualizar(sesion.contenidos);
        }
      });
      anteriores = preferencias;
    });
  }

  /**
   * Modo elegido para cada tipo, como `st.modes` de la maqueta: Markdown toma
   * el de la preferencia, JSON empieza en Código y SVG en la imagen. Cambiar el
   * modo de un JSON cambia el de todos los JSON.
   */
  private readonly modosElegidos = signal<Partial<Record<TipoConModos, ModoVista>>>({});

  /** Con `tamano` de 1 MB o más, un SVG sin modo elegido empieza en Código. */
  modoDe(tipo: TipoConModos, tamano = 0): ModoVista {
    const elegido = this.modosElegidos()[tipo];
    if (elegido) return elegido;
    if (tipo === 'md') return this.prefs.valores().modoMarkdown;
    return tipo === 'json' || tamano >= 1024 * 1024 ? 'codigo' : 'vista';
  }

  elegirModo(tipo: TipoConModos, modo: ModoVista): void {
    this.modosElegidos.update((modos) => ({ ...modos, [tipo]: modo }));
  }

  /** Posición a la que el visor de `ruta` debe llevar el cursor (por ejemplo, un error de JSON). */
  readonly salto = signal<{ ruta: string; posicion: number } | null>(null);

  saltar(ruta: string, posicion: number): void {
    this.salto.set({ ruta, posicion });
  }

  /** Entrada del árbol ya listada, con su tamaño y su fecha, o `undefined`. */
  entradaDe(ruta: string): Entrada | undefined {
    const padre = ruta.includes('/') ? ruta.slice(0, ruta.lastIndexOf('/')) : '';
    return this.hijos()[padre]?.find((e) => e.ruta === ruta);
  }

  /** Contenido de una carpeta ya listada (con ocultos), o `undefined` si falta leerla. */
  hijosDe(ruta: string): Entrada[] | undefined {
    const hijos = this.hijos();
    return Object.hasOwn(hijos, ruta) ? hijos[ruta] : undefined;
  }

  async cargarCarpeta(ruta: string): Promise<void> {
    const ws = this.workspaceId();
    if (!ws) return;
    this.cargando.update((s) => new Set(s).add(ruta));
    try {
      const lista = await this.ipc.listarCarpeta(ws, ruta);
      if (ws !== this.workspaceId()) return;
      this.hijos.update((h) => ({ ...h, [ruta]: lista }));
      this.erroresCarpeta.update((r) => sin(r, ruta));
      this.desaparecidas.delete(ruta);
    } catch (e) {
      if (ws === this.workspaceId()) {
        const error = ErrorArgos.desde(e);
        if (ruta && error.codigo === 'no_encontrado') this.olvidarCarpeta(ruta);
        this.erroresCarpeta.update((r) => ({ ...r, [ruta]: error.message }));
      }
    } finally {
      if (ws === this.workspaceId()) {
        this.cargando.update((s) => {
          const n = new Set(s);
          n.delete(ruta);
          return n;
        });
      }
    }
  }

  /**
   * Pide al árbol que renombre (en la misma fila) o mande a la Papelera (con
   * su confirmación) una ruta. Lo usa la cabecera del visor; el árbol lo
   * atiende y lo devuelve a `null`.
   */
  readonly pedidoArbol = signal<PedidoArbol | null>(null);

  /**
   * Muestra una carpeta en una pestaña de vista previa (un clic en el árbol),
   * como `paintBody` de la maqueta. La raíz del workspace no tiene pestaña.
   */
  verCarpeta(ruta: string): void {
    if (ruta) void this.abrirPestana(ruta, true, true);
  }

  /** Abre una carpeta en una pestaña: fija (doble clic) o de vista previa. */
  abrirCarpeta(ruta: string, previa: boolean): void {
    if (ruta) void this.abrirPestana(ruta, previa, true);
  }

  /** La ruta es una pestaña de carpeta. */
  esPestanaCarpeta(ruta: string): boolean {
    return !!this.pestanas().find((p) => p.ruta === ruta)?.carpeta;
  }

  /** Carpeta que muestra un grupo: la de su pestaña activa, si es de carpeta. */
  carpetaDeGrupo(grupo: number): string | null {
    const ruta = this.activaDe(grupo);
    return ruta && this.esPestanaCarpeta(ruta) ? ruta : null;
  }

  async alternar(ruta: string): Promise<void> {
    this.seleccion.set(ruta);
    if (this.expandidas().has(ruta)) {
      this.expandidas.update((s) => {
        const n = new Set(s);
        n.delete(ruta);
        return n;
      });
      return;
    }
    this.expandidas.update((s) => new Set(s).add(ruta));
    if (!(ruta in this.hijos())) await this.cargarCarpeta(ruta);
  }

  estaExpandida(ruta: string): boolean {
    return this.expandidas().has(ruta);
  }

  contraerTodo(): void {
    this.expandidas.set(new Set());
  }

  /**
   * Cierra las carpetas ocultas que quedaron abiertas y lo que tienen dentro.
   * Se abren sin verse al revelar un archivo que vive en ellas; al alternar
   * «Ocultos» deben aparecer cerradas, como en IntelliJ.
   */
  contraerOcultas(): void {
    const ocultas: string[] = [];
    for (const lista of Object.values(this.hijos()))
      for (const e of lista) if (e.oculto && e.tipo === 'carpeta') ocultas.push(e.ruta);
    if (!ocultas.length) return;
    const dentro = (ruta: string) => ocultas.some((o) => ruta === o || ruta.startsWith(`${o}/`));
    this.expandidas.update((abiertas) => new Set([...abiertas].filter((r) => !dentro(r))));
  }

  /**
   * Carpetas que ya no existen en disco (renombradas, movidas o borradas fuera de Argos).
   * Su error se guarda para no volver a pedirlas, pero no se avisa: no es un fallo de lectura.
   */
  readonly desaparecidas = new Set<string>();

  /** Olvida una carpeta que ya no existe y lo que tenía dentro, y relee su carpeta padre. */
  private olvidarCarpeta(ruta: string): void {
    this.desaparecidas.add(ruta);
    const dentro = (r: string) => r === ruta || r.startsWith(`${ruta}/`);
    if ([...this.expandidas()].some(dentro))
      this.expandidas.update((abiertas) => new Set([...abiertas].filter((r) => !dentro(r))));
    if (Object.keys(this.hijos()).some(dentro))
      this.hijos.update((h) => Object.fromEntries(Object.entries(h).filter(([r]) => !dentro(r))));
    const padre = ruta.includes('/') ? ruta.slice(0, ruta.lastIndexOf('/')) : '';
    if (!this.desaparecidas.has(padre)) void this.cargarCarpeta(padre);
  }

  /** Recarga la raíz y las carpetas abiertas. */
  async refrescar(): Promise<void> {
    const rutas = ['', ...this.expandidas()];
    await Promise.all(rutas.map((r) => this.cargarCarpeta(r)));
  }

  private aperturaEnVentana?: (workspace: string, ruta: string) => Promise<void> | undefined;

  resolverAperturaEnVentana(
    resolver: (workspace: string, ruta: string) => Promise<void> | undefined,
  ): void {
    this.aperturaEnVentana = resolver;
  }

  tieneCambiosPendientes(ruta?: string): boolean {
    return Object.entries(this.contenidos()).some(
      ([clave, estado]) =>
        (!ruta || clave === ruta) &&
        estado.estado === 'listo' &&
        (estado.guardando || !estado.editor.doc.eq(estado.guardado)),
    );
  }

  get puedeMoverModulo(): boolean {
    return !this.tieneCambiosPendientes() && !this.borradoresPorWorkspace.size;
  }

  guardarSesionVentana(): SesionEditor | null {
    const workspace = this.workspaceId();
    if (!workspace) return null;
    const { disposicion, actual, activas, orden } = this.grupos.vista();
    const ordenPorRuta = new Map(orden.map((ruta, indice) => [ruta, indice]));
    return {
      workspace,
      pestanas: this.pestanas()
        .map(({ ruta, previa, fijada, carpeta }) => ({
          ruta,
          previa,
          fijada,
          grupo: this.grupos.grupoDe(ruta),
          ...(carpeta ? { carpeta: true } : {}),
        }))
        .sort((a, b) => (ordenPorRuta.get(a.ruta) ?? 0) - (ordenPorRuta.get(b.ruta) ?? 0)),
      activa: this.activa(),
      actual,
      activas: Object.fromEntries(activas),
      disposicion,
    };
  }

  restaurarSesionVentana(sesion: SesionEditor): void {
    if (sesion.workspace !== this.workspaceId()) return;
    this.reiniciar(sesion.workspace);
    const pestanas: Pestana[] = sesion.pestanas.map(({ ruta, previa, fijada, carpeta }) => ({
      ruta,
      previa,
      fijada,
      nombre: ruta.split('/').at(-1) ?? ruta,
      ...(carpeta ? { carpeta: true } : {}),
    }));
    this.cancelarCierre();
    this.pestanas.set(pestanas);
    this.contenidos.set({});
    this.grupos.restaurar({
      disposicion: sesion.disposicion,
      actual: sesion.actual,
      rutas: new Map(sesion.pestanas.map((p) => [p.ruta, p.grupo])),
      activas: new Map(
        Object.entries(sesion.activas).map(([grupo, ruta]) => [Number(grupo), ruta]),
      ),
      orden: pestanas.map((p) => p.ruta),
    });
    const activa = this.activaDe(sesion.actual);
    this.activa.set(activa);
    this.seleccion.set(activa);
    this.leerActivas(sesion.disposicion);
  }

  private leerActivas(nodo: EstadoGrupos['disposicion']): void {
    if ('grupo' in nodo) {
      const ruta = this.activaDe(nodo.grupo);
      if (ruta && !this.esPestanaCarpeta(ruta) && tipoVista(ruta) === 'texto') void this.leer(ruta);
      return;
    }
    this.leerActivas(nodo.primero);
    this.leerActivas(nodo.segundo);
  }

  private aperturaDePaleta?: (ruta: string) => Promise<void>;

  /** La paleta abre su resultado como pestaña permanente. */
  interceptarAperturaDePaleta(interceptor: ((ruta: string) => Promise<void>) | undefined): void {
    this.aperturaDePaleta = interceptor;
  }

  /** Abre un archivo. Con `previa`, reemplaza la pestaña de vista previa. */
  async abrir(ruta: string, previa: boolean): Promise<void> {
    if (!previa && this.aperturaDePaleta) {
      const interceptar = this.aperturaDePaleta;
      this.aperturaDePaleta = undefined;
      return interceptar(ruta);
    }
    const workspace = this.workspaceId();
    const ventana = workspace ? this.aperturaEnVentana?.(workspace, ruta) : undefined;
    if (ventana) return ventana;
    return this.abrirPestana(ruta, previa);
  }

  abrirDesdeVentana(ruta: string): Promise<void> {
    return this.abrirPestana(ruta, false);
  }

  private async abrirPestana(ruta: string, previa: boolean, carpeta = false): Promise<void> {
    this.seleccion.set(ruta);
    const nombre = ruta.split('/').pop() ?? ruta;
    const grupo = this.grupos.vista().actual;
    const existente = this.pestanas().some((p) => p.ruta === ruta);
    const previaAnterior =
      previa && !existente ? this.pestanasDe(grupo).find((p) => p.previa) : undefined;
    this.pestanas.update((lista) => {
      const existente = lista.find((p) => p.ruta === ruta);
      if (existente) {
        return previa ? lista : lista.map((p) => (p.ruta === ruta ? { ...p, previa: false } : p));
      }
      const nueva: Pestana = carpeta
        ? { ruta, nombre, previa, fijada: false, carpeta: true }
        : { ruta, nombre, previa, fijada: false };
      const iPrevia = lista.findIndex((p) => p.ruta === previaAnterior?.ruta);
      if (iPrevia >= 0) return lista.map((p, i) => (i === iPrevia ? nueva : p));
      return [...lista, nueva];
    });
    // Primero se agrega la nueva: si la previa era la única del grupo, olvidarla
    // antes dejaría el grupo vacío y desaparecería.
    if (!existente) this.grupos.agregar(ruta, grupo);
    if (previaAnterior && !this.pestanas().some((p) => p.ruta === previaAnterior.ruta)) {
      this.contenidos.update((c) => sin(c, previaAnterior.ruta));
      this.grupos.olvidar(previaAnterior.ruta);
    }
    this.activa.set(ruta);
    this.grupos.enfocar(this.grupos.grupoDe(ruta), ruta);
    if (!carpeta) this.recordarReciente(ruta);
    if (!carpeta && tipoVista(ruta) === 'texto') await this.leer(ruta);
  }

  private recordarReciente(ruta: string): void {
    this.recientes.update((lista) =>
      lista[0] === ruta ? lista : [ruta, ...lista.filter((r) => r !== ruta)].slice(0, 30),
    );
  }

  /** Reabre la última pestaña cerrada en su grupo, si sigue existiendo. */
  async reabrirCerrada(): Promise<boolean> {
    let ultima = this.cerradas.pop();
    while (ultima && this.pestanas().some((p) => p.ruta === ultima?.ruta))
      ultima = this.cerradas.pop();
    if (!ultima) return false;
    if (this.grupos.existe(ultima.grupo)) this.enfocarGrupo(ultima.grupo);
    if (ultima.carpeta) this.abrirCarpeta(ultima.ruta, false);
    else await this.abrirPestana(ultima.ruta, false);
    return true;
  }

  activar(ruta: string): void {
    this.grupos.enfocar(this.grupos.grupoDe(ruta), ruta);
    this.activa.set(ruta);
    this.seleccion.set(ruta);
    if (this.esPestanaCarpeta(ruta)) return;
    this.recordarReciente(ruta);
    if (tipoVista(ruta) === 'texto' && !this.estadoDe(ruta)) void this.leer(ruta);
  }

  pestanasDe(grupo: number): Pestana[] {
    return this.grupos.ordenar(this.pestanas(), grupo);
  }

  activaDe(grupo: number): string | null {
    const ruta = this.grupos.vista().activas.get(grupo);
    const pestañas = this.pestanasDe(grupo);
    return (pestañas.find((p) => p.ruta === ruta) ?? pestañas[0])?.ruta ?? null;
  }

  enfocarGrupo(grupo: number): void {
    if (this.grupos.vista().actual === grupo) return;
    const ruta = this.activaDe(grupo);
    if (ruta) this.activar(ruta);
    else {
      this.grupos.enfocar(grupo, null);
      this.activa.set(null);
    }
  }

  dividirGrupo(direccion: Direccion, ruta?: string): number | undefined {
    const origen = ruta ? this.grupos.grupoDe(ruta) : this.grupos.vista().actual;
    const grupo = this.grupos.dividir(origen, direccion);
    if (grupo === undefined) return;
    // Un archivo vive en un solo grupo: si es la única pestaña del origen, se queda
    // ahí y el grupo nuevo se abre vacío y con el foco (se quita si no se usa).
    if (ruta && this.pestanasDe(origen).length > 1) this.moverPestana(ruta, grupo);
    else this.activa.set(null);
    return grupo;
  }

  moverPestana(ruta: string, grupo: number, antes?: string): void {
    if (ruta === antes || !this.pestanas().some((p) => p.ruta === ruta)) return;
    const origen = this.grupos.grupoDe(ruta);
    this.grupos.mover(ruta, grupo, antes);
    this.mantener(ruta);
    this.activar(ruta);
    if (origen !== grupo) this.leerActivas({ grupo: origen });
  }

  unirGrupos(): void {
    const ruta = this.activa() ?? this.pestanas()[0]?.ruta ?? null;
    this.grupos.unir(ruta);
    // Cada grupo puede tener una previa. Al unir se conserva una sola.
    const previa =
      this.pestanas().find((p) => p.previa && p.ruta === ruta) ??
      this.pestanas().find((p) => p.previa);
    this.pestanas.update((pestanas) =>
      pestanas.map((p) => (p.previa && p !== previa ? { ...p, previa: false } : p)),
    );
    if (ruta) this.activar(ruta);
  }

  /** Doble clic en la pestaña: deja de ser vista previa. */
  mantener(ruta: string): void {
    this.pestanas.update((l) => l.map((p) => (p.ruta === ruta ? { ...p, previa: false } : p)));
  }

  alternarFijada(ruta: string): void {
    this.pestanas.update((l) => {
      const cambiada = l.map((p) =>
        p.ruta === ruta ? { ...p, fijada: !p.fijada, previa: false } : p,
      );
      return [...cambiada.filter((p) => p.fijada), ...cambiada.filter((p) => !p.fijada)];
    });
  }

  /** Actualiza una pestaña tras un renombrado confirmado en disco. */
  renombrarPestana(vieja: string, nueva: string): void {
    const pestanas = this.pestanas();
    if (
      vieja === nueva ||
      !pestanas.some((p) => p.ruta === vieja) ||
      pestanas.some((p) => p.ruta === nueva)
    )
      return;
    const reemplazar = (ruta: string) => (ruta === vieja ? nueva : ruta);
    const estado = this.estadoDe(vieja);
    const grupos = this.grupos.vista();
    const rutas = new Map(grupos.rutas);
    rutas.set(nueva, this.grupos.grupoDe(vieja));
    rutas.delete(vieja);

    this.pestanas.set(
      pestanas.map((p) =>
        p.ruta === vieja ? { ...p, ruta: nueva, nombre: nueva.split('/').at(-1) ?? nueva } : p,
      ),
    );
    this.grupos.restaurar({
      ...grupos,
      rutas,
      activas: new Map([...grupos.activas].map(([grupo, ruta]) => [grupo, reemplazar(ruta)])),
      orden: grupos.orden.map(reemplazar),
    });
    if (this.activa() === vieja) this.activa.set(nueva);
    if (this.seleccion() === vieja) this.seleccion.set(nueva);
    this.recientes.update((lista) => lista.map(reemplazar));
    this.cerradas = this.cerradas.map((c) => (c.ruta === vieja ? { ...c, ruta: nueva } : c));
    if (this.pendientesCierre().includes(vieja))
      this.pendientesCierre.update((cola) => cola.map(reemplazar));

    this.contenidos.update((contenidos) => {
      const restantes = sin(contenidos, vieja);
      if (estado?.estado !== 'listo') return restantes;
      return {
        ...restantes,
        [nueva]: { ...estado, editor: motorEditor().cambiarLenguaje(estado.editor, nueva) },
      };
    });
    if (estado?.estado !== 'listo' && tipoVista(nueva) === 'texto') void this.leer(nueva);
  }

  estadoDe(ruta: string): EstadoContenido | undefined {
    const contenidos = this.contenidos();
    return Object.hasOwn(contenidos, ruta) ? contenidos[ruta] : undefined;
  }

  actualizarEditor(ruta: string, anterior: EditorState, editor: EditorState): void {
    const archivo = this.estadoDe(ruta);
    if (archivo?.estado !== 'listo' || archivo.editor !== anterior) return;
    if (editor.doc !== anterior.doc && !editor.doc.eq(archivo.guardado)) this.mantener(ruta);
    this.contenidos.update((c) => ({ ...c, [ruta]: { ...archivo, editor } }));
  }

  transformar(ruta: string, transformar: (texto: string) => string): void {
    const archivo = this.estadoDe(ruta);
    if (archivo?.estado !== 'listo') return;
    const anterior = archivo.editor;
    const texto = anterior.doc.toString();
    const nuevo = transformar(texto);
    if (nuevo === texto) return;
    this.editarRango(ruta, 0, anterior.doc.length, nuevo);
  }

  editarRango(ruta: string, from: number, to: number, insert: string): void {
    const archivo = this.estadoDe(ruta);
    if (archivo?.estado !== 'listo') return;
    const anterior = archivo.editor;
    const cambio = anterior.update({
      changes: { from, to, insert },
      annotations: motorEditor().isolateHistory.of('full'),
    });
    this.actualizarEditor(ruta, anterior, cambio.state);
  }

  historial(ruta: string, rehacer: boolean): void {
    const archivo = this.estadoDe(ruta);
    if (archivo?.estado !== 'listo') return;
    const { redo, undo } = motorEditor();
    (rehacer ? redo : undo)({
      state: archivo.editor,
      dispatch: (t) => this.actualizarEditor(ruta, t.startState, t.state),
    });
  }

  descartar(ruta: string): void {
    const archivo = this.estadoDe(ruta);
    if (archivo?.estado !== 'listo' || archivo.guardando) return;
    const anterior = archivo.editor;
    const { isolateHistory, Transaction } = motorEditor();
    const editor = anterior.update({
      changes: { from: 0, to: anterior.doc.length, insert: archivo.guardado },
      annotations: [isolateHistory.of('full'), Transaction.addToHistory.of(false)],
    }).state;
    this.contenidos.update((c) => ({
      ...c,
      [ruta]: { ...archivo, editor, errorGuardado: undefined },
    }));
    this.avisos.avisar('Cambios descartados', 'ok');
  }

  async guardar(ruta: string): Promise<boolean> {
    const workspace = this.workspaceId();
    let archivo = this.estadoDe(ruta);
    if (!workspace || archivo?.estado !== 'listo' || archivo.guardando) return false;
    if (archivo.editor.doc.eq(archivo.guardado)) {
      this.avisos.avisar('No hay cambios por guardar', 'warn');
      return true;
    }
    const version = archivo.contenido.version;
    if (!version) return false;
    const preferencias = this.prefs.valores();
    if (preferencias.formatearJsonAlGuardar && ruta.toLowerCase().endsWith('.json')) {
      this.transformar(ruta, (texto) => editarJson(texto, 'formatear', preferencias.sangria));
      archivo = this.estadoDe(ruta);
      if (archivo?.estado !== 'listo') return false;
    }
    const { doc } = archivo.editor;
    if (doc.eq(archivo.guardado)) return true;
    const contenidoAnterior = archivo.contenido;
    this.contenidos.update((c) => ({
      ...c,
      [ruta]: { ...archivo, guardando: true, errorGuardado: undefined },
    }));
    let resultado: Partial<typeof archivo>;
    try {
      const contenido = await this.ipc.call<ContenidoEditable>(
        'guardar_archivo',
        argumentosDeGuardado({
          workspace,
          ruta,
          version,
          codificacion: archivo.contenido.codificacion,
          texto: doc.toString(),
        }),
      );
      resultado = { contenido, guardado: doc };
      this.avisos.avisar(`Guardado: ${ruta.split('/').pop() ?? ruta}`, 'ok');
    } catch (error) {
      resultado = { errorGuardado: ErrorArgos.desde(error).message };
    }
    const actualizar = (contenidos: Record<string, EstadoContenido>) => {
      // Si se renombró durante el guardado, el mismo contenido vive bajo la nueva ruta.
      const actualizado = { ...contenidos };
      for (const [rutaActual, actual] of Object.entries(contenidos)) {
        if (actual.estado === 'listo' && actual.contenido === contenidoAnterior) {
          actualizado[rutaActual] = { ...actual, ...resultado, guardando: false };
          return actualizado;
        }
      }
      return contenidos;
    };
    if (workspace === this.workspaceMostrado) {
      const antes = this.contenidos();
      const despues = actualizar(antes);
      if (antes === despues) return false;
      this.contenidos.set(despues);
    } else {
      const sesion = this.borradoresPorWorkspace.get(workspace);
      if (!sesion) return false;
      const despues = actualizar(sesion.contenidos);
      if (sesion.contenidos === despues) return false;
      sesion.contenidos = despues;
    }
    return !resultado.errorGuardado;
  }

  cerrar(ruta: string): void {
    this.solicitarCierre([ruta]);
  }

  /** Para operaciones de disco que ya tomaron la decisión de cerrar. */
  cerrarSinPreguntar(ruta: string): void {
    this.cerrarPestana(ruta);
    // Se borró o movió en disco: reabrirla no tendría sentido.
    this.cerradas = this.cerradas.filter((c) => c.ruta !== ruta);
    this.recientes.update((lista) => lista.filter((r) => r !== ruta));
    const cola = this.pendientesCierre();
    if (!cola.includes(ruta)) return;
    const resto = cola.filter((pendiente) => pendiente !== ruta);
    if (cola[0] === ruta) {
      this.pendientesCierre.set([]);
      this.solicitarCierre(resto);
    } else {
      this.pendientesCierre.set(resto);
    }
  }

  cerrarOtras(ruta: string): void {
    this.solicitarCierre(
      this.pestanasDe(this.grupos.grupoDe(ruta))
        .filter((p) => p.ruta !== ruta && !p.fijada)
        .map((p) => p.ruta),
    );
  }

  cerrarDerecha(ruta: string): void {
    const lista = this.pestanasDe(this.grupos.grupoDe(ruta));
    const indice = lista.findIndex((p) => p.ruta === ruta);
    if (indice >= 0)
      this.solicitarCierre(
        lista
          .slice(indice + 1)
          .filter((p) => !p.fijada)
          .map((p) => p.ruta),
      );
  }

  cerrarTodas(): void {
    this.solicitarCierre(
      this.pestanasDe(this.grupos.vista().actual)
        .filter((p) => !p.fijada)
        .map((p) => p.ruta),
    );
  }

  cancelarCierre(): void {
    this.pendientesCierre.set([]);
  }

  async confirmarCierre(guardar: boolean): Promise<void> {
    const ruta = this.confirmacionCierre();
    if (!ruta) return;
    const archivo = this.estadoDe(ruta);
    if (archivo?.estado === 'listo' && archivo.guardando) return;
    const cola = this.pendientesCierre();
    if (guardar && (!(await this.guardar(ruta)) || this.sucias().has(ruta))) return;
    if (cola !== this.pendientesCierre()) return;
    this.cerrarPestana(ruta);
    this.pendientesCierre.set([]);
    this.solicitarCierre(cola.slice(1));
  }

  private solicitarCierre(rutas: string[]): void {
    if (this.confirmacionCierre()) return;
    const sucias = this.sucias();
    const indice = rutas.findIndex((ruta) => sucias.has(ruta));
    for (const ruta of indice < 0 ? rutas : rutas.slice(0, indice)) this.cerrarPestana(ruta);
    if (indice >= 0) this.pendientesCierre.set(rutas.slice(indice));
  }

  private cerrarPestana(ruta: string): void {
    const lista = this.pestanas();
    const grupo = this.grupos.grupoDe(ruta);
    const visibles = this.pestanasDe(grupo);
    const i = visibles.findIndex((p) => p.ruta === ruta);
    if (i < 0) return;
    this.cerradas = [
      ...this.cerradas.filter((c) => c.ruta !== ruta),
      { ruta, grupo, carpeta: !!visibles[i].carpeta },
    ].slice(-20);
    this.pestanas.set(lista.filter((p) => p.ruta !== ruta));
    this.grupos.olvidar(ruta);
    this.contenidos.update((c) => sin(c, ruta));
    if (this.activa() !== ruta) {
      this.leerActivas({ grupo });
      return;
    }
    const resto = this.pestanasDe(grupo);
    const siguiente = resto[Math.min(i, resto.length - 1)]?.ruta;
    if (siguiente) {
      this.activar(siguiente);
      return;
    }
    // El grupo vacío desapareció: el foco pasa a la pestaña activa del que queda.
    const otra = this.activaDe(this.grupos.vista().actual);
    if (otra) this.activar(otra);
    else this.activa.set(null);
  }

  private async leer(ruta: string): Promise<void> {
    const ws = this.workspaceId();
    const actual = this.estadoDe(ruta);
    // Ya está leído o leyéndose (un doble clic dispara dos clics antes).
    if (!ws || esCertificadoLocal(ruta) || (actual && actual.estado !== 'error')) return;
    const cargando = { estado: 'cargando' } as const;
    this.contenidos.update((c) => ({ ...c, [ruta]: cargando }));
    const terminar = this.tareas.add();
    let estado: EstadoContenido;
    try {
      const contenido = await this.ipc.leerArchivo(ws, ruta);
      if (this.estadoDe(ruta) !== cargando) return;
      const { estadoEditor } = await cargarEditor();
      if (this.estadoDe(ruta) !== cargando) return;
      const editor = estadoEditor(ruta, contenido.texto, this.prefs.valores());
      estado = { estado: 'listo', contenido, editor, guardado: editor.doc, guardando: false };
    } catch (e) {
      estado = { estado: 'error', error: ErrorArgos.desde(e) };
    } finally {
      terminar();
    }
    if (ws === this.workspaceId() && this.estadoDe(ruta) === cargando) {
      this.contenidos.update((c) => ({ ...c, [ruta]: estado }));
    }
  }

  private reiniciar(id: string | null): void {
    if (id === this.workspaceMostrado) return;
    const contenidos = this.contenidos();
    const guardando = Object.values(contenidos).some(
      (estado) => estado.estado === 'listo' && estado.guardando,
    );
    if (this.workspaceMostrado && (this.sucias().size || guardando)) {
      this.borradoresPorWorkspace.set(this.workspaceMostrado, {
        pestanas: this.pestanas(),
        activa: this.activa(),
        grupos: this.grupos.vista(),
        contenidos: Object.fromEntries(
          Object.entries(contenidos).filter(([, estado]) => estado.estado !== 'cargando'),
        ),
      });
    }
    this.workspaceMostrado = id;
    const sesion = id ? this.borradoresPorWorkspace.get(id) : undefined;
    this.hijos.set({});
    this.expandidas.set(new Set());
    this.cargando.set(new Set());
    this.erroresCarpeta.set({});
    this.desaparecidas.clear();
    this.salto.set(null);
    this.seleccion.set(sesion?.activa ?? null);
    this.pestanas.set(sesion?.pestanas ?? []);
    this.activa.set(sesion?.activa ?? null);
    this.grupos.restaurar(sesion?.grupos);
    this.contenidos.set(sesion?.contenidos ?? {});
    this.recientes.set(sesion?.activa ? [sesion.activa] : []);
    this.cerradas = [];
    this.cancelarCierre();
    if (id) {
      this.borradoresPorWorkspace.delete(id);
      void this.cargarCarpeta('');
    }
    if (sesion) this.leerActivas(sesion.grupos.disposicion);
  }
}

function sin<T>(registro: Record<string, T>, clave: string): Record<string, T> {
  const copia = { ...registro };
  delete copia[clave];
  return copia;
}
