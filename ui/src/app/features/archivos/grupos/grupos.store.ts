import { Injectable, signal } from '@angular/core';

export type Direccion = 'derecha' | 'abajo';
export type Disposicion =
  | { grupo: number }
  | {
      direccion: Direccion;
      primero: Disposicion;
      segundo: Disposicion;
      /** Parte del espacio que ocupa `primero`, entre 0 y 1. Sin ella, mitad y mitad. */
      proporcion?: number;
    };

/**
 * Camino hasta una división desde la raíz: `p` baja por `primero` y `s` por
 * `segundo`. Es estable porque las divisiones solo crecen en las hojas.
 */
export type Camino = string;

export interface EstadoGrupos {
  disposicion: Disposicion;
  actual: number;
  rutas: ReadonlyMap<string, number>;
  activas: ReadonlyMap<number, string>;
  orden: readonly string[];
}

const inicio: EstadoGrupos = {
  disposicion: { grupo: 0 },
  actual: 0,
  rutas: new Map(),
  activas: new Map(),
  orden: [],
};

@Injectable({ providedIn: 'root' })
export class GruposStore {
  private readonly estado = signal<EstadoGrupos>(inicio);
  private siguiente = 1;
  readonly vista = this.estado.asReadonly();

  grupoDe(ruta: string): number {
    return this.estado().rutas.get(ruta) ?? 0;
  }

  existe(grupo: number): boolean {
    return contiene(this.estado().disposicion, grupo);
  }

  /** Los grupos en orden de lectura: de izquierda a derecha y de arriba abajo. */
  enOrden(): number[] {
    return grupos(this.estado().disposicion);
  }

  ordenar<T extends { ruta: string; fijada: boolean }>(pestanas: readonly T[], grupo: number): T[] {
    const orden = new Map(this.estado().orden.map((ruta, i) => [ruta, i]));
    return pestanas
      .filter((p) => this.grupoDe(p.ruta) === grupo)
      .sort(
        (a, b) =>
          Number(b.fijada) - Number(a.fijada) ||
          (orden.get(a.ruta) ?? Infinity) - (orden.get(b.ruta) ?? Infinity),
      );
  }

  restaurar(estado?: EstadoGrupos): void {
    this.estado.set(estado ? podarVacios(estado) : inicio);
    if (estado) this.siguiente = Math.max(this.siguiente, maximo(estado.disposicion) + 1);
  }

  agregar(ruta: string, grupo: number): void {
    this.estado.update((e) => ({
      ...e,
      rutas: new Map(e.rutas).set(ruta, grupo),
      orden: e.orden.includes(ruta) ? e.orden : [...e.orden, ruta],
    }));
  }

  enfocar(grupo: number, ruta: string | null): void {
    this.estado.update((e) => {
      if (!contiene(e.disposicion, grupo)) return e;
      const activas = new Map(e.activas);
      if (ruta) activas.set(grupo, ruta);
      else activas.delete(grupo);
      return { ...e, actual: grupo, activas };
    });
  }

  dividir(origen: number, direccion: Direccion): number | undefined {
    if (!contiene(this.estado().disposicion, origen)) return undefined;
    const grupo = this.siguiente++;
    this.estado.update((e) => ({
      ...e,
      disposicion: dividir(e.disposicion, origen, direccion, grupo),
      actual: grupo,
    }));
    return grupo;
  }

  mover(ruta: string, destino: number, antes?: string): void {
    const e = this.estado();
    if (!contiene(e.disposicion, destino)) return;
    const origen = this.grupoDe(ruta);
    const activas = new Map(e.activas);
    if (origen !== destino && activas.get(origen) === ruta) activas.delete(origen);
    activas.set(destino, ruta);
    const orden = e.orden.filter((r) => r !== ruta);
    const indice = antes ? orden.indexOf(antes) : -1;
    orden.splice(indice < 0 ? orden.length : indice, 0, ruta);
    this.estado.set(
      quitarSiVacio(
        { ...e, rutas: new Map(e.rutas).set(ruta, destino), activas, actual: destino, orden },
        origen,
      ),
    );
  }

