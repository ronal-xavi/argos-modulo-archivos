export interface Coincide {
  /** Mayor es mejor. */
  puntaje: number;
  /** Índices (en caracteres) del texto que coinciden, para resaltarlos. */
  posiciones: number[];
}

function simple(letra: string): string {
  return letra.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().charAt(0);
}

/**
 * Búsqueda aproximada: las letras de la consulta deben aparecer en orden,
 * con saltos permitidos, sin distinguir mayúsculas ni tildes. Premia las
 * letras seguidas y las que empiezan una palabra. Devuelve `null` si no hay
 * coincidencia. Una consulta vacía coincide con todo y puntaje 0.
 */
export function coincidir(consulta: string, texto: string): Coincide | null {
  const q = [...consulta].filter((c) => c.trim()).map(simple);
  if (!q.length) return { puntaje: 0, posiciones: [] };
  const t = [...texto];
  const planas = t.map(simple);

  const esInicio = (i: number): boolean => i === 0 || /[\s/\\._\-:>(]/.test(t[i - 1]);

  // Programación dinámica: mejor puntaje para casar q[0..j] terminando en i.
  const NEG = -1e9;
  const n = t.length;
  const m = q.length;
  if (m > n) return null;
  const mejor: number[][] = Array.from({ length: m }, () => new Array<number>(n).fill(NEG));
  const previo: number[][] = Array.from({ length: m }, () => new Array<number>(n).fill(-1));

  for (let j = 0; j < m; j++) {
    for (let i = j; i < n; i++) {
      if (planas[i] !== q[j]) continue;
      const base = 1 + (esInicio(i) ? 6 : 0);
      if (j === 0) {
        mejor[0][i] = base - Math.min(i, 5) * 0.2;
        continue;
      }
      for (let k = j - 1; k < i; k++) {
        if (mejor[j - 1][k] === NEG) continue;
        const juntas = k === i - 1 ? 5 : -Math.min(i - k - 1, 3) * 0.5;
        const puntaje = mejor[j - 1][k] + base + juntas;
        if (puntaje > mejor[j][i]) {
          mejor[j][i] = puntaje;
          previo[j][i] = k;
        }
      }
    }
  }
  let fin = -1;
  for (let i = 0; i < n; i++) if (mejor[m - 1][i] > (fin < 0 ? NEG : mejor[m - 1][fin])) fin = i;
  if (fin < 0 || mejor[m - 1][fin] === NEG) return null;
  const posiciones: number[] = [];
  for (let j = m - 1, i = fin; j >= 0; j--) {
    posiciones.unshift(i);
    i = previo[j][i];
  }
  // Un texto más corto es mejor a igual coincidencia.
  return { puntaje: mejor[m - 1][fin] - n * 0.01, posiciones };
}

/** Parte el texto en tramos para resaltar las posiciones que coincidieron. */
export function tramos(texto: string, posiciones: readonly number[]): Tramo[] {
  const marcadas = new Set(posiciones);
  const resultado: Tramo[] = [];
  [...texto].forEach((letra, i) => {
    const marcada = marcadas.has(i);
    const ultimo = resultado[resultado.length - 1];
    if (ultimo && ultimo.marcada === marcada) ultimo.texto += letra;
    else resultado.push({ texto: letra, marcada });
  });
  return resultado;
}

export interface Tramo {
  texto: string;
  marcada: boolean;
}
