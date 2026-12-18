import { Injectable, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { IpcService } from '../../../core/ipc/ipc.service';
import { ArchivosStore } from '../archivos.store';

/** Lo que emite Rust (evento `carpeta-cambiada`). */
export interface CambioEnDisco {
  workspace: string;
  ruta: string;
}

export const EVENTO_CAMBIO = 'carpeta-cambiada';

/**
 * Mantiene a Rust vigilando exactamente las carpetas abiertas del árbol y, cuando
 * algo cambia en una, vuelve a listar solo esa carpeta.
 */
@Injectable({ providedIn: 'root' })
export class VigilanciaService {
  private readonly ipc = inject(IpcService);
  private readonly store = inject(ArchivosStore);
  private readonly injector = inject(Injector);

  /** La raíz y cada carpeta abierta. Se compara por contenido, no por referencia. */
  private readonly abiertas = computed(
    () => [
      '',
      ...this.store
        .filas()
        .filter((f) => f.abierta)
        .map((f) => f.entrada.ruta),
    ],
    { equal: (a, b) => a.length === b.length && a.every((r, i) => r === b[i]) },
  );

  private readonly _cambios = signal(0);
  /** Sube con cada cambio en disco del workspace activo (lo usan las marcas de Git). */
  readonly cambios = this._cambios.asReadonly();

  private iniciado = false;
  private detener: (() => void) | null = null;

  /** Empieza a vigilar y a escuchar. Llamarlo más de una vez no hace nada. */
  iniciar(): void {
    if (this.iniciado) return;
    this.iniciado = true;

    effect(
      () => {
        const workspace = this.store.workspaceId();
        const rutas = this.abiertas();
        if (!workspace || !this.ipc.disponible) return;
        untracked(() => {
          // La vigilancia es un extra: si falla, el árbol sigue funcionando con «Refrescar».
          Promise.resolve()
            .then(() => this.ipc.call('vigilar_carpetas', { workspace, rutas }))
            .catch(() => undefined);
        });
      },
      { injector: this.injector },
    );

    Promise.resolve()
      .then(() => this.ipc.escuchar<CambioEnDisco>(EVENTO_CAMBIO, (c) => this.alCambiar(c)))
      .then((f) => (this.detener = f))
      .catch(() => undefined);
  }

  detenerEscucha(): void {
    this.detener?.();
    this.detener = null;
  }

  private alCambiar(cambio: CambioEnDisco): void {
    if (cambio.workspace !== this.store.workspaceId()) return;
    void this.store.cargarCarpeta(cambio.ruta);
    this._cambios.update((n) => n + 1);
  }
}
