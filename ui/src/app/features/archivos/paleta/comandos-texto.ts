export interface ComandoTexto {
  id: string;
  nombre: string;
  ejecutar: (texto: string) => string;
}

function porLineas(texto: string, transformar: (lineas: string[]) => string[]): string {
  const conSalto = texto.endsWith('\n');
  const lineas = (conSalto ? texto.slice(0, -1) : texto).split('\n');
  return transformar(lineas).join('\n') + (conSalto ? '\n' : '');
}

function expandirTabulaciones(texto: string): string {
  return texto
    .split('\n')
    .map((linea) => {
      if (!linea.includes('\t')) return linea;
      let columna = 0;
      const partes = linea.split('\t');
      return partes
        .map((parte, indice) => {
          const espacios = indice ? 2 - (columna % 2) : 0;
          columna += espacios + [...parte].length;
          return ' '.repeat(espacios) + parte;
        })
        .join('');
    })
    .join('\n');
}

export const COMANDOS_TEXTO: readonly ComandoTexto[] = [
  {
    id: 'ordenar',
    nombre: 'Ordenar líneas (A → Z)',
    ejecutar: (texto) =>
      porLineas(texto, (lineas) => lineas.sort((a, b) => a.localeCompare(b, 'es'))),
  },
  {
    id: 'duplicados',
    nombre: 'Eliminar líneas duplicadas',
    ejecutar: (texto) => porLineas(texto, (lineas) => [...new Set(lineas)]),
  },
  {
    id: 'espacios',
    nombre: 'Quitar espacios al final de las líneas',
    ejecutar: (texto) => texto.replace(/[ \t]+$/gm, ''),
  },
  { id: 'mayusculas', nombre: 'Convertir a MAYÚSCULAS', ejecutar: (texto) => texto.toUpperCase() },
  { id: 'minusculas', nombre: 'Convertir a minúsculas', ejecutar: (texto) => texto.toLowerCase() },
  {
    id: 'tabulaciones',
    nombre: 'Convertir tabulaciones en espacios',
    ejecutar: expandirTabulaciones,
  },
  {
    id: 'salto',
    nombre: 'Terminar con un salto de línea',
    // Como `end-of-file-fixer`: exactamente un salto de línea al final.
    ejecutar: (texto) => texto.replace(/\n*$/, '\n'),
  },
];

/** Otros comandos de texto de la paleta. */
export const COMANDOS_TEXTO_EXTRA: readonly ComandoTexto[] = [
  {
    id: 'ordenar-inverso',
    nombre: 'Ordenar líneas (Z → A)',
    ejecutar: (texto) =>
      porLineas(texto, (lineas) => lineas.sort((a, b) => b.localeCompare(a, 'es'))),
  },
];
