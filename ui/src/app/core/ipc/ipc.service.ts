import { Injectable, inject, signal } from '@angular/core';
import { ARGOS } from '@argos/ui';
import { invoke, SERIALIZE_TO_IPC_FN } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { AppInfo, Coincidencia, Contenido, Entrada, ErrorArgos, Workspace } from './tipos';

/** Una llamada a Rust, tal como se muestra en la consola IPC. */
export interface LlamadaIpc {
  id: number;
  hora: Date;
  comando: string;
  args: string;
  ok: boolean;
  resumen: string;
  ms: number;
}

const MAX_REGISTRO = 200;
const CLAVES_SECRETAS = /token|pat|password|secret|clave/i;
const OCULTO = '••••';

/**
 * Devuelve una copia de los argumentos apta para la consola IPC: cualquier
 * valor cuya clave huela a credencial queda enmascarado, en cualquier nivel.
 */
function ocultarSecretos(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(ocultarSecretos);
  if (valor && typeof valor === 'object') {
    return Object.fromEntries(
      Object.entries(valor as Record<string, unknown>).map(([clave, contenido]) => [
        clave,
        CLAVES_SECRETAS.test(clave) ? OCULTO : ocultarSecretos(contenido),
      ]),
    );
  }
  return valor;
}

/** Resuelve los argumentos con vista de consola antes de que JSON llame a toJSON. */
function argumentosParaTauri(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(args).map(([clave, valor]) => {
      if (valor && typeof valor === 'object') {
        const serializador = (valor as Record<string, unknown>)[SERIALIZE_TO_IPC_FN];
        if (typeof serializador === 'function') return [clave, serializador.call(valor)];
      }
      return [clave, valor];
    }),
  );
}

/** Métodos del backend de Archivos (sidecar). El resto son comandos de Core. */
const METODOS = new Set([
  'listar_carpeta',
  'leer_archivo',
  'leer_certificado_local',
  'leer_archivo_comparable',
  'buscar_archivos',
  'leer_imagen',
  'leer_pdf',
  'guardar_archivo',
  'crear_archivo',
  'crear_carpeta',
  'renombrar',
  'mover',
  'copiar',
  'mover_a_papelera',
  'abrir_con',
  'abrir_terminal',
  'git_marcas',
  'vigilar_carpetas',
]);
/** Devuelven bytes: el sidecar los manda en base64. */
const BINARIOS = new Set(['leer_imagen', 'leer_pdf']);
/** Eventos que emite el backend propio. */
const EVENTOS = new Set(['carpeta-cambiada']);

function abuffer(base64: string): ArrayBuffer {
  const texto = atob(base64);
  const bytes = new Uint8Array(texto.length);
  for (let i = 0; i < texto.length; i++) bytes[i] = texto.charCodeAt(i);
  return bytes.buffer;
}

/**
 * Única puerta de la interfaz hacia Rust. En el módulo, los métodos propios van al
 * sidecar por `argos.invocar` y los comandos generales de Core, por Tauri. Los componentes no importan
 * `@tauri-apps/api`; usan los métodos de este servicio.
 */
@Injectable({ providedIn: 'root' })
export class IpcService {
  /** Dentro de la ventana de Tauri existe `__TAURI_INTERNALS__`; en el navegador no. */
  readonly disponible = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  private readonly argos = inject(ARGOS);

  private readonly _registro = signal<LlamadaIpc[]>([]);
  readonly registro = this._registro.asReadonly();
  private siguiente = 1;

  async call<T>(
    comando: string,
    args: Record<string, unknown> = {},
    resumir: (r: T) => string = () => 'listo',
  ): Promise<T> {
    const inicio = performance.now();
    try {
      if (!this.disponible) {
        throw new ErrorArgos('sin_tauri', 'Argos se está ejecutando fuera de Tauri');
      }
      const resultado = METODOS.has(comando)
        ? await this.argos.invocar<T>(comando, argumentosParaTauri(args)).then((r) =>
            BINARIOS.has(comando) ? (abuffer(r as string) as T) : r,
          )
        : await invoke<T>(comando, argumentosParaTauri(args));
      this.anotar(comando, args, true, resumir(resultado), inicio);
      return resultado;
    } catch (e) {
      const error = ErrorArgos.desde(e);
      this.anotar(comando, args, false, error.message, inicio);
      throw error;
    }
  }

  /**
   * Escucha un evento que emite Rust (por ejemplo, cambios en disco).
   * Devuelve la función para dejar de escuchar. Fuera de Tauri no hace nada.
   */
  async escuchar<T>(evento: string, alRecibir: (datos: T) => void): Promise<() => void> {
    if (EVENTOS.has(evento)) return this.argos.escuchar(evento, (d) => alRecibir(d as T));
    if (!this.disponible) return () => undefined;
    return listen<T>(evento, (e) => alRecibir(e.payload));
  }

  limpiarRegistro(): void {
    this._registro.set([]);
  }

  appInfo(): Promise<AppInfo> {
    return this.call('app_info', {}, (i: AppInfo) => `${i.name} ${i.version}`);
  }

  listarWorkspaces(): Promise<Workspace[]> {
    return this.call('listar_workspaces', {}, (l: Workspace[]) => `${l.length} workspaces`);
  }

  /** Sin `ruta`, Rust abre el selector de carpetas. `null` si se cancela. */
  abrirWorkspace(ruta?: string): Promise<Workspace | null> {
    return this.call('abrir_workspace', { ruta: ruta ?? null }, (w: Workspace | null) =>
      w ? w.nombre : 'cancelado',
    );
  }

  quitarWorkspace(id: string): Promise<void> {
    return this.call('quitar_workspace', { id });
  }

  listarCarpeta(workspace: string, ruta: string): Promise<Entrada[]> {
    return this.call(
      'listar_carpeta',
      { workspace, ruta },
      (l: Entrada[]) => `${l.length} entradas`,
    );
  }

  leerArchivo(workspace: string, ruta: string): Promise<Contenido> {
    return this.call('leer_archivo', { workspace, ruta }, (c: Contenido) => tamano(c.tamano));
  }

  buscarArchivos(workspace: string, consulta: string): Promise<Coincidencia[]> {
    return this.call(
      'buscar_archivos',
      { workspace, consulta },
      (l: Coincidencia[]) => `${l.length} resultados`,
    );
  }

  private anotar(
    comando: string,
    args: Record<string, unknown>,
    ok: boolean,
    resumen: string,
    inicio: number,
  ): void {
    const llamada: LlamadaIpc = {
      id: this.siguiente++,
      hora: new Date(),
      comando,
      args: JSON.stringify(ocultarSecretos(args)),
      ok,
      resumen,
      ms: Math.round(performance.now() - inicio),
    };
    this._registro.update((r) => [llamada, ...r].slice(0, MAX_REGISTRO));
  }
}

export function tamano(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}
