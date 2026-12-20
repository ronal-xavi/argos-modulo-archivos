import { ConfiguracionService } from '../../configuracion/configuracion.service';
import { NgTemplateOutlet } from '@angular/common';
import { IconoArchivo } from '../icono-archivo';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { IpcService } from '../../../core/ipc/ipc.service';
import { Coincidencia, Entrada, ErrorArgos } from '../../../core/ipc/tipos';
import { PreferenciasService } from '../../../core/preferencias/preferencias.service';
import { Icono } from '../../../shared/ui/icono/icono';
import { AvisosService } from '../../../shell/avisos.service';
import { ArchivosStore, Fila, PedidoArbol } from '../archivos.store';
import { AccionesElemento } from '../operaciones/acciones-elemento';
import { esTeclaMenu } from '../operaciones/menu-elemento';
import { esEntorno, iconoDe } from '../iconos-archivo';
import { errorDeNombre, carpetaDe } from '../operaciones/nombre';
import { OperacionesService } from '../operaciones/operaciones.service';
import { VigilanciaService } from '../operaciones/vigilancia.service';
import { ArrastreArchivosService } from '../operaciones/arrastre-archivos';
import { CompararService } from '../comparar/comparar.service';
import { ItemMenu, MenuContextual } from '../../../shared/ui/menu-contextual/menu-contextual';
import { MaximizarPanel, PanelMaximizable } from '../../../shell/maximizar-panel';
import { RevelarService } from './revelar';
import { MarcaGit, MarcasGitService } from './marcas-git.service';

/** Lo que se está escribiendo en una fila del árbol. */
type Edicion =
  | { tipo: 'archivo' | 'carpeta'; carpeta: string }
  | { tipo: 'renombrar'; ruta: string; carpeta: string };

/** Lo que se ve a la derecha de una fila: una sola marca, por prioridad (`renderTree`). */
export type MarcaFila =
  { tipo: 'elegido' | 'sucio' | 'candado' | 'contiene' } | { tipo: 'git'; letra: MarcaGit };

interface MenuAbierto {
  x: number;
  y: number;
  entrada: Entrada;
}

