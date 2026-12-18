import { ItemMenu } from '../../shared/ui/menu-contextual/menu-contextual';
import { CompararService } from './comparar/comparar.service';
import { AplicacionExterna } from './operaciones/operaciones.service';

/**
 * Submenús que comparten el menú del árbol y el de las pestañas, con las
 * opciones y el orden de la maqueta (`openWithItems` y `compareItems`).
 */

/** «Abrir con…»: elige `vscode` o `idea` (ver `AplicacionExterna`). */
export function itemAbrirCon(deshabilitado = false): ItemMenu {
  return {
    id: 'abrir-con',
    etiqueta: 'Abrir con…',
    icono: 'ide',
    deshabilitado,
    hijos: [
      { id: 'vscode', etiqueta: 'Visual Studio Code', icono: 'ide' },
      { id: 'idea', etiqueta: 'IntelliJ IDEA', icono: 'ide' },
    ],
  };
}

export function esAplicacionExterna(id: string): id is AplicacionExterna {
  return id === 'vscode' || id === 'idea';
}

export interface EstadoComparar {
  /** Por qué este archivo no se puede comparar, si no se puede. */
  motivo?: string;
  /** Archivo elegido antes para comparar, si hay uno. */
  elegida?: string | null;
  /** El archivo tiene cambios sin guardar: se ofrece la versión guardada. */
  conCambios?: boolean;
}

/** Ids de las opciones de «Comparar con…». */
export type IdComparar = 'cmp-elegida' | 'cmp-archivo' | 'cmp-pc' | 'cmp-guardada' | 'cmp-elegir';

export function esIdComparar(id: string): id is IdComparar {
  return ['cmp-elegida', 'cmp-archivo', 'cmp-pc', 'cmp-guardada', 'cmp-elegir'].includes(id);
}

/** «Comparar con…» de un archivo. Deshabilitado, con el motivo, si no se puede comparar. */
export function itemCompararCon(ruta: string, estado: EstadoComparar = {}): ItemMenu {
  const { motivo, elegida, conCambios } = estado;
  const deshabilitado = motivo !== undefined;
  const hijos: ItemMenu[] = [];
  if (elegida && elegida !== ruta) {
    const nombre = elegida.split('/').pop() ?? elegida;
    hijos.push({ id: 'cmp-elegida', etiqueta: `«${nombre}» (el que elegiste)`, icono: 'pick' });
  }
  hijos.push(
    {
      id: 'cmp-archivo',
      etiqueta: 'Un archivo del workspace…',
      icono: 'diff',
      separador: hijos.length > 0,
    },
    { id: 'cmp-pc', etiqueta: 'Un archivo de tu PC…', icono: 'pc' },
  );
  if (conCambios)
    hijos.push({ id: 'cmp-guardada', etiqueta: 'La versión guardada', icono: 'diff' });
  hijos.push({
    id: 'cmp-elegir',
    etiqueta: elegida === ruta ? 'Quitar la elección' : 'Elegir para comparar después',
    icono: elegida === ruta ? 'x' : 'pick',
    separador: true,
  });
  return {
    id: 'comparar',
    etiqueta: 'Comparar con…',
    icono: 'diff',
    deshabilitado,
    motivo,
    // Deshabilitado sigue mostrando la flecha del submenú, como la maqueta.
    hijos: deshabilitado ? [] : hijos,
  };
}

/**
 * Ejecuta una opción de «Comparar con…». El archivo ya debe estar abierto en
 * una pestaña, salvo para `cmp-elegir`.
 */
export async function ejecutarComparar(
  id: IdComparar,
  ruta: string,
  comparar: CompararService,
): Promise<void> {
  switch (id) {
    case 'cmp-elegida':
      comparar.compararConElegida(ruta);
      break;
    case 'cmp-archivo':
      comparar.paletaDeArchivos(ruta);
      break;
    case 'cmp-pc':
      await comparar.externo(ruta);
      break;
    case 'cmp-guardada':
      await comparar.guardada(ruta);
      break;
    case 'cmp-elegir':
      comparar.elegir(ruta);
      break;
  }
}
