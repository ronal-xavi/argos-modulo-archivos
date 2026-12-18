import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TipoEntrada } from '../../core/ipc/tipos';
import { Icono } from '../../shared/ui/icono/icono';
import { estiloArchivo } from './iconos-archivo';

/**
 * Ícono de un archivo o carpeta con su color por tipo (`--tipo-*`): un glifo
 * de `ar-icono` o una sigla corta (`TS`, `JS`, `YML`), como VS Code.
 */
@Component({
  selector: 'ar-icono-archivo',
  imports: [Icono],
  host: {
    '[style.color]': 'color()',
    '[attr.data-tipo]': 'estilo().sigla ?? estilo().icono',
  },
  template: `
    @let e = estilo();
    @if (e.icono) {
      <ar-icono [nombre]="e.icono" [tamano]="tamano()" />
    } @else {
      <!-- La sigla va en ::before para que no forme parte del texto de la fila. -->
      <span
        class="sigla"
        aria-hidden="true"
        [attr.data-sigla]="e.sigla"
        [style.width.px]="tamano()"
        [style.height.px]="tamano()"
        [style.font-size.px]="tamano() * escalaSigla()"
      ></span>
    }
  `,
  styles: `
    :host {
      display: inline-grid;
      place-items: center;
      flex: none;
    }
    .sigla {
      display: grid;
      place-items: center;
      font-family: var(--f-mono);
      font-weight: 700;
      line-height: 1;
      letter-spacing: -0.04em;
      white-space: nowrap;

      &::before {
        content: attr(data-sigla);
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IconoArchivo {
  readonly nombre = input.required<string>();
  readonly tipo = input<TipoEntrada>('archivo');
  /** Carpeta abierta: ícono de carpeta abierta. */
  readonly abierta = input(false);
  readonly tamano = input(15);

  protected readonly estilo = computed(() =>
    estiloArchivo({ nombre: this.nombre(), tipo: this.tipo() }, this.abierta()),
  );
  protected readonly color = computed(() => {
    const c = this.estilo().color;
    return c === 'acento' ? 'var(--accent)' : `var(--tipo-${c})`;
  });
  /** Una letra llena el cuadro; dos o tres, más chicas para que quepan. */
  protected readonly escalaSigla = computed(() => {
    const n = [...(this.estilo().sigla ?? '')].length;
    return n >= 3 ? 0.52 : n === 2 ? 0.66 : 0.8;
  });
}
