import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { coincideAtajo } from './core/comandos/atajos';
import { PreferenciasService } from './core/preferencias/preferencias.service';
import { Archivos } from './features/archivos/archivos';
import { ComandosD } from './features/archivos/comandos-d';
import { Paleta } from './features/archivos/paleta/paleta';
import { PaletaService } from './features/archivos/paleta/paleta.service';
import { DisenoService } from './shell/diseno.service';

/**
 * Raíz del módulo: el explorador con los grupos de editores y la paleta de archivos (⌘P).
 * Los servicios viven en la aplicación del módulo: las pestañas abiertas se conservan
 * aunque Core desmonte el elemento al cambiar de página.
 */
@Component({
  selector: 'argos-archivos-raiz',
  imports: [Archivos, Paleta],
  template: `
    <ar-archivos />
    <ar-paleta />
  `,
  styles: ':host { display: block; height: 100%; min-height: 0; }',
  host: { '(document:keydown)': 'atajos($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Modulo {
  private readonly paleta = inject(PaletaService);
  private readonly diseno = inject(DisenoService);

  constructor() {
    inject(ComandosD);
    void inject(PreferenciasService).recargar();
  }

  protected atajos(ev: KeyboardEvent): void {
    if (ev.defaultPrevented || ev.isComposing) return;
    if (ev.key === 'Escape' && this.diseno.hayMaximizado()) {
      ev.preventDefault();
      this.diseno.restaurar();
      return;
    }
    if (coincideAtajo(ev, '⌥2')) {
      ev.preventDefault();
      this.diseno.herramienta('explorador');
      return;
    }
    const cmd = ev.metaKey || ev.ctrlKey;
    if (cmd && !ev.altKey && !ev.shiftKey && ev.code === 'KeyP') {
      ev.preventDefault();
      this.paleta.abrir();
    }
  }
}
