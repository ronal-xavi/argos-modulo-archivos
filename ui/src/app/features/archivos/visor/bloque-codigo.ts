import { resaltarLineas } from '../editor/configuracion';

/** Nombre de archivo con el que el editor reconoce cada lenguaje de un bloque ```. */
const ARCHIVO_DE_LENGUAJE: Readonly<Record<string, string>> = {
  json: 'x.json',
  jsonc: 'x.json',
  javascript: 'x.js',
  js: 'x.js',
  typescript: 'x.ts',
  ts: 'x.ts',
  java: 'x.java',
  kotlin: 'x.kt',
  groovy: 'x.groovy',
  gradle: 'x.gradle',
  rust: 'x.rs',
  yaml: 'x.yaml',
  yml: 'x.yaml',
  xml: 'x.xml',
  html: 'x.html',
  css: 'x.css',
  scss: 'x.scss',
  sql: 'x.sql',
  bash: 'x.sh',
  sh: 'x.sh',
  shell: 'x.sh',
  zsh: 'x.sh',
  console: 'x.sh',
  dockerfile: 'dockerfile',
  properties: 'x.properties',
  env: 'x.env',
  toml: 'x.toml',
  ini: 'x.ini',
  markdown: 'x.md',
  md: 'x.md',
};

/**
 * Bloque de código de todos los `.md` de Argos (Archivos y Wiki): una ventana
 * con los tres puntos, el nombre del lenguaje y «Copiar», el color del editor
 * (`tk-*`) y una línea por `span.ln` para numerarlas con CSS (los números no
 * se copian). Un bloque sin lenguaje que es JSON válido se colorea como JSON.
 * El aspecto (ventana oscura o color del tema, con o sin números) lo deciden
 * las preferencias de Markdown (`src/styles/_markdown.scss`).
 */
export function bloqueDeCodigo(texto: string, lang: string): string {
  let lenguaje = lang.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!lenguaje && esJson(texto)) lenguaje = 'json';
  const archivo = ARCHIVO_DE_LENGUAJE[lenguaje];
  const lineas = archivo
    ? resaltarLineas(texto, archivo).map((linea) =>
        linea
          .map((trozo) =>
            trozo.clase
              ? `<span class="${trozo.clase}">${escapar(trozo.texto)}</span>`
              : escapar(trozo.texto),
          )
          .join(''),
      )
    : texto.split('\n').map(escapar);
  const codigo = lineas.map((linea) => `<span class="ln">${linea}</span>`).join('\n');
  const digitos = Math.min(String(lineas.length).length, 4);
  const etiqueta = lenguaje ? `<span class="lenguaje">${escapar(lenguaje)}</span>` : '';
  return (
    `<div class="bloque-codigo"><div class="cabecera-codigo">` +
    `<span class="puntos" aria-hidden="true"><span></span><span></span><span></span></span>` +
    `${etiqueta}<button type="button" class="copiar-codigo" title="Copiar código">Copiar</button></div>` +
    `<pre class="dig-${digitos}"><code>${codigo}</code></pre></div>\n`
  );
}

export function escapar(texto: string): string {
  return texto
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function esJson(texto: string): boolean {
  const limpio = texto.trim();
  if (!/^[{[]/.test(limpio)) return false;
  try {
    JSON.parse(limpio);
    return true;
  } catch {
    return false;
  }
}
