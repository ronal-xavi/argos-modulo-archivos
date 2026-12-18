import { Entrada } from '../../core/ipc/tipos';
import { NombreIcono } from '../../shared/ui/icono/iconos';

/**
 * Íconos de archivos y carpetas con color por tipo, como los temas de íconos
 * de VS Code. Cada tipo usa un glifo de `ar-icono` o una sigla corta, y un
 * color de los tokens `--tipo-*` (claro y oscuro).
 */
export type ColorTipo =
  | 'azul'
  | 'cian'
  | 'verde'
  | 'amarillo'
  | 'naranja'
  | 'rojo'
  | 'rosa'
  | 'morado'
  | 'gris'
  | 'acento';

export interface EstiloArchivo {
  /** Glifo de `ar-icono`; si no hay, se dibuja la sigla. */
  icono?: NombreIcono;
  /** Hasta tres caracteres: `TS`, `JS`, `YML`. */
  sigla?: string;
  color: ColorTipo;
}

const g = (icono: NombreIcono, color: ColorTipo): EstiloArchivo => ({ icono, color });
const s = (sigla: string, color: ColorTipo): EstiloArchivo => ({ sigla, color });

/** Por extensión, en minúsculas. */
const POR_EXTENSION: Readonly<Record<string, EstiloArchivo>> = {
  ts: s('TS', 'azul'),
  mts: s('TS', 'azul'),
  cts: s('TS', 'azul'),
  tsx: s('TS', 'cian'),
  js: s('JS', 'amarillo'),
  mjs: s('JS', 'amarillo'),
  cjs: s('JS', 'amarillo'),
  jsx: s('JS', 'cian'),
  java: s('J', 'naranja'),
  kt: s('KT', 'morado'),
  kts: s('KT', 'morado'),
  gradle: s('G', 'cian'),
  groovy: s('GR', 'cian'),
  scala: s('SC', 'rojo'),
  rs: s('RS', 'naranja'),
  py: s('PY', 'azul'),
  go: s('GO', 'cian'),
  rb: s('RB', 'rojo'),
  php: s('PHP', 'morado'),
  c: s('C', 'azul'),
  h: s('H', 'morado'),
  cpp: s('C++', 'azul'),
  cs: s('C#', 'morado'),
  swift: s('SW', 'naranja'),
  json: g('braces', 'amarillo'),
  jsonc: g('braces', 'amarillo'),
  yaml: s('YML', 'rojo'),
  yml: s('YML', 'rojo'),
  toml: s('TML', 'gris'),
  ini: s('INI', 'gris'),
  properties: s('PRP', 'gris'),
  conf: s('CFG', 'gris'),
  cfg: s('CFG', 'gris'),
  md: s('MD', 'azul'),
  markdown: s('MD', 'azul'),
  html: g('ide', 'naranja'),
  htm: g('ide', 'naranja'),
  xml: g('ide', 'verde'),
  xhtml: g('ide', 'naranja'),
  css: s('#', 'azul'),
  scss: s('#', 'rosa'),
  less: s('#', 'azul'),
  sql: s('SQL', 'rosa'),
  sh: g('term', 'verde'),
  bash: g('term', 'verde'),
  zsh: g('term', 'verde'),
  fish: g('term', 'verde'),
  png: g('img', 'morado'),
  jpg: g('img', 'morado'),
  jpeg: g('img', 'morado'),
  gif: g('img', 'morado'),
  webp: g('img', 'morado'),
  ico: g('img', 'morado'),
  svg: g('img', 'naranja'),
  pdf: g('pdf', 'rojo'),
  csv: s('CSV', 'verde'),
  xls: s('XLS', 'verde'),
  xlsx: s('XLS', 'verde'),
  doc: s('DOC', 'azul'),
  docx: s('DOC', 'azul'),
  ppt: s('PPT', 'naranja'),
  pptx: s('PPT', 'naranja'),
  drawio: s('DIO', 'naranja'),
  zip: s('ZIP', 'gris'),
  gz: s('ZIP', 'gris'),
  tar: s('ZIP', 'gris'),
  jar: s('JAR', 'naranja'),
  lock: g('lock', 'gris'),
  log: g('file', 'gris'),
  txt: g('file', 'gris'),
  pem: g('lockS', 'morado'),
  key: g('lockS', 'morado'),
  p12: g('lockS', 'morado'),
  pfx: g('lockS', 'morado'),
};

