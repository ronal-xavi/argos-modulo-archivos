import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { IpcService } from '../../../core/ipc/ipc.service';
import { Contenido, ErrorArgos } from '../../../core/ipc/tipos';
import { PreferenciasService } from '../../../core/preferencias/preferencias.service';
import { WorkspacesService } from '../../../core/workspaces/workspaces.service';
import { AvisosService } from '../../../shell/avisos.service';
import { ArchivosStore } from '../archivos.store';
import { PaletaService } from '../paleta/paleta.service';

export interface LadoComparacion {
  nombre: string;
  texto: string;
  /** Ruta relativa al workspace. No la tiene un archivo de tu PC. */
  ruta?: string;
  /** La versión guardada del archivo, o un archivo de tu PC. */
  origen?: 'guardada' | 'pc';
}

export interface Comparacion {
  ruta: string;
  izquierda: LadoComparacion;
  derecha: LadoComparacion;
}

/** Presentación y criterio de la comparación. Se recuerdan entre sesiones. */
export interface OpcionesComparar {
  modo: 'lado' | 'linea';
  /** Ignora las diferencias de espacios y sangría. */
  espacios: boolean;
}

const SOLO_TEXTO = 'La comparación admite únicamente archivos de texto.';
const OPCIONES_POR_DEFECTO: OpcionesComparar = { modo: 'lado', espacios: false };

/** Nombre que se muestra de un lado, como `cmpLabel` de la maqueta. */
export function etiquetaLado(lado: LadoComparacion, otro: LadoComparacion): string {
  if (lado.origen === 'pc') return `${lado.nombre} · tu PC`;
  if (lado.origen === 'guardada') return `${lado.nombre} · guardado`;
  if (lado.ruta && lado.ruta === otro.ruta) return `${lado.nombre} · sin guardar`;
  // Mismo nombre en carpetas distintas: se agrega la carpeta para distinguirlos.
  if (lado.ruta && otro.ruta && lado.nombre === otro.nombre) {
    const carpeta = carpetaDe(lado.ruta);
    return carpeta ? `${lado.nombre} · ${carpeta}` : lado.nombre;
  }
  return lado.nombre;
}

/** Ruta completa de un lado para el `title`, como `cpath`. */
export function rutaLado(lado: LadoComparacion): string {
  return lado.origen === 'pc' ? `Tu PC · ${lado.nombre}` : (lado.ruta ?? lado.nombre);
}

/** Carpeta de un lado, para la cabecera de columnas (`cdir`). */
export function carpetaLado(lado: LadoComparacion): string {
  return lado.origen === 'pc' ? 'tu PC' : carpetaDe(lado.ruta ?? '');
}

