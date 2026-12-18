import { computed, effect, inject, Injectable, Injector, signal, untracked } from '@angular/core';
import { IpcService } from '../../../core/ipc/ipc.service';
import { PreferenciasService } from '../../../core/preferencias/preferencias.service';
import { VentanasService } from '../../../core/ventanas/ventanas.service';
import { ArchivosStore } from '../archivos.store';
import { Disposicion } from './grupos.store';
import { SesionEditor } from './sesion-editor';

/** Lo que se guarda por workspace: sin contenidos ni borradores. */
export interface PestanasGuardadas {
  version: 1;
  pestanas: { ruta: string; grupo: number; fijada?: true; previa?: true; carpeta?: true }[];
  activa: string | null;
  actual: number;
  activas: Record<string, string>;
  disposicion: Disposicion;
}

/** Tope del valor en `PreferenciasService.guardarEstado`. */
export const MAXIMO_BYTES = 4096;

/**
 * Clave del estado de un workspace. La clave completa (`estado.pestanas.<id>`)
 * admite hasta 64 caracteres de `[A-Za-z0-9._-]`; si el id no cumple, se usa un
 * resumen corto y estable.
 */
export function clavePestanas(workspace: string): string {
  if (/^[A-Za-z0-9._-]{1,48}$/.test(workspace)) return `pestanas.${workspace}`;
  let hash = 0x811c9dc5;
  for (const caracter of workspace) {
    hash ^= caracter.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `pestanas.h${hash.toString(16).padStart(8, '0')}`;
}

/**
 * Recuerda las pestañas y la forma de los grupos de cada workspace
 * (`saveTabs`/`restoreTabs` de la maqueta): guarda cada cambio y restaura al
 * abrir la app y al volver a un workspace, sin los archivos que ya no existen.
 * Solo trabaja la ventana que muestra el módulo Archivos (la principal o la del
 * módulo desacoplado), nunca la de un archivo suelto.
 */
@Injectable({ providedIn: 'root' })
export class RecordarPestanas {
  private readonly store = inject(ArchivosStore);
  private readonly prefs = inject(PreferenciasService);
  private readonly ventanas = inject(VentanasService);
  private readonly ipc = inject(IpcService);
  private readonly injector = inject(Injector);
  private iniciado = false;
  /** Workspace cuya restauración ya terminó: antes no se guarda, para no pisarla. */
  private readonly listo = signal<string | null>(null);
  private readonly ultimo = new Map<string, string>();

  private readonly duena = computed(() => {
    if (!this.ventanas.iniciada()) return false;
    const propia = this.ventanas.propia();
    return propia ? propia.tipo === 'modulo' : !this.ventanas.modulo('archivos');
  });

  iniciar(): void {
    if (this.iniciado) return;
    this.iniciado = true;
    effect(
      () => {
        const id = this.store.workspaceId();
        if (!this.duena() || !id) return;
        untracked(() => void this.restaurar(id));
      },
      { injector: this.injector },
    );
    effect(
      () => {
        const sesion = this.store.guardarSesionVentana();
        if (!this.duena() || !sesion || this.listo() !== sesion.workspace) return;
        untracked(() => this.guardar(sesion));
      },
      { injector: this.injector },
    );
  }

  private async restaurar(id: string): Promise<void> {
    this.listo.set(null);
    try {
      const datos = await this.prefs.leerEstado<PestanasGuardadas>(clavePestanas(id));
      if (!datos || this.store.workspaceId() !== id || this.store.pestanas().length) return;
      this.ultimo.set(id, JSON.stringify(datos));
      const sesion = await this.validar(id, datos);
      if (sesion && this.store.workspaceId() === id && !this.store.pestanas().length)
        this.store.restaurarSesionVentana(sesion);
    } finally {
      if (this.store.workspaceId() === id) this.listo.set(id);
    }
  }

  private guardar(sesion: SesionEditor): void {
    const datos = recortar(
      aGuardar(
        sesion,
        this.store.pestanas().map((p) => p.ruta),
      ),
    );
    const texto = JSON.stringify(datos);
    if (this.ultimo.get(sesion.workspace) === texto) return;
    this.ultimo.set(sesion.workspace, texto);
    this.prefs.guardarEstado(clavePestanas(sesion.workspace), datos);
  }

  /** Descarta lo que no tiene forma válida y los archivos que ya no existen. */
  private async validar(id: string, datos: PestanasGuardadas): Promise<SesionEditor | null> {
    if (!datos || typeof datos !== 'object' || !Array.isArray(datos.pestanas)) return null;
    const disposicion = disposicionValida(datos.disposicion) ?? { grupo: 0 };
    const grupos = hojas(disposicion);
    const candidatas = datos.pestanas.filter(
      (p) => p && typeof p.ruta === 'string' && rutaValida(p.ruta),
    );
    const existen = await this.existentes(
      id,
      candidatas.map((p) => p.ruta),
    );
    const pestanas = candidatas
      .filter(
        (p, i, lista) => existen.has(p.ruta) && lista.findIndex((q) => q.ruta === p.ruta) === i,
      )
      .map((p) => ({
        ruta: p.ruta,
        grupo: grupos.includes(p.grupo) ? p.grupo : grupos[0],
        fijada: p.fijada === true,
        previa: p.previa === true && p.fijada !== true,
        ...(p.carpeta === true ? { carpeta: true } : {}),
      }));
    if (!pestanas.length && 'grupo' in disposicion) return null;
    const rutas = new Set(pestanas.map((p) => p.ruta));
    const activas: Record<string, string> = Object.fromEntries(
      Object.entries(datos.activas ?? {}).filter(
        ([grupo, ruta]) => grupos.includes(Number(grupo)) && rutas.has(ruta),
      ),
    );
    const activa = pestanas.find((p) => p.ruta === datos.activa);
    const actual = activa?.grupo ?? (grupos.includes(datos.actual) ? datos.actual : grupos[0]);
    if (activa) activas[actual] = activa.ruta;
    return {
      workspace: id,
      pestanas,
      activa: activa?.ruta ?? null,
      actual,
      activas,
      disposicion,
    };
  }

  /** Archivos y carpetas que siguen en disco: se lista cada carpeta una sola vez. */
  private async existentes(id: string, rutas: string[]): Promise<Set<string>> {
    const carpetas = new Map<string, string[]>();
    for (const ruta of rutas) {
      const carpeta = ruta.includes('/') ? ruta.slice(0, ruta.lastIndexOf('/')) : '';
      carpetas.set(carpeta, [...(carpetas.get(carpeta) ?? []), ruta]);
    }
    const existen = new Set<string>();
    await Promise.all(
      [...carpetas.keys()].map(async (carpeta) => {
        try {
          for (const entrada of await this.ipc.listarCarpeta(id, carpeta))
            existen.add(entrada.ruta);
        } catch {
          // La carpeta ya no existe: sus pestañas no vuelven.
        }
      }),
    );
    return existen;
  }
}

/** De la sesión del editor a lo que se guarda. `edad` va de la más antigua a la más nueva. */
export function aGuardar(sesion: SesionEditor, edad: readonly string[]): PestanasGuardadas {
  const posicion = new Map(edad.map((ruta, i) => [ruta, i]));
  return {
    version: 1,
    pestanas: [...sesion.pestanas]
      .sort((a, b) => (posicion.get(a.ruta) ?? 0) - (posicion.get(b.ruta) ?? 0))
      .map(({ ruta, grupo, fijada, previa, carpeta }) => ({
        ruta,
        grupo,
        ...(fijada ? { fijada: true as const } : {}),
        ...(previa ? { previa: true as const } : {}),
        ...(carpeta ? { carpeta: true as const } : {}),
      })),
    activa: sesion.activa,
    actual: sesion.actual,
    activas: sesion.activas,
    disposicion: sesion.disposicion,
  };
}

/**
 * Si no cabe en `MAXIMO_BYTES`, quita las pestañas sin fijar más antiguas (las
 * primeras de la lista) y, solo si hace falta, las fijadas más antiguas.
 */
export function recortar(datos: PestanasGuardadas): PestanasGuardadas {
  const bytes = (valor: unknown) => new TextEncoder().encode(JSON.stringify(valor)).length;
  let actual = datos;
  while (bytes(actual) > MAXIMO_BYTES && actual.pestanas.length) {
    const indice = actual.pestanas.findIndex((p) => !p.fijada);
    const quitada = actual.pestanas[indice < 0 ? 0 : indice].ruta;
    const pestanas = actual.pestanas.filter((p) => p.ruta !== quitada);
    actual = {
      ...actual,
      pestanas,
      activa: actual.activa === quitada ? (pestanas.at(-1)?.ruta ?? null) : actual.activa,
      activas: Object.fromEntries(
        Object.entries(actual.activas).filter(([, ruta]) => ruta !== quitada),
      ),
    };
  }
  return actual;
}

function rutaValida(ruta: string): boolean {
  return (
    ruta.length > 0 &&
    !ruta.startsWith('/') &&
    !ruta.split('/').some((parte) => parte === '' || parte === '.' || parte === '..')
  );
}

function hojas(nodo: Disposicion): number[] {
  return 'grupo' in nodo ? [nodo.grupo] : [...hojas(nodo.primero), ...hojas(nodo.segundo)];
}

/** La forma de los grupos tal como se guardó, o `null` si no es válida. */
function disposicionValida(nodo: unknown, vistos = new Set<number>()): Disposicion | null {
  if (!nodo || typeof nodo !== 'object') return null;
  const n = nodo as Record<string, unknown>;
  if (typeof n['grupo'] === 'number') {
    const grupo = n['grupo'];
    if (!Number.isInteger(grupo) || grupo < 0 || vistos.has(grupo)) return null;
    vistos.add(grupo);
    return { grupo };
  }
  const direccion = n['direccion'];
  if (direccion !== 'derecha' && direccion !== 'abajo') return null;
  const primero = disposicionValida(n['primero'], vistos);
  const segundo = disposicionValida(n['segundo'], vistos);
  if (!primero || !segundo) return null;
  const proporcion = n['proporcion'];
  return typeof proporcion === 'number' && proporcion > 0 && proporcion < 1
    ? { direccion, primero, segundo, proporcion }
    : { direccion, primero, segundo };
}
