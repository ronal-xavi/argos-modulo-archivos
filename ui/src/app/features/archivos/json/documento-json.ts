import type { jsonLanguage } from '@codemirror/lang-json';
import { motorEditor } from '../editor/cargar-editor';

type ArbolSintactico = ReturnType<typeof jsonLanguage.parser.parse>;
type NodoSintactico = ArbolSintactico['topNode'];

export type OperacionJson = 'formatear' | 'minificar' | 'ordenar';

export type ResultadoJson =
  | { valido: true; raiz: NodoSintactico }
  | { valido: false; posicion: number; linea: number; columna: number; mensaje: string };

export function analizarJson(texto: string): ResultadoJson {
  return resultadoJson(texto, motorEditor().parserJson.parse(texto));
}

/** Entrega tiempo a la interfaz entre lotes del parser, también con documentos grandes. */
export function analizarJsonEnSegundoPlano(
  texto: string,
  alTerminar: (resultado: ResultadoJson) => void,
): () => void {
  const parser = motorEditor().parserJson.startParse(texto);
  let espera: ReturnType<typeof setTimeout>;
  const avanzar = () => {
    const hasta = performance.now() + 8;
    do {
      const arbol = parser.advance();
      if (arbol) {
        alTerminar(resultadoJson(texto, arbol));
        return;
      }
    } while (performance.now() < hasta);
    espera = setTimeout(avanzar, 0);
  };
  espera = setTimeout(avanzar, 0);
  return () => clearTimeout(espera);
}

function resultadoJson(texto: string, arbol: ArbolSintactico): ResultadoJson {
  const cursor = arbol.cursor();
  do {
    if (cursor.type.isError) {
      const posicion = cursor.from;
      const anterior = texto.slice(0, posicion);
      const linea = anterior.split('\n').length;
      const columna = posicion - anterior.lastIndexOf('\n');
      const cierre = texto[posicion];
      const comaFinal = (cierre === '}' || cierre === ']') && anterior.trimEnd().endsWith(',');
      const mensaje = comaFinal
        ? 'Sobra una coma antes de ' + cierre
        : posicion === texto.length
          ? 'El documento está incompleto'
          : 'Se encontró un elemento inesperado';
      return { valido: false, posicion, linea, columna, mensaje };
    }
  } while (cursor.next());
  return { valido: true, raiz: arbol.topNode.firstChild ?? arbol.topNode };
}

export function rutaJson(base: string, clave: string | number): string {
  if (typeof clave === 'number') return base + '[' + clave + ']';
  if (/^[$\p{ID_Start}][$\p{ID_Continue}]*$/u.test(clave)) return base + '.' + clave;
  return base + '[' + JSON.stringify(clave) + ']';
}

export interface HijoJson {
  clave: string | number;
  etiqueta: string;
  nodo: NodoSintactico;
}

/** Acceder por el árbol sintáctico conserva números largos, claves duplicadas y orden original. */
export function* hijosJson(nodo: NodoSintactico, texto: string): IterableIterator<HijoJson> {
  let indice = 0;
  for (let hijo = nodo.firstChild; hijo; hijo = hijo.nextSibling) {
    if (nodo.name === 'Object' && hijo.name === 'Property') {
      const propiedad = hijo.firstChild;
      const valor = hijo.lastChild;
      if (!propiedad || !valor) continue;
      const etiqueta = texto.slice(propiedad.from, propiedad.to);
      yield { clave: JSON.parse(etiqueta) as string, etiqueta, nodo: valor };
    } else if (nodo.name === 'Array' && !['[', ']', ','].includes(hijo.name)) {
      yield { clave: indice, etiqueta: String(indice), nodo: hijo };
      indice++;
    }
  }
}

export function esContenedor(nodo: NodoSintactico): boolean {
  return nodo.name === 'Object' || nodo.name === 'Array';
}

/** Con `analizado`, reutiliza un análisis ya hecho de `texto` en vez de repetirlo. */
export function editarJson(
  texto: string,
  operacion: OperacionJson,
  espacios = 2,
  analizado?: ResultadoJson,
): string {
  const json = analizado ?? analizarJson(texto);
  if (!json.valido) return texto;
  const compacto = operacion === 'minificar';
  const serializar = (nodo: NodoSintactico, profundidad: number): string => {
    if (!esContenedor(nodo)) return texto.slice(nodo.from, nodo.to);
    const objeto = nodo.name === 'Object';
    const [abrir, cerrar] = objeto ? ['{', '}'] : ['[', ']'];
    const hijos = [...hijosJson(nodo, texto)];
    if (!hijos.length) return abrir + cerrar;
    if (objeto && operacion === 'ordenar') {
      hijos.sort((a, b) => (a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0));
    }
    const sangria = compacto ? '' : ' '.repeat(espacios * (profundidad + 1));
    const lineas = hijos.map((hijo) => {
      const valor = serializar(hijo.nodo, profundidad + 1);
      return sangria + (objeto ? hijo.etiqueta + (compacto ? ':' : ': ') : '') + valor;
    });
    if (compacto) return abrir + lineas.join(',') + cerrar;
    return abrir + '\n' + lineas.join(',\n') + '\n' + ' '.repeat(espacios * profundidad) + cerrar;
  };
  return serializar(json.raiz, 0);
}
