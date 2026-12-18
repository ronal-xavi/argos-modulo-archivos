import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { IconoArchivo } from '../icono-archivo';
import { ErrorArgos } from '../../../core/ipc/tipos';
import { Icono } from '../../../shared/ui/icono/icono';
import { ItemMenu, MenuContextual } from '../../../shared/ui/menu-contextual/menu-contextual';
import { AvisosService } from '../../../shell/avisos.service';
import { RevelarService } from '../arbol/revelar';
import { ArchivosStore, Pestana } from '../archivos.store';
import { CompararService } from '../comparar/comparar.service';
import { iconoDe } from '../iconos-archivo';
import {
  ejecutarComparar,
  esAplicacionExterna,
  esIdComparar,
  itemAbrirCon,
  itemCompararCon,
} from '../menus-archivo';
import { OperacionesService } from '../operaciones/operaciones.service';

/** Atajo que cierra la pestaña actual (decisión D-2). */
export const ATAJO_CERRAR = '⌘W';

/**
 * Barra de pestañas: vista previa en cursiva, fijadas al inicio con su botón
 * para desfijar, y el punto de cambios sin guardar en lugar de la ×.
 */
@Component({
  selector: 'ar-pestanas',
  imports: [IconoArchivo, Icono, MenuContextual],
  template: `
    <div class="barra" role="tablist" aria-label="Archivos abiertos">
      @for (p of pestanas(); track p.ruta; let i = $index) {
        <div
          class="pestana"
          role="tab"
          tabindex="0"
          [tabIndex]="activa() === p.ruta || (!hayActiva() && i === 0) ? 0 : -1"
          [class.previa]="p.previa"
          [class.fijada]="p.fijada"
          [class.sep]="p.fijada && !pestanas()[i + 1]?.fijada"
          [class.sucia]="store.sucias().has(p.ruta)"
          [class.arrastrada]="arrastrada() === p.ruta"
          [attr.aria-selected]="activa() === p.ruta"
          [attr.data-ruta]="p.ruta"
          [attr.title]="titulo(p)"
          (pointerdown)="iniciarArrastre($event, p.ruta)"
          (click)="store.activar(p.ruta)"
          (contextmenu)="abrirMenu($event, p)"
          (keydown)="teclado($event)"
          (dblclick)="store.mantener(p.ruta)"
          (auxclick)="$event.button === 1 && store.cerrar(p.ruta)"
        >
          <span class="ic"
            ><ar-icono-archivo
              [nombre]="p.nombre"
              [tipo]="p.carpeta ? 'carpeta' : 'archivo'"
              [tamano]="14"
          /></span>
          <span class="nm">{{ p.nombre }}</span>
          @if (carpetaSiRepetida(p); as carpeta) {
            <small class="carpeta">{{ carpeta }}</small>
          }
          @if (p.fijada) {
            <button
              class="pin"
              type="button"
              tabindex="-1"
              title="Desfijar"
              [attr.aria-label]="'Desfijar ' + p.nombre"
              (click)="desfijar($event, p)"
            >
              <ar-icono nombre="pin" [tamano]="12" />
              @if (store.sucias().has(p.ruta)) {
                <span class="cambio" aria-hidden="true"></span>
              }
            </button>
          } @else {
            <button
              class="x"
              type="button"
              tabindex="-1"
              [attr.aria-label]="
                'Cerrar ' + p.nombre + (store.sucias().has(p.ruta) ? ' (cambios sin guardar)' : '')
              "
              [title]="'Cerrar (' + atajoCerrar + ')'"
              (click)="cerrar($event, p)"
            >
              @if (store.sucias().has(p.ruta)) {
                <span class="cambio" aria-hidden="true"></span>
              }
              <span class="xi"><ar-icono nombre="x" [tamano]="12" /></span>
            </button>
          }
        </div>
      }
    </div>
    @if (menu(); as abierto) {
      <ar-menu-contextual
        [items]="itemsMenu()"
        [titulo]="abierto.nombre"
        [x]="abierto.x"
        [y]="abierto.y"
        (elegido)="ejecutarMenu($event)"
        (cerrar)="cerrarMenu()"
      />
    }
    @if (rutaCierre(); as ruta) {
      <dialog
        #confirmacion
        class="confirmacion"
        aria-labelledby="confirmar-titulo"
        (cancel)="store.cancelarCierre()"
      >
        <h2 id="confirmar-titulo">Guardar cambios</h2>
        <p>«{{ ruta }}» tiene cambios sin guardar.</p>
        @if (estadoCierre(); as estado) {
          @if (estado.errorGuardado; as mensaje) {
            <p class="error" role="alert">{{ mensaje }}</p>
          }
          <div class="botones">
            <button type="button" class="btn" autofocus (click)="store.cancelarCierre()">
              Cancelar
            </button>
            <button
              type="button"
              class="btn"
              [disabled]="estado.guardando"
              (click)="store.confirmarCierre(false)"
            >
              Descartar y cerrar
            </button>
            <button
              type="button"
              class="btn primary"
              [disabled]="estado.guardando"
              (click)="store.confirmarCierre(true)"
            >
              {{ estado.guardando ? 'Guardando…' : 'Guardar y cerrar' }}
            </button>
          </div>
        }
      </dialog>
    }
  `,
  styleUrl: './pestanas.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Pestanas {
  protected readonly store = inject(ArchivosStore);
  private readonly comparar = inject(CompararService);
  private readonly operaciones = inject(OperacionesService);
  private readonly avisos = inject(AvisosService);
  private readonly revelar = inject(RevelarService);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly grupo = input<number>();
  readonly arrastrable = input(false);
  readonly permiteDesacoplar = input(false);
  /** Ruta de la pestaña que se está arrastrando: se pinta atenuada. */
  readonly arrastrada = input<string | null>(null);
  readonly desacoplar = output<string>();
  readonly arrastrar = output<{ ruta: string; evento: PointerEvent }>();

  protected readonly iconoDe = iconoDe;
  protected readonly atajoCerrar = ATAJO_CERRAR;

  protected readonly pestanas = computed(() => {
    const grupo = this.grupo();
    return grupo === undefined ? this.store.pestanas() : this.store.pestanasDe(grupo);
  });
  protected readonly activa = computed(() => {
    const grupo = this.grupo();
    return grupo === undefined ? this.store.activa() : this.store.activaDe(grupo);
  });
  protected readonly hayActiva = computed(() =>
    this.pestanas().some((p) => p.ruta === this.activa()),
  );
  protected readonly rutaCierre = computed(() => {
    const ruta = this.store.confirmacionCierre();
    const grupo = this.grupo();
    return ruta && (grupo === undefined || grupo === this.store.grupos.grupoDe(ruta)) ? ruta : null;
  });

  protected readonly menu = signal<{ ruta: string; nombre: string; x: number; y: number } | null>(
    null,
  );
  private readonly confirmacion = viewChild<ElementRef<HTMLDialogElement>>('confirmacion');

  protected readonly estadoCierre = computed(() => {
    const ruta = this.store.confirmacionCierre();
    const estado = ruta ? this.store.estadoDe(ruta) : undefined;
    return estado?.estado === 'listo' ? estado : null;
  });

  /** Nombres que se repiten en la barra: esas pestañas muestran también su carpeta. */
  private readonly repetidos = computed(() => {
    const vistos = new Map<string, number>();
    for (const p of this.pestanas()) vistos.set(p.nombre, (vistos.get(p.nombre) ?? 0) + 1);
    return new Set([...vistos].filter(([, n]) => n > 1).map(([nombre]) => nombre));
  });

  /** Opciones del menú en el orden de la maqueta (`tabItems`). */
  protected readonly itemsMenu = computed<ItemMenu[]>(() => {
    const ruta = this.menu()?.ruta;
    if (!ruta) return [];
    const lista = this.pestanas();
    const indice = lista.findIndex((p) => p.ruta === ruta);
    const actual = lista[indice];
    const elegida = this.comparar.elegida();
    const estado = this.store.estadoDe(ruta);
    const protegido = estado?.estado === 'error' && estado.error.codigo === 'protegido';
    const sinOtras = !lista.some((p) => p.ruta !== ruta && !p.fijada);
    const sinDerecha = !lista.slice(indice + 1).some((p) => !p.fijada);
    const items: ItemMenu[] = [
      { id: 'cerrar', etiqueta: 'Cerrar', icono: 'x', atajo: ATAJO_CERRAR },
      {
        id: 'otras',
        etiqueta: 'Cerrar las demás',
        icono: 'x',
        deshabilitado: sinOtras,
        motivo: sinOtras ? 'No hay otras pestañas por cerrar (las fijadas se quedan)' : undefined,
      },
      {
        id: 'derecha',
        etiqueta: 'Cerrar las de la derecha',
        icono: 'x',
        deshabilitado: sinDerecha,
        motivo: sinDerecha ? 'No hay pestañas a la derecha' : undefined,
      },
      { id: 'todas', etiqueta: 'Cerrar todas', icono: 'x' },
      {
        id: 'fijar',
        etiqueta: actual?.fijada ? 'Desfijar pestaña' : 'Fijar pestaña',
        icono: 'pin',
        separador: true,
      },
    ];
    if (actual?.previa) items.push({ id: 'mantener', etiqueta: 'Mantener abierta', icono: 'pick' });
    items.push(
      {
        id: 'dividir-derecha',
        etiqueta: 'Dividir a la derecha',
        icono: 'split',
        separador: !!actual?.previa,
      },
      { id: 'dividir-abajo', etiqueta: 'Dividir abajo', icono: 'split' },
      {
        id: 'desacoplar',
        etiqueta: 'Mover a una ventana nueva',
        icono: 'undock',
        deshabilitado: !this.permiteDesacoplar() || !!actual?.carpeta,
        motivo: actual?.carpeta
          ? 'Las carpetas se ven en la ventana principal'
          : this.permiteDesacoplar()
            ? undefined
            : 'Solo en la app de escritorio',
      },
      {
        ...itemCompararCon(ruta, {
          motivo: actual?.carpeta ? 'Las carpetas no se comparan' : this.comparar.motivo(ruta),
          elegida: elegida?.workspace === this.store.workspaceId() ? elegida.ruta : null,
          conCambios: this.store.sucias().has(ruta),
        }),
        separador: true,
      },
      itemAbrirCon(protegido),
      { id: 'copiar', etiqueta: 'Copiar ruta', icono: 'copy', separador: true },
      { id: 'revelar', etiqueta: 'Mostrar en el explorador', icono: 'dir' },
    );
    return items;
  });

  constructor() {
    afterRenderEffect(() => {
      const dialogo = this.confirmacion()?.nativeElement;
      if (dialogo && !dialogo.open) dialogo.showModal?.();
    });
  }

  protected titulo(p: Pestana): string {
    return (
      p.ruta +
      (p.previa ? ' (vista previa)' : '') +
      (p.fijada ? ' (fijada)' : '') +
      (this.store.sucias().has(p.ruta) ? ' · sin guardar' : '')
    );
  }

  protected carpetaSiRepetida(p: Pestana): string | null {
    if (!this.repetidos().has(p.nombre) || !p.ruta.includes('/')) return null;
    return p.ruta.split('/').at(-2) ?? null;
  }

  protected iniciarArrastre(evento: PointerEvent, ruta: string): void {
    if (
      !this.arrastrable() ||
      !evento.isPrimary ||
      evento.button !== 0 ||
      (evento.target as HTMLElement).closest('button')
    )
      return;
    this.arrastrar.emit({ ruta, evento });
  }

  protected abrirMenu(ev: MouseEvent, p: Pestana): void {
    ev.preventDefault();
    const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    this.menu.set({
      ruta: p.ruta,
      nombre: p.nombre,
      x: ev.clientX || rect.left + 12,
      y: ev.clientY || rect.bottom,
    });
  }

  /** Cierra el menú y devuelve el foco a su pestaña. */
  protected cerrarMenu(): void {
    const ruta = this.menu()?.ruta;
    this.menu.set(null);
    if (ruta) this.enfocar(ruta);
  }

  protected ejecutarMenu(id: string): void {
    const ruta = this.menu()?.ruta;
    if (!ruta) return;
    this.menu.set(null);
    if (esIdComparar(id)) {
      void ejecutarComparar(id, ruta, this.comparar);
      return;
    }
    if (esAplicacionExterna(id)) {
      this.operaciones
        .abrirCon(ruta, id)
        .catch((e: unknown) => this.avisos.avisar(ErrorArgos.desde(e).message, 'bad'));
      this.enfocar(ruta);
      return;
    }
    switch (id) {
      case 'cerrar':
        this.store.cerrar(ruta);
        break;
      case 'otras':
        this.store.activar(ruta);
        this.store.cerrarOtras(ruta);
        break;
      case 'derecha': {
        const lista = this.pestanas();
        const indice = lista.findIndex((p) => p.ruta === ruta);
        if (lista.slice(indice + 1).some((p) => p.ruta === this.activa())) this.store.activar(ruta);
        this.store.cerrarDerecha(ruta);
        break;
      }
      case 'todas':
        this.store.enfocarGrupo(this.store.grupos.grupoDe(ruta));
        this.store.cerrarTodas();
        break;
      case 'copiar':
        this.operaciones.copiarRuta(ruta).then(
          () => this.avisos.avisar('Ruta copiada', 'ok'),
          (e: unknown) => this.avisos.avisar(ErrorArgos.desde(e).message, 'bad'),
        );
        break;
      case 'revelar':
        void this.revelar.revelar(ruta);
        return;
      case 'fijar':
        this.alternarFijada(ruta);
        break;
      case 'mantener':
        this.store.mantener(ruta);
        break;
      case 'dividir-derecha':
        this.store.dividirGrupo('derecha', ruta);
        break;
      case 'dividir-abajo':
        this.store.dividirGrupo('abajo', ruta);
        break;
      case 'desacoplar':
        this.desacoplar.emit(ruta);
        break;
    }
    const foco = this.store.pestanas().some((p) => p.ruta === ruta) ? ruta : this.store.activa();
    if (foco && !this.store.confirmacionCierre()) queueMicrotask(() => this.enfocar(foco));
  }

  protected desfijar(ev: Event, p: Pestana): void {
    ev.stopPropagation();
    this.alternarFijada(p.ruta);
  }

  private alternarFijada(ruta: string): void {
    this.store.alternarFijada(ruta);
    const pestana = this.store.pestanas().find((p) => p.ruta === ruta);
    if (!pestana) return;
    this.avisos.avisar(
      pestana.fijada ? `«${pestana.nombre}» fijada` : `«${pestana.nombre}» ya no está fijada`,
      'ok',
    );
  }

  protected cerrar(ev: Event, p: Pestana): void {
    ev.stopPropagation();
    this.store.cerrar(p.ruta);
  }

  /** ← y → cambian de pestaña, Enter la activa, Supr la cierra y ⇧F10 abre el menú. */
  protected teclado(ev: KeyboardEvent): void {
    const actual = (ev.target as HTMLElement).closest<HTMLElement>('[data-ruta]');
    if (!actual) return;
    const ruta = actual.dataset['ruta'] ?? '';
    const lista = this.pestanas();
    const i = lista.findIndex((p) => p.ruta === ruta);
    if ((ev.key === 'F10' && ev.shiftKey) || ev.key === 'ContextMenu') {
      ev.preventDefault();
      const rect = actual.getBoundingClientRect();
      this.menu.set({ ruta, nombre: lista[i]?.nombre ?? ruta, x: rect.left + 12, y: rect.bottom });
    } else if (ev.target !== actual) {
      return;
    } else if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
      ev.preventDefault();
      const destino = lista[(i + (ev.key === 'ArrowRight' ? 1 : -1) + lista.length) % lista.length];
      this.store.activar(destino.ruta);
      queueMicrotask(() => this.enfocar(destino.ruta));
    } else if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      this.store.activar(ruta);
    } else if (ev.key === 'Delete' || ev.key === 'Backspace') {
      ev.preventDefault();
      this.store.cerrar(ruta);
    }
  }

  private enfocar(ruta: string): void {
    Array.from(this.el.nativeElement.querySelectorAll<HTMLElement>('[data-ruta]'))
      .find((tab) => tab.dataset['ruta'] === ruta)
      ?.focus();
  }
}
