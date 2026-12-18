import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  PendingTasks,
  signal,
  viewChild,
} from '@angular/core';
import { Icono } from '../../../shared/ui/icono/icono';
import { MaximizarPanel } from '../../../shell/maximizar-panel';
import { DisenoService } from '../../../shell/diseno.service';
import { carpetaLado, CompararService, etiquetaLado, rutaLado } from './comparar.service';
import type { VistaComparacion } from './vista-comparacion';

/** Comparación de dos textos, como `renderCompare` de la maqueta. */
@Component({
  selector: 'ar-comparar',
  imports: [Icono, MaximizarPanel],
  template: `
    @if (comparar.actual(); as actual) {
      @let opciones = comparar.opciones();
      <header class="cab">
        <span class="nombre">
          <span class="ico-diff"><ar-icono nombre="diff" [tamano]="15" /></span>
          <span [title]="rutaLado(actual.izquierda)">{{
            etiquetaLado(actual.izquierda, actual.derecha)
          }}</span>
          <span class="flecha">↔</span>
          <span [title]="rutaLado(actual.derecha)">{{
            etiquetaLado(actual.derecha, actual.izquierda)
          }}</span>
        </span>
        @if (!cargando() && !error()) {
          @if (total()) {
            <span class="pill ok" title="Líneas agregadas">+{{ agregadas() }}</span>
            <span class="pill bad" title="Líneas eliminadas">−{{ eliminadas() }}</span>
          } @else {
            <span class="pill muted">Idénticos</span>
          }
        }
        <div class="acciones">
          <div class="seg" role="group" aria-label="Presentación">
            <button
              type="button"
              [attr.aria-pressed]="opciones.modo === 'lado'"
              (click)="comparar.cambiarModo('lado')"
            >
              Lado a lado
            </button>
            <button
              type="button"
              [attr.aria-pressed]="opciones.modo === 'linea'"
              (click)="comparar.cambiarModo('linea')"
            >
              En línea
            </button>
          </div>
          <button
            type="button"
            class="tbtn"
            [attr.aria-pressed]="opciones.espacios"
            title="No contar diferencias de espacios y sangría"
            (click)="comparar.alternarEspacios()"
          >
            Ignorar espacios
          </button>
          <span class="vsep"></span>
          <button
            type="button"
            class="tbtn ic"
            title="Cambio anterior (⇧F7)"
            aria-label="Cambio anterior"
            [disabled]="!total()"
            (click)="navegar(-1)"
          >
            <ar-icono nombre="up" [tamano]="14" />
          </button>
          <span class="contador" aria-live="polite">{{ contador() }}</span>
          <button
            type="button"
            class="tbtn ic"
            title="Cambio siguiente (F7)"
            aria-label="Cambio siguiente"
            [disabled]="!total()"
            (click)="navegar(1)"
          >
            <ar-icono nombre="down" [tamano]="14" />
          </button>
          <span class="vsep"></span>
          <button
            type="button"
            class="tbtn ic"
            title="Intercambiar lados"
            aria-label="Intercambiar lados"
            (click)="comparar.intercambiar()"
          >
            <ar-icono nombre="swap" [tamano]="14" />
          </button>
          <button
            type="button"
            class="tbtn"
            title="Cerrar la comparación (Esc)"
            (click)="comparar.cerrar()"
          >
            <ar-icono nombre="x" [tamano]="14" />Cerrar
          </button>
          <ar-maximizar-panel [panel]="panel()" />
        </div>
      </header>
      @if (opciones.modo === 'lado') {
        <div class="lados">
          <span [title]="rutaLado(actual.izquierda)"
            >{{ etiquetaLado(actual.izquierda, actual.derecha)
            }}<small>{{ carpetaLado(actual.izquierda) }}</small></span
          >
          <span [title]="rutaLado(actual.derecha)"
            >{{ etiquetaLado(actual.derecha, actual.izquierda)
            }}<small>{{ carpetaLado(actual.derecha) }}</small></span
          >
        </div>
      }
      @if (error()) {
        <p class="aviso" role="alert">No se pudo cargar la comparación</p>
      } @else if (!cargando() && !total()) {
        <p class="iguales">
          Los archivos son idénticos{{ opciones.espacios ? ' si se ignoran los espacios' : '' }}.
        </p>
      }
    }
    <div class="contenido" #contenido></div>
  `,
  styles: `
    :host {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-height: 0;
      min-width: 0;
    }
    .cab {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 9px 14px;
      border-bottom: 1px solid var(--line);
      flex-wrap: wrap;
    }
    .nombre {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
      font-weight: 600;
      font-size: 14px;
      color: var(--fg);

      span {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    }
    .ico-diff {
      display: grid;
      color: var(--accent);
    }
    .nombre .flecha {
      color: var(--faint);
      font-weight: 400;
      overflow: visible;
    }
    .acciones {
      display: flex;
      align-items: center;
      gap: 4px;
      margin-left: auto;
      flex-wrap: wrap;
    }
    .vsep {
      width: 1px;
      align-self: stretch;
      background: var(--line);
      margin: 2px;
    }
    .tbtn.ic {
      padding: 4px 6px;
    }
    .contador {
      font-family: var(--f-mono);
      font-size: 12px;
      color: var(--muted);
    }
    .lados {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      background: var(--panel);
      border-bottom: 1px solid var(--line);
      font-size: 12px;

      span {
        padding: 6px 12px 6px 44px;
        font-weight: 600;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      span + span {
        border-left: 1px solid var(--line);
      }
      small {
        margin-left: 8px;
        font-weight: 400;
        color: var(--muted);
        font-family: var(--f-mono);
        font-size: 11.5px;
      }
    }
    .iguales {
      margin: 12px 16px;
      padding: 8px 12px;
      border: 1px solid color-mix(in srgb, var(--ok) 40%, var(--line));
      background: color-mix(in srgb, var(--ok) 8%, var(--win));
      border-radius: var(--r-lg);
      font-size: 13px;
    }
    .aviso {
      padding: 18px;
      margin: 0;
      color: var(--muted);
    }
    .contenido {
      flex: 1;
      min-height: 0;
    }
  `,
  host: { '(document:keydown)': 'atajo($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Comparar {
  protected readonly comparar = inject(CompararService);
  private readonly diseno = inject(DisenoService);
  /** Nombre del panel para maximizar; el mismo que usa el visor que la contiene. */
  readonly panel = input('vista');
  private readonly contenido = viewChild<ElementRef<HTMLElement>>('contenido');
  protected readonly indice = signal(-1);
  protected readonly total = signal(0);
  protected readonly agregadas = signal(0);
  protected readonly eliminadas = signal(0);
  protected readonly cargando = signal(true);
  protected readonly error = signal(false);
  private readonly tareas = inject(PendingTasks);
  private vista?: VistaComparacion;

  protected readonly etiquetaLado = etiquetaLado;
  protected readonly rutaLado = rutaLado;
  protected readonly carpetaLado = carpetaLado;

  protected readonly contador = computed(() => {
    const total = this.total();
    if (!total || this.cargando()) return '';
    const indice = this.indice();
    return indice < 0
      ? `${total} ${total === 1 ? 'cambio' : 'cambios'}`
      : `${indice + 1} de ${total}`;
  });

  constructor() {
    effect((limpiar) => {
      const actual = this.comparar.actual();
      const opciones = this.comparar.opciones();
      const padre = this.contenido()?.nativeElement;
      if (!actual || !padre) return;
      this.indice.set(-1);
      this.total.set(0);
      this.error.set(false);
      this.cargando.set(true);
      let vigente = true;
      let liberar: (() => void) | undefined;
      limpiar(() => {
        vigente = false;
        liberar?.();
      });
      this.tareas.run(async () => {
        try {
          const { crearVistaComparacion } = await import('./vista-comparacion');
          if (!vigente) return;
          const vista = crearVistaComparacion(actual, opciones, padre);
          this.vista = vista;
          vista.dom.style.height = '100%';
          vista.dom.style.overflow = 'auto';
          this.total.set(vista.bloques.length);
          this.agregadas.set(vista.agregadas);
          this.eliminadas.set(vista.eliminadas);
          const quitar = this.comparar.registrarNavegacion(
            (paso) => this.navegar(paso),
            vista.bloques.length > 0,
          );
          liberar = () => {
            quitar();
            vista.destroy();
            this.vista = undefined;
          };
        } catch {
          if (vigente) this.error.set(true);
        } finally {
          if (vigente) this.cargando.set(false);
        }
      });
    });
  }

  protected navegar(paso: 1 | -1): void {
    const vista = this.vista;
    if (!vista?.bloques.length) return;
    const indice = indiceCambio(this.indice(), paso, vista.bloques.length);
    this.indice.set(indice);
    vista.ir(indice);
  }

  protected atajo(ev: KeyboardEvent): void {
    if (ev.defaultPrevented || ev.isComposing || !this.comparar.actual()) return;
    if (this.vista && ev.key === 'F7' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      ev.preventDefault();
      this.navegar(ev.shiftKey ? -1 : 1);
    } else if (ev.key === 'Escape' && !this.diseno.hayMaximizado() && !enOtraCapa(ev.target)) {
      // Como la maqueta: Esc cierra la comparación salvo que haya un panel maximizado,
      // un menú o un diálogo abiertos, que se cierran primero.
      ev.preventDefault();
      this.comparar.cerrar();
    }
  }
}

function enOtraCapa(objetivo: EventTarget | null): boolean {
  return (
    objetivo instanceof Element &&
    !!objetivo.closest('dialog, [role="menu"], [role="dialog"], ar-paleta, input, textarea')
  );
}

export function indiceCambio(indice: number, paso: 1 | -1, total: number): number {
  if (!total) return -1;
  if (indice < 0) return paso === 1 ? 0 : total - 1;
  return (indice + paso + total) % total;
}
