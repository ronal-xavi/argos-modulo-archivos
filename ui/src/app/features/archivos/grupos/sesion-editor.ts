import { Disposicion } from './grupos.store';

export interface SesionEditor {
  workspace: string;
  pestanas: {
    ruta: string;
    previa: boolean;
    fijada: boolean;
    grupo: number;
    /** Pestaña de carpeta. */
    carpeta?: boolean;
  }[];
  activa: string | null;
  actual: number;
  activas: Record<string, string>;
  disposicion: Disposicion;
}
