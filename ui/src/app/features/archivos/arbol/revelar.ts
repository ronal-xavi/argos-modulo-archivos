import { DOCUMENT, Injectable, afterNextRender, inject, Injector } from '@angular/core';
import { DisenoService } from '../../../shell/diseno.service';
import { ArchivosStore } from '../archivos.store';

/** Muestra una ruta en el árbol: abre sus carpetas, la selecciona y la enfoca. */
@Injectable({ providedIn: 'root' })
export class RevelarService {
  private readonly store = inject(ArchivosStore);
  private readonly diseno = inject(DisenoService);
  private readonly doc = inject(DOCUMENT);
  private readonly injector = inject(Injector);

  /** Expande la carpeta y las que la contienen. */
  async abrirHasta(carpeta: string): Promise<void> {
    let acumulada = '';
    for (const parte of carpeta ? carpeta.split('/') : []) {
      acumulada = acumulada ? `${acumulada}/${parte}` : parte;
      const fila = this.store.filas().find((f) => f.entrada.ruta === acumulada);
      if (fila && !fila.abierta) await this.store.alternar(acumulada);
    }
  }

  async revelar(ruta: string): Promise<void> {
    if (!this.diseno.explorador()) this.diseno.explorador.set(true);
    const carpeta = ruta.includes('/') ? ruta.slice(0, ruta.lastIndexOf('/')) : '';
    await this.abrirHasta(carpeta);
    const fila = this.store.filas().find((f) => f.entrada.ruta === ruta);
    if (fila?.entrada.tipo === 'carpeta' && !fila.abierta) await this.store.alternar(ruta);
    this.store.seleccion.set(ruta);
    afterNextRender(
      () => {
        const elemento = Array.from(
          this.doc.querySelectorAll<HTMLElement>('ar-arbol [role="treeitem"][data-ruta]'),
        ).find((f) => f.dataset['ruta'] === ruta);
        elemento?.scrollIntoView?.({ block: 'nearest' });
        elemento?.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }
}
