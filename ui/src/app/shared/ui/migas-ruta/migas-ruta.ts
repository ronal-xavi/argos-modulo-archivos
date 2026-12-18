import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

export interface Miga {
  nombre: string;
  /** Carpeta cuyo contenido lista el menú de esta miga. */
  carpeta: string;
  /** Lo que se marca como actual en ese menú. */
  actual: string;
}

/**
 * Segmentos de la ruta: la raíz, cada carpeta y el archivo. Una carpeta lista su
 * contenido y marca el siguiente segmento; el archivo lista su carpeta y se
 * marca a sí mismo.
 */
export function migasDe(raiz: string, ruta: string): Miga[] {
  // La raíz sola (al ver la carpeta raíz).
  if (!ruta) return [{ nombre: raiz.split('/').pop() || raiz, carpeta: '', actual: '' }];
  const partes = ruta.split('/');
  const hasta = (n: number) => partes.slice(0, n).join('/');
  return [
    { nombre: raiz.split('/').pop() || raiz, carpeta: '', actual: hasta(1) },
    ...partes.map((nombre, i) =>
      i === partes.length - 1
        ? { nombre, carpeta: hasta(i), actual: ruta }
        : { nombre, carpeta: hasta(i + 1), actual: hasta(i + 2) },
    ),
  ];
}

export interface SegmentoMiga {
  nombre: string;
  /** Ayuda al pasar el puntero, si hace falta. */
  titulo?: string | null;
}

/**
 * Migas de una ruta: cada segmento es un botón que abre la lista de su carpeta.
 * Solo dibuja; el menú con el contenido lo arma quien la usa (Archivos, Wiki),
 * porque cada módulo sabe de dónde sale esa lista. Con la clase `grande` en el
 * elemento se ve como una barra propia, más alta.
 */
@Component({
  selector: 'ar-migas-ruta',
  template: `
    <nav class="migas" [attr.aria-label]="etiqueta()">
      <ng-content />
      @for (m of segmentos(); track $index; let ultima = $last) {
        @if ($index) {
          <span class="sep" aria-hidden="true">›</span>
        }
        <button
          type="button"
          aria-haspopup="menu"
          [attr.aria-expanded]="abierta() === $index"
          [attr.aria-current]="ultima ? 'page' : null"
          [class.ultima]="ultima"
          [attr.title]="m.titulo ?? null"
          (click)="pulsar($event, $index)"
        >
          {{ m.nombre }}
        </button>
      }
    </nav>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .migas {
      display: flex;
      align-items: center;
      gap: 1px;
      min-width: 0;
      padding: 3px 10px;
      overflow: hidden;
      background: var(--win);
      border-bottom: 1px solid var(--line);
      font-size: 12px;
      color: var(--muted);
    }
    button {
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      padding: 2px 5px;
      border-radius: var(--r-xs);
      cursor: pointer;
      white-space: nowrap;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      &:hover,
      &[aria-expanded='true'] {
        background: var(--raised);
        color: var(--fg);
      }
      &:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: -2px;
      }
      &.ultima {
        color: var(--fg);
      }
    }
    .sep {
      flex: none;
      color: var(--faint);
      font-size: 11px;
    }
    /* Variante de barra propia: más alta y con la página actual en negrita. */
    :host(.grande) {
      .migas {
        min-height: 38px;
        padding: 5px 14px;
        background: var(--panel);
        font-size: 13px;
      }
      button {
        padding: 3px 7px;
      }
      button.ultima {
        flex-shrink: 0;
        max-width: 60%;
        font-weight: 600;
      }
      .sep {
        font-size: 12px;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MigasRuta {
  readonly segmentos = input.required<readonly SegmentoMiga[]>();
  /** Índice del segmento cuyo menú está abierto, para marcarlo. */
  readonly abierta = input<number | null>(null);
  readonly etiqueta = input('Ruta');
  /** Se pulsó un segmento: `caja` sirve para ubicar el menú debajo. */
  readonly abrir = output<{ indice: number; caja: DOMRect }>();

  protected pulsar(ev: MouseEvent, indice: number): void {
    const caja = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    this.abrir.emit({ indice, caja });
  }
}
