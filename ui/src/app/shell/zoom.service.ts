import { Injectable, computed, effect, inject, untracked } from '@angular/core';
import { IpcService } from '../core/ipc/ipc.service';
import {
  PASOS_ZOOM_INTERFAZ,
  PreferenciasService,
} from '../core/preferencias/preferencias.service';
import { AvisosService } from './avisos.service';

/**
 * Zoom de toda la interfaz (⌘+, ⌘− y ⌘0, la paleta y Configuración >
 * Apariencia). Lo aplica la ventana de Tauri, como el zoom de un navegador, y
 * se guarda en las preferencias: cada ventana lo vuelve a aplicar al abrirse.
 * Sin Tauri (`npm start`) no hace nada: ⌘+ y ⌘− quedan para el zoom del navegador.
 */
@Injectable({ providedIn: 'root' })
export class ZoomService {
  private readonly ipc = inject(IpcService);
  private readonly prefs = inject(PreferenciasService);
  private readonly avisos = inject(AvisosService);
  private aviso: number | null = null;

  /** 1 es el 100 %. */
  readonly actual = computed(() => this.prefs.valores().zoom);
  readonly puedeAcercar = computed(() => this.actual() < PASOS_ZOOM_INTERFAZ.at(-1)!);
  readonly puedeAlejar = computed(() => this.actual() > PASOS_ZOOM_INTERFAZ[0]);

  constructor() {
    effect(() => {
      const factor = this.actual();
      untracked(() => void this.aplicar(factor));
    });
  }

  acercar(): void {
    this.mover(1);
  }

  alejar(): void {
    this.mover(-1);
  }

  restablecer(): void {
    this.elegir(1);
  }

  /** Cambia al paso `factor` y lo muestra en un aviso que reemplaza al anterior. */
  elegir(factor: number): void {
    if (!PASOS_ZOOM_INTERFAZ.some((paso) => paso === factor)) return;
    this.prefs.cambiar('zoom', factor);
    if (this.aviso !== null) this.avisos.cerrar(this.aviso);
    this.aviso = this.avisos.avisar(`Zoom ${porcentajeZoom(factor)}`, 'info');
  }

  private mover(direccion: 1 | -1): void {
    const indice = PASOS_ZOOM_INTERFAZ.findIndex((paso) => paso === this.actual());
    const siguiente = PASOS_ZOOM_INTERFAZ[indice + direccion];
    if (indice !== -1 && siguiente !== undefined) this.elegir(siguiente);
  }

  private async aplicar(factor: number): Promise<void> {
    if (!this.ipc.disponible) return;
    try {
      await this.ipc.call('ventana_zoom', { factor });
    } catch {
      // Sin zoom la interfaz sigue funcionando al 100 %.
    }
  }
}

export function porcentajeZoom(factor: number): string {
  return `${Math.round(factor * 100)} %`;
}
