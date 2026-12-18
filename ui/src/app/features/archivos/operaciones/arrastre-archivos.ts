import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  Injectable,
  inject,
  signal,
} from '@angular/core';
import { Entrada, ErrorArgos } from '../../../core/ipc/tipos';
import { AvisosService } from '../../../shell/avisos.service';
import { ArchivosStore } from '../archivos.store';
import { RevelarService } from '../arbol/revelar';
import { IconoArchivo } from '../icono-archivo';
import { carpetaDe } from './nombre';
import { OperacionesService } from './operaciones.service';

/**
 * Mover y copiar archivos y carpetas del workspace, desde el árbol, la vista
 * de columnas, la cuadrícula o el portapapeles (⌘X / ⌘C / ⌘V). Deja las
 * pestañas abiertas en la ruta nueva y avisa del resultado.
 */
@Injectable({ providedIn: 'root' })
export class TransferirService {
  private readonly store = inject(ArchivosStore);
  private readonly operaciones = inject(OperacionesService);
  private readonly revelar = inject(RevelarService);
  private readonly avisos = inject(AvisosService);

  /** Pega lo cortado o copiado: dentro de la carpeta, o junto al archivo. */
  async pegarEn(entrada: Pick<Entrada, 'ruta' | 'tipo'>): Promise<void> {
    const pp = this.operaciones.portapapeles();
    if (!pp) return;
    const destino = entrada.tipo === 'carpeta' ? entrada.ruta : carpetaDe(entrada.ruta);
    await this.transferir(pp.ruta, destino, pp.modo === 'cortar' ? 'mover' : 'copiar');
  }

  /** Mueve o copia `ruta` a la carpeta `destino`. */
  async transferir(ruta: string, destino: string, modo: 'mover' | 'copiar'): Promise<void> {
    try {
      let nueva: string;
      if (modo === 'mover') {
        const abiertas = this.store
          .pestanas()
          .map((p) => p.ruta)
          .filter((r) => r === ruta || r.startsWith(`${ruta}/`));
        if (abiertas.some((p) => this.store.sucias().has(p))) {
          throw new ErrorArgos(
            'ruta_invalida',
            'Guarda o descarta los cambios sin guardar antes de moverlo',
          );
        }
        const activa = this.store.activa();
        nueva = await this.operaciones.mover(ruta, destino);
        if (nueva === ruta) return;
        for (const p of abiertas) this.store.renombrarPestana(p, nueva + p.slice(ruta.length));
        if (activa && abiertas.includes(activa))
          this.store.activar(nueva + activa.slice(ruta.length));
        if (this.operaciones.portapapeles()?.ruta === ruta) this.operaciones.portapapeles.set(null);
        await this.store.cargarCarpeta(carpetaDe(ruta));
      } else {
        nueva = await this.operaciones.copiar(ruta, destino);
      }
      await this.store.cargarCarpeta(destino);
      await this.revelar.abrirHasta(destino);
      this.store.seleccion.set(nueva);
      const lugar = destino ? (destino.split('/').pop() ?? destino) : 'la raíz';
      this.avisos.avisar(`${modo === 'mover' ? 'Movido' : 'Copiado'} a «${lugar}»`, 'ok');
    } catch (fallo) {
      this.avisos.avisar(ErrorArgos.desde(fallo).message, 'bad');
    }
  }
}

/** Lo que se arrastra y dónde está el puntero. */
export interface Arrastre {
  entrada: Entrada;
  x: number;
  y: number;
  /** Con ⌥: copia en lugar de mover. */
  copiar: boolean;
}

/** Carpeta bajo el puntero en la que el usuario se detuvo un momento. */
export interface Detenido {
  ruta: string;
  /** `data-zona` del elemento: quién debe abrirla (el árbol, una vista de columnas...). */
  zona: string;
}

const UMBRAL = 6;
const ESPERA_ABRIR = 700;

/**
 * Arrastrar archivos y carpetas entre el árbol, las columnas y la cuadrícula,
 * con eventos de puntero (en Tauri, el arrastre HTML5 lo toma la ventana).
 *
 * Contrato con quien pinta: un elemento que acepta lo soltado lleva
 * `data-soltar="<carpeta>"` (`''` es la raíz); si es una carpeta que conviene
 * abrir al detenerse encima, también `data-zona`. Las filas llaman
 * `iniciar($event, entrada)` en `pointerdown` y, en su `click`, consultan
 * `consumirClic()` para no abrir lo que se acaba de soltar.
 */
@Injectable({ providedIn: 'root' })
export class ArrastreArchivosService {
  private readonly doc = inject(DOCUMENT);
  private readonly transferir = inject(TransferirService);

  readonly arrastre = signal<Arrastre | null>(null);
  /** Carpeta donde caería lo soltado, o `null` si ahí no se puede. */
  readonly destino = signal<string | null>(null);
  readonly detenido = signal<Detenido | null>(null);

  private origen?: { entrada: Entrada; puntero: number; x: number; y: number };
  private espera: ReturnType<typeof setTimeout> | undefined;
  private ignorarClic = false;

