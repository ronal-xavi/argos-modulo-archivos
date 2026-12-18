/** Pasos de zoom de la imagen y el SVG, los mismos de la maqueta (`ZOOMS`). */
export const PASOS_ZOOM = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8] as const;

/** Pasos del PDF: más finos alrededor del 100 %, porque cada paso vuelve a dibujar las páginas. */
export const PASOS_ZOOM_PDF = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 8] as const;

/** Nivel de zoom: ajustado al panel o una escala (1 es el 100 %). */
export type Zoom = 'ajustar' | number;

/** Siguiente paso de zoom por encima (`+1`) o por debajo (`-1`) de `actual`, o `actual` si no hay. */
export function pasoDeZoom(
  actual: number,
  direccion: 1 | -1,
  pasos: readonly number[] = PASOS_ZOOM,
): number {
  const margen = 0.001;
  // Sin paso en esa dirección se queda donde está: alejar nunca acerca (por
  // ejemplo, una foto grande ajustada al 22 % no salta al 25 %).
  if (direccion > 0) return pasos.find((p) => p > actual + margen) ?? actual;
  return [...pasos].reverse().find((p) => p < actual - margen) ?? actual;
}

export function porcentaje(escala: number): string {
  return `${Math.round(escala * 100)} %`;
}

/** Ancho en píxeles de una imagen con ese zoom; `null` en «Ajustar» o sin medidas. */
export function anchoConZoom(zoom: Zoom, dimensiones: { ancho: number } | null): number | null {
  return zoom === 'ajustar' || !dimensiones ? null : Math.round(dimensiones.ancho * zoom);
}

/** Escala con la que se ve una imagen en «Ajustar»: su ancho en pantalla entre el real. */
export function escalaDe(img: HTMLImageElement | undefined): number {
  return img && img.naturalWidth ? img.clientWidth / img.naturalWidth : 1;
}
