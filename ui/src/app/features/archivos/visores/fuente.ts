import { computed, inject, InjectionToken, Signal } from '@angular/core';
import { IpcService, tamano } from '../../../core/ipc/ipc.service';
import { WorkspacesService } from '../../../core/workspaces/workspaces.service';

/**
 * De dónde leen los visores de imagen y PDF los bytes de un archivo. Por
 * defecto, del workspace activo (Archivos). Otro módulo da la suya en
 * `providers` (la Wiki lee de su carpeta) y usa los mismos visores.
 */
export interface FuenteArchivos {
  /** Cambia cuando cambia el origen (workspace o wiki); `null` si no hay ninguno. */
  readonly clave: Signal<string | null>;
  /** Bytes empaquetados de una imagen (ver `binario.ts`, `desempaquetar`). */
  imagen(ruta: string): Promise<ArrayBuffer>;
  /** Bytes empaquetados de un PDF. */
  pdf(ruta: string): Promise<ArrayBuffer>;
}

export const FUENTE_ARCHIVOS = new InjectionToken<FuenteArchivos>('FUENTE_ARCHIVOS', {
  providedIn: 'root',
  factory: () => {
    const ipc = inject(IpcService);
    const workspaces = inject(WorkspacesService);
    const clave = computed(() => workspaces.actual()?.id ?? null);
    const leer = (comando: string, ruta: string) =>
      ipc.call<ArrayBuffer>(comando, { workspace: clave(), ruta }, (r) => tamano(r.byteLength));
    return {
      clave,
      imagen: (ruta) => leer('leer_imagen', ruta),
      pdf: (ruta) => leer('leer_pdf', ruta),
    };
  },
});
