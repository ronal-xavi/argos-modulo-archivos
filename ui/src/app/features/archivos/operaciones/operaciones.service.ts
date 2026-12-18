import { Injectable, inject, signal } from '@angular/core';
import { IpcService } from '../../../core/ipc/ipc.service';
import { ErrorArgos } from '../../../core/ipc/tipos';
import { WorkspacesService } from '../../../core/workspaces/workspaces.service';
import { errorDeNombre } from './nombre';

/** Aplicaciones con las que Argos sabe abrir un archivo o una carpeta. */
export type AplicacionExterna = 'vscode' | 'idea';

/**
 * Operaciones sobre archivos del workspace activo: crear, renombrar, mover a la
 * Papelera, copiar la ruta y abrir con otra app. Toda la validación real la
 * hace Rust; aquí solo se adelanta la del nombre para responder sin esperar.
 */
@Injectable({ providedIn: 'root' })
export class OperacionesService {
  private readonly ipc = inject(IpcService);
  private readonly workspaces = inject(WorkspacesService);

  /** Crea un archivo vacío en `carpeta` y devuelve su ruta relativa. */
  crearArchivo(carpeta: string, nombre: string): Promise<string> {
    return this.crear('crear_archivo', carpeta, nombre);
  }

  crearCarpeta(carpeta: string, nombre: string): Promise<string> {
    return this.crear('crear_carpeta', carpeta, nombre);
  }

  /** Devuelve la nueva ruta relativa. */
  renombrar(ruta: string, nombre: string): Promise<string> {
    this.validar(nombre);
    return this.ipc.call<string>('renombrar', {
      workspace: this.id(),
      ruta,
      nombre: nombre.trim(),
    });
  }

  /** Lo cortado o copiado con ⌘X / ⌘C en el árbol, para pegarlo con ⌘V. */
  readonly portapapeles = signal<{ ruta: string; modo: 'cortar' | 'copiar' } | null>(null);

  /** Mueve a otra carpeta del workspace. Devuelve la nueva ruta relativa. */
  mover(ruta: string, carpeta: string): Promise<string> {
    return this.ipc.call<string>('mover', { workspace: this.id(), ruta, carpeta });
  }

  /** Copia a otra carpeta («nombre copia» si ya existe). Devuelve la ruta de la copia. */
  copiar(ruta: string, carpeta: string): Promise<string> {
    return this.ipc.call<string>('copiar', { workspace: this.id(), ruta, carpeta });
  }

  moverAPapelera(ruta: string): Promise<void> {
    return this.ipc.call<void>('mover_a_papelera', { workspace: this.id(), ruta });
  }

  abrirCon(ruta: string, aplicacion: AplicacionExterna): Promise<void> {
    return this.ipc.call<void>('abrir_con', { workspace: this.id(), ruta, aplicacion });
  }

  /** Abre la Terminal en la carpeta, o en la carpeta que contiene al archivo. */
  abrirTerminal(ruta: string): Promise<void> {
    return this.ipc.call<void>('abrir_terminal', { workspace: this.id(), ruta });
  }

  /** Copia al portapapeles la ruta completa en el disco. */
  async copiarRuta(ruta: string): Promise<string> {
    const raiz = this.workspaces.actual()?.raiz;
    if (!raiz) throw new ErrorArgos('workspace_desconocido', 'No hay un workspace activo');
    const completa = ruta ? `${raiz}/${ruta}` : raiz;
    try {
      await navigator.clipboard.writeText(completa);
    } catch {
      throw new ErrorArgos('io', 'No se pudo copiar al portapapeles');
    }
    return completa;
  }

  private crear(comando: string, carpeta: string, nombre: string): Promise<string> {
    this.validar(nombre);
    return this.ipc.call<string>(comando, { workspace: this.id(), carpeta, nombre: nombre.trim() });
  }

  private validar(nombre: string): void {
    const error = errorDeNombre(nombre);
    if (error) throw new ErrorArgos('ruta_invalida', error);
  }

  private id(): string {
    const id = this.workspaces.actual()?.id;
    if (!id) throw new ErrorArgos('workspace_desconocido', 'No hay un workspace activo');
    return id;
  }
}
