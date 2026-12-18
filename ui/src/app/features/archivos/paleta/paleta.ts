import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { IconoArchivo } from '../icono-archivo';
import { Comando } from '../../../core/comandos/comando';
import { coincideAtajo } from '../../../core/comandos/atajos';
import { Coincide, coincidir, Tramo, tramos } from '../../../core/comandos/coincidencia';
import { grupoDe, nombreCorto, RegistroComandos } from '../../../core/comandos/registro-comandos';
import { IpcService } from '../../../core/ipc/ipc.service';
import { Coincidencia } from '../../../core/ipc/tipos';
import { Icono } from '../../../shared/ui/icono/icono';
import { atraparTabulacion } from '../../../shared/ui/foco';
import { ArchivosStore } from '../archivos.store';
import { iconoDe } from '../iconos-archivo';
import { ComandosApp } from './comandos-app';
import { analizarDestino, DestinoLinea, irALinea } from './ir-a-linea';
import { PaletaService } from './paleta.service';

export { PaletaService } from './paleta.service';

export type ModoPaleta = 'archivos' | 'recientes' | 'comandos' | 'linea';

export type ResultadoPaleta =
  | { tipo: 'archivo'; clave: string; archivo: Coincidencia; tramos: Tramo[] }
  | { tipo: 'comando'; clave: string; comando: Comando; tramos: Tramo[] }
  /** Cabecera de un grupo de comandos. Sin filtro se pliega; con filtro solo rotula. */
  | {
      tipo: 'seccion';
      clave: string;
      nombre: string;
      total: number;
      abierta: boolean;
      plegable: boolean;
    }
  | { tipo: 'linea'; clave: string; texto: string; destino: DestinoLinea };

/** Modo según el prefijo que escribió la persona. */
export function modoDe(consulta: string): ModoPaleta {
  return consulta.startsWith('>') ? 'comandos' : consulta.startsWith(':') ? 'linea' : 'archivos';
}

/** Ordena y filtra comandos con búsqueda aproximada; sin texto, deja el orden de registro. */
export function filtrarComandos(
  comandos: readonly Comando[],
  filtro: string,
): { comando: Comando; coincide: Coincide }[] {
  const lista = comandos
    .map((comando) => ({ comando, coincide: coincidir(filtro, comando.nombre) }))
    .filter((r): r is { comando: Comando; coincide: Coincide } => r.coincide !== null);
  return filtro.trim() ? lista.sort((a, b) => b.coincide.puntaje - a.coincide.puntaje) : lista;
}

/** Los tramos de `nombre` sin su grupo delante, para mostrarlo bajo su sección. */
function tramosCortos(nombre: string, posiciones: readonly number[]): Tramo[] {
  const quitados = [...nombre].length - [...nombreCorto(nombre)].length;
  return tramos(
    nombreCorto(nombre),
    posiciones.filter((p) => p >= quitados).map((p) => p - quitados),
  );
}

/**
 * Comandos por sección, en el orden del registro. Sin filtro las secciones se
 * pliegan y solo muestran sus comandos si están en `abiertas`; con filtro se
 * ven todas las que tienen coincidencias, ordenadas por la mejor.
 */
export function agruparComandos(
  comandos: readonly Comando[],
  filtro: string,
  abiertas: ReadonlySet<string>,
): ResultadoPaleta[] {
  const filtrados = filtrarComandos(comandos, filtro);
  const grupos = new Map<string, typeof filtrados>();
  for (const r of filtrados) {
    const grupo = grupoDe(r.comando.nombre);
    grupos.set(grupo, [...(grupos.get(grupo) ?? []), r]);
  }
  const plegable = !filtro.trim();
  const filas: ResultadoPaleta[] = [];
  for (const [nombre, lista] of grupos) {
    const abierta = !plegable || abiertas.has(nombre);
    filas.push({
      tipo: 'seccion',
      clave: 'seccion:' + nombre,
      nombre,
      total: lista.length,
      abierta,
      plegable,
    });
    if (!abierta) continue;
    for (const r of lista)
      filas.push({
        tipo: 'comando',
        clave: r.comando.id,
        comando: r.comando,
        tramos: tramosCortos(r.comando.nombre, r.coincide.posiciones),
      });
  }
  return filas;
}

