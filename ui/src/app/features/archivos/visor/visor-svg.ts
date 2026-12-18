import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  PendingTasks,
  signal,
  viewChild,
} from '@angular/core';
import { BarraZoom } from '../visores/barra-zoom';
import { anchoConZoom, escalaDe, Zoom } from '../visores/zoom';

@Component({
  selector: 'ar-visor-svg',
  imports: [BarraZoom],
  template: `
    <ar-barra-zoom
      etiqueta="Zoom del SVG"
      [(zoom)]="zoom"
      [escalaAjustada]="escalaAjustada"
      [dimensiones]="dimensiones()"
      [deshabilitada]="!url() || invalido()"
    />
    <div class="lienzo">
      @if (url(); as origen) {
        <img
          #imagen
          [src]="origen"
          [alt]="nombre()"
          [class.ajustada]="zoom() === 'ajustar'"
          [style.width.px]="anchoPx()"
          (load)="alCargar($event)"
          (error)="invalido.set(true)"
        />
      }
      @if (cargando()) {
        <p role="status">Cargando SVG…</p>
      } @else if (error()) {
        <p role="status">No se pudo cargar el visor SVG</p>
      } @else if (invalido()) {
        <p role="status">SVG inválido</p>
      }
    </div>
  `,
  styleUrl: './visor-svg.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VisorSvg {
  readonly texto = input.required<string>();
  readonly nombre = input.required<string>();
  protected readonly url = signal<string | null>(null);
  protected readonly invalido = signal(false);
  /** Se conserva al editar el texto: solo cambia la imagen. */
  protected readonly zoom = signal<Zoom>('ajustar');
  protected readonly dimensiones = signal<{ ancho: number; alto: number } | null>(null);
  protected readonly anchoPx = computed(() => anchoConZoom(this.zoom(), this.dimensiones()));
  private readonly imagen = viewChild<ElementRef<HTMLImageElement>>('imagen');

  private readonly tareas = inject(PendingTasks);
  protected readonly cargando = signal(false);
  protected readonly error = signal(false);

  constructor() {
    effect((limpiar) => {
      const texto = this.texto();
      this.error.set(false);
      this.cargando.set(false);
      this.url.set(null);
      const documento = new DOMParser().parseFromString(texto, 'image/svg+xml');
      const raiz = documento.documentElement;
      this.invalido.set(
        raiz.localName !== 'svg' || raiz.namespaceURI !== 'http://www.w3.org/2000/svg',
      );
      this.dimensiones.set(null);
      if (raiz.localName !== 'svg' || raiz.namespaceURI !== 'http://www.w3.org/2000/svg') {
        return;
      }
      this.cargando.set(true);
      let vigente = true;
      let liberar: (() => void) | undefined;
      limpiar(() => {
        vigente = false;
        liberar?.();
      });
      this.tareas.run(async () => {
        try {
          const { default: DOMPurify } = await import('dompurify');
          if (!vigente) return;
          const seguro = DOMPurify.sanitize(new XMLSerializer().serializeToString(raiz), {
            USE_PROFILES: { svg: true, svgFilters: true },
            FORBID_TAGS: ['foreignObject'],
          });
          // La previsualización se carga como imagen, aislada del DOM de Argos.
          const url = URL.createObjectURL(new Blob([seguro], { type: 'image/svg+xml' }));
          this.url.set(url);
          liberar = () => URL.revokeObjectURL(url);
        } catch {
          if (vigente) this.error.set(true);
        } finally {
          if (vigente) this.cargando.set(false);
        }
      });
    });
  }

  /** Escala con la que se ve el SVG cuando está en «Ajustar». */
  protected readonly escalaAjustada = (): number => escalaDe(this.imagen()?.nativeElement);

  protected alCargar(ev: Event): void {
    const imagen = ev.target as HTMLImageElement;
    this.dimensiones.set({ ancho: imagen.naturalWidth, alto: imagen.naturalHeight });
    this.invalido.set(false);
  }
}
