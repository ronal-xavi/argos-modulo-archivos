import { estilosEditor } from '../editor/estilos-editor';
import { Change, diff, getChunks, MergeView, unifiedMergeView } from '@codemirror/merge';
import type { DiffConfig } from '@codemirror/merge';
import { EditorState, Text } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import type { Comparacion, OpcionesComparar } from './comparar.service';

/** Un bloque de cambios, con posiciones en el texto izquierdo (A) y el derecho (B). */
export interface BloqueCambio {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

/** Comparación ya montada, lado a lado (`MergeView`) o en línea (`unifiedMergeView`). */
export interface VistaComparacion {
  readonly dom: HTMLElement;
  readonly bloques: readonly BloqueCambio[];
  /** Líneas agregadas (`+n`) y eliminadas (`−m`). Una línea modificada cuenta en ambas. */
  readonly agregadas: number;
  readonly eliminadas: number;
  /** Lleva el cursor al bloque y lo hace visible. */
  ir(indice: number): void;
  destroy(): void;
}

const LIMITES: DiffConfig = { scanLimit: 500, timeout: 75 };

export function crearVistaComparacion(
  actual: Comparacion,
  opciones: OpcionesComparar,
  padre: HTMLElement,
): VistaComparacion {
  const diffConfig: DiffConfig = opciones.espacios
    ? { ...LIMITES, override: diffSinEspacios }
    : LIMITES;
  const base = [estilosEditor(), EditorState.readOnly.of(true), lineNumbers(), temaComparar];
  const etiqueta = (nombre: string) => EditorView.contentAttributes.of({ 'aria-label': nombre });

  if (opciones.modo === 'linea') {
    const vista = new EditorView({
      parent: padre,
      state: EditorState.create({
        doc: actual.derecha.texto,
        extensions: [
          ...base,
          etiqueta(`${actual.izquierda.nombre} ↔ ${actual.derecha.nombre}`),
          unifiedMergeView({
            original: actual.izquierda.texto,
            mergeControls: false,
            gutter: true,
            syntaxHighlightDeletions: false,
            diffConfig,
          }),
        ],
      }),
    });
    const bloques = getChunks(vista.state)?.chunks ?? [];
    const original = Text.of(actual.izquierda.texto.split('\n'));
    return {
      dom: vista.dom,
      bloques,
      ...contar(bloques, original, vista.state.doc),
      ir(indice) {
        const bloque = bloques[indice];
        if (!bloque) return;
        vista.dispatch({
          selection: { anchor: Math.min(bloque.fromB, vista.state.doc.length) },
          scrollIntoView: true,
        });
      },
      destroy: () => vista.destroy(),
    };
  }

  const vista = new MergeView({
    parent: padre,
    a: { doc: actual.izquierda.texto, extensions: [...base, etiqueta(actual.izquierda.nombre)] },
    b: { doc: actual.derecha.texto, extensions: [...base, etiqueta(actual.derecha.nombre)] },
    gutter: true,
    diffConfig,
  });
  return {
    dom: vista.dom,
    bloques: vista.chunks,
    ...contar(vista.chunks, vista.a.state.doc, vista.b.state.doc),
    ir(indice) {
      const bloque = vista.chunks[indice];
      if (!bloque) return;
      vista.b.dispatch({
        selection: { anchor: Math.min(bloque.fromB, vista.b.state.doc.length) },
      });
      const lado = bloque.fromB === bloque.toB ? vista.a : vista.b;
      const desde = lado === vista.a ? bloque.fromA : bloque.fromB;
      lado.dispatch({
        selection: { anchor: Math.min(desde, lado.state.doc.length) },
        scrollIntoView: true,
      });
    },
    destroy: () => vista.destroy(),
  };
}

function contar(
  bloques: readonly BloqueCambio[],
  a: Text,
  b: Text,
): { agregadas: number; eliminadas: number } {
  // `hasta` queda un carácter después del final de la última línea del bloque.
  const lineas = (doc: Text, desde: number, hasta: number) =>
    hasta > desde
      ? doc.lineAt(Math.min(hasta - 1, doc.length)).number - doc.lineAt(desde).number + 1
      : 0;
  let agregadas = 0;
  let eliminadas = 0;
  for (const bloque of bloques) {
    eliminadas += lineas(a, bloque.fromA, bloque.toA);
    agregadas += lineas(b, bloque.fromB, bloque.toB);
  }
  return { agregadas, eliminadas };
}

/** Texto sin espacios al inicio ni al final de cada línea y con los demás reducidos a uno. */
export function normalizarEspacios(texto: string): { texto: string; mapa: number[] } {
  const partes: string[] = [];
  // mapa[i] es la posición en `texto` del carácter i del texto normalizado.
  const mapa: number[] = [];
  let inicio = 0;
  const lineas = texto.split('\n');
  lineas.forEach((linea, n) => {
    let desde = 0;
    let hasta = linea.length;
    while (desde < hasta && /\s/.test(linea[desde])) desde++;
    while (hasta > desde && /\s/.test(linea[hasta - 1])) hasta--;
    let enEspacio = false;
    for (let i = desde; i < hasta; i++) {
      const espacio = /\s/.test(linea[i]);
      if (espacio && enEspacio) continue;
      partes.push(espacio ? ' ' : linea[i]);
      mapa.push(inicio + i);
      enEspacio = espacio;
    }
    if (n < lineas.length - 1) {
      partes.push('\n');
      mapa.push(inicio + linea.length);
    }
    inicio += linea.length + 1;
  });
  mapa.push(texto.length);
  return { texto: partes.join(''), mapa };
}

/**
 * Diff que no cuenta las diferencias de espacios y sangría: se calcula sobre
 * los textos normalizados y las posiciones se traducen a los originales.
 */
export function diffSinEspacios(a: string, b: string): readonly Change[] {
  const na = normalizarEspacios(a);
  const nb = normalizarEspacios(b);
  const traducir = (mapa: number[], desde: number, hasta: number): [number, number] =>
    hasta > desde ? [mapa[desde], mapa[hasta - 1] + 1] : [mapa[desde], mapa[desde]];
  return diff(na.texto, nb.texto, LIMITES).map((cambio) => {
    const [fromA, toA] = traducir(na.mapa, cambio.fromA, cambio.toA);
    const [fromB, toB] = traducir(nb.mapa, cambio.fromB, cambio.toB);
    return new Change(fromA, toA, fromB, toB);
  });
}

const temaComparar = EditorView.theme({
  '&': { backgroundColor: 'var(--code-bg)', fontSize: 'var(--code-fs)', height: '100%' },
  '&.cm-focused': { outline: '2px solid var(--accent)', outlineOffset: '-2px' },
  '.cm-scroller': { fontFamily: 'var(--f-mono)' },
  '.cm-gutters': {
    backgroundColor: 'var(--panel)',
    color: 'var(--muted)',
    borderColor: 'var(--line)',
  },
  // Como la maqueta: lo eliminado en rojo (lado A) y lo agregado en verde (lado B).
  '&.cm-merge-a .cm-changedLine, .cm-deletedChunk': {
    backgroundColor: 'color-mix(in srgb, var(--bad) 11%, transparent)',
  },
  '&.cm-merge-b .cm-changedLine': {
    backgroundColor: 'color-mix(in srgb, var(--ok) 13%, transparent)',
  },
  '&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText': {
    backgroundColor: 'color-mix(in srgb, var(--bad) 32%, transparent)',
    backgroundImage: 'none',
  },
  '&.cm-merge-b .cm-changedText': {
    backgroundColor: 'color-mix(in srgb, var(--ok) 34%, transparent)',
    backgroundImage: 'none',
  },
  '&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter': { backgroundColor: 'var(--bad)' },
  '&.cm-merge-b .cm-changedLineGutter': { backgroundColor: 'var(--ok)' },
});
