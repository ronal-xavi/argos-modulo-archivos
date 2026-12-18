import { Injectable, signal } from '@angular/core';

/** Con qué prefijo empieza la paleta: archivos, comandos (`>`) o línea (`:`). */
export type PrefijoPaleta = '' | '>' | ':';

@Injectable({ providedIn: 'root' })
export class PaletaService {
  readonly abierta = signal(false);
  readonly prefijo = signal<PrefijoPaleta>('');
  /** Abierta con `⌘E`: sin prefijo lista los archivos recientes, no todo el workspace. */
  readonly recientes = signal(false);

  abrir(prefijo: PrefijoPaleta = '', recientes = false): void {
    this.prefijo.set(prefijo);
    this.recientes.set(recientes);
    this.abierta.set(true);
  }

  cerrar(): void {
    this.abierta.set(false);
    this.prefijo.set('');
    this.recientes.set(false);
  }
}
