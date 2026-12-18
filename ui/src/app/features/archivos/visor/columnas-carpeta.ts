import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { IconoArchivo } from '../icono-archivo';
import { tamano } from '../../../core/ipc/ipc.service';
import { Entrada } from '../../../core/ipc/tipos';
import { PreferenciasService } from '../../../core/preferencias/preferencias.service';
import { Icono } from '../../../shared/ui/icono/icono';
import { ArchivosStore } from '../archivos.store';
import { ArrastreArchivosService } from '../operaciones/arrastre-archivos';
import { AccionesElemento } from '../operaciones/acciones-elemento';
import {
  esTeclaMenu,
  MenuElemento,
  MenuElementoAbierto,
  menuDesde,
} from '../operaciones/menu-elemento';
import { iconoDe } from '../iconos-archivo';

interface Columna {
  /** Carpeta que lista la columna. */
  carpeta: string;
  /** `undefined` mientras se lee. */
  entradas: Entrada[] | undefined;
  error?: string;
  /** Ruta elegida en esta columna, si hay. */
  elegida: string | null;
}

let instancias = 0;

const FECHA = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Vista de columnas de una carpeta, como la del Finder: cada carpeta elegida
 * abre su contenido en la columna siguiente y un archivo elegido muestra una
 * columna de vista previa. Doble clic o `Enter` abre el archivo en una pestaña.
 * Teclado: `↑` `↓` dentro de la columna, `→` entra en la carpeta y `←` vuelve.
 */
