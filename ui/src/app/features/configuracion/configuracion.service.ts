import { Injectable } from '@angular/core';

/**
 * Abre la Configuración de Core con su atajo (⌘,). La sección de Archivos sigue en Core
 * porque sus preferencias se guardan con las de la app.
 */
@Injectable({ providedIn: 'root' })
export class ConfiguracionService {
  abrir(_seccion?: string): void {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: ',', code: 'Comma', metaKey: true, bubbles: true }),
    );
  }
}
