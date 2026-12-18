/**
 * Piezas del editor de draw.io que no dependen de Angular: la dirección del
 * editor embebido, los mensajes de su protocolo y cómo saber si el diagrama
 * cambió.
 *
 * El editor es el de diagrams.net en modo `embed` (el mismo del plugin Drawio
 * de Obsidian): corre en un `iframe` y habla con Argos por `postMessage`. El
 * XML que devuelve ya viene con una etiqueta por línea, como el de draw.io de
 * escritorio, y se guarda tal cual: así un cambio son pocas líneas en Repos.
 */
export const ORIGEN_DRAWIO = 'https://embed.diagrams.net';

/** Dirección del editor: en español, con bibliotecas y solo el botón Guardar. */
export function urlDrawio(oscuro: boolean): string {
  const parametros = new URLSearchParams({
    embed: '1',
    proto: 'json',
    spin: '1',
    configure: '1',
    libraries: '1',
    lang: 'es',
    noExitBtn: '1',
    saveAndExit: '0',
  });
  if (oscuro) parametros.set('dark', '1');
  return `${ORIGEN_DRAWIO}/?${parametros}`;
}

export type MensajeDrawio =
  { event: 'configure' | 'init' } | { event: 'autosave' | 'save'; xml: string };

/** Lee un mensaje del editor; `null` si no es uno de los que Argos atiende. */
export function leerMensaje(datos: unknown): MensajeDrawio | null {
  if (typeof datos !== 'string') return null;
  let mensaje: unknown;
  try {
    mensaje = JSON.parse(datos);
  } catch {
    return null;
  }
  if (!mensaje || typeof mensaje !== 'object') return null;
  const { event, xml } = mensaje as { event?: unknown; xml?: unknown };
  if (event === 'configure' || event === 'init') return { event };
  if ((event === 'autosave' || event === 'save') && typeof xml === 'string') return { event, xml };
  return null;
}

/**
 * Lo que importa del diagrama, para saber si cambió: sin los datos que draw.io
 * reescribe al guardar (versión, fecha y navegador de `mxfile`, los `id` de
 * las páginas y el desplazamiento de la vista `dx`/`dy`) y sin importar el
 * orden de los atributos, la sangría ni cómo se escapa cada carácter.
 */
export function huellaDiagrama(xml: string): string {
  const raiz = leerXml(xml);
  if (!raiz) return xml;
  if (raiz.tagName === 'mxfile')
    for (const { name } of [...raiz.attributes]) raiz.removeAttribute(name);
  for (const pagina of raiz.getElementsByTagName('diagram')) pagina.removeAttribute('id');
  for (const modelo of raiz.getElementsByTagName('mxGraphModel')) {
    modelo.removeAttribute('dx');
    modelo.removeAttribute('dy');
  }
  return escribir(raiz);
}

/** El cambio más chico que convierte `viejo` en `nuevo`, para no reemplazar todo el archivo. */
export function cambioMinimo(
  viejo: string,
  nuevo: string,
): { from: number; to: number; insert: string } | null {
  if (viejo === nuevo) return null;
  const menor = Math.min(viejo.length, nuevo.length);
  let inicio = 0;
  while (inicio < menor && viejo.charCodeAt(inicio) === nuevo.charCodeAt(inicio)) inicio++;
  let fin = 0;
  while (
    fin < menor - inicio &&
    viejo.charCodeAt(viejo.length - 1 - fin) === nuevo.charCodeAt(nuevo.length - 1 - fin)
  )
    fin++;
  return { from: inicio, to: viejo.length - fin, insert: nuevo.slice(inicio, nuevo.length - fin) };
}

function leerXml(xml: string): Element | null {
  if (!xml.trim()) return null;
  try {
    const documento = new DOMParser().parseFromString(xml, 'application/xml');
    return documento.getElementsByTagName('parsererror').length ? null : documento.documentElement;
  } catch {
    return null;
  }
}

function escribir(nodo: Element): string {
  const atributos = [...nodo.attributes]
    .map(({ name, value }) => `${name}=${JSON.stringify(value)}`)
    .sort()
    .join(' ');
  const hijos = [...nodo.childNodes]
    .map((hijo) =>
      hijo.nodeType === Node.ELEMENT_NODE
        ? escribir(hijo as Element)
        : hijo.nodeType === Node.TEXT_NODE || hijo.nodeType === Node.CDATA_SECTION_NODE
          ? JSON.stringify((hijo.nodeValue ?? '').trim())
          : '',
    )
    .filter((hijo) => hijo && hijo !== '""');
  return `<${nodo.tagName} ${atributos}>${hijos.join('')}</${nodo.tagName}>`;
}
