import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { IpcService } from '../../../core/ipc/ipc.service';
import { WorkspacesService } from '../../../core/workspaces/workspaces.service';
import { ReposEventos } from '../../repos/repos-eventos';
import { VigilanciaService } from '../operaciones/vigilancia.service';

/** `M`: modificado sin confirmar. `A`: nuevo sin confirmar. Como en la maqueta. */
export type MarcaGit = 'M' | 'A';

/** Lo que devuelve el comando `git_marcas`. */
interface MarcaDeRust {
  ruta: string;
  marca: MarcaGit;
}

/** Varios avisos seguidos (eventos de disco, Repos) se agrupan en un solo refresco. */
export const ESPERA_REFRESCO = 300;

/**
 * Estado de Git de los archivos del workspace, para las marcas del árbol y la
 * fila «Git» de Detalles (CA-18). Las rutas son relativas a la raíz del
 * workspace.
 *
 * Se refresca solo (CA-19): al cambiar de workspace, al llegar un evento de la
 * vigilancia de disco y al avisar `ReposEventos`. Sin Rust, o si falla, no hay
 * marcas ni error visible.
 */
@Injectable({ providedIn: 'root' })
export class MarcasGitService {
  private readonly ipc = inject(IpcService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly vigilancia = inject(VigilanciaService);
  /** Las marcas (M o A) no dependen del índice: solo del disco y de los commits. */
  private readonly cambiosRepo = inject(ReposEventos).de('arbol', 'commits');
  private readonly marcas = signal<ReadonlyMap<string, MarcaGit>>(new Map());
  private espera: ReturnType<typeof setTimeout> | undefined;
  /** Solo la última lectura pedida puede escribir las marcas. */
  private pedido = 0;

  constructor() {
    let anterior: string | null | undefined;
    effect(() => {
      const workspace = this.workspaces.actual()?.id ?? null;
      this.vigilancia.cambios();
      this.cambiosRepo();
      untracked(() => {
        if (workspace !== anterior) {
          anterior = workspace;
          this.marcas.set(new Map());
        }
        this.programar();
      });
    });
  }

  /** Marca del archivo, o `null` si no tiene cambios o no está en un repo. */
  marca(ruta: string): MarcaGit | null {
    return this.marcas().get(ruta) ?? null;
  }

  /** La carpeta contiene algún archivo con marca. */
  carpetaConCambios(ruta: string): boolean {
    const prefijo = ruta ? `${ruta}/` : '';
    for (const r of this.marcas().keys()) if (r.startsWith(prefijo)) return true;
    return false;
  }

  /** Vuelve a leer el estado desde Rust. */
  async refrescar(): Promise<void> {
    clearTimeout(this.espera);
    const workspace = this.workspaces.actual()?.id;
    const pedido = ++this.pedido;
    if (!workspace || !this.ipc.disponible) {
      this.marcas.set(new Map());
      return;
    }
    let lista: MarcaDeRust[] = [];
    try {
      const respuesta = await Promise.resolve().then(() =>
        this.ipc.call<MarcaDeRust[]>('git_marcas', { workspace }, (r) => `${r.length} marcas`),
      );
      if (Array.isArray(respuesta)) lista = respuesta;
    } catch {
      // Las marcas son un extra: si Git falla, el árbol sigue sin ellas.
    }
    if (pedido !== this.pedido || workspace !== this.workspaces.actual()?.id) return;
    this.marcas.set(new Map(lista.map((m) => [m.ruta, m.marca])));
  }

  /** Refresca dentro de `ESPERA_REFRESCO` ms, agrupando los avisos seguidos. */
  programar(): void {
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.refrescar(), ESPERA_REFRESCO);
  }
}
