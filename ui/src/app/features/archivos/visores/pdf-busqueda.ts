/** Un tramo de una coincidencia dentro de un elemento de texto de la página. */
export interface Segmento {
  item: number;
  desde: number;
  hasta: number;
}

/** Una coincidencia puede abarcar varios elementos de texto contiguos. */
export type Coincidencia = Segmento[];

/**
 * Busca `termino` (sin distinguir mayúsculas) en el texto de una página, que
 * pdf.js entrega partido en elementos. Las coincidencias no se solapan.
 */
export function buscarEnPagina(cadenas: readonly string[], termino: string): Coincidencia[] {
  const aguja = termino.toLowerCase();
  if (!aguja.trim()) return [];
  const texto = cadenas.join('').toLowerCase();
  // Si pasar a minúsculas cambió el largo, las posiciones ya no corresponden.
  if (texto.length !== cadenas.reduce((n, c) => n + c.length, 0)) return [];

  const inicios: number[] = [];
  let acumulado = 0;
  for (const c of cadenas) {
    inicios.push(acumulado);
    acumulado += c.length;
  }

  const resultado: Coincidencia[] = [];
  let desde = texto.indexOf(aguja);
  while (desde >= 0) {
    resultado.push(segmentos(cadenas, inicios, desde, desde + aguja.length));
    desde = texto.indexOf(aguja, desde + aguja.length);
  }
  return resultado;
}

function segmentos(
  cadenas: readonly string[],
  inicios: readonly number[],
  desde: number,
  hasta: number,
): Segmento[] {
  const salida: Segmento[] = [];
  for (let i = 0; i < cadenas.length; i++) {
    const ini = inicios[i];
    const fin = ini + cadenas[i].length;
    if (fin <= desde || ini >= hasta) continue;
    salida.push({ item: i, desde: Math.max(desde, ini) - ini, hasta: Math.min(hasta, fin) - ini });
  }
  return salida;
}

/** Posición de una coincidencia global: página (desde 1) y orden dentro de ella. */
export interface Ubicacion {
  pagina: number;
  indice: number;
}

/** Aplana las coincidencias de todas las páginas, en orden de lectura. */
export function ubicaciones(porPagina: readonly (readonly Coincidencia[])[]): Ubicacion[] {
  return porPagina.flatMap((lista, i) => lista.map((_, indice) => ({ pagina: i + 1, indice })));
}

/** Índice siguiente o anterior con vuelta al otro extremo. */
export function mover(actual: number, total: number, direccion: 1 | -1): number {
  if (total <= 0) return -1;
  return (actual + direccion + total) % total;
}
