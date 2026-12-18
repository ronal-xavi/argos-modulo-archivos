import DOMPurify from 'dompurify';
import { Renderer, marked } from 'marked';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { bloqueDeCodigo } from './bloque-codigo';

export interface MarkdownRenderizado {
  html: string;
  propiedades: [string, string][];
  tareas: Set<number>;
}

/** Convierte Markdown en HTML saneado. Las propiedades del encabezado YAML se devuelven aparte. */
export function renderizarMarkdown(texto: string): MarkdownRenderizado {
  let cuerpo = texto;
  const propiedades: [string, string][] = [];
  const encabezado = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(texto);
  if (encabezado) {
    cuerpo = texto.slice(encabezado[0].length);
    let clave = '';
    for (const linea of encabezado[1].split(/\r?\n/)) {
      const par = /^([\w.-]+):\s*(.*)$/.exec(linea);
      if (par) {
        clave = par[1];
        propiedades.push([clave, par[2]]);
      } else if (clave && linea.trim().startsWith('-')) {
        const ultimo = propiedades[propiedades.length - 1];
        ultimo[1] = [ultimo[1], linea.trim().slice(1).trim()].filter(Boolean).join(', ');
      }
    }
  }
  const inicio = texto.length - cuerpo.length;
  const posiciones: number[] = [];
  const cursor = markdownLanguage.parser.parse(cuerpo).cursor();
  do {
    if (cursor.name === 'TaskMarker') posiciones.push(cursor.from + 1);
  } while (cursor.next());

  const tokens = marked.lexer(cuerpo);
  const renderer = new Renderer();
  // El mismo bloque de código que la Wiki: ventana, colores y «Copiar».
  renderer.code = ({ text, lang }) => bloqueDeCodigo(text, lang ?? '');
  const casillaOriginal = renderer.checkbox;
  const tareas = new Set<number>();
  let indice = 0;
  let coinciden = true;
  renderer.checkbox = function (casilla) {
    const posicion = posiciones[indice++];
    const marca = cuerpo[posicion];
    if ((marca !== ' ' && !/^[xX]$/.test(marca ?? '')) || casilla.checked !== (marca !== ' ')) {
      coinciden = false;
      return casillaOriginal.call(this, casilla);
    }
    const offset = inicio + posicion;
    tareas.add(offset);
    return (
      '<input type="checkbox" aria-label="Marcar tarea" data-argos-tarea="' +
      offset +
      '"' +
      (casilla.checked ? ' checked' : '') +
      '>'
    );
  };
  let html = marked.parser(tokens, { renderer });
  // Las tareas siguen siendo visibles si el analizador de offsets y el de HTML difieren.
  if (!coinciden || indice !== posiciones.length) {
    const sinTareas = new Renderer();
    sinTareas.code = renderer.code;
    html = marked.parser(tokens, { renderer: sinTareas });
    tareas.clear();
  }
  return { html: DOMPurify.sanitize(html), propiedades, tareas };
}
