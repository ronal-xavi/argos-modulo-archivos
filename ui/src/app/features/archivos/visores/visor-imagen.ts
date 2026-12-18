import {
  ChangeDetectionStrategy,
  Component,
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
import { ErrorArgos } from '../../../core/ipc/tipos';
import { FUENTE_ARCHIVOS } from './fuente';
import { desempaquetar } from './binario';
import { BarraZoom } from './barra-zoom';
import { anchoConZoom, escalaDe, Zoom } from './zoom';

type Estado =
  { estado: 'cargando' } | { estado: 'listo'; url: string } | { estado: 'error'; mensaje: string };

/**
 * Visor de imágenes (PNG, JPG, GIF, WebP) con zoom, dimensiones y fondo de cuadros.
 * Rust entrega los bytes con `leer_imagen`; aquí se convierten en un `blob:` local.
 */
@Component({
  selector: 'ar-visor-imagen',
  imports: [BarraZoom],
  template: `
    <ar-barra-zoom
      etiqueta="Zoom de la imagen"
      [(zoom)]="zoom"
      [escalaAjustada]="escalaAjustada"
      [dimensiones]="dimensiones()"
      [deshabilitada]="estado().estado !== 'listo'"
    />
    <div class="escenario" tabindex="0" aria-label="Imagen">
      @switch (estado().estado) {
        @case ('listo') {
          <img
            #imagen
            [src]="url()"
            [alt]="nombre()"
            [style.width.px]="anchoPx()"
            [class.ajustada]="zoom() === 'ajustar'"
            (load)="alCargar()"
            draggable="false"
          />
        }
        @case ('error') {
          <p class="aviso error" role="alert">{{ mensaje() }}</p>
        }
        @default {
          <p class="aviso">Cargando…</p>
        }
      }
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-height: 0;
      height: 100%;
    }
    .escenario {
      flex: 1;
      min-height: 0;
      overflow: auto;
      display: grid;
      place-items: center;
      padding: 18px;
      outline: none;
      background-color: var(--win);
      background-image: conic-gradient(
        var(--raised) 25%,
        transparent 0 50%,
        var(--raised) 0 75%,
        transparent 0
      );
      background-size: 16px 16px;

      &:focus-visible {
        box-shadow: inset 0 0 0 2px var(--accent);
      }
    }
    img {
      display: block;
      max-width: none;
      box-shadow: var(--shadow);

      &.ajustada {
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
      }
    }
    .aviso {
      margin: 0;
      padding: 8px 12px;
      border-radius: var(--r-md);
      background: var(--win);
      color: var(--muted);
      font-size: 13px;

      &.error {
        color: var(--bad);
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VisorImagen {
  /** Ruta relativa a la fuente (el workspace activo o la wiki). */
  readonly ruta = input.required<string>();
  /** Tamaño real de la imagen, para la pestaña Detalles. */
  readonly medidas = output<{ ancho: number; alto: number }>();

  private readonly fuente = inject(FUENTE_ARCHIVOS);
  private readonly imagen = viewChild<ElementRef<HTMLImageElement>>('imagen');

  protected readonly estado = signal<Estado>({ estado: 'cargando' });
  protected readonly dimensiones = signal<{ ancho: number; alto: number } | null>(null);
  protected readonly zoom = signal<Zoom>('ajustar');

  protected readonly nombre = computed(() => this.ruta().split('/').pop() ?? '');
  protected readonly url = computed(() => {
    const e = this.estado();
    return e.estado === 'listo' ? e.url : '';
  });
  protected readonly mensaje = computed(() => {
    const e = this.estado();
    return e.estado === 'error' ? e.mensaje : '';
  });
  protected readonly anchoPx = computed(() => anchoConZoom(this.zoom(), this.dimensiones()));

  constructor() {
    effect((alLimpiar) => {
      const ruta = this.ruta();
      const origen = this.fuente.clave();
      let vigente = true;
      let url: string | null = null;
      alLimpiar(() => {
        vigente = false;
        if (url) URL.revokeObjectURL(url);
      });
      untracked(() => {
        this.estado.set({ estado: 'cargando' });
        this.dimensiones.set(null);
        this.zoom.set('ajustar');
        if (!origen) return;
        this.fuente
          .imagen(ruta)
          .then((datos) => {
            if (!vigente) return;
            const { mime, bytes } = desempaquetar(datos);
            url = URL.createObjectURL(new Blob([bytes], { type: mime }));
            this.estado.set({ estado: 'listo', url });
          })
          .catch((e: unknown) => {
            if (vigente) this.estado.set({ estado: 'error', mensaje: ErrorArgos.desde(e).message });
          });
      });
    });
  }

  protected alCargar(): void {
    const img = this.imagen()?.nativeElement;
    if (!img) return;
    const medidas = { ancho: img.naturalWidth, alto: img.naturalHeight };
    this.dimensiones.set(medidas);
    this.medidas.emit(medidas);
  }

  /** Escala con la que se ve la imagen cuando está en «Ajustar». */
  protected readonly escalaAjustada = (): number => escalaDe(this.imagen()?.nativeElement);
}