/** Se puede elegir con las flechas: todo menos las cabeceras que solo rotulan. */
export function elegible(r: ResultadoPaleta | undefined): boolean {
  return !!r && (r.tipo !== 'seccion' || r.plegable);
}

/** Los recientes que coinciden con el filtro; sin filtro, en orden de uso. */
export function filtrarRecientes(recientes: readonly string[], filtro: string): Coincidencia[] {
  const lista = recientes
    .map((ruta) => ({ ruta, coincide: coincidir(filtro, ruta) }))
    .filter((r): r is { ruta: string; coincide: Coincide } => r.coincide !== null);
  if (filtro.trim()) lista.sort((a, b) => b.coincide.puntaje - a.coincide.puntaje);
  return lista.map(({ ruta, coincide }) => ({
    ruta,
    nombre: ruta.split('/').at(-1) ?? ruta,
    posiciones: coincide.posiciones,
  }));
}

/**
 * Paleta de la app. Sin prefijo busca archivos del workspace (`⌘P`) o, abierta
 * con `⌘E`, los recientes; con `>` lista los comandos que aplican (`⌘⇧P`,
 * `F1`); con `:` va a una línea del archivo abierto (`⌃G`).
 */
@Component({
  selector: 'ar-paleta',
  imports: [IconoArchivo, Icono],
  templateUrl: './paleta.html',
  styleUrl: './paleta.scss',
  host: { '(document:keydown)': 'atajos($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Paleta {
  protected readonly paleta = inject(PaletaService);
  private readonly ipc = inject(IpcService);
  private readonly store = inject(ArchivosStore);
  private readonly registro = inject(RegistroComandos);
  private readonly campo = viewChild<ElementRef<HTMLInputElement>>('campo');

  private readonly archivos = signal<Coincidencia[]>([]);
  protected readonly consulta = signal('');
  /** Secciones de comandos desplegadas; se recuerdan mientras la app está abierta. */
  protected readonly abiertas = signal<ReadonlySet<string>>(new Set());
  protected readonly modo = computed<ModoPaleta>(() => {
    const modo = modoDe(this.consulta());
    return modo === 'archivos' && this.paleta.recientes() ? 'recientes' : modo;
  });

  /** Líneas del archivo abierto, o `null` si no hay un texto abierto. */
  private readonly totalLineas = computed(() => {
    const c = this.store.contenidoActivo();
    return c?.estado === 'listo' ? c.editor.doc.lines : null;
  });

  protected readonly ayuda = computed(() => {
    switch (this.modo()) {
      case 'comandos':
        return this.consulta().slice(1).trim()
          ? 'Comandos que coinciden, por sección. Borra el «>» para buscar archivos, o escribe «:» para ir a una línea.'
          : 'Comandos por sección: → despliega y ← pliega. Borra el «>» para buscar archivos, o escribe «:» para ir a una línea.';
      case 'linea': {
        const total = this.totalLineas();
        return total
          ? `Ir a una línea, de 1 a ${total}. Admite línea:columna. Borra el «:» para buscar archivos.`
          : 'Abre un archivo de texto para ir a una línea. Borra el «:» para buscar archivos.';
      }
      case 'recientes':
        return 'Archivos recientes. Escribe para filtrar, «>» para comandos o «:» para ir a una línea.';
      default:
        return 'Archivos del workspace. Escribe «>» para comandos o «:» para ir a una línea.';
    }
  });

  protected readonly resultados = computed<ResultadoPaleta[]>(() => {
    const consulta = this.consulta();
    switch (this.modo()) {
      case 'comandos':
        return agruparComandos(this.registro.disponibles(), consulta.slice(1), this.abiertas());
      case 'linea': {
        const total = this.totalLineas();
        const destino = total ? analizarDestino(consulta.slice(1), total) : null;
        if (!destino) return [];
        const columna = destino.columna > 1 ? `, columna ${destino.columna}` : '';
        return [
          {
            tipo: 'linea',
            clave: 'linea',
            texto: `Ir a la línea ${destino.linea}${columna}`,
            destino,
          },
        ];
      }
      case 'recientes':
        return filtrarRecientes(this.store.recientes(), consulta).map((archivo) => ({
          tipo: 'archivo',
          clave: archivo.ruta,
          archivo,
          tramos: tramos(archivo.ruta, archivo.posiciones),
        }));
      default:
        return this.archivos().map((archivo) => ({
          tipo: 'archivo',
          clave: archivo.ruta,
          archivo,
          tramos: tramos(archivo.ruta, archivo.posiciones),
        }));
    }
  });

  protected readonly vacio = computed(() => {
    switch (this.modo()) {
      case 'linea':
        return this.totalLineas()
          ? 'Escribe un número de línea válido'
          : 'No hay un archivo abierto';
      case 'comandos':
        return 'Ningún comando coincide';
      case 'recientes':
        return this.consulta() ? 'Ningún reciente coincide' : 'Todavía no abriste archivos';
      default:
        return 'Sin resultados';
    }
  });

  protected readonly indice = signal(0);
  protected readonly iconoDe = iconoDe;
  private solicitud = 0;
  private espera: ReturnType<typeof setTimeout> | undefined;
  private readonly dialogo = viewChild<ElementRef<HTMLElement>>('dialogo');
  private focoPrevio: HTMLElement | null = null;

  constructor() {
    // Los comandos de la app se registran al montar la paleta.
    inject(ComandosApp);
    inject(DestroyRef).onDestroy(() => clearTimeout(this.espera));
    effect(() => {
      if (!this.paleta.abierta()) {
        const previo = this.focoPrevio;
        this.focoPrevio = null;
        if (previo?.isConnected) queueMicrotask(() => previo.focus());
        return;
      }
      if (!this.focoPrevio && document.activeElement instanceof HTMLElement)
        this.focoPrevio = document.activeElement;
      const prefijo = this.paleta.prefijo();
      this.archivos.set([]);
      // `escribir` lee la consulta: sin `untracked`, cada tecla volvería a abrir.
      untracked(() => this.escribir(prefijo));
      queueMicrotask(() => this.campo()?.nativeElement.focus());
    });
    effect(() => {
      const i = this.indice();
      if (this.paleta.abierta() && this.resultados().length)
        document.getElementById('paleta-' + i)?.scrollIntoView?.({ block: 'nearest' });
    });
  }

  protected atajos(ev: KeyboardEvent): void {
    if (ev.isComposing || this.store.confirmacionCierre()) return;
    // `⌘P` puede haberlo atendido ya app.ts; aquí solo se fija el modo.
    if (coincideAtajo(ev, '⌘P')) {
      if (this.store.workspaceId()) this.paleta.abrir('');
    } else if (ev.defaultPrevented) {
      return;
    } else if (coincideAtajo(ev, '⌘⇧P') || coincideAtajo(ev, 'F1')) {
      ev.preventDefault();
      this.paleta.abrir('>');
    } else if (coincideAtajo(ev, '⌃G') && this.totalLineas()) {
      ev.preventDefault();
      this.paleta.abrir(':');
    } else if (coincideAtajo(ev, '⌘E') && this.store.workspaceId()) {
      ev.preventDefault();
      this.paleta.abrir('', true);
    }
  }

  protected escribir(texto: string): void {
    const solicitud = ++this.solicitud;
    this.consulta.set(texto);
    this.indice.set(0);
    clearTimeout(this.espera);
    if (this.modo() === 'recientes') {
      // Como el ⌘E de IntelliJ: el primero suele ser el que ya se ve; se elige el anterior.
      const lista = this.resultados();
      if (!texto && lista.length > 1 && lista[0].clave === this.store.activa()) this.indice.set(1);
      return;
    }
    if (modoDe(texto) !== 'archivos') {
      this.archivos.set([]);
      if (!elegible(this.resultados()[0])) this.indice.set(this.siguienteElegible(0, 1));
      return;
    }
    if (!texto) void this.buscar(texto, solicitud);
    else this.espera = setTimeout(() => void this.buscar(texto, solicitud), 100);
  }

  protected teclado(ev: KeyboardEvent): void {
    const n = this.resultados().length;
    if (ev.key === 'Tab') {
      atraparTabulacion(ev, this.dialogo()?.nativeElement ?? null);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      this.cerrar();
    } else if (ev.key === 'ArrowDown' && n) {
      ev.preventDefault();
      this.indice.set(this.siguienteElegible(this.indice(), 1));
    } else if (ev.key === 'ArrowUp' && n) {
      ev.preventDefault();
      this.indice.set(this.siguienteElegible(this.indice(), -1));
    } else if ((ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') && this.plegarConFlecha(ev)) {
      ev.preventDefault();
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      this.elegir(this.indice());
    }
  }

  /** El siguiente elegible desde `desde` en la dirección `paso`, dando la vuelta. */
  private siguienteElegible(desde: number, paso: 1 | -1): number {
    const lista = this.resultados();
    for (let k = 1; k <= lista.length; k++) {
      const i = (((desde + paso * k) % lista.length) + lista.length) % lista.length;
      if (elegible(lista[i])) return i;
    }
    return 0;
  }

  /**
   * `→` despliega la sección elegida y `←` la pliega, también desde uno de sus
   * comandos. Solo sin filtro: con texto, las flechas mueven el cursor.
   */
  private plegarConFlecha(ev: KeyboardEvent): boolean {
    const r = this.resultados()[this.indice()];
    if (this.modo() !== 'comandos' || this.consulta().slice(1).trim() || !r) return false;
    const seccion =
      r.tipo === 'seccion' ? r.nombre : r.tipo === 'comando' ? grupoDe(r.comando.nombre) : null;
    if (!seccion) return false;
    const abrir = ev.key === 'ArrowRight';
    if (abrir === this.abiertas().has(seccion)) return r.tipo === 'seccion';
    this.alternarSeccion(seccion);
    if (!abrir)
      this.indice.set(this.resultados().findIndex((x) => x.clave === 'seccion:' + seccion));
    return true;
  }

  private alternarSeccion(nombre: string): void {
    this.abiertas.update((actual) => {
      const nuevo = new Set(actual);
      if (!nuevo.delete(nombre)) nuevo.add(nombre);
      return nuevo;
    });
  }

  protected elegir(i: number): void {
    const r = this.resultados()[i];
    if (!r) return;
    if (r.tipo === 'seccion') {
      if (r.plegable) {
        this.indice.set(i);
        this.alternarSeccion(r.nombre);
      }
      this.campo()?.nativeElement.focus();
      return;
    }
    this.cerrar();
    switch (r.tipo) {
      case 'comando':
        // Tras cerrar, el foco vuelve al contenido antes de ejecutar.
        queueMicrotask(() => this.registro.ejecutar(r.comando.id));
        break;
      case 'linea':
        queueMicrotask(() => irALinea(r.destino));
        break;
      case 'archivo':
        void this.store.abrir(r.archivo.ruta, false);
        break;
    }
  }

  protected cerrar(): void {
    clearTimeout(this.espera);
    this.solicitud++;
    this.paleta.cerrar();
  }

  private async buscar(texto: string, solicitud: number): Promise<void> {
    const ws = this.store.workspaceId();
    if (!ws) return;
    try {
      const r = await this.ipc.buscarArchivos(ws, texto);
      if (solicitud === this.solicitud && ws === this.store.workspaceId()) {
        this.archivos.set(r);
        this.indice.set(0);
      }
    } catch {
      if (solicitud === this.solicitud) this.archivos.set([]);
    }
  }
}