@Component({
  selector: 'ar-columnas-carpeta',
  imports: [IconoArchivo, Icono, MenuElemento],
  template: `
    <div class="columnas" #contenedor>
      @for (col of columnas(); track col.carpeta; let c = $index) {
        <div
          class="columna"
          role="listbox"
          [attr.aria-label]="'Contenido de ' + (col.carpeta || 'la raíz')"
          [attr.data-soltar]="col.carpeta"
          [class.destino]="arrastre.destino() === col.carpeta"
        >
          @if (col.entradas; as entradas) {
            @for (e of entradas; track e.ruta) {
              <button
                type="button"
                role="option"
                class="fila"
                [class.elegida]="col.elegida === e.ruta"
                [class.activa]="col.elegida === e.ruta && c === columnaActiva()"
                [class.oculta]="e.oculto"
                [class.destino]="e.tipo === 'carpeta' && arrastre.destino() === e.ruta"
                [attr.data-soltar]="e.tipo === 'carpeta' ? e.ruta : col.carpeta"
                [attr.data-zona]="e.tipo === 'carpeta' ? zona : null"
                (pointerdown)="arrastre.iniciar($event, e)"
                [attr.aria-selected]="col.elegida === e.ruta"
                [attr.data-ruta]="e.ruta"
                [tabIndex]="tabIndice(col, e, c)"
                [title]="e.ruta"
                (click)="elegir(c, e)"
                (dblclick)="abrir(e)"
                (contextmenu)="abrirMenu($event, c, e)"
                (keydown)="teclado($event, c, e)"
              >
                <ar-icono-archivo [nombre]="e.nombre" [tipo]="e.tipo" [tamano]="14" />
                <span class="nm">{{ e.nombre }}</span>
                @if (e.protegido) {
                  <ar-icono class="candado" nombre="lock" [tamano]="12" />
                } @else if (e.tipo === 'carpeta') {
                  <ar-icono class="flecha" nombre="chevR" [tamano]="10" />
                }
              </button>
            } @empty {
              <p class="nota">Carpeta vacía</p>
            }
          } @else if (col.error) {
            <p class="nota" role="alert">{{ col.error }}</p>
          } @else {
            <p class="nota">Cargando…</p>
          }
        </div>
      }
      @if (archivoElegido(); as a) {
        <div class="columna previa" aria-label="Vista previa">
          <div class="icono-grande"><ar-icono-archivo [nombre]="a.nombre" [tamano]="48" /></div>
          <strong>{{ a.nombre }}</strong>
          <dl>
            <dt>Tamaño</dt>
            <dd>{{ tamano(a.tamano) }}</dd>
            @if (a.modificado) {
              <dt>Modificado</dt>
              <dd>{{ fecha(a.modificado) }}</dd>
            }
          </dl>
          @if (a.protegido) {
            <p class="nota">Contenido protegido: Argos no lo lee.</p>
          } @else {
            <button type="button" class="btn" (click)="abrir(a)">Abrir</button>
          }
        </div>
      }
    </div>
    <ar-menu-elemento [(abierto)]="menu" />
  `,
  styles: `
    :host {
      display: block;
      height: 100%;
      min-height: 0;
    }
    .columnas {
      display: flex;
      height: 100%;
      overflow-x: auto;
      overflow-y: hidden;
      border-top: 1px solid var(--line);
    }
    .columna.destino {
      background: var(--accent-soft);
    }
    .columna {
      flex: none;
      width: 240px;
      height: 100%;
      overflow-y: auto;
      padding: 4px;
      border-right: 1px solid var(--line);
    }
    .fila {
      display: flex;
      align-items: center;
      gap: 7px;
      width: 100%;
      padding: 3px 8px;
      border: 0;
      border-radius: var(--r-sm);
      background: none;
      color: var(--fg);
      font-size: 13px;
      text-align: left;
      cursor: default;

      &:hover {
        background: var(--raised);
      }
      &.elegida {
        background: var(--sel);
      }
      &.activa {
        background: var(--accent-strong);
        color: var(--accent-fg);
      }
      &.oculta {
        opacity: 0.6;
      }
      &.destino {
        outline: 1px dashed var(--accent);
        outline-offset: -1px;
        background: var(--accent-soft);
      }
      &:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: -2px;
      }
      ar-icono {
        flex: none;
        color: var(--muted);
      }
      &.activa ar-icono {
        color: inherit;
      }
    }
    .nm {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .nota {
      margin: 8px;
      color: var(--muted);
      font-size: 12px;
    }
    .previa {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      width: 260px;
      padding: 20px 14px;
      text-align: center;

      .icono-grande {
        color: var(--muted);
      }
      strong {
        word-break: break-all;
      }
      dl {
        display: grid;
        grid-template-columns: max-content 1fr;
        gap: 2px 10px;
        margin: 0;
        font-size: 12px;
        text-align: left;
      }
      dt {
        color: var(--muted);
      }
      dd {
        margin: 0;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ColumnasCarpeta {
  /** Carpeta de la primera columna (`''` es la raíz del workspace). */
  readonly carpeta = input.required<string>();

  private readonly store = inject(ArchivosStore);
  protected readonly arrastre = inject(ArrastreArchivosService);
  private readonly acciones = inject(AccionesElemento);
  /** Menú del clic derecho, el mismo del árbol. */
  protected readonly menu = signal<MenuElementoAbierto | null>(null);
  /** Identifica esta vista para abrir sus carpetas al detenerse encima al arrastrar. */
  protected readonly zona = `columnas-${++instancias}`;
  private readonly prefs = inject(PreferenciasService);
  private readonly contenedor = viewChild<ElementRef<HTMLElement>>('contenedor');

  protected readonly iconoDe = iconoDe;
  protected readonly tamano = tamano;
  protected readonly fecha = (ms: number) => FECHA.format(new Date(ms));

  /** Lo elegido en cada nivel, desde la primera columna. */
  private readonly camino = signal<string[]>([]);
  /** Columna con el foco, para pintar su elegida con el acento. */
  protected readonly columnaActiva = signal(0);

  protected readonly columnas = computed<Columna[]>(() => {
    const verOcultos = this.prefs.valores().verOcultos;
    const errores = this.store.erroresCarpeta();
    const camino = this.camino();
    const carpetas = [this.carpeta()];
    for (const ruta of camino) {
      if (this.store.entradaDe(ruta)?.tipo !== 'carpeta') break;
      carpetas.push(ruta);
    }
    return carpetas.map((carpeta, i) => {
      const hijos = this.store.hijosDe(carpeta);
      return {
        carpeta,
        entradas: hijos && ordenar(hijos.filter((e) => verOcultos || !e.oculto)),
        error: errores[carpeta],
        elegida: camino[i] ?? null,
      };
    });
  });

  /** Archivo elegido al final del camino: se muestra en la columna de vista previa. */
  protected readonly archivoElegido = computed(() => {
    const ultima = this.camino().at(-1);
    const entrada = ultima ? this.store.entradaDe(ultima) : undefined;
    return entrada?.tipo === 'archivo' ? entrada : null;
  });

  constructor() {
    // Otra carpeta: se empieza de nuevo.
    effect(() => {
      this.carpeta();
      untracked(() => {
        this.camino.set([]);
        this.columnaActiva.set(0);
      });
    });
    // Detenerse sobre una carpeta mientras se arrastra abre su columna, como el Finder.
    effect(() => {
      const detenido = this.arrastre.detenido();
      if (detenido?.zona !== this.zona) return;
      untracked(() => {
        const columna = this.columnas().findIndex((c) =>
          c.entradas?.some((e) => e.ruta === detenido.ruta),
        );
        const entrada = this.store.entradaDe(detenido.ruta);
        if (columna >= 0 && entrada) {
          this.camino.update((c) => [...c.slice(0, columna), entrada.ruta]);
          this.mostrarUltima();
        }
      });
    });
    // Lee las carpetas de las columnas que aún no están listadas.
    effect(() => {
      for (const col of this.columnas()) {
        if (col.entradas === undefined && !col.error) {
          const carpeta = col.carpeta;
          untracked(() => void this.store.cargarCarpeta(carpeta));
        }
      }
    });
  }

  protected tabIndice(col: Columna, e: Entrada, c: number): number {
    if (col.elegida) return col.elegida === e.ruta ? 0 : -1;
    return c === 0 && col.entradas?.[0]?.ruta === e.ruta ? 0 : -1;
  }

  protected elegir(columna: number, e: Entrada): void {
    if (this.arrastre.consumirClic()) return;
    this.camino.update((c) => [...c.slice(0, columna), e.ruta]);
    this.columnaActiva.set(columna);
    this.mostrarUltima();
  }

  protected abrir(e: Entrada): void {
    if (e.tipo === 'carpeta') this.store.verCarpeta(e.ruta);
    else if (!e.protegido) void this.store.abrir(e.ruta, false);
  }

  /** Clic derecho o `⇧F10`: elige la fila, como el Finder, y abre su menú. */
  protected abrirMenu(ev: MouseEvent | KeyboardEvent, columna: number, e: Entrada): void {
    ev.preventDefault();
    this.camino.update((c) => [...c.slice(0, columna), e.ruta]);
    this.columnaActiva.set(columna);
    this.mostrarUltima();
    this.menu.set(menuDesde(ev, e));
  }

  protected teclado(ev: KeyboardEvent, columna: number, e: Entrada): void {
    if (esTeclaMenu(ev)) {
      this.abrirMenu(ev, columna, e);
      return;
    }
    if (this.acciones.teclaPortapapeles(ev, e)) return;
    const entradas = this.columnas()[columna]?.entradas ?? [];
    const i = entradas.findIndex((x) => x.ruta === e.ruta);
    const ir = (c: number, destino: Entrada | undefined) => {
      if (!destino) return;
      ev.preventDefault();
      this.elegir(c, destino);
      this.enfocar(destino.ruta);
    };
    switch (ev.key) {
      case 'ArrowDown':
        ir(columna, entradas[i + 1]);
        break;
      case 'ArrowUp':
        ir(columna, entradas[i - 1]);
        break;
      case 'ArrowRight':
        if (e.tipo === 'carpeta') ir(columna + 1, this.columnas()[columna + 1]?.entradas?.[0]);
        break;
      case 'ArrowLeft': {
        const padre = this.camino()[columna - 1];
        const anterior = padre ? this.store.entradaDe(padre) : undefined;
        if (anterior) {
          ev.preventDefault();
          this.camino.update((c) => c.slice(0, columna));
          this.columnaActiva.set(columna - 1);
          this.enfocar(anterior.ruta);
        }
        break;
      }
      case 'Enter':
        ev.preventDefault();
        this.abrir(e);
        break;
    }
  }

  private enfocar(ruta: string): void {
    queueMicrotask(() => {
      const filas = this.contenedor()?.nativeElement.querySelectorAll<HTMLElement>('.fila') ?? [];
      [...filas].find((f) => f.dataset['ruta'] === ruta)?.focus();
    });
  }

  /** Como el Finder: la columna nueva queda a la vista. */
  private mostrarUltima(): void {
    requestAnimationFrame(() => {
      const el = this.contenedor()?.nativeElement;
      if (el) el.scrollLeft = el.scrollWidth;
    });
  }
}

/** Carpetas primero y luego archivos, por nombre. */
function ordenar(lista: readonly Entrada[]): Entrada[] {
  return [...lista].sort((a, b) =>
    a.tipo === b.tipo ? a.nombre.localeCompare(b.nombre) : a.tipo === 'carpeta' ? -1 : 1,
  );
}
