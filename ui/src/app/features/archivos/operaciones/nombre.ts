const MAX_NOMBRE = 255;

/**
 * Valida el nombre de un archivo o carpeta nuevos. Devuelve el mensaje de error
 * o `null` si es válido. Son las mismas reglas que aplica Rust (`validar_nombre`);
 * Rust es quien decide, esto solo evita un viaje de ida y vuelta.
 */
export function errorDeNombre(nombre: string): string | null {
  const n = nombre.trim();
  if (!n) return 'El nombre no puede estar vacío';
  if (n === '.' || n === '..') return 'El nombre no es válido';
  if (new TextEncoder().encode(n).length > MAX_NOMBRE) return 'El nombre es demasiado largo';
  // eslint-disable-next-line no-control-regex
  if (/[/\\:\u0000-\u001f\u007f-\u009f]/.test(n)) {
    return 'El nombre no puede contener / \\ : ni caracteres de control';
  }
  return null;
}

/** Une la carpeta y el nombre en una ruta relativa al workspace. */
export function unirRuta(carpeta: string, nombre: string): string {
  return carpeta ? `${carpeta}/${nombre}` : nombre;
}

export function carpetaDe(ruta: string): string {
  const i = ruta.lastIndexOf('/');
  return i > 0 ? ruta.slice(0, i) : '';
}