/** Árbol del workspace con búsqueda, operaciones sobre archivos y menú contextual. */
@Component({
  selector: 'ar-arbol',
  imports: [
    IconoArchivo,
    Icono,
    MenuContextual,
    NgTemplateOutlet,
    MaximizarPanel,
    PanelMaximizable,
  ],
  templateUrl: './arbol.html',
  styleUrl: './arbol.scss',
  host: { '(keydown)': 'teclado($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Arbol {
  protected readonly preferenciasArchivos = inject(ConfiguracionService);
  protected readonly menuNuevo = signal(false);

  protected readonly store = inject(ArchivosStore);
  protected readonly prefs = inject(PreferenciasService);
  private readonly ipc = inject(IpcService);
  private readonly operaciones = inject(OperacionesService);
  private readonly comparar = inject(CompararService);
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly avisos = inject(AvisosService);
  private readonly revelar = inject(RevelarService);
  protected readonly arrastre = inject(ArrastreArchivosService);
  private readonly acciones = inject(AccionesElemento);
  protected readonly marcasGit = inject(MarcasGitService);

  protected readonly consulta = signal('');
  protected readonly resultados = signal<Coincidencia[] | null>(null);
  protected readonly verOcultos = computed(() => this.prefs.valores().verOcultos);
  /** Sin «Ocultos», la búsqueda del árbol no muestra lo que está bajo un nombre con punto. */
  protected readonly resultadosVisibles = computed(() => {
    const lista = this.resultados();
    if (!lista || this.verOcultos()) return lista;
    return lista.filter((r) => !r.ruta.split('/').some((parte) => parte.startsWith('.')));
  });
  protected readonly iconoDe = iconoDe;
  protected readonly esEntorno = esEntorno;
  private espera: ReturnType<typeof setTimeout> | undefined;

  protected readonly edicion = signal<Edicion | null>(null);
  protected readonly errorEdicion = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly menu = signal<MenuAbierto | null>(null);
  /** Menú del espacio vacío del árbol: crea en la raíz del workspace, como en VS Code. */
  protected readonly menuVacio = signal<{ x: number; y: number } | null>(null);
  protected readonly itemsMenuVacio: ItemMenu[] = [
    { id: 'nuevo-archivo', etiqueta: 'Nuevo archivo', icono: 'file' },
    { id: 'nueva-carpeta', etiqueta: 'Nueva carpeta', icono: 'dir' },
    { id: 'refrescar', etiqueta: 'Refrescar', icono: 'sync', separador: true },
  ];
  protected readonly papelera = signal<Entrada | null>(null);
  protected readonly errorPapelera = signal<string | null>(null);

  private readonly campoEdicion = viewChild<ElementRef<HTMLInputElement>>('campoEdicion');
  private readonly campoBusqueda = viewChild<ElementRef<HTMLInputElement>>('campo');
  private readonly dialogoPapelera = viewChild<ElementRef<HTMLDialogElement>>('dialogoPapelera');

  protected readonly itemsMenu = computed<ItemMenu[]>(() => {
    const abierto = this.menu();
    return abierto ? this.acciones.items(abierto.entrada) : [];
  });

  constructor() {
    inject(VigilanciaService).iniciar();

    // Detenerse sobre una carpeta cerrada del árbol mientras se arrastra la abre.
    effect(() => {
      const detenido = this.arrastre.detenido();
      if (detenido?.zona === 'arbol' && !untracked(() => this.store.estaExpandida(detenido.ruta)))
        void untracked(() => this.store.alternar(detenido.ruta));
    });

    // Al aparecer el campo de edición toma el foco y selecciona el nombre sin extensión.
    effect(() => {
      const campo = this.campoEdicion()?.nativeElement;
      if (!campo) return;
      campo.focus();
      const punto = campo.value.lastIndexOf('.');
      campo.setSelectionRange(0, punto > 0 ? punto : campo.value.length);
    });

    effect(() => {
      const dialogo = this.dialogoPapelera()?.nativeElement;
      if (dialogo && !dialogo.open) dialogo.showModal();
    });

    // Pedidos de la cabecera del visor: renombrar en la fila o mandar a la Papelera.
    effect(() => {
      const pedido = this.store.pedidoArbol();
      if (!pedido) return;
      untracked(() => {
        this.store.pedidoArbol.set(null);
        void this.atenderPedido(pedido.accion, pedido.ruta);
      });
    });

    // Aviso cuando una carpeta no se puede leer (solo las que fallan de nuevo).
    let conError = new Set<string>();
    effect(() => {
      const errores = this.store.erroresCarpeta();
      untracked(() => {
        for (const ruta of Object.keys(errores)) {
          if (!conError.has(ruta) && !this.store.desaparecidas.has(ruta))
            this.mostrar(`No se pudo leer «${nombreDe(ruta)}»`, true);
        }
        conError = new Set(Object.keys(errores));
      });
    });
  }

  protected clic(fila: Fila): void {
    if (this.arrastre.consumirClic()) return;
    if (fila.entrada.tipo === 'carpeta') {
      void this.store.alternar(fila.entrada.ruta);
      this.store.verCarpeta(fila.entrada.ruta);
    } else void this.store.abrir(fila.entrada.ruta, true);
  }

  /** Vuelve a leer las carpetas abiertas y las marcas de Git. */
  protected refrescar(): void {
    void this.store.refrescar();
    void this.marcasGit.refrescar();
  }

  /**
   * Marca de la derecha de la fila, como `renderTree` de la maqueta: elegido
   * para comparar, sin guardar, candado, letra de Git y, en carpetas cerradas,
   * el punto de «contiene cambios».
   */
  protected marcaDe(
    entrada: Pick<Entrada, 'ruta' | 'tipo' | 'protegido'>,
    abierta: boolean,
  ): MarcaFila | null {
    const ruta = entrada.ruta;
    const carpeta = entrada.tipo === 'carpeta';
    const elegida = this.comparar.elegida();
    if (!carpeta && elegida?.workspace === this.store.workspaceId() && elegida.ruta === ruta) {
      return { tipo: 'elegido' };
    }
    if (!carpeta && this.store.sucias().has(ruta)) return { tipo: 'sucio' };
    if (entrada.protegido) return { tipo: 'candado' };
    const letra = carpeta ? null : this.marcasGit.marca(ruta);
    if (letra) return { tipo: 'git', letra };
    if (carpeta && !abierta && this.marcasGit.carpetaConCambios(ruta)) return { tipo: 'contiene' };
    return null;
  }

  /** Revela la ruta en el árbol y hace lo mismo que el menú contextual. */
  private async atenderPedido(accion: PedidoArbol['accion'], ruta: string): Promise<void> {
    if (accion === 'nuevo-archivo' || accion === 'nueva-carpeta') {
      await this.nuevo(accion === 'nuevo-archivo' ? 'archivo' : 'carpeta', ruta);
      return;
    }
    this.limpiarBusqueda();
    await this.revelar.abrirHasta(carpetaDe(ruta));
    const entrada = this.entradaDe(ruta);
    if (!entrada) return;
    this.store.seleccion.set(ruta);
    if (accion === 'renombrar') this.renombrar(entrada);
    else this.pedirPapelera(entrada);
  }

  /** Doble clic deja fija la pestaña (vista previa → pestaña), de archivo o de carpeta. */
  protected dobleClic(fila: Fila): void {
    if (fila.entrada.tipo === 'archivo') {
      void this.store.abrir(fila.entrada.ruta, false);
      return;
    }
    this.store.abrirCarpeta(fila.entrada.ruta, false);
    // Los dos clics del doble clic la abrieron y la cerraron: queda desplegada.
    if (!this.store.estaExpandida(fila.entrada.ruta)) void this.store.alternar(fila.entrada.ruta);
  }

  protected buscar(texto: string): void {
    this.consulta.set(texto);
    clearTimeout(this.espera);
    const ws = this.store.workspaceId();
    if (!texto.trim() || !ws) {
      this.resultados.set(null);
      return;
    }
    this.espera = setTimeout(async () => {
      try {
        const r = await this.ipc.buscarArchivos(ws, texto);
        if (this.consulta() === texto) this.resultados.set(r);
      } catch {
        this.resultados.set([]);
      }
    }, 120);
  }

  protected teclaBusqueda(ev: KeyboardEvent, campo: HTMLInputElement): void {
    if (ev.key === 'Escape') {
      campo.value = '';
      this.buscar('');
    } else if (ev.key === 'Enter') {
      const primero = this.resultadosVisibles()?.[0];
      if (primero) void this.store.abrir(primero.ruta, false);
    }
  }

  protected alternarOcultos(): void {
    this.prefs.cambiar('verOcultos', !this.verOcultos());
  }

  protected carpetaDe(ruta: string): string {
    return carpetaDe(ruta);
  }

  // ---- Crear -------------------------------------------------------------

  /** Empieza a crear un archivo o una carpeta en la carpeta seleccionada. */
  protected async nuevo(
    tipo: 'archivo' | 'carpeta',
    carpeta = this.carpetaObjetivo(),
  ): Promise<void> {
    this.cerrarMenu();
    this.limpiarBusqueda();
    await this.abrirHasta(carpeta);
    this.errorEdicion.set(null);
    this.edicion.set({ tipo, carpeta });
  }

  /** Carpeta donde se crea lo nuevo: la seleccionada, o la que contiene al archivo seleccionado. */
  private carpetaObjetivo(): string {
    const seleccion = this.store.seleccion();
    if (!seleccion) return '';
    const entrada = this.entradaDe(seleccion);
    return entrada?.tipo === 'carpeta' ? entrada.ruta : carpetaDe(seleccion);
  }

  /** Expande la carpeta y las que la contienen, para que se vea la fila nueva. */
  private abrirHasta(carpeta: string): Promise<void> {
    return this.revelar.abrirHasta(carpeta);
  }

  // ---- Renombrar ---------------------------------------------------------

  protected renombrar(entrada: Entrada): void {
    this.cerrarMenu();
    if (entrada.protegido) {
      this.mostrar('Los archivos protegidos no se pueden renombrar', true);
      return;
    }
    this.limpiarBusqueda();
    this.errorEdicion.set(null);
    this.edicion.set({
      tipo: 'renombrar',
      ruta: entrada.ruta,
      carpeta: carpetaDe(entrada.ruta),
    });
  }

  // ---- Edición en la fila ------------------------------------------------

  protected alEscribir(): void {
    if (this.errorEdicion()) this.errorEdicion.set(null);
  }

  protected cancelarEdicion(): void {
    if (this.ocupado()) return;
    this.edicion.set(null);
    this.errorEdicion.set(null);
  }

  protected async confirmarEdicion(valor: string): Promise<void> {
    const e = this.edicion();
    if (!e || this.ocupado()) return;
    const error = errorDeNombre(valor);
    if (error) {
      this.errorEdicion.set(error);
      return;
    }
    this.ocupado.set(true);
    try {
      if (e.tipo === 'renombrar') {
        await this.completarRenombrado(e.ruta, valor);
      } else {
        const ruta =
          e.tipo === 'archivo'
            ? await this.operaciones.crearArchivo(e.carpeta, valor)
            : await this.operaciones.crearCarpeta(e.carpeta, valor);
        await this.store.cargarCarpeta(e.carpeta);
        this.store.seleccion.set(ruta);
        if (e.tipo === 'archivo') await this.store.abrir(ruta, false);
        this.mostrar(
          `${e.tipo === 'archivo' ? 'Archivo creado' : 'Carpeta creada'}: ${valor}`,
          false,
        );
      }
      this.edicion.set(null);
      this.errorEdicion.set(null);
    } catch (fallo) {
      this.errorEdicion.set(ErrorArgos.desde(fallo).message);
    } finally {
      this.ocupado.set(false);
    }
  }

  private async completarRenombrado(ruta: string, nombre: string): Promise<void> {
    const abiertas = this.pestanasBajo(ruta);
    if (abiertas.some((p) => this.store.sucias().has(p))) {
      throw new ErrorArgos(
        'ruta_invalida',
        'Guarda o descarta los cambios sin guardar de ese archivo antes de renombrarlo',
      );
    }
    const activa = this.store.activa();
    const nueva = await this.operaciones.renombrar(ruta, nombre);
    // Conserva fijación, grupo y estado de la pestaña sin cerrar/abrir.
    for (const p of abiertas) {
      const destino = nueva + p.slice(ruta.length);
      this.store.renombrarPestana(p, destino);
    }
    await this.store.cargarCarpeta(carpetaDe(ruta));
    this.store.seleccion.set(nueva);
    if (activa && abiertas.includes(activa)) this.store.activar(nueva + activa.slice(ruta.length));
    this.mostrar(`Renombrado a ${nombre}`, false);
  }

  /** Rutas de pestañas abiertas que son `ruta` o están dentro de ella. */
  private pestanasBajo(ruta: string): string[] {
    return this.store
      .pestanas()
      .map((p) => p.ruta)
      .filter((r) => r === ruta || r.startsWith(`${ruta}/`));
  }

  // ---- Cortar, copiar, pegar y arrastrar ----------------------------------

  /** Lo cortado con ⌘X se ve atenuado hasta pegarlo. */
  protected readonly cortada = computed(() => {
    const pp = this.operaciones.portapapeles();
    return pp?.modo === 'cortar' ? pp.ruta : null;
  });

  /** Carpeta donde caería lo soltado sobre esta fila: ella misma o la de su archivo. */
  protected soltarEn(entrada: Entrada): string {
    return entrada.tipo === 'carpeta' ? entrada.ruta : carpetaDe(entrada.ruta);
  }

  // ---- Papelera ----------------------------------------------------------

  protected pedirPapelera(entrada: Entrada): void {
    this.cerrarMenu();
    if (entrada.protegido) {
      this.mostrar('Los archivos protegidos no se pueden mover', true);
      return;
    }
    // Con la confirmación desactivada en Configuración va directo a la Papelera.
    if (!this.prefs.valores().confirmarEliminar) {
      void this.moverAPapelera(entrada);
      return;
    }
    this.errorPapelera.set(null);
    this.papelera.set(entrada);
  }

  protected cancelarPapelera(): void {
    this.papelera.set(null);
    this.errorPapelera.set(null);
  }

  protected async confirmarPapelera(): Promise<void> {
    const entrada = this.papelera();
    if (entrada) await this.moverAPapelera(entrada);
  }

  /** Siempre es la Papelera del sistema, nunca un borrado directo. */
  private async moverAPapelera(entrada: Entrada): Promise<void> {
    if (this.ocupado()) return;
    const enDialogo = this.papelera() !== null;
    const informar = (mensaje: string) =>
      enDialogo ? this.errorPapelera.set(mensaje) : this.mostrar(mensaje, true);
    const abiertas = this.pestanasBajo(entrada.ruta);
    if (abiertas.some((p) => this.store.sucias().has(p))) {
      informar('Hay cambios sin guardar en ese archivo. Guárdalos o descártalos antes.');
      return;
    }
    this.ocupado.set(true);
    try {
      await this.operaciones.moverAPapelera(entrada.ruta);
      for (const p of abiertas) this.store.cerrarSinPreguntar(p);
      const seleccion = this.store.seleccion();
      if (seleccion === entrada.ruta || seleccion?.startsWith(`${entrada.ruta}/`)) {
        this.store.seleccion.set(null);
      }
      await this.store.cargarCarpeta(carpetaDe(entrada.ruta));
      this.papelera.set(null);
      this.mostrar(`«${entrada.nombre}» se movió a la Papelera`, false);
    } catch (fallo) {
      informar(ErrorArgos.desde(fallo).message);
    } finally {
      this.ocupado.set(false);
    }
  }

  // ---- Menú contextual y teclado ----------------------------------------

  protected abrirMenu(ev: MouseEvent, entrada: Entrada): void {
    ev.preventDefault();
    this.store.seleccion.set(entrada.ruta);
    this.menu.set({ x: ev.clientX, y: ev.clientY, entrada });
  }

  protected cerrarMenu(): void {
    const abierto = this.menu();
    this.menu.set(null);
    // Devuelve el foco a la fila para seguir con el teclado.
    if (abierto) this.filaDe(abierto.entrada.ruta)?.focus();
  }

  protected elegirEnMenu(id: string): void {
    const entrada = this.menu()?.entrada;
    if (!entrada) return;
    // Renombrar, Papelera y Nuevo se hacen aquí, en la fila; el resto es común
    // con las columnas y la cuadrícula.
    switch (id) {
      case 'nuevo-archivo':
      case 'nueva-carpeta':
        void this.nuevo(id === 'nuevo-archivo' ? 'archivo' : 'carpeta', entrada.ruta);
        break;
      case 'renombrar':
        this.renombrar(entrada);
        break;
      case 'papelera':
        this.pedirPapelera(entrada);
        break;
      default:
        this.cerrarMenu();
        void this.acciones.ejecutar(id, entrada);
    }
  }

  /** Clic en el espacio vacío del árbol: sin selección, lo nuevo se crea en la raíz. */
  protected clicEnVacio(ev: MouseEvent): void {
    if ((ev.target as HTMLElement).closest('[role="treeitem"], input, button')) return;
    this.store.seleccion.set(null);
  }

  /** Clic derecho en el espacio vacío del árbol: Nuevo archivo, Nueva carpeta y Refrescar. */
  protected menuEnVacio(ev: MouseEvent): void {
    if ((ev.target as HTMLElement).closest('[role="treeitem"], input')) return;
    ev.preventDefault();
    this.menu.set(null);
    this.store.seleccion.set(null);
    this.menuVacio.set({ x: ev.clientX, y: ev.clientY });
  }

  protected elegirEnMenuVacio(id: string): void {
    this.menuVacio.set(null);
    if (id === 'refrescar') this.refrescar();
    else void this.nuevo(id === 'nueva-carpeta' ? 'carpeta' : 'archivo', '');
  }

  /**
   * ⌘N: abre el menú contextual del elemento seleccionado (o el del espacio vacío si no hay
   * selección), como Alt+Insert en IntelliJ. Se recorre con las flechas y Enter.
   */
  private abrirMenuConTeclado(entrada: Entrada | undefined): void {
    if (!entrada) {
      const caja = this.elemento.nativeElement
        .querySelector<HTMLElement>('.arbol')
        ?.getBoundingClientRect();
      this.menuVacio.set({ x: (caja?.left ?? 0) + 24, y: (caja?.top ?? 0) + 8 });
      return;
    }
    const caja = this.filaDe(entrada.ruta)?.getBoundingClientRect();
    this.menu.set({ x: (caja?.left ?? 0) + 24, y: (caja?.bottom ?? 0) - 4, entrada });
  }

  protected teclado(ev: KeyboardEvent): void {
    if (this.edicion() || this.papelera()) return;
    if (
      (ev.metaKey || ev.ctrlKey) &&
      !ev.altKey &&
      !ev.shiftKey &&
      ev.code === 'KeyN' &&
      !ev.isComposing
    ) {
      ev.preventDefault();
      const fila = (ev.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]');
      const ruta = fila?.dataset['ruta'];
      this.abrirMenuConTeclado(
        (ruta !== undefined && this.entradaDe(ruta)) || this.entradaSeleccionada(),
      );
      return;
    }
    const objetivo = ev.target as HTMLElement;
    if (objetivo.tagName === 'INPUT') return;
    // La fila donde ocurre la tecla manda; si no hay, la seleccionada.
    const ruta = objetivo.closest<HTMLElement>('[role="treeitem"]')?.dataset['ruta'];
    const entrada = (ruta !== undefined && this.entradaDe(ruta)) || this.entradaSeleccionada();
    if (!entrada) return;
    // ⌘X, ⌘C y ⌘V: lo mismo que en las columnas y la cuadrícula.
    if (this.acciones.teclaPortapapeles(ev, entrada)) return;
    if (ev.key === 'F2') {
      ev.preventDefault();
      this.renombrar(entrada);
    } else if (esTeclaMenu(ev)) {
      ev.preventDefault();
      // Las teclas llegan al contenedor del árbol: el menú se ubica bajo la fila.
      this.abrirMenuConTeclado(entrada);
    }
  }

  protected indicePestana(ruta: string): number {
    const seleccion = this.store.seleccion();
    if (seleccion === ruta) return 0;
    const visibles =
      this.resultadosVisibles()?.map((r) => r.ruta) ??
      this.store.filas().map((f) => f.entrada.ruta);
    return !seleccion || !visibles.includes(seleccion) ? (visibles[0] === ruta ? 0 : -1) : -1;
  }

  /** Navegación del árbol acorde al patrón de teclado ARIA tree. */
  protected teclaArbol(ev: KeyboardEvent, ruta: string, carpeta: boolean, abierta: boolean): void {
    // Con un menú abierto, las flechas y Enter son del menú.
    if (this.menu() || this.menuVacio()) return;
    const actual = ev.currentTarget as HTMLElement;
    const elementos = [
      ...this.elemento.nativeElement.querySelectorAll<HTMLElement>('[role="treeitem"]'),
    ];
    const indice = elementos.indexOf(actual);
    const enfocar = (elemento?: HTMLElement) => {
      if (!elemento) return;
      ev.preventDefault();
      elemento.focus();
    };
    switch (ev.key) {
      case 'ArrowDown':
        enfocar(elementos[indice + 1]);
        break;
      case 'ArrowUp':
        enfocar(elementos[indice - 1]);
        break;
      case 'Home':
        enfocar(elementos[0]);
        break;
      case 'End':
        enfocar(elementos.at(-1));
        break;
      case 'ArrowRight':
        if (!carpeta) break;
        ev.preventDefault();
        if (!abierta) {
          void this.store.alternar(ruta);
          setTimeout(() => {
            const hijo = [
              ...this.elemento.nativeElement.querySelectorAll<HTMLElement>('[role="treeitem"]'),
            ].find((item) => item.dataset['ruta']?.startsWith(`${ruta}/`));
            hijo?.focus();
          });
        } else {
          elementos[indice + 1]?.focus();
        }
        break;
      case 'ArrowLeft':
        if (carpeta && abierta) {
          ev.preventDefault();
          void this.store.alternar(ruta);
          actual.focus();
        } else {
          const padre = ruta.includes('/') ? ruta.slice(0, ruta.lastIndexOf('/')) : null;
          if (padre) enfocar(this.filaDe(padre) ?? undefined);
        }
        break;
      case 'Enter':
        ev.preventDefault();
        if (carpeta) void this.store.alternar(ruta);
        else void this.store.abrir(ruta, false);
        break;
    }
  }

  // ---- Auxiliares --------------------------------------------------------

  private entradaDe(ruta: string): Entrada | undefined {
    return this.store.filas().find((f) => f.entrada.ruta === ruta)?.entrada;
  }

  private entradaSeleccionada(): Entrada | undefined {
    const ruta = this.store.seleccion();
    return ruta ? this.entradaDe(ruta) : undefined;
  }

  private filaDe(ruta: string): HTMLElement | null {
    const filas = this.elemento.nativeElement.querySelectorAll<HTMLElement>('[role="treeitem"]');
    return Array.from(filas).find((f) => f.dataset['ruta'] === ruta) ?? null;
  }

  private limpiarBusqueda(): void {
    const campo = this.campoBusqueda()?.nativeElement;
    if (campo) campo.value = '';
    this.buscar('');
  }

  private mostrar(texto: string, error: boolean): void {
    this.avisos.avisar(texto, error ? 'bad' : 'ok');
  }
}

function nombreDe(ruta: string): string {
  return ruta ? ruta.slice(ruta.lastIndexOf('/') + 1) : 'la raíz del workspace';
}