  private readonly mover = (ev: PointerEvent) => this.alMover(ev);
  private readonly soltar = (ev: PointerEvent) => this.alSoltar(ev);
  private readonly cancelarConEsc = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape' && this.arrastre()) {
      ev.preventDefault();
      this.terminar();
    }
  };
  private readonly cancelar = () => this.terminar();

  iniciar(ev: PointerEvent, entrada: Entrada): void {
    if (ev.button !== 0 || !ev.isPrimary || entrada.protegido) return;
    this.origen = { entrada, puntero: ev.pointerId, x: ev.clientX, y: ev.clientY };
    this.doc.addEventListener('pointermove', this.mover);
    this.doc.addEventListener('pointerup', this.soltar);
    this.doc.addEventListener('pointercancel', this.cancelar);
    this.doc.addEventListener('keydown', this.cancelarConEsc);
  }

  /** `true` una sola vez justo después de soltar: ese clic no debe abrir nada. */
  consumirClic(): boolean {
    const ignorar = this.ignorarClic;
    this.ignorarClic = false;
    return ignorar;
  }

  private alMover(ev: PointerEvent): void {
    const origen = this.origen;
    if (!origen || origen.puntero !== ev.pointerId) return;
    if (!this.arrastre()) {
      if (Math.hypot(ev.clientX - origen.x, ev.clientY - origen.y) < UMBRAL) return;
      // Desde aquí es un arrastre: nada de seleccionar texto.
      this.doc.documentElement.classList.add('sin-seleccion');
      this.doc.getSelection()?.removeAllRanges();
    }
    this.arrastre.set({ entrada: origen.entrada, x: ev.clientX, y: ev.clientY, copiar: ev.altKey });
    const bajo = this.doc.elementFromPoint(ev.clientX, ev.clientY);
    const zona = bajo?.closest<HTMLElement>('[data-soltar]');
    const destino = zona
      ? this.validar(zona.dataset['soltar'] ?? '', origen.entrada, ev.altKey)
      : null;
    if (destino !== this.destino()) {
      this.destino.set(destino);
      this.detenido.set(null);
      clearTimeout(this.espera);
      const abrir = zona?.dataset['zona'];
      if (destino !== null && abrir)
        this.espera = setTimeout(
          () => this.detenido.set({ ruta: destino, zona: abrir }),
          ESPERA_ABRIR,
        );
    }
  }

  private alSoltar(ev: PointerEvent): void {
    const origen = this.origen;
    if (!origen || origen.puntero !== ev.pointerId) return;
    const arrastrando = !!this.arrastre();
    const destino = this.destino();
    this.terminar();
    if (!arrastrando) return;
    this.ignorarClic = true;
    setTimeout(() => (this.ignorarClic = false));
    if (destino !== null)
      void this.transferir.transferir(origen.entrada.ruta, destino, ev.altKey ? 'copiar' : 'mover');
  }

  /** Ni sobre sí misma, ni dentro de sí misma; mover a su misma carpeta no hace nada. */
  private validar(destino: string, origen: Entrada, copiar: boolean): string | null {
    if (destino === origen.ruta || destino.startsWith(`${origen.ruta}/`)) return null;
    if (!copiar && destino === carpetaDe(origen.ruta)) return null;
    return destino;
  }

  private terminar(): void {
    clearTimeout(this.espera);
    if (this.arrastre()) this.doc.documentElement.classList.remove('sin-seleccion');
    this.origen = undefined;
    this.arrastre.set(null);
    this.destino.set(null);
    this.detenido.set(null);
    this.doc.removeEventListener('pointermove', this.mover);
    this.doc.removeEventListener('pointerup', this.soltar);
    this.doc.removeEventListener('pointercancel', this.cancelar);
    this.doc.removeEventListener('keydown', this.cancelarConEsc);
  }
}

/** Etiqueta que sigue al puntero mientras se arrastra un archivo o carpeta. */
@Component({
  selector: 'ar-fantasma-arrastre',
  imports: [IconoArchivo],
  template: `
    @if (servicio.arrastre(); as a) {
      <div class="fantasma" [style.left.px]="a.x + 14" [style.top.px]="a.y + 10" aria-hidden="true">
        <ar-icono-archivo [nombre]="a.entrada.nombre" [tipo]="a.entrada.tipo" [tamano]="14" />
        <span>{{ a.entrada.nombre }}</span>
        @if (a.copiar) {
          <span class="mas">+ copiar</span>
        }
      </div>
    }
  `,
  styles: `
    .fantasma {
      position: fixed;
      z-index: 200;
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border: 1px solid var(--line);
      border-radius: var(--r-md);
      background: var(--win);
      box-shadow: var(--shadow);
      font-size: 13px;
      pointer-events: none;
    }
    .mas {
      color: var(--accent);
      font-size: 11px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FantasmaArrastre {
  protected readonly servicio = inject(ArrastreArchivosService);
}
