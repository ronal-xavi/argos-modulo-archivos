import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { PreferenciasService } from '../../../core/preferencias/preferencias.service';
import { Icono } from '../../../shared/ui/icono/icono';
import { huellaDiagrama, leerMensaje, ORIGEN_DRAWIO, urlDrawio } from './drawio';

/** Si draw.io no saluda en este tiempo, se da por hecho que no hay conexión. */
const ESPERA_MS = 20_000;

/**
 * Modo Diagrama de los `.drawio`: el editor de diagrams.net dentro de Argos,
 * como el plugin Drawio de Obsidian. El archivo sigue siendo el texto de
 * `ArchivosStore`: cada cambio del diagrama llega por `cambio` (y se marca sin
 * guardar), ⌘S o «Guardar» de draw.io llegan por `guardar`, y si el texto
 * cambia por fuera (Descartar, deshacer) el diagrama se vuelve a cargar.
 */
@Component({
  selector: 'ar-visor-drawio',
  imports: [Icono],
  template: `
    @for (vez of [intento()]; track vez) {
      <iframe
        #marco
        [src]="url"
        [title]="'Diagrama ' + nombre()"
        [class.listo]="estado() === 'listo'"
        allow="clipboard-read; clipboard-write"
        referrerpolicy="no-referrer"
      ></iframe>
    }
    @switch (estado()) {
      @case ('cargando') {
        <p class="aviso" role="status">Cargando draw.io…</p>
      }
      @case ('sin-conexion') {
        <div class="guarda" role="alert">
          <ar-icono nombre="info" [tamano]="22" />
          <div>
            <h3>No se pudo abrir draw.io</h3>
            <p>
              El editor de diagramas se carga desde diagrams.net y necesita conexión a internet. El
              texto del archivo se puede ver y editar en «Código».
            </p>
            <div class="botones">
              <button type="button" class="btn primary" (click)="reintentar()">Reintentar</button>
              <button type="button" class="btn" (click)="verCodigo.emit()">Ver código</button>
            </div>
          </div>
        </div>
      }
    }
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      height: 100%;
      min-height: 0;
      background: var(--win);
    }
    iframe {
      display: block;
      width: 100%;
      height: 100%;
      border: 0;
      visibility: hidden;
    }
    iframe.listo {
      visibility: visible;
    }
    .aviso {
      position: absolute;
      inset: 0 0 auto;
      margin: 0;
      padding: 18px;
      color: var(--muted);
    }
    .guarda {
      position: absolute;
      inset: 28px 16px auto;
      margin: 0 auto;
      max-width: 460px;
      padding: 18px 20px;
      border: 1px solid var(--line);
      border-radius: var(--r-xl);
      background: var(--win);
      display: flex;
      gap: 14px;

      > ar-icono {
        color: var(--muted);
        margin-top: 2px;
      }

      h3 {
        margin: 0 0 4px;
        font-size: 14px;
      }

      p {
        margin: 0;
        color: var(--muted);
        font-size: 13px;
        line-height: 1.5;
      }
    }
    .botones {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 12px;
    }
  `,
  host: { '(window:message)': 'alRecibir($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VisorDrawio {
  readonly texto = input.required<string>();
  readonly nombre = input.required<string>();
  /** Si Argos tiene cambios del archivo sin guardar. */
  readonly conCambios = input(false);
  /** El diagrama cambió: su XML, tal como se guarda. */
  readonly cambio = output<string>();
  /** ⌘S o «Guardar» dentro de draw.io (después de `cambio`, si hubo). */
  readonly guardar = output<void>();
  readonly verCodigo = output<void>();

  private readonly prefs = inject(PreferenciasService);
  private readonly marco = viewChild<ElementRef<HTMLIFrameElement>>('marco');
  protected readonly estado = signal<'cargando' | 'listo' | 'sin-conexion'>('cargando');
  /** Cada reintento crea un `iframe` nuevo. */
  protected readonly intento = signal(0);
  // El tema del momento evita el destello claro; los cambios de tema se mandan al cargar.
  protected readonly url = inject(DomSanitizer).bypassSecurityTrustResourceUrl(
    urlDrawio(untracked(this.prefs.oscuro)),
  );

  /** Lo último que tiene draw.io: lo que se le cargó o lo que avisó. */
  private ultimo: string | null = null;
  private oscuroCargado = false;
  private espera: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.esperar();
    inject(DestroyRef).onDestroy(() => clearTimeout(this.espera));
    // Descartar, deshacer o el tema: el diagrama se vuelve a cargar si de verdad cambió.
    effect(() => {
      const texto = this.texto();
      const oscuro = this.prefs.oscuro();
      untracked(() => {
        if (this.estado() !== 'listo' || this.ultimo === null) return;
        if (oscuro === this.oscuroCargado) {
          if (texto === this.ultimo) return;
          if (huellaDiagrama(texto) === huellaDiagrama(this.ultimo)) {
            this.ultimo = texto;
            return;
          }
        }
        this.cargar();
      });
    });
    // Argos guardó o descartó: draw.io deja de dar el diagrama por modificado
    // (si no, pediría confirmar al salir aunque todo esté guardado).
    effect(() => {
      if (this.conCambios()) return;
      untracked(() => {
        if (this.estado() === 'listo') this.enviar({ action: 'status', modified: false });
      });
    });
  }

  protected reintentar(): void {
    this.ultimo = null;
    this.estado.set('cargando');
    this.intento.update((n) => n + 1);
    this.esperar();
  }

  protected alRecibir(ev: MessageEvent): void {
    const ventana = this.marco()?.nativeElement.contentWindow;
    if (!ventana || ev.source !== ventana || ev.origin !== ORIGEN_DRAWIO) return;
    const mensaje = leerMensaje(ev.data);
    switch (mensaje?.event) {
      case 'configure':
        // Sin comprimir: el archivo sigue siendo XML legible y comparable en Repos.
        this.enviar({ action: 'configure', config: { compressXml: false } });
        break;
      case 'init':
        clearTimeout(this.espera);
        this.estado.set('listo');
        this.cargar();
        break;
      case 'autosave':
      case 'save':
        if (huellaDiagrama(mensaje.xml) !== huellaDiagrama(this.texto())) {
          this.ultimo = mensaje.xml;
          this.cambio.emit(mensaje.xml);
        }
        if (mensaje.event === 'save') this.guardar.emit();
        break;
    }
  }

  private cargar(): void {
    this.ultimo = this.texto();
    this.oscuroCargado = this.prefs.oscuro();
    this.enviar({
      action: 'load',
      xml: this.ultimo,
      autosave: 1,
      modified: 0,
      dark: this.oscuroCargado,
    });
  }

  private enviar(mensaje: Record<string, unknown>): void {
    this.marco()?.nativeElement.contentWindow?.postMessage(JSON.stringify(mensaje), ORIGEN_DRAWIO);
  }

  private esperar(): void {
    clearTimeout(this.espera);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.estado.set('sin-conexion');
      return;
    }
    this.espera = setTimeout(() => {
      if (this.estado() === 'cargando') this.estado.set('sin-conexion');
    }, ESPERA_MS);
  }
}
