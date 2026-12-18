import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { ErrorArgos } from '../../../core/ipc/tipos';
import { FUENTE_ARCHIVOS } from './fuente';
import { Icono } from '../../../shared/ui/icono/icono';
import { buscarEnPagina, Coincidencia, mover, Ubicacion, ubicaciones } from './pdf-busqueda';
import { CARGAR_PDFJS, Pdfjs } from './pdf-motor';
import { BarraZoom } from './barra-zoom';
import { PASOS_ZOOM_PDF, Zoom } from './zoom';

type Estado = { estado: 'cargando' } | { estado: 'listo' } | { estado: 'error'; mensaje: string };

type CapaTexto = InstanceType<Pdfjs['TextLayer']>;

interface Dibujada {
  tarea: RenderTask | null;
  capa: CapaTexto | null;
}

const MARGEN_PAGINAS = 16;

/**
 * Visor de PDF con pdf.js: páginas, zoom, ir a una página y búsqueda de texto.
 * Rust entrega los bytes con `leer_pdf`. pdf.js y su worker se cargan al abrir
 * el primer PDF, no al arrancar la app.
 */
@Component({
  selector: 'ar-visor-pdf',
  imports: [BarraZoom, Icono],
  host: { '(document:keydown)': 'teclado($event)' },
  template: `
    <ar-barra-zoom
      etiqueta="Controles del PDF"
      [(zoom)]="zoom"
      [pasos]="pasos"
      [escalaAjustada]="escalaActual"
      [deshabilitada]="!listo()"
    >
      <ng-container ngProjectAs="[arInicio]">
        <button
          type="button"
          class="tbtn ic"
          aria-label="Página anterior"
          title="Página anterior"
          [disabled]="!listo() || pagina() <= 1"
          (click)="irAPagina(pagina() - 1)"
        >
          <ar-icono nombre="up" [tamano]="13" />
        </button>
        <input
          #campoPagina
          class="pagina-n"
          type="text"
          inputmode="numeric"
          aria-label="Número de página"
          [value]="pagina()"
          [disabled]="!listo()"
          (keydown.enter)="irDesdeCampo(campoPagina.value)"
          (blur)="campoPagina.value = '' + pagina()"
        />
        <span class="de">de {{ paginas() }}</span>
        <button
          type="button"
          class="tbtn ic"
          aria-label="Página siguiente"
          title="Página siguiente"
          [disabled]="!listo() || pagina() >= paginas()"
          (click)="irAPagina(pagina() + 1)"
        >
          <ar-icono nombre="down" [tamano]="13" />
        </button>
      </ng-container>

      <input
        #campoBusqueda
        class="buscar"
        type="search"
        placeholder="Buscar en el PDF"
        aria-label="Buscar en el PDF"
        spellcheck="false"
        autocomplete="off"
        [disabled]="!listo()"
        (input)="alEscribir(campoBusqueda.value)"
        (keydown)="teclaBusqueda($event, campoBusqueda)"
      />
      @if (termino()) {
        <span class="cuenta" aria-live="polite">{{ cuenta() }}</span>
      }
      <button
        type="button"
        class="tbtn ic"
        aria-label="Coincidencia anterior"
        title="Anterior (⇧Enter)"
        [disabled]="coincidencias().length === 0"
        (click)="siguiente(-1)"
      >
        <ar-icono nombre="flecha_arriba" [tamano]="13" />
      </button>
      <button
        type="button"
        class="tbtn ic"
        aria-label="Coincidencia siguiente"
        title="Siguiente (Enter)"
        [disabled]="coincidencias().length === 0"
        (click)="siguiente(1)"
      >
        <ar-icono nombre="flecha_abajo" [tamano]="13" />
      </button>
    </ar-barra-zoom>

    <div class="cuerpo">
      @switch (estado().estado) {
        @case ('cargando') {
          <p class="aviso">Cargando…</p>
        }
        @case ('error') {
          <p class="aviso error" role="alert">{{ mensaje() }}</p>
        }
      }
      <div
        #contenedor
        class="paginas"
        tabindex="0"
        aria-label="Páginas del PDF"
        [hidden]="!listo()"
        (scroll)="alDesplazar()"
      ></div>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-height: 0;
      height: 100%;
    }
    .ic {
      padding: 4px 6px;
    }
    .pagina-n {
      width: 44px;
      padding: 3px 6px;
      text-align: center;
      border: 1px solid var(--line);
      border-radius: var(--r-sm);
      background: var(--win);
      font-family: var(--f-mono);
      font-size: 12px;
      outline: none;

      &:focus {
        border-color: var(--accent);
      }
    }
    .de,
    .cuenta {
      font-family: var(--f-mono);
      color: var(--muted);
      white-space: nowrap;
    }
    .buscar {
      width: 190px;
      padding: 4px 8px;
      border: 1px solid var(--line);
      border-radius: var(--r-md);
      background: var(--win);
      font-size: 12px;
      outline: none;

      &:focus {
        border-color: var(--accent);
      }
      &::placeholder {
        color: var(--faint);
      }
    }
    .cuerpo {
      position: relative;
      flex: 1;
      min-height: 0;
      display: flex;
    }
    .aviso {
      position: absolute;
      inset: 0 0 auto 0;
      margin: 18px;
      padding: 8px 12px;
      border-radius: var(--r-md);
      background: var(--win);
      color: var(--muted);
      font-size: 13px;
      z-index: 1;

      &.error {
        color: var(--bad);
      }
    }
    .paginas {
      position: relative;
      flex: 1;
      min-width: 0;
      overflow: auto;
      padding: 16px;
      background: var(--panel);
      outline: none;

      &:focus-visible {
        box-shadow: inset 0 0 0 2px var(--accent);
      }
    }
    :host ::ng-deep {
      .pagina {
        position: relative;
        margin: 0 auto 16px;
        background: #fff;
        box-shadow: var(--shadow);
      }
      .pagina canvas {
        display: block;
      }
      .textLayer {
        position: absolute;
        inset: 0;
        overflow: clip;
        opacity: 1;
        line-height: 1;
        text-align: initial;
        transform-origin: 0 0;
        z-index: 0;
        --min-font-size: 1;
        --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
        --min-font-size-inv: calc(1 / var(--min-font-size));
      }
      .textLayer :is(span, br) {
        color: transparent;
        position: absolute;
        white-space: pre;
        cursor: text;
        transform-origin: 0 0;
        user-select: text;
      }
      .textLayer > :not(.markedContent),
      .textLayer .markedContent span:not(.markedContent) {
        z-index: 1;
        --font-height: 0;
        font-size: calc(var(--text-scale-factor) * var(--font-height));
        --scale-x: 1;
        --rotate: 0deg;
        transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv));
      }
      .textLayer .markedContent {
        display: contents;
      }
      .textLayer ::selection {
        background: color-mix(in srgb, var(--info) 35%, transparent);
        color: transparent;
      }
      .textLayer mark {
        color: transparent;
        border-radius: var(--r-xs);
        background: color-mix(in srgb, var(--warn) 40%, transparent);
      }
      .textLayer mark.actual {
        background: color-mix(in srgb, var(--accent) 60%, transparent);
        outline: 2px solid var(--accent);
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VisorPdf {
  /** Ruta relativa a la fuente (el workspace activo o la wiki). */
  readonly ruta = input.required<string>();
  /** Número de páginas, para la pestaña Detalles. */
  readonly paginasLeidas = output<number>();

  private readonly fuente = inject(FUENTE_ARCHIVOS);
  private readonly cargarPdfjs = inject(CARGAR_PDFJS);
  private readonly contenedor = viewChild.required<ElementRef<HTMLElement>>('contenedor');
  private readonly campoBusqueda = viewChild<ElementRef<HTMLInputElement>>('campoBusqueda');

  protected readonly estado = signal<Estado>({ estado: 'cargando' });
  protected readonly listo = computed(() => this.estado().estado === 'listo');
  protected readonly mensaje = computed(() => {
    const e = this.estado();
    return e.estado === 'error' ? e.mensaje : '';
  });
  protected readonly paginas = signal(0);
  protected readonly pagina = signal(1);
  protected readonly zoom = signal<Zoom>('ajustar');
  protected readonly pasos = PASOS_ZOOM_PDF;

  /** Tamaño de la primera página con escala 1 y ancho disponible para ajustar. */
  private readonly base = signal<{ ancho: number; alto: number } | null>(null);
  private readonly anchoDisponible = signal(0);
  private readonly escala = computed(() => {
    const z = this.zoom();
    const base = this.base();
    if (z !== 'ajustar') return z;
    if (!base || !this.anchoDisponible()) return 1;
    const ajustada = (this.anchoDisponible() - 2 * MARGEN_PAGINAS) / base.ancho;
    return Math.min(
      PASOS_ZOOM_PDF[PASOS_ZOOM_PDF.length - 1],
      Math.max(PASOS_ZOOM_PDF[0], ajustada),
    );
  });
  protected readonly termino = signal('');
  protected readonly coincidencias = signal<Ubicacion[]>([]);
  protected readonly actual = signal(-1);
  protected readonly cuenta = computed(() => {
    const total = this.coincidencias().length;
    return total ? `${this.actual() + 1} de ${total}` : 'Sin resultados';
  });

  private doc: PDFDocumentProxy | null = null;
  private pdfjs: Pdfjs | null = null;
  private generacion = 0;
  private readonly dibujadas = new Map<number, Dibujada>();
  private observador: IntersectionObserver | null = null;
  private tamano: ResizeObserver | null = null;
  private porPagina: Coincidencia[][] = [];
  private textos: Promise<string[][]> | null = null;
  private esperaBusqueda: ReturnType<typeof setTimeout> | undefined;
  private esperaTamano: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    effect((alLimpiar) => {
      const ruta = this.ruta();
      const origen = this.fuente.clave();
      let vigente = true;
      alLimpiar(() => {
        vigente = false;
        this.liberarDocumento();
      });
      untracked(() => void this.abrir(origen, ruta, () => vigente));
    });

    // Reconstruye las páginas cuando cambia la escala (zoom o ancho disponible).
    effect(() => {
      const escala = this.escala();
      const base = this.base();
      if (!base || !this.doc) return;
      untracked(() => this.construir(escala, base));
    });

    effect((alLimpiar) => {
      const contenedor = this.contenedor().nativeElement;
      if (typeof ResizeObserver === 'undefined') return;
      this.tamano = new ResizeObserver(() => {
        clearTimeout(this.esperaTamano);
        this.esperaTamano = setTimeout(() => this.anchoDisponible.set(contenedor.clientWidth), 100);
      });
      this.tamano.observe(contenedor);
      this.anchoDisponible.set(contenedor.clientWidth);
      alLimpiar(() => {
        this.tamano?.disconnect();
        clearTimeout(this.esperaTamano);
      });
    });

    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.esperaBusqueda);
      this.liberarDocumento();
    });
  }

  // ---- Carga -------------------------------------------------------------

  private async abrir(origen: string | null, ruta: string, vigente: () => boolean): Promise<void> {
    this.estado.set({ estado: 'cargando' });
    this.paginas.set(0);
    this.pagina.set(1);
    this.base.set(null);
    this.zoom.set('ajustar');
    this.termino.set('');
    this.coincidencias.set([]);
    this.actual.set(-1);
    if (!origen) return;
    try {
      const datos = await this.fuente.pdf(ruta);
      if (!vigente()) return;
      // pdf.js y su worker se descargan aquí, la primera vez que se abre un PDF.
      const pdfjs = await this.cargarPdfjs();
      if (!vigente()) return;
      const doc = await pdfjs.getDocument({ data: new Uint8Array(datos) }).promise;
      if (!vigente()) {
        void doc.loadingTask.destroy();
        return;
      }
      const primera = await doc.getPage(1);
      const vista = primera.getViewport({ scale: 1 });
      if (!vigente()) {
        void doc.loadingTask.destroy();
        return;
      }
      this.pdfjs = pdfjs;
      this.doc = doc;
      this.paginas.set(doc.numPages);
      this.paginasLeidas.emit(doc.numPages);
      this.base.set({ ancho: vista.width, alto: vista.height });
      this.estado.set({ estado: 'listo' });
    } catch (e) {
      if (vigente()) this.estado.set({ estado: 'error', mensaje: mensajeDe(e) });
    }
  }

  private liberarDocumento(): void {
    this.generacion++;
    this.observador?.disconnect();
    this.observador = null;
    for (const n of [...this.dibujadas.keys()]) this.liberar(n);
    const doc = this.doc;
    this.doc = null;
    this.porPagina = [];
    this.textos = null;
    this.contenedorSiExiste()?.replaceChildren();
    if (doc) void doc.loadingTask.destroy();
  }

  private contenedorSiExiste(): HTMLElement | null {
    try {
      return this.contenedor().nativeElement;
    } catch {
      return null;
    }
  }

  // ---- Páginas -----------------------------------------------------------

  /** Crea un marco por página con su tamaño final; el contenido se dibuja al verse. */
  private construir(escala: number, base: { ancho: number; alto: number }): void {
    const doc = this.doc;
    const contenedor = this.contenedorSiExiste();
    if (!doc || !contenedor) return;
    const paginaVisible = untracked(this.pagina);
    this.generacion++;
    this.observador?.disconnect();
    for (const n of [...this.dibujadas.keys()]) this.liberar(n);

    const marcos: HTMLElement[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const marco = document.createElement('div');
      marco.className = 'pagina';
      marco.dataset['pagina'] = String(n);
      marco.setAttribute('role', 'img');
      marco.setAttribute('aria-label', `Página ${n} de ${doc.numPages}`);
      marco.style.width = `${Math.round(base.ancho * escala)}px`;
      marco.style.height = `${Math.round(base.alto * escala)}px`;
      marcos.push(marco);
    }
    contenedor.replaceChildren(...marcos);

    if (typeof IntersectionObserver !== 'undefined') {
      const generacion = this.generacion;
      this.observador = new IntersectionObserver(
        (entradas) => {
          if (generacion !== this.generacion) return;
          for (const e of entradas) {
            const n = Number((e.target as HTMLElement).dataset['pagina']);
            if (e.isIntersecting) void this.dibujar(n);
            else this.liberar(n);
          }
        },
        { root: contenedor, rootMargin: '600px 0px' },
      );
      for (const m of marcos) this.observador.observe(m);
    }
    this.irAPagina(paginaVisible);
  }

  private async dibujar(n: number): Promise<void> {
    const doc = this.doc;
    const pdfjs = this.pdfjs;
    const marco = this.marco(n);
    if (!doc || !pdfjs || !marco || this.dibujadas.has(n)) return;
    const generacion = this.generacion;
    const escala = this.escala();
    const entrada: Dibujada = { tarea: null, capa: null };
    this.dibujadas.set(n, entrada);
    try {
      const page = await doc.getPage(n);
      if (generacion !== this.generacion) return;
      const vista = page.getViewport({ scale: escala });
      marco.style.width = `${Math.round(vista.width)}px`;
      marco.style.height = `${Math.round(vista.height)}px`;

      const lienzo = document.createElement('canvas');
      const proporcion = window.devicePixelRatio || 1;
      lienzo.width = Math.floor(vista.width * proporcion);
      lienzo.height = Math.floor(vista.height * proporcion);
      lienzo.style.width = `${Math.round(vista.width)}px`;
      lienzo.style.height = `${Math.round(vista.height)}px`;
      const contexto = lienzo.getContext('2d');
      if (!contexto) return;

      const tarea = page.render({
        canvas: lienzo,
        canvasContext: contexto,
        viewport: vista,
        transform: proporcion === 1 ? undefined : [proporcion, 0, 0, proporcion, 0, 0],
      });
      entrada.tarea = tarea;
      await tarea.promise;
      if (generacion !== this.generacion) return;

      const contenedorTexto = document.createElement('div');
      contenedorTexto.className = 'textLayer';
      contenedorTexto.style.setProperty('--total-scale-factor', String(escala));
      const capa = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container: contenedorTexto,
        viewport: vista,
      });
      entrada.capa = capa;
      marco.replaceChildren(lienzo, contenedorTexto);
      await capa.render();
      if (generacion !== this.generacion) return;
      this.resaltar(n);
      if (this.coincidencias()[this.actual()]?.pagina === n) this.mostrarActual(n);
    } catch (e) {
      // Una página cancelada al hacer zoom o desplazarse no es un error.
      if (generacion === this.generacion && !esCancelacion(e)) {
        this.dibujadas.delete(n);
      }
    }
  }

  private liberar(n: number): void {
    const entrada = this.dibujadas.get(n);
    if (!entrada) return;
    entrada.tarea?.cancel();
    entrada.capa?.cancel();
    this.dibujadas.delete(n);
    this.marco(n)?.replaceChildren();
  }

  private marco(n: number): HTMLElement | null {
    return this.contenedorSiExiste()?.children[n - 1] as HTMLElement | null;
  }

  protected alDesplazar(): void {
    const contenedor = this.contenedorSiExiste();
    if (!contenedor || !this.paginas()) return;
    const linea = contenedor.scrollTop + contenedor.clientHeight * 0.3;
    let actual = 1;
    const marcos = contenedor.children;
    for (let i = 0; i < marcos.length; i++) {
      if ((marcos[i] as HTMLElement).offsetTop <= linea) actual = i + 1;
      else break;
    }
    this.pagina.set(actual);
  }

  protected irAPagina(n: number): void {
    const total = this.paginas();
    if (!total) return;
    const destino = Math.min(total, Math.max(1, Math.round(n)));
    const marco = this.marco(destino);
    const contenedor = this.contenedorSiExiste();
    if (marco && contenedor) contenedor.scrollTop = marco.offsetTop - MARGEN_PAGINAS;
    this.pagina.set(destino);
  }

  protected irDesdeCampo(texto: string): void {
    const n = Number.parseInt(texto, 10);
    if (Number.isFinite(n)) this.irAPagina(n);
  }

  // ---- Zoom --------------------------------------------------------------

  /** Escala con la que se ven las páginas, para dar el primer paso desde «Ajustar». */
  protected readonly escalaActual = (): number => this.escala();

  // ---- Búsqueda ----------------------------------------------------------

  protected alEscribir(texto: string): void {
    clearTimeout(this.esperaBusqueda);
    this.termino.set(texto);
    this.esperaBusqueda = setTimeout(() => void this.buscar(texto), 200);
  }

  protected teclaBusqueda(ev: KeyboardEvent, campo: HTMLInputElement): void {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      clearTimeout(this.esperaBusqueda);
      if (this.termino() !== campo.value) this.termino.set(campo.value);
      if (this.coincidencias().length && this.busquedaAlDia(campo.value)) {
        this.siguiente(ev.shiftKey ? -1 : 1);
      } else {
        void this.buscar(campo.value);
      }
    } else if (ev.key === 'Escape') {
      campo.value = '';
      this.alEscribir('');
    }
  }

  protected teclado(ev: KeyboardEvent): void {
    if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && ev.key.toLowerCase() === 'f' && this.listo()) {
      ev.preventDefault();
      const campo = this.campoBusqueda()?.nativeElement;
      campo?.focus();
      campo?.select();
    }
  }

  private terminoBuscado = '';

  private busquedaAlDia(texto: string): boolean {
    return texto === this.terminoBuscado;
  }

  private async buscar(termino: string): Promise<void> {
    const generacion = this.generacion;
    this.terminoBuscado = termino;
    if (!termino.trim() || !this.doc) {
      this.porPagina = [];
      this.coincidencias.set([]);
      this.actual.set(-1);
      this.resaltarTodas();
      return;
    }
    const textos = await this.textosDelDocumento();
    if (generacion !== this.generacion || termino !== this.terminoBuscado) return;
    this.porPagina = textos.map((cadenas) => buscarEnPagina(cadenas, termino));
    const lista = ubicaciones(this.porPagina);
    this.coincidencias.set(lista);
    this.actual.set(lista.length ? 0 : -1);
    this.resaltarTodas();
    if (lista.length) void this.irAActual();
  }

  protected siguiente(direccion: 1 | -1): void {
    const total = this.coincidencias().length;
    if (!total) return;
    this.actual.set(mover(this.actual(), total, direccion));
    this.resaltarTodas();
    void this.irAActual();
  }

  private async irAActual(): Promise<void> {
    const ubicacion = this.coincidencias()[this.actual()];
    if (!ubicacion) return;
    this.irAPagina(ubicacion.pagina);
    await this.dibujar(ubicacion.pagina);
    this.resaltar(ubicacion.pagina);
    this.mostrarActual(ubicacion.pagina);
  }

  private mostrarActual(n: number): void {
    this.marco(n)
      ?.querySelector('mark.actual')
      ?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  }

  /** Texto de todas las páginas, extraído una sola vez por documento. */
  private textosDelDocumento(): Promise<string[][]> {
    const doc = this.doc;
    if (!doc) return Promise.resolve([]);
    this.textos ??= (async () => {
      const salida: string[][] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const pagina = await doc.getPage(n);
        const contenido = await pagina.getTextContent();
        salida.push(contenido.items.flatMap((i) => ('str' in i ? [i.str] : [])));
      }
      return salida;
    })();
    return this.textos;
  }

  private resaltarTodas(): void {
    for (const n of this.dibujadas.keys()) this.resaltar(n);
  }

  /** Marca las coincidencias de una página ya dibujada; la actual lleva `actual`. */
  private resaltar(n: number): void {
    const capa = this.dibujadas.get(n)?.capa;
    if (!capa) return;
    const cadenas = capa.textContentItemsStr;
    const divs = capa.textDivs;
    if (!cadenas.length || cadenas.length !== divs.length) return;
    cadenas.forEach((c, i) => {
      if (divs[i].querySelector('mark')) divs[i].textContent = c;
    });
    const termino = this.terminoBuscado;
    if (!termino.trim()) return;
    const ubicacionActual = this.coincidencias()[this.actual()];
    const indiceActual = ubicacionActual?.pagina === n ? ubicacionActual.indice : -1;

    const porItem = new Map<number, { desde: number; hasta: number; actual: boolean }[]>();
    buscarEnPagina(cadenas, termino).forEach((coincidencia, indice) => {
      for (const s of coincidencia) {
        const lista = porItem.get(s.item) ?? [];
        lista.push({ desde: s.desde, hasta: s.hasta, actual: indice === indiceActual });
        porItem.set(s.item, lista);
      }
    });
    for (const [item, tramos] of porItem) {
      const texto = cadenas[item];
      const nodos: (string | HTMLElement)[] = [];
      let cursor = 0;
      for (const t of tramos.sort((a, b) => a.desde - b.desde)) {
        if (t.desde > cursor) nodos.push(texto.slice(cursor, t.desde));
        const marca = document.createElement('mark');
        if (t.actual) marca.className = 'actual';
        marca.textContent = texto.slice(t.desde, t.hasta);
        nodos.push(marca);
        cursor = t.hasta;
      }
      if (cursor < texto.length) nodos.push(texto.slice(cursor));
      divs[item].replaceChildren(...nodos);
    }
  }
}

function esCancelacion(e: unknown): boolean {
  return e instanceof Error && e.name === 'RenderingCancelledException';
}

function mensajeDe(e: unknown): string {
  const error = ErrorArgos.desde(e);
  if (error.codigo !== 'desconocido') return error.message;
  return e instanceof Error && e.name === 'PasswordException'
    ? 'El PDF está protegido con contraseña'
    : 'No se pudo abrir el PDF';
}
