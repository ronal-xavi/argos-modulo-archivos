import { ChangeDetectionStrategy, Component, computed, inject, model } from '@angular/core';
import { Entrada } from '../../../core/ipc/tipos';
import { MenuContextual } from '../../../shared/ui/menu-contextual/menu-contextual';
import { AccionesElemento } from './acciones-elemento';

export interface MenuElementoAbierto {
  entrada: Entrada;
  x: number;
  y: number;
  /** Lo que lo abrió: recupera el foco al cerrar. */
  origen?: HTMLElement | null;
}

/** Posición del menú: el puntero con el clic derecho, o bajo el elemento con `⇧F10`. */
export function menuDesde(ev: MouseEvent | KeyboardEvent, entrada: Entrada): MenuElementoAbierto {
  const origen = ev.currentTarget instanceof HTMLElement ? ev.currentTarget : null;
  if (ev instanceof MouseEvent) return { entrada, x: ev.clientX, y: ev.clientY, origen };
  const caja = origen?.getBoundingClientRect();
  return { entrada, x: (caja?.left ?? 0) + 12, y: caja?.bottom ?? 0, origen };
}

/** `⇧F10` o la tecla de menú abren el menú contextual desde el teclado. */
export function esTeclaMenu(ev: KeyboardEvent): boolean {
  return (ev.key === 'F10' && ev.shiftKey) || ev.key === 'ContextMenu';
}

/**
 * El menú del clic derecho de un archivo o carpeta fuera del árbol (vista de
 * columnas y cuadrícula), con las mismas opciones que el árbol.
 */
@Component({
  selector: 'ar-menu-elemento',
  imports: [MenuContextual],
  template: `
    @if (abierto(); as m) {
      <ar-menu-contextual
        [items]="items()"
        [titulo]="m.entrada.nombre"
        [x]="m.x"
        [y]="m.y"
        (elegido)="elegir($event)"
        (cerrar)="cerrar()"
      />
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MenuElemento {
  private readonly acciones = inject(AccionesElemento);
  readonly abierto = model<MenuElementoAbierto | null>(null);

  protected readonly items = computed(() => {
    const m = this.abierto();
    return m ? this.acciones.items(m.entrada) : [];
  });

  protected elegir(id: string): void {
    const m = this.abierto();
    if (!m) return;
    this.cerrar();
    void this.acciones.ejecutar(id, m.entrada);
  }

  protected cerrar(): void {
    const m = this.abierto();
    this.abierto.set(null);
    m?.origen?.focus();
  }
}
