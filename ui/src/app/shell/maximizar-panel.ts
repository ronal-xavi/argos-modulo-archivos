import {
  ChangeDetectionStrategy,
  Component,
  Directive,
  computed,
  inject,
  input,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Icono } from '../shared/ui/icono/icono';
import { DisenoService } from './diseno.service';

/**
 * Marca el contenedor de un panel que se puede maximizar. Mientras su panel
 * está maximizado recibe `.panel-maximizado` (y `.en-pantalla`), que lo ponen
 * por encima del resto de la ventana. Estilos en `styles/_componentes.scss`.
 */
@Directive({
  selector: '[arPanelMaximizable]',
  host: {
    '[class.panel-maximizado]': 'modo() !== null',
    '[class.en-pantalla]': "modo() === 'pantalla'",
  },
})
export class PanelMaximizable {
  readonly arPanelMaximizable = input.required<string>();
  private readonly diseno = inject(DisenoService);
  protected readonly modo = computed(() => this.diseno.modoPanel(this.arPanelMaximizable()));
}

/**
 * Botones de maximizar de la cabecera de un panel, como `pmaxHtml` de la
 * maqueta: «Maximizar en la ventana» y «Pantalla completa»; ya maximizado,
 * el otro modo y «Restaurar» (también con `Esc`).
 */
@Component({
  selector: 'ar-maximizar-panel',
  imports: [Icono, NgTemplateOutlet],
  template: `
    @switch (modo()) {
      @case (null) {
        <button
          type="button"
          class="pm"
          title="Maximizar en la ventana"
          aria-label="Maximizar en la ventana"
          (click)="diseno.maximizarPanel(panel(), 'ventana')"
        >
          <ar-icono nombre="max_ventana" [tamano]="14" />
        </button>
        <button
          type="button"
          class="pm"
          title="Pantalla completa"
          aria-label="Pantalla completa"
          (click)="diseno.maximizarPanel(panel(), 'pantalla')"
        >
          <ar-icono nombre="max_pantalla" [tamano]="14" />
        </button>
      }
      @case ('ventana') {
        <button
          type="button"
          class="pm"
          title="Pasar a pantalla completa"
          aria-label="Pasar a pantalla completa"
          (click)="diseno.maximizarPanel(panel(), 'pantalla')"
        >
          <ar-icono nombre="max_pantalla" [tamano]="14" />
        </button>
        <ng-container [ngTemplateOutlet]="restaurar" />
      }
      @case ('pantalla') {
        <button
          type="button"
          class="pm"
          title="Maximizar solo en la ventana"
          aria-label="Maximizar solo en la ventana"
          (click)="diseno.maximizarPanel(panel(), 'ventana')"
        >
          <ar-icono nombre="max_ventana" [tamano]="14" />
        </button>
        <ng-container [ngTemplateOutlet]="restaurar" />
      }
    }
    <ng-template #restaurar>
      <button
        type="button"
        class="pm on"
        title="Restaurar (Esc)"
        aria-label="Restaurar (Esc)"
        (click)="diseno.restaurar()"
      >
        <ar-icono nombre="restaurar" [tamano]="14" />
      </button>
    </ng-template>
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 2px;
    }
    .pm {
      display: grid;
      place-items: center;
      width: 24px;
      height: 24px;
      padding: 0;
      border: 0;
      border-radius: var(--r-sm);
      background: none;
      color: var(--faint);
      cursor: pointer;

      &:hover {
        background: var(--raised);
        color: var(--fg);
      }

      &.on {
        color: var(--accent);
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MaximizarPanel {
  /** Mismo nombre que en `arPanelMaximizable` del contenedor. */
  readonly panel = input.required<string>();
  protected readonly diseno = inject(DisenoService);
  protected readonly modo = computed(() => this.diseno.modoPanel(this.panel()));
}
