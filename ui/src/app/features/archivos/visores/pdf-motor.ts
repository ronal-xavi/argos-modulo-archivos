import { InjectionToken } from '@angular/core';

/** La librería pdf.js tal como la expone `pdfjs-dist`. */
export type Pdfjs = Pick<typeof import('pdfjs-dist'), 'getDocument' | 'TextLayer'>;

let cargada: Promise<Pdfjs> | null = null;

/**
 * Carga pdf.js y su worker la primera vez que se abre un PDF. Hasta entonces
 * ni la librería ni el worker se descargan ni se ejecutan. El worker sale de la
 * carpeta del módulo y se lanza como `blob:` (el CSP solo permite `worker-src 'self' blob:`).
 */
export function cargarPdfjs(): Promise<Pdfjs> {
  cargada ??= import('pdfjs-dist').then(async (pdfjs) => {
    // El worker se copia junto a main.js. El CSP de Core solo admite workers de 'self' o
    // blob:, y el módulo se sirve desde argos-modulo://: se lee y se lanza como blob.
    const archivo = 'pdf.worker.min.mjs';
    const texto = await fetch(new URL(`./${archivo}`, import.meta.url)).then((r) => r.text());
    const codigo = new Blob([texto], { type: 'text/javascript' });
    const puerto = new Worker(URL.createObjectURL(codigo), { type: 'module' });
    // Al pasarlo explícitamente, la tarea de cada PDF libera su propio
    // documento pero deja vivo el worker que pertenece al visor de la app.
    const worker = pdfjs.PDFWorker.create({ port: puerto });
    return {
      getDocument: (origen) => pdfjs.getDocument({ ...origen, worker }),
      TextLayer: pdfjs.TextLayer,
    };
  });
  return cargada;
}

/** Punto de entrada reemplazable en las pruebas. */
export const CARGAR_PDFJS = new InjectionToken<() => Promise<Pdfjs>>('CARGAR_PDFJS', {
  providedIn: 'root',
  factory: () => cargarPdfjs,
});
