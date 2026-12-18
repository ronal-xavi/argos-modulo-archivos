import type { Text } from '@codemirror/state';

export interface DestinoLinea {
  linea: number;
  columna: number;
}

/**
 * Lee `12` o `12:5` (línea y columna, desde 1). Devuelve `null` si no es un
 * número o la línea queda fuera del archivo.
 */
export function analizarDestino(texto: string, totalLineas: number): DestinoLinea | null {
  const m = /^\s*(\d{1,9})(?:\s*[:,]\s*(\d{1,9}))?\s*$/.exec(texto);
  if (!m) return null;
  const linea = Number(m[1]);
  if (linea < 1 || linea > totalLineas) return null;
  return { linea, columna: Math.max(1, Number(m[2] ?? 1)) };
}

/** Posición en el documento; la columna se recorta al largo de la línea. */
export function posicionDe(doc: Text, { linea, columna }: DestinoLinea): number {
  const l = doc.line(Math.min(linea, doc.lines));
  return l.from + Math.min(columna - 1, l.length);
}

/** Mueve el cursor del editor que está en pantalla. Devuelve si había uno. */
export async function irALinea(destino: DestinoLinea): Promise<boolean> {
  const dom = document.querySelector<HTMLElement>('.cm-editor');
  if (!dom) return false;
  const { EditorView } = await import('@codemirror/view');
  const vista = dom.isConnected ? EditorView.findFromDOM(dom) : null;
  if (!vista) return false;
  vista.dispatch({
    selection: { anchor: posicionDe(vista.state.doc, destino) },
    scrollIntoView: true,
  });
  vista.focus();
  return true;
}
