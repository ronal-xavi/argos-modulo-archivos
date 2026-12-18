// Etiquetas de lenguaje para el visor y la barra de estado.

export interface Lenguaje {
  id: string;
  etiqueta: string;
}

const POR_EXTENSION: Record<string, Lenguaje> = {
  md: { id: 'md', etiqueta: 'Markdown' },
  markdown: { id: 'md', etiqueta: 'Markdown' },
  json: { id: 'json', etiqueta: 'JSON' },
  yaml: { id: 'yaml', etiqueta: 'YAML' },
  yml: { id: 'yaml', etiqueta: 'YAML' },
  toml: { id: 'toml', etiqueta: 'TOML' },
  properties: { id: 'properties', etiqueta: 'Properties' },
  java: { id: 'java', etiqueta: 'Java' },
  kt: { id: 'java', etiqueta: 'Kotlin' },
  gradle: { id: 'java', etiqueta: 'Gradle' },
  ts: { id: 'ts', etiqueta: 'TypeScript' },
  js: { id: 'ts', etiqueta: 'JavaScript' },
  jsx: { id: 'ts', etiqueta: 'JavaScript JSX' },
  tsx: { id: 'ts', etiqueta: 'TypeScript JSX' },
  mts: { id: 'ts', etiqueta: 'TypeScript' },
  cts: { id: 'ts', etiqueta: 'TypeScript' },
  mjs: { id: 'ts', etiqueta: 'JavaScript' },
  cjs: { id: 'ts', etiqueta: 'JavaScript' },
  rs: { id: 'rs', etiqueta: 'Rust' },
  sh: { id: 'sh', etiqueta: 'Shell' },
  zsh: { id: 'sh', etiqueta: 'Shell' },
  xml: { id: 'xml', etiqueta: 'XML' },
  html: { id: 'xml', etiqueta: 'HTML' },
  htm: { id: 'xml', etiqueta: 'HTML' },
  xhtml: { id: 'xml', etiqueta: 'XHTML' },
  svg: { id: 'xml', etiqueta: 'SVG' },
  drawio: { id: 'xml', etiqueta: 'draw.io' },
  scss: { id: 'css', etiqueta: 'SCSS' },
  css: { id: 'css', etiqueta: 'CSS' },
  sql: { id: 'sql', etiqueta: 'SQL' },
  bash: { id: 'sh', etiqueta: 'Shell' },
  ini: { id: 'toml', etiqueta: 'INI' },
  conf: { id: 'properties', etiqueta: 'Configuración' },
  kts: { id: 'java', etiqueta: 'Kotlin' },
  groovy: { id: 'java', etiqueta: 'Groovy' },
  less: { id: 'css', etiqueta: 'Less' },
};

const POR_NOMBRE: Record<string, Lenguaje> = {
  dockerfile: { id: 'sh', etiqueta: 'Dockerfile' },
  makefile: { id: 'sh', etiqueta: 'Makefile' },
  '.gitignore': { id: 'sh', etiqueta: 'Ignore' },
};

export function lenguajeDe(nombre: string): Lenguaje {
  const n = nombre.toLowerCase();
  if (n === '.env' || n.startsWith('.env.')) return { id: 'env', etiqueta: 'Variables de entorno' };
  if (POR_NOMBRE[n]) return POR_NOMBRE[n];
  const ext = n.includes('.') ? n.slice(n.lastIndexOf('.') + 1) : '';
  return POR_EXTENSION[ext] ?? { id: 'texto', etiqueta: 'Texto plano' };
}
