import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  ViewEncapsulation,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Icono } from '../../../shared/ui/icono/icono';

const RESALTADO = 'argos-busqueda';
const ACTUAL = 'argos-busqueda-actual';

/** Rangos del texto visible de `raiz` que contienen `termino`, sin distinguir mayúsculas. */
export function buscarEnTexto(raiz: Node, termino: string, mayusculas = false): Range[] {
  if (!termino) return [];
  const aguja = mayusculas ? termino : termino.toLowerCase();
  const rangos: Range[] = [];
  const recorrido = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
  for (let nodo = recorrido.nextNode(); nodo; nodo = recorrido.nextNode()) {
    const texto = nodo.nodeValue ?? '';
    const pajar = mayusculas ? texto : texto.toLowerCase();
    for (let i = pajar.indexOf(aguja); i >= 0; i = pajar.indexOf(aguja, i + aguja.length)) {
      const rango = document.createRange();
      rango.setStart(nodo, i);
      rango.setEnd(nodo, i + aguja.length);
      rangos.push(rango);
    }
  }
  return rangos;
}

/** Registro de resaltados del navegador (CSS Custom Highlight API), si existe. */
function registro(): HighlightRegistry | null {
  return typeof CSS !== 'undefined' && 'highlights' in CSS ? CSS.highlights : null;
}

/**
 * Buscar en la Vista (markdown renderizado) sin pasar al código: resalta todas las
 * coincidencias, marca la actual y la lleva a la vista. Enter / ⇧Enter, ⌘G / ⇧⌘G y Esc.
 */
@Component({
  selector: 'ar-buscar-vista',
  imports: [Icono],
  // Los ::highlight() se aplican al documento renderizado, fuera de este componente.
  encapsulation: ViewEncapsulation.None,
  template: `
    <div class="barra-buscar-vista" role="search" aria-label="Buscar en la vista">
      <input
        #campo
        class="inp"
        placeholder="Buscar en la vista"
        aria-label="Buscar en la vista"
        [value]="texto()"
        (input)="texto.set(campo.value)"
        (keydown)="teclado($event)"
      />
      <button
        type="button"
        class="tbtn"
        aria-label="Distinguir mayúsculas"
        [attr.aria-pressed]="mayusculas()"
        (click)="mayusculas.set(!mayusculas())"
      >
        Aa
      </button>
      <span class="cuenta" aria-live="polite">
        @if (texto()) {
          {{ total() ? actual() + 1 : 0 }} de {{ total() }}
        }
      </span>
      <button
        type="button"
        class="tbtn"
        aria-label="Coincidencia anterior"
        [disabled]="!total()"
        (click)="navegar(true)"
      >
        <ar-icono nombre="up" [tamano]="12" />
      </button>
      <button
        type="button"
        class="tbtn"
        aria-label="Siguiente coincidencia"
        [disabled]="!total()"
        (click)="navegar(false)"
      >
        <ar-icono nombre="down" [tamano]="12" />
      </button>
      <button type="button" class="tbtn" aria-label="Cerrar búsqueda" (click)="cerrar.emit()">
        <ar-icono nombre="x" [tamano]="12" />
      </button>
    </div>
  `,
  styles: `
    .barra-buscar-vista {
      display: flex;
      gap: 4px;
      align-items: center;
      padding: 5px 10px;
      background: var(--panel);
      border-bottom: 1px solid var(--line);
    }
    .barra-buscar-vista .inp {
      flex: 1;
      min-width: 7ch;
      height: calc(var(--row-h) + 2px);
      font-size: var(--normal, 13px);
    }
    .barra-buscar-vista .tbtn[aria-pressed='true'] {
      color: var(--fg);
      background: var(--accent-soft);
      border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
    }
    .barra-buscar-vista .cuenta {
      min-width: 72px;
      color: var(--muted);
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }
    ::highlight(argos-busqueda) {
      background-color: color-mix(in srgb, #f5c542 45%, transparent);
      color: inherit;
    }
    ::highlight(argos-busqueda-actual) {
      background-color: #f5a623;
      color: #1a1206;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuscarVista {
  /** Elemento con el documento renderizado. */
  readonly contenedor = input<HTMLElement>();
  /** Cambia cuando se vuelve a renderizar el documento (por ejemplo, el HTML del markdown). */
  readonly version = input<unknown>();
  readonly terminoInicial = input('');
  /** Sube en cada ⌘F: vuelve a enfocar el campo. */
  readonly solicitud = input(0);
  readonly cerrar = output<void>();

  protected readonly texto = signal('');
  protected readonly mayusculas = signal(false);
  protected readonly total = signal(0);
  protected readonly actual = signal(0);
  private rangos: Range[] = [];
  private readonly campo = viewChild<ElementRef<HTMLInputElement>>('campo');

  constructor() {
    effect(() => {
      const inicial = this.terminoInicial();
      this.solicitud();
      untracked(() => {
        if (inicial) this.texto.set(inicial);
        setTimeout(() => {
          const campo = this.campo()?.nativeElement;
          campo?.focus();
          campo?.select();
        });
      });
    });
    effect(() => {
      const raiz = this.contenedor();
      const termino = this.texto();
      const mayusculas = this.mayusculas();
      this.version();
      untracked(() => this.buscar(raiz, termino, mayusculas));
    });
    inject(DestroyRef).onDestroy(() => this.limpiar());
  }

  /** ⌘G y ⇧⌘G desde el visor. */
  navegar(atras: boolean): void {
    const n = this.rangos.length;
    if (!n) return;
    this.actual.update((i) => (i + (atras ? -1 : 1) + n) % n);
    this.marcarActual();
  }

  protected teclado(ev: KeyboardEvent): void {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      this.navegar(ev.shiftKey);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      this.cerrar.emit();
    }
  }

  private buscar(raiz: HTMLElement | undefined, termino: string, mayusculas: boolean): void {
    this.rangos = raiz ? buscarEnTexto(raiz, termino, mayusculas) : [];
    this.total.set(this.rangos.length);
    this.actual.set(0);
    const r = registro();
    if (r) {
      if (this.rangos.length) r.set(RESALTADO, new Highlight(...this.rangos));
      else r.delete(RESALTADO);
    }
    this.marcarActual();
  }

  private marcarActual(): void {
    const r = registro();
    const rango = this.rangos[this.actual()];
    if (!rango) {
      r?.delete(ACTUAL);
      return;
    }
    r?.set(ACTUAL, new Highlight(rango));
    const elemento = rango.startContainer.parentElement;
    elemento?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }

  private limpiar(): void {
    const r = registro();
    r?.delete(RESALTADO);
    r?.delete(ACTUAL);
  }
}
