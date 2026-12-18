import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { PASOS_ZOOM, pasoDeZoom, porcentaje, Zoom } from './zoom';

/**
 * Barra de zoom de los visores, como `imgHtml` de la maqueta: −, nivel, +,
 * «Ajustar» y «100 %», y las dimensiones a la derecha. La usan la imagen y el
 * SVG tal cual; el PDF agrega sus páginas al inicio (`[arInicio]`) y su
 * búsqueda al final.
 */
@Component({
  selector: 'ar-barra-zoom',
  template: `
    <div class="barra" role="toolbar" [attr.aria-label]="etiqueta()">
      <ng-content select="[arInicio]" />
      <button
        type="button"
        class="tbtn paso"
        aria-label="Alejar"
        title="Alejar"
        [disabled]="deshabilitada() || enMinimo()"
        (click)="paso(-1)"
      >
        &minus;
      </button>
      <span class="nivel" aria-live="polite">{{ nivel() }}</span>
      <button
        type="button"
        class="tbtn paso"
        aria-label="Acercar"
        title="Acercar"
        [disabled]="deshabilitada() || enMaximo()"
        (click)="paso(1)"
      >
        +
      </button>
      <button
        type="button"
        class="tbtn"
        [attr.aria-pressed]="zoom() === 'ajustar'"
        [disabled]="deshabilitada()"
        (click)="zoom.set('ajustar')"
      >
        Ajustar
      </button>
      <button
        type="button"
        class="tbtn"
        [attr.aria-pressed]="zoom() === 1"
        [disabled]="deshabilitada()"
        (click)="zoom.set(1)"
      >
        100 %
      </button>
      <span class="sp"></span>
      @if (dimensiones(); as d) {
        <span class="dim">{{ d.ancho }} × {{ d.alto }} px</span>
      }
      <ng-content />
    </div>
  `,
  styles: `
    .barra {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
      padding: 6px 10px;
      border-bottom: 1px solid var(--line);
      font-size: 12px;
    }
    .paso {
      min-width: 24px;
      justify-content: center;
    }
    .nivel {
      min-width: 64px;
      text-align: center;
      font-family: var(--f-mono);
      color: var(--muted);
    }
    .sp {
      flex: 1;
    }
    .dim {
      font-family: var(--f-mono);
      color: var(--muted);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BarraZoom {
  readonly zoom = model.required<Zoom>();
  /** Nombre accesible de la barra. */
  readonly etiqueta = input.required<string>();
  readonly pasos = input<readonly number[]>(PASOS_ZOOM);
  /** Escala con la que se ve el contenido en «Ajustar», para dar el primer paso desde ahí. */
  readonly escalaAjustada = input<() => number>(() => 1);
  readonly dimensiones = input<{ ancho: number; alto: number } | null>(null);
  readonly deshabilitada = input(false);

  protected readonly nivel = computed(() => {
    const z = this.zoom();
    return z === 'ajustar' ? 'Ajustar' : porcentaje(z);
  });
  protected readonly enMinimo = computed(() => {
    const z = this.zoom();
    return z !== 'ajustar' && z <= this.pasos()[0];
  });
  protected readonly enMaximo = computed(() => {
    const z = this.zoom();
    const pasos = this.pasos();
    return z !== 'ajustar' && z >= pasos[pasos.length - 1];
  });

  protected paso(direccion: 1 | -1): void {
    const z = this.zoom();
    const actual = z === 'ajustar' ? this.escalaAjustada()() : z;
    const siguiente = pasoDeZoom(actual, direccion, this.pasos());
    // En «Ajustar» por debajo del paso menor, alejar no hace nada.
    if (siguiente !== actual) this.zoom.set(siguiente);
  }
}
