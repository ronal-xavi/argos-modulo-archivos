import { Injectable, inject } from '@angular/core';
import { Entrada, ErrorArgos } from '../../../core/ipc/tipos';
import { ItemMenu } from '../../../shared/ui/menu-contextual/menu-contextual';
import { AvisosService } from '../../../shell/avisos.service';
import { DisenoService } from '../../../shell/diseno.service';
import { ArchivosStore, PedidoArbol } from '../archivos.store';
import { CompararService } from '../comparar/comparar.service';
import {
  EstadoComparar,
  IdComparar,
  ejecutarComparar,
  itemAbrirCon,
  itemCompararCon,
} from '../menus-archivo';
import { TransferirService } from './arrastre-archivos';
import { OperacionesService } from './operaciones.service';

/** Opciones del menú según sea archivo, carpeta o archivo protegido. */
export function itemsDe(
  entrada: Entrada,
  comparar: EstadoComparar & { pegable?: boolean } = {},
): ItemMenu[] {
  const esCarpeta = entrada.tipo === 'carpeta';
  const bloqueado = entrada.protegido;
  const abrirCon = itemAbrirCon(bloqueado);
  const comunes: ItemMenu[] = [
    {
      id: 'cortar',
      etiqueta: 'Cortar',
      icono: 'cut',
      atajo: '⌘X',
      separador: true,
      deshabilitado: bloqueado,
    },
    {
      id: 'copiar-elemento',
      etiqueta: 'Copiar',
      icono: 'copy',
      atajo: '⌘C',
      deshabilitado: bloqueado,
    },
    {
      id: 'pegar',
      etiqueta: 'Pegar',
      icono: 'paste',
      atajo: '⌘V',
      deshabilitado: !comparar.pegable,
      motivo: comparar.pegable ? undefined : 'Primero corta o copia un archivo o carpeta',
    },
    { id: 'copiar', etiqueta: 'Copiar ruta', icono: 'copy', separador: true },
    {
      id: 'renombrar',
      etiqueta: 'Renombrar',
      icono: 'edit',
      atajo: 'F2',
      deshabilitado: bloqueado,
    },
    { id: 'papelera', etiqueta: 'Mover a la Papelera', icono: 'trash', deshabilitado: bloqueado },
  ];
  const nuevaPestana: ItemMenu = {
    id: 'nueva-pestana',
    etiqueta: 'Abrir en una pestaña nueva',
    icono: 'plus',
    deshabilitado: bloqueado,
  };
  if (esCarpeta) {
    return [
      nuevaPestana,
      abrirCon,
      { id: 'terminal', etiqueta: 'Abrir terminal aquí', icono: 'term' },
      { id: 'nuevo-archivo', etiqueta: 'Nuevo archivo', icono: 'file', separador: true },
      { id: 'nueva-carpeta', etiqueta: 'Nueva carpeta', icono: 'dir' },
      ...comunes,
    ];
  }
  return [
    { id: 'abrir', etiqueta: 'Abrir', icono: 'open' },
    nuevaPestana,
    abrirCon,
    itemCompararCon(entrada.ruta, comparar),
    ...comunes,
  ];
}

/** Lo que se hace en la fila del árbol: desde otra vista se le pide al árbol. */
const EN_EL_ARBOL: ReadonlySet<string> = new Set<PedidoArbol['accion']>([
  'renombrar',
  'papelera',
  'nuevo-archivo',
  'nueva-carpeta',
]);

/**
 * El menú del clic derecho de un archivo o carpeta, igual en el árbol, la vista
 * de columnas y la cuadrícula: sus opciones y lo que hace cada una.
 */
@Injectable({ providedIn: 'root' })
export class AccionesElemento {
  private readonly store = inject(ArchivosStore);
  private readonly operaciones = inject(OperacionesService);
  private readonly transferir = inject(TransferirService);
  private readonly comparar = inject(CompararService);
  private readonly avisos = inject(AvisosService);
  private readonly diseno = inject(DisenoService);

  /** Opciones para `entrada` con el estado actual (comparar, cambios, portapapeles). */
  items(entrada: Entrada): ItemMenu[] {
    const elegida = this.comparar.elegida();
    return itemsDe(entrada, {
      motivo: this.comparar.motivo(entrada.ruta),
      elegida: elegida?.workspace === this.store.workspaceId() ? elegida.ruta : null,
      conCambios: this.store.sucias().has(entrada.ruta),
      pegable: !!this.operaciones.portapapeles(),
    });
  }

  /** `⌘X`, `⌘C` y `⌘V` sobre un elemento, como en el árbol. Devuelve si lo atendió. */
  teclaPortapapeles(ev: KeyboardEvent, entrada: Entrada): boolean {
    if (!(ev.metaKey || ev.ctrlKey) || ev.altKey || ev.shiftKey) return false;
    const id = { KeyX: 'cortar', KeyC: 'copiar-elemento', KeyV: 'pegar' }[ev.code];
    if (!id || (id !== 'pegar' && entrada.protegido)) return false;
    // Sin nada cortado o copiado, ⌘V sigue su camino, como en el árbol.
    if (id === 'pegar' && !this.operaciones.portapapeles()) return false;
    ev.preventDefault();
    void this.ejecutar(id, entrada);
    return true;
  }

  /** Renombrar, Papelera y Nuevo se hacen en la fila del árbol. */
  esDelArbol(id: string): id is PedidoArbol['accion'] {
    return EN_EL_ARBOL.has(id);
  }

  async ejecutar(id: string, entrada: Entrada): Promise<void> {
    try {
      switch (id) {
        case 'abrir':
          await this.store.abrir(entrada.ruta, false);
          break;
        case 'nueva-pestana':
          if (entrada.tipo === 'carpeta') this.store.abrirCarpeta(entrada.ruta, false);
          else await this.store.abrir(entrada.ruta, false);
          break;
        case 'cortar':
        case 'copiar-elemento':
          this.operaciones.portapapeles.set({
            ruta: entrada.ruta,
            modo: id === 'cortar' ? 'cortar' : 'copiar',
          });
          break;
        case 'pegar':
          await this.transferir.pegarEn(entrada);
          break;
        case 'copiar':
          await this.operaciones.copiarRuta(entrada.ruta);
          this.avisos.avisar('Ruta copiada', 'ok');
          break;
        case 'vscode':
        case 'idea':
          await this.operaciones.abrirCon(entrada.ruta, id);
          break;
        case 'terminal':
          await this.operaciones.abrirTerminal(entrada.ruta);
          break;
        case 'cmp-archivo':
        case 'cmp-pc':
        case 'cmp-elegida':
        case 'cmp-guardada':
          // La comparación necesita el archivo abierto en una pestaña: se abre primero.
          await this.store.abrir(entrada.ruta, false);
          await ejecutarComparar(id as IdComparar, entrada.ruta, this.comparar);
          break;
        case 'cmp-elegir':
          await ejecutarComparar(id, entrada.ruta, this.comparar);
          break;
        default:
          if (this.esDelArbol(id)) this.pedirAlArbol(id, entrada.ruta);
      }
    } catch (fallo) {
      this.avisos.avisar(ErrorArgos.desde(fallo).message, 'bad');
    }
  }

  /** El árbol atiende el pedido; si el explorador está oculto, primero se muestra. */
  pedirAlArbol(accion: PedidoArbol['accion'], ruta: string): void {
    this.diseno.explorador.set(true);
    this.store.pedidoArbol.set({ accion, ruta });
  }
}