@Injectable({ providedIn: 'root' })
export class CompararService {
  private readonly ipc = inject(IpcService);
  private readonly archivos = inject(ArchivosStore);
  private readonly paleta = inject(PaletaService);
  private readonly avisos = inject(AvisosService);
  private readonly preferencias = inject(PreferenciasService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly resultado = signal<Comparacion | null>(null);
  private readonly seleccion = signal<{ workspace: string; ruta: string } | null>(null);
  private solicitud = 0;
  private readonly navegador = signal<((paso: 1 | -1) => void) | null>(null);
  readonly hayCambios = signal(false);

  private readonly _opciones = signal<OpcionesComparar>(OPCIONES_POR_DEFECTO);
  readonly opciones = this._opciones.asReadonly();
  private opcionesTocadas = false;

  registrarNavegacion(navegar: (paso: 1 | -1) => void, hayCambios: boolean): () => void {
    this.navegador.set(navegar);
    this.hayCambios.set(hayCambios);
    return () => {
      if (this.navegador() !== navegar) return;
      this.navegador.set(null);
      this.hayCambios.set(false);
    };
  }

  navegar(paso: 1 | -1): void {
    this.navegador()?.(paso);
  }

  readonly actual = this.resultado.asReadonly();
  readonly elegida = this.seleccion.asReadonly();
  /**
   * Ya no se usa: los mensajes salen como avisos (`AvisosService`). Se mantiene
   * en `null` hasta que `editor-grupos` deje de leerlo.
   */
  readonly mensaje = signal<string | null>(null);

  /**
   * Texto de las migas y de la barra de título durante la comparación, como la
   * maqueta: `raíz/A  ↔  B`.
   */
  readonly titulo = computed(() => {
    const actual = this.resultado();
    if (!actual) return null;
    const raiz = this.workspaces.actual()?.raiz ?? '';
    const { izquierda: a, derecha: b } = actual;
    return `${raiz}/${rutaLado(a)}  ↔  ${b.origen === 'pc' ? rutaLado(b) : (b.ruta ?? b.nombre)}`;
  });

  constructor() {
    effect(() => {
      if (!this.paleta.abierta()) this.archivos.interceptarAperturaDePaleta(undefined);
    });
    effect(() => {
      this.archivos.workspaceId();
      this.seleccion.set(null);
      this.cerrar();
    });
    // Mostrar una carpeta cierra la comparación, como `select` en la maqueta.
    effect(() => {
      if (this.archivos.carpetaVista() !== null) this.cerrar();
    });
    void this.preferencias.leerEstado<Partial<OpcionesComparar>>('comparar').then((guardadas) => {
      if (!guardadas || this.opcionesTocadas) return;
      this._opciones.set({
        modo: guardadas.modo === 'linea' ? 'linea' : 'lado',
        espacios: guardadas.espacios === true,
      });
    });
  }

  cambiarModo(modo: OpcionesComparar['modo']): void {
    this.cambiarOpciones({ ...this._opciones(), modo });
  }

  alternarEspacios(): void {
    this.cambiarOpciones({ ...this._opciones(), espacios: !this._opciones().espacios });
  }

  private cambiarOpciones(opciones: OpcionesComparar): void {
    this.opcionesTocadas = true;
    this._opciones.set(opciones);
    this.preferencias.guardarEstado('comparar', opciones);
  }

  motivo(ruta: string): string | undefined {
    if (this.archivos.filas().some(({ entrada }) => entrada.ruta === ruta && entrada.protegido)) {
      return 'El archivo está protegido.';
    }
    if (this.archivos.entradaDe(ruta)?.protegido) return 'El archivo está protegido.';
    const estado = this.archivos.estadoDe(ruta);
    if (estado?.estado === 'error' && estado.error.codigo === 'protegido')
      return 'El archivo está protegido.';
    if (/\.pdf$/i.test(ruta)) return 'Los PDF se abren en su propio visor.';
    if (/\.(?:png|jpe?g|gif|webp|svg|bmp|tiff?|ico|heic|heif|avif)$/i.test(ruta))
      return 'Las imágenes se abren en su propio visor.';
    return undefined;
  }

  /** La versión guardada va a la izquierda y la que se edita a la derecha, como la maqueta. */
  guardada(ruta: string): Promise<void> {
    return this.comparar(
      ruta,
      () => {
        const estado = this.archivos.estadoDe(ruta);
        return Promise.resolve(
          estado?.estado === 'listo'
            ? { nombre: nombre(ruta), ruta, origen: 'guardada', texto: estado.guardado.toString() }
            : null,
        );
      },
      true,
    );
  }

  paletaDeArchivos(ruta: string): void {
    const motivo = this.motivo(ruta);
    if (motivo) {
      this.avisos.avisar(motivo, 'warn');
      return;
    }
    this.archivos.interceptarAperturaDePaleta((destino) => this.archivo(ruta, destino));
    this.paleta.abrir();
  }

  archivo(ruta: string, destino: string): Promise<void> {
    return this.comparar(ruta, (ws) => this.lado(ws, destino));
  }

  externo(ruta: string): Promise<void> {
    return this.comparar(ruta, async () => {
      const lado = await this.ipc.call<LadoComparacion | null>('leer_archivo_externo');
      return lado ? { nombre: lado.nombre, texto: lado.texto, origen: 'pc' } : null;
    });
  }

  elegir(ruta: string): void {
    const workspace = this.archivos.workspaceId();
    const motivo = this.motivo(ruta);
    if (!workspace || motivo) {
      if (motivo) this.avisos.avisar(motivo, 'warn');
      return;
    }
    const actual = this.elegida();
    const siguiente =
      actual?.workspace === workspace && actual.ruta === ruta ? null : { ruta, workspace };
    this.seleccion.set(siguiente);
    this.avisos.avisar(
      siguiente ? `«${nombre(ruta)}» elegido para comparar.` : 'Elección quitada.',
      'info',
    );
  }

  compararConElegida(ruta: string): void {
    const elegida = this.elegida();
    if (elegida?.workspace === this.archivos.workspaceId() && elegida?.ruta !== ruta) {
      void this.archivo(ruta, elegida.ruta);
    }
  }

  intercambiar(): void {
    this.resultado.update((c) => (c ? { ...c, izquierda: c.derecha, derecha: c.izquierda } : null));
  }

  cerrar(): void {
    this.solicitud++;
    this.resultado.set(null);
  }

  private async comparar(
    ruta: string,
    cargar: (workspace: string) => Promise<LadoComparacion | null>,
    otroALaIzquierda = false,
  ): Promise<void> {
    const workspace = this.archivos.workspaceId();
    if (!workspace) return;
    const solicitud = ++this.solicitud;
    const vigente = () => solicitud === this.solicitud && workspace === this.archivos.workspaceId();
    try {
      const propio = await this.lado(workspace, ruta);
      if (!vigente()) return;
      const otro = await cargar(workspace);
      if (!otro || !vigente() || !this.archivos.pestanas().some((p) => p.ruta === ruta)) return;
      this.archivos.activar(ruta);
      this.resultado.set(
        otroALaIzquierda
          ? { ruta, izquierda: otro, derecha: propio }
          : { ruta, izquierda: propio, derecha: otro },
      );
    } catch (error) {
      if (!vigente()) return;
      const e = ErrorArgos.desde(error);
      this.avisos.avisar(
        e.codigo === 'no_es_texto'
          ? SOLO_TEXTO
          : error instanceof Error
            ? error.message
            : e.message,
        'bad',
      );
    }
  }

  private async lado(workspace: string, ruta: string): Promise<LadoComparacion> {
    const motivo = this.motivo(ruta);
    if (motivo) throw new Error(motivo);
    const contenido = await this.ipc.call<Contenido>('leer_archivo_comparable', {
      workspace,
      ruta,
    });
    const estado = this.archivos.estadoDe(ruta);
    return {
      nombre: nombre(ruta),
      ruta,
      texto: estado?.estado === 'listo' ? estado.editor.doc.toString() : contenido.texto,
    };
  }
}

function nombre(ruta: string): string {
  return ruta.split('/').at(-1) ?? ruta;
}

function carpetaDe(ruta: string): string {
  return ruta.includes('/') ? ruta.slice(0, ruta.lastIndexOf('/')) : '';
}
