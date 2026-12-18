import { Contenido } from '../../../core/ipc/tipos';

export type ContenidoEditable = Omit<Contenido, 'finDeLinea'> & {
  finDeLinea: Contenido['finDeLinea'] | 'CR';
  modificado?: number | null;
  version?: string;
};

interface GuardarArgs {
  workspace: string;
  ruta: string;
  version: string;
  codificacion: string;
  texto: string;
}

/** Tauri recibe el texto completo y la consola IPC recibe únicamente la ruta. */
export function argumentosDeGuardado(args: GuardarArgs) {
  return {
    args: {
      __TAURI_TO_IPC_KEY__: () => args,
      toJSON: () => ({ workspace: args.workspace, ruta: args.ruta }),
    },
  };
}
