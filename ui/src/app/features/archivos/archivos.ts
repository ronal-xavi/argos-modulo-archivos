import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { VentanasService } from '../../core/ventanas/ventanas.service';
import { DisenoService } from '../../shell/diseno.service';
import { EditorGrupos } from './grupos/editor-grupos';
import { FantasmaArrastre } from './operaciones/arrastre-archivos';

@Component({
  selector: 'ar-archivos',
  imports: [EditorGrupos, FantasmaArrastre],
  template: `
    <ar-editor-grupos
      [mostrarExplorador]="diseno.explorador()"
      [permiteDesacoplar]="ventanas.disponible"
      [visible]="visible()"
      (desacoplar)="ventanas.desacoplarArchivo($event)"
    />
    <ar-fantasma-arrastre />
  `,
  styles: ':host { display: block; height: 100%; min-height: 0; min-width: 0; }',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Archivos {
  protected readonly diseno = inject(DisenoService);
  protected readonly ventanas = inject(VentanasService);
  readonly visible = input(true);
}
