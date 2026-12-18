import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import { IpcService } from '../../../core/ipc/ipc.service';
import { Icono } from '../../../shared/ui/icono/icono';

type Lectura = { estado: 'oculto' | 'cargando' | 'error' } | { estado: 'visible'; texto: string };

@Component({
  selector: 'ar-visor-certificado',
  imports: [Icono],
  template: `
    <div class="cab">
      <ar-icono nombre="lock" [tamano]="16" />
      <strong>{{
        ruta().toLowerCase().endsWith('.crt') ? 'Certificado' : 'Archivo protegido'
      }}</strong>
      <span>Solo lectura</span>
      @if (lectura().estado === 'visible') {
        <button class="btn" type="button" (click)="ocultar()">Ocultar contenido</button>
      } @else {
        <button
          class="btn"
          type="button"
          [disabled]="lectura().estado === 'cargando'"
          (click)="mostrar()"
        >
          {{ lectura().estado === 'cargando' ? 'Leyendo…' : 'Mostrar contenido' }}
        </button>
      }
    </div>
    @if (lectura(); as actual) {
      @if (actual.estado === 'visible') {
        <pre>{{ actual.texto }}</pre>
      } @else if (actual.estado === 'error') {
        <p role="alert">No se pudo leer el certificado o la llave.</p>
      }
    }
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
      padding: 12px;
    }
    .cab {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      color: var(--muted);
    }
    ar-icono {
      color: var(--lock);
    }
    pre {
      margin: 12px 0 0;
      padding: 12px;
      overflow: auto;
      border: 1px solid var(--line);
      border-radius: var(--r-xl);
      background: var(--win);
      color: var(--fg);
      font-family: var(--f-mono);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VisorCertificado {
  readonly ruta = input.required<string>();
  readonly workspace = input.required<string>();
  private readonly ipc = inject(IpcService);
  private readonly destruccion = inject(DestroyRef);
  protected readonly lectura = linkedSignal({
    source: () => [this.workspace(), this.ruta()],
    computation: (): Lectura => ({ estado: 'oculto' }),
  });

  protected async mostrar(): Promise<void> {
    const solicitud: Lectura = { estado: 'cargando' };
    this.lectura.set(solicitud);
    let resultado: Lectura;
    try {
      const texto = await this.ipc.call<string>('leer_certificado_local', {
        workspace: this.workspace(),
        ruta: this.ruta(),
      });
      resultado = { estado: 'visible', texto };
    } catch {
      resultado = { estado: 'error' };
    }
    if (!this.destruccion.destroyed && this.lectura() === solicitud) this.lectura.set(resultado);
  }

  protected ocultar(): void {
    this.lectura.set({ estado: 'oculto' });
  }
}