/** Por nombre completo, en minúsculas. Gana a la extensión. */
const POR_NOMBRE: Readonly<Record<string, EstiloArchivo>> = {
  'package.json': g('braces', 'verde'),
  'package-lock.json': g('lock', 'gris'),
  'angular.json': s('NG', 'rojo'),
  'tsconfig.json': g('braces', 'azul'),
  'cargo.toml': s('RS', 'naranja'),
  'cargo.lock': g('lock', 'gris'),
  'build.gradle': s('G', 'cian'),
  'settings.gradle': s('G', 'cian'),
  'build.gradle.kts': s('G', 'cian'),
  'pom.xml': s('M', 'rojo'),
  dockerfile: s('D', 'cian'),
  'docker-compose.yml': s('D', 'cian'),
  'docker-compose.yaml': s('D', 'cian'),
  '.dockerignore': s('D', 'gris'),
  makefile: g('term', 'naranja'),
  '.gitignore': g('branch', 'rojo'),
  '.gitattributes': g('branch', 'rojo'),
  '.gitmodules': g('branch', 'rojo'),
  '.editorconfig': s('CFG', 'gris'),
  '.npmrc': s('NPM', 'rojo'),
  '.nvmrc': s('NPM', 'verde'),
  'agents.md': s('AI', 'morado'),
  'claude.md': s('AI', 'naranja'),
  license: s('©', 'gris'),
  'license.md': s('©', 'gris'),
};

/** Carpetas conocidas, en minúsculas. El resto usa el color del acento. */
const CARPETAS: Readonly<Record<string, ColorTipo>> = {
  src: 'azul',
  app: 'azul',
  lib: 'azul',
  test: 'verde',
  tests: 'verde',
  __tests__: 'verde',
  spec: 'verde',
  e2e: 'verde',
  docs: 'cian',
  doc: 'cian',
  '.git': 'rojo',
  '.github': 'rojo',
  '.gitlab': 'rojo',
  node_modules: 'gris',
  build: 'gris',
  dist: 'gris',
  target: 'gris',
  out: 'gris',
  '.gradle': 'gris',
  '.angular': 'gris',
  assets: 'morado',
  images: 'morado',
  img: 'morado',
  public: 'morado',
  static: 'morado',
  config: 'amarillo',
  '.vscode': 'azul',
  '.idea': 'morado',
  '.claude': 'naranja',
  '.codex': 'gris',
  scripts: 'verde',
  bin: 'verde',
  tools: 'verde',
};

/** Archivo de variables de entorno: `.env` o `.env.<algo>`. Como `es_entorno` de Rust. */
export function esEntorno(nombre: string): boolean {
  return /^\.env(\..+)?$/i.test(nombre);
}

export function estiloArchivo(
  entrada: Pick<Entrada, 'nombre' | 'tipo'>,
  abierta = false,
): EstiloArchivo {
  const nombre = entrada.nombre.toLowerCase();
  if (entrada.tipo === 'carpeta')
    return { icono: abierta ? 'dirOpen' : 'dir', color: CARPETAS[nombre] ?? 'acento' };
  if (esEntorno(nombre)) return g('env', 'amarillo');
  const porNombre = POR_NOMBRE[nombre];
  if (porNombre) return porNombre;
  const ext = nombre.includes('.') ? nombre.slice(nombre.lastIndexOf('.') + 1) : '';
  return POR_EXTENSION[ext] ?? g('file', 'gris');
}

/** Solo el glifo, para menús y lugares sin color: la sigla cae en `file`. */
export function iconoDe(entrada: Pick<Entrada, 'nombre' | 'tipo'>, abierta = false): NombreIcono {
  return estiloArchivo(entrada, abierta).icono ?? 'file';
}