  /** Cambia el reparto de una división. Con `null`, vuelve a mitad y mitad. */
  redimensionar(camino: Camino, proporcion: number | null): void {
    this.estado.update((e) => ({
      ...e,
      disposicion: conProporcion(e.disposicion, camino, proporcion),
    }));
  }

  olvidar(ruta: string): void {
    this.estado.update((e) => {
      const grupo = e.rutas.get(ruta) ?? 0;
      const rutas = new Map(e.rutas);
      const activas = new Map(e.activas);
      rutas.delete(ruta);
      if (activas.get(grupo) === ruta) activas.delete(grupo);
      return quitarSiVacio(
        { ...e, rutas, activas, orden: e.orden.filter((r) => r !== ruta) },
        grupo,
      );
    });
  }

  unir(activa: string | null): void {
    this.estado.update((e) => ({
      ...inicio,
      orden: e.orden,
      activas: activa ? new Map([[0, activa]]) : new Map(),
    }));
  }
}

/**
 * Un grupo que se queda sin pestañas desaparece y su vecino ocupa el espacio,
 * como en la maqueta (`groupsPrune`) e IntelliJ. El último grupo nunca se quita.
 */
function quitarSiVacio(e: EstadoGrupos, grupo: number): EstadoGrupos {
  if ('grupo' in e.disposicion || [...e.rutas.values()].includes(grupo)) return e;
  const disposicion = sinGrupo(e.disposicion, grupo);
  if (disposicion === e.disposicion) return e;
  const activas = new Map(e.activas);
  activas.delete(grupo);
  const actual = e.actual === grupo ? primerGrupo(disposicion) : e.actual;
  return { ...e, disposicion, activas, actual };
}

/** Quita todos los grupos vacíos, por ejemplo de una sesión guardada antes. */
function podarVacios(e: EstadoGrupos): EstadoGrupos {
  let actual = e;
  for (const grupo of grupos(e.disposicion)) actual = quitarSiVacio(actual, grupo);
  return actual;
}

/** La división que contenía al grupo se reemplaza por su otra mitad. */
function sinGrupo(nodo: Disposicion, grupo: number): Disposicion {
  if ('grupo' in nodo) return nodo;
  if ('grupo' in nodo.primero && nodo.primero.grupo === grupo) return nodo.segundo;
  if ('grupo' in nodo.segundo && nodo.segundo.grupo === grupo) return nodo.primero;
  const primero = sinGrupo(nodo.primero, grupo);
  const segundo = sinGrupo(nodo.segundo, grupo);
  return primero === nodo.primero && segundo === nodo.segundo
    ? nodo
    : { ...nodo, primero, segundo };
}

function grupos(nodo: Disposicion): number[] {
  return 'grupo' in nodo ? [nodo.grupo] : [...grupos(nodo.primero), ...grupos(nodo.segundo)];
}

function primerGrupo(nodo: Disposicion): number {
  return 'grupo' in nodo ? nodo.grupo : primerGrupo(nodo.primero);
}

function contiene(nodo: Disposicion, grupo: number): boolean {
  return 'grupo' in nodo
    ? nodo.grupo === grupo
    : contiene(nodo.primero, grupo) || contiene(nodo.segundo, grupo);
}

function dividir(
  nodo: Disposicion,
  origen: number,
  direccion: Direccion,
  grupo: number,
): Disposicion {
  if ('grupo' in nodo) {
    return nodo.grupo === origen ? { direccion, primero: nodo, segundo: { grupo } } : nodo;
  }
  return {
    ...nodo,
    primero: dividir(nodo.primero, origen, direccion, grupo),
    segundo: dividir(nodo.segundo, origen, direccion, grupo),
  };
}

function conProporcion(nodo: Disposicion, camino: Camino, proporcion: number | null): Disposicion {
  if ('grupo' in nodo) return nodo;
  if (!camino) {
    const resto = { ...nodo };
    delete resto.proporcion;
    return proporcion === null ? resto : { ...resto, proporcion };
  }
  const lado = camino[0] === 'p' ? 'primero' : 'segundo';
  return { ...nodo, [lado]: conProporcion(nodo[lado], camino.slice(1), proporcion) };
}

function maximo(nodo: Disposicion): number {
  return 'grupo' in nodo ? nodo.grupo : Math.max(maximo(nodo.primero), maximo(nodo.segundo));
}
