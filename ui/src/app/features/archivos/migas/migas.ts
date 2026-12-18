import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { IpcService } from '../../../core/ipc/ipc.service';
import { Entrada, ErrorArgos } from '../../../core/ipc/tipos';
import { PreferenciasService } from '../../../core/preferencias/preferencias.service';
import { WorkspacesService } from '../../../core/workspaces/workspaces.service';
import { AvisosService } from '../../../shell/avisos.service';
import { ItemMenu, MenuContextual } from '../../../shared/ui/menu-contextual/menu-contextual';
import { Miga, MigasRuta, migasDe } from '../../../shared/ui/migas-ruta/migas-ruta';
import { RevelarService } from '../arbol/revelar';
import { ArchivosStore } from '../archivos.store';
import { CompararService } from '../comparar/comparar.service';
import { iconoDe } from '../iconos-archivo';

// `migasDe` vive con `ar-migas-ruta` porque también la usa la Wiki.
export { migasDe, type Miga } from '../../../shared/ui/migas-ruta/migas-ruta';

/** Carpetas primero y luego archivos, por nombre. */
export function ordenarEntradas(lista: readonly Entrada[]): Entrada[] {
  return [...lista].sort((a, b) =>
    a.tipo === b.tipo ? a.nombre.localeCompare(b.nombre) : a.tipo === 'carpeta' ? -1 : 1,
  );
}

/**
 * Ruta del archivo activo de un grupo, bajo sus pestañas. Cada segmento abre
 * la lista de su carpeta: una carpeta se muestra en el explorador y un archivo
 * se abre.
 */
@Component({
  selector: 'ar-migas',
  imports: [MenuContextual, MigasRuta],
  template: `
    @if (tituloComparar(); as titulo) {
      <nav class="migas" aria-label="Archivos comparados">
        <span class="comparando" [title]="titulo">{{ titulo }}</span>
      </nav>
    } @else if (migas(); as lista) {
      <ar-migas-ruta
        etiqueta="Ruta del archivo"
        [segmentos]="segmentos()"
        [abierta]="menu()?.indice ?? null"
        (abrir)="abrir($event.caja, lista[$event.indice], $event.indice)"
      />
    }
    @if (menu(); as abierto) {
      <ar-menu-contextual
        [items]="abierto.items"
        [x]="abierto.x"
        [y]="abierto.y"
        (elegido)="elegir($event)"
        (cerrar)="menu.set(null)"
      />
    }
  `,
  // Los segmentos los dibuja `ar-migas-ruta`; aquí solo la vista de comparación.
  styles: `
    .migas {
      display: flex;
      align-items: center;
      min-width: 0;
      padding: 3px 10px;
      overflow: hidden;
      background: var(--win);
      border-bottom: 1px solid var(--line);
      font-size: 12px;
      color: var(--muted);
    }
    .comparando {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-family: var(--f-mono);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Migas {
  private readonly store = inject(ArchivosStore);
  private readonly ipc = inject(IpcService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly prefs = inject(PreferenciasService);
  private readonly revelar = inject(RevelarService);
  private readonly avisos = inject(AvisosService);
  private readonly comparar = inject(CompararService);

  readonly grupo = input<number>();

  protected readonly menu = signal<{
    indice: number;
    x: number;
    y: number;
    items: ItemMenu[];
    entradas: Map<string, Entrada>;
  } | null>(null);

  /** Carpeta de la pestaña activa del grupo: las migas la siguen, como `setCrumb`. */
  private readonly carpeta = computed(() => {
    const grupo = this.grupo();
    return grupo === undefined ? this.store.carpetaVista() : this.store.carpetaDeGrupo(grupo);
  });

  private readonly ruta = computed(() => {
    const grupo = this.grupo();
    return grupo === undefined ? this.store.activa() : this.store.activaDe(grupo);
  });

  /** Durante una comparación, `raíz/A  ↔  B`, como `setCrumb` de la maqueta. */
  protected readonly tituloComparar = computed(() => {
    if (this.carpeta() !== null) return null;
    const ruta = this.ruta();
    return ruta && this.comparar.actual()?.ruta === ruta ? this.comparar.titulo() : null;
  });

  protected readonly migas = computed(() => {
    const raiz = this.workspaces.actual()?.raiz;
    const carpeta = this.carpeta();
    if (raiz && carpeta !== null) return migasDe(raiz, carpeta);
    const ruta = this.ruta();
    // Durante una comparación la cabecera ya muestra los dos lados.
    if (!raiz || !ruta || this.comparar.actual()?.ruta === ruta) return null;
    return migasDe(raiz, ruta);
  });

  protected readonly segmentos = computed(() =>
    (this.migas() ?? []).map((m, i) => ({
      nombre: m.nombre,
      titulo: i ? null : 'Raíz del workspace',
    })),
  );

  protected async abrir(rect: DOMRect, miga: Miga, indice: number): Promise<void> {
    if (this.menu()?.indice === indice) {
      this.menu.set(null);
      return;
    }
    const ws = this.store.workspaceId();
    if (!ws) return;
    let lista: Entrada[];
    try {
      lista = await this.ipc.listarCarpeta(ws, miga.carpeta);
    } catch (e) {
      this.avisos.avisar(ErrorArgos.desde(e).message, 'bad');
      return;
    }
    const verOcultos = this.prefs.valores().verOcultos;
    const visibles = ordenarEntradas(lista.filter((e) => verOcultos || !e.oculto));
    const items: ItemMenu[] = visibles.length
      ? visibles.map((e) => ({
          id: e.ruta,
          etiqueta: e.ruta === miga.actual ? `${e.nombre}  ✓` : e.nombre,
          icono: iconoDe(e),
          deshabilitado: e.protegido,
          motivo: e.protegido ? 'Archivo protegido' : undefined,
        }))
      : [{ id: '', etiqueta: 'Carpeta vacía', icono: 'dir', deshabilitado: true }];
    this.menu.set({
      indice,
      x: rect.left,
      y: rect.bottom + 2,
      items,
      entradas: new Map(visibles.map((e) => [e.ruta, e])),
    });
  }

  protected elegir(ruta: string): void {
    const entrada = this.menu()?.entradas.get(ruta);
    this.menu.set(null);
    if (!entrada) return;
    if (entrada.tipo === 'carpeta') void this.revelar.revelar(ruta);
    else void this.store.abrir(ruta, true);
  }
}
