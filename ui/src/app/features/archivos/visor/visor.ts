import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  PendingTasks,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { IconoArchivo } from '../icono-archivo';
import { NgTemplateOutlet } from '@angular/common';
import { DomSanitizer } from '@angular/platform-browser';
import { IpcService } from '../../../core/ipc/ipc.service';
import { Entrada, ErrorArgos } from '../../../core/ipc/tipos';
import { PreferenciasService } from '../../../core/preferencias/preferencias.service';
import { VentanasService } from '../../../core/ventanas/ventanas.service';
import { WorkspacesService } from '../../../core/workspaces/workspaces.service';
import { Icono } from '../../../shared/ui/icono/icono';
import { ItemMenu, MenuContextual } from '../../../shared/ui/menu-contextual/menu-contextual';
import { AvisosService } from '../../../shell/avisos.service';
import { MaximizarPanel, PanelMaximizable } from '../../../shell/maximizar-panel';
import { MarcasGitService } from '../arbol/marcas-git.service';
import {
  ArchivosStore,
  ETIQUETAS_MODO,
  esCertificadoLocal,
  ModoVista,
  MODOS,
  PedidoArbol,
  tipoConModos,
  tipoVista,
} from '../archivos.store';
import { iconoDe } from '../iconos-archivo';
import { ejecutarComparar, esIdComparar, itemCompararCon } from '../menus-archivo';
import { VisorImagen } from '../visores/visor-imagen';
import { VisorSvg } from './visor-svg';
import { VisorCertificado } from './visor-certificado';
import { VisorDrawio } from '../visores/visor-drawio';
import { cambioMinimo } from '../visores/drawio';
import { VisorPdf } from '../visores/visor-pdf';
import { lenguajeDe } from './resaltado';
import type { renderizarMarkdown } from './markdown';
import { copiarBloque } from './copiar-bloque';
import { filasDetalles, DatosDetalles } from './detalles';
import { ColumnasCarpeta } from './columnas-carpeta';
import { ArrastreArchivosService } from '../operaciones/arrastre-archivos';

import { ArbolJson } from '../json/arbol-json';
import { analizarJsonEnSegundoPlano, OperacionJson, ResultadoJson } from '../json/documento-json';
import { OperarJson } from '../visores/operar-json';
import { Comparar } from '../comparar/comparar';
import { CompararService } from '../comparar/comparar.service';
import { BuscarTexto } from '../buscar/buscar';
import { BuscarVista } from '../buscar/buscar-vista';
import { OperacionesService } from '../operaciones/operaciones.service';
import { AccionesElemento } from '../operaciones/acciones-elemento';
import {
  esTeclaMenu,
  MenuElemento,
  MenuElementoAbierto,
  menuDesde,
} from '../operaciones/menu-elemento';
import { Editor } from '../editor/editor';
import type { EditorView } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import { motorEditor } from '../editor/cargar-editor';

/**
 * Panel de contenido de Archivos: cabecera, pestañas internas Contenido y
 * Detalles y el cuerpo de un archivo, una carpeta o una comparación, como
 * `renderHead` y `paintBody` de la maqueta.
 */
@Component({
  selector: 'ar-visor',
  imports: [
    IconoArchivo,
    ColumnasCarpeta,
    Comparar,
    ArbolJson,
    BuscarTexto,
    BuscarVista,
    Editor,
    Icono,
    MaximizarPanel,
    MenuContextual,
    MenuElemento,
    NgTemplateOutlet,
    PanelMaximizable,
    VisorCertificado,
    VisorDrawio,
    VisorImagen,
    VisorPdf,
    VisorSvg,
  ],
  templateUrl: './visor.html',
  host: {
    '(click)': 'clicMarkdown($event)',
    '(change)': 'marcarTarea($event)',
    '(document:keydown)': 'atajos($event)',
  },
  styleUrl: './visor.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Visor {
  protected readonly store = inject(ArchivosStore);
  protected readonly comparar = inject(CompararService);
  private readonly operaciones = inject(OperacionesService);
  private readonly prefs = inject(PreferenciasService);
  protected readonly preferencias = this.prefs.valores;
  private readonly avisos = inject(AvisosService);
  private readonly docImpresion = inject(DOCUMENT);
  private readonly ipc = inject(IpcService);
  protected readonly imprimiendo = signal(false);
  protected readonly arrastre = inject(ArrastreArchivosService);
  private readonly accionesElemento = inject(AccionesElemento);
  private readonly operacionJson = inject(OperarJson);
  /** Menú del clic derecho de la cuadrícula, el mismo del árbol. */
  protected readonly menuElemento = signal<MenuElementoAbierto | null>(null);
  private readonly marcas = inject(MarcasGitService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly ventanas = inject(VentanasService);
  readonly grupo = input<number>();
  private readonly esGrupoActual = computed(() => {
    const grupo = this.grupo();
    return grupo === undefined || this.store.grupos.vista().actual === grupo;
  });
  protected readonly rutaActiva = computed(() => {
    const grupo = this.grupo();
    return grupo === undefined ? this.store.activa() : this.store.activaDe(grupo);
  });
  /** Carpeta que muestra este visor: la de la pestaña activa de su grupo, si es de carpeta. */
  protected readonly carpeta = computed(() => {
    const grupo = this.grupo();
    return grupo === undefined ? this.store.carpetaVista() : this.store.carpetaDeGrupo(grupo);
  });
  /** Nombre del panel para maximizar: `vista`, o `vista:<grupo>` con varios grupos. */
  protected readonly panel = computed(() => {
    const grupo = this.grupo();
    return grupo !== undefined && 'direccion' in this.store.grupos.vista().disposicion
      ? `vista:${grupo}`
      : 'vista';
  });
  protected readonly comparando = computed(() => {
    const actual = this.comparar.actual();
    return !!actual && actual.ruta === this.rutaActiva();
  });
  private readonly sanitizer = inject(DomSanitizer);
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly tareaConFoco = signal<number | null>(null);

  protected readonly nombre = computed(() => this.rutaActiva()?.split('/').pop() ?? '');
  protected readonly lenguaje = computed(() => lenguajeDe(this.nombre()));
  protected readonly esMarkdown = computed(() => /\.m(?:d|arkdown)$/i.test(this.nombre()));
  protected readonly esSvg = computed(() => this.nombre().toLowerCase().endsWith('.svg'));
  protected readonly esJson = computed(() => this.lenguaje().id === 'json');
  private readonly tipoModos = computed(() => tipoConModos(this.nombre()));
  protected readonly esDrawio = computed(() => this.tipoModos() === 'drawio');
  /** Botones del selector de modo, con las etiquetas de cada tipo. */
  protected readonly modos = computed(() => {
    const tipo = this.tipoModos();
    return tipo ? ETIQUETAS_MODO[tipo].map((etiqueta, i) => ({ modo: MODOS[i], etiqueta })) : null;
  });
  /** Modo que muestra el código sin perder la vista: Dividido, o Código si el tipo no lo tiene. */
  private readonly modoConCodigo = computed<ModoVista>(() =>
    this.esDrawio() ? 'codigo' : 'dividido',
  );
  /** El modo se recuerda por tipo, no por archivo (CA-07). */
  protected readonly modo = computed<ModoVista>(() => {
    const tipo = this.tipoModos();
    if (!tipo || !this.rutaActiva()) return 'codigo';
    return this.store.modoDe(tipo, this.archivo()?.contenido.tamano ?? 0);
  });
  protected readonly detalles = signal(false);
  protected readonly json = signal<ResultadoJson | null>(null);
  protected readonly esCertificadoLocal = esCertificadoLocal;
  protected readonly tipo = computed(() => tipoVista(this.rutaActiva() ?? ''));
  protected readonly iconoDe = iconoDe;

  /** Lo que los visores de imagen y PDF averiguan al abrir el archivo, para Detalles. */
  private readonly medidas = signal<Record<string, { ancho: number; alto: number }>>({});
  private readonly paginas = signal<Record<string, number>>({});

  protected readonly editor = viewChild(Editor);
  private readonly buscador = viewChild(BuscarTexto);
  private readonly buscadorVista = viewChild(BuscarVista);
  /** Documento markdown renderizado, donde busca `ar-buscar-vista`. */
  protected readonly articuloMd = viewChild<ElementRef<HTMLElement>>('articuloMd');
  /** Búsqueda en la Vista de markdown: no cambia de modo. */
  protected readonly buscarVista = signal<{
    ruta: string;
    solicitud: number;
    termino: string;
  } | null>(null);
  protected readonly busquedaVista = computed(() => {
    const panel = this.buscarVista();
    return panel?.ruta === this.rutaActiva() && this.modo() === 'vista' ? panel : null;
  });
  protected readonly buscar = signal<{
    ruta: string;
    reemplazar: boolean;
    solicitud: number;
    termino: string;
  } | null>(null);
  protected readonly busqueda = computed(() => {
    const panel = this.buscar();
    return panel?.ruta === this.rutaActiva() ? panel : null;
  });

  /** Menú «Comparar «nombre» con» que abre el botón de la cabecera. */
  protected readonly menuComparar = signal<{ ruta: string; x: number; y: number } | null>(null);
  protected readonly itemsComparar = computed<ItemMenu[]>(() => {
    const menu = this.menuComparar();
    if (!menu) return [];
    const elegida = this.comparar.elegida();
    return (
      itemCompararCon(menu.ruta, {
        elegida: elegida?.workspace === this.store.workspaceId() ? elegida.ruta : null,
        conCambios: this.store.sucias().has(menu.ruta),
      }).hijos ?? []
    );
  });

  protected readonly tituloComparar = computed(() => {
    const ruta = this.menuComparar()?.ruta ?? '';
    return `Comparar «${ruta.split('/').pop() ?? ruta}» con`;
  });

  private readonly tareas = inject(PendingTasks);
  private readonly motorMarkdown = signal<typeof renderizarMarkdown | 'error' | null>(null);

  constructor() {
    void this.prefs.leerEstado<string>('vista-carpeta').then((vista) => {
      if (vista === 'columnas' || vista === 'cuadricula') this.vistaCarpeta.set(vista);
    });
    effect((limpiar) => {
      if (!this.esMarkdown() || this.modo() === 'codigo' || this.texto() === null) return;
      if (untracked(this.motorMarkdown)) return;
      let vigente = true;
      limpiar(() => {
        vigente = false;
      });
      this.tareas.run(async () => {
        try {
          const { renderizarMarkdown } = await import('./markdown');
          if (vigente) this.motorMarkdown.set(renderizarMarkdown);
        } catch {
          if (vigente) this.motorMarkdown.set('error');
        }
      });
    });
    afterRenderEffect(() => {
      const posicion = this.tareaConFoco();
      if (posicion === null) return;
      this.elemento.nativeElement
        .querySelector<HTMLElement>('.md [data-argos-tarea="' + posicion + '"]')
        ?.focus();
      this.tareaConFoco.set(null);
    });
    afterRenderEffect(() => {
      if (this.busqueda()) return;
      const vista = this.editor()?.vista();
      const estado = this.archivo()?.editor;
      if (vista && estado === vista.state) {
        const { searchPanelOpen, closeSearchPanel } = motorEditor().busqueda;
        if (searchPanelOpen(estado)) closeSearchPanel(vista);
      }
    });
    effect((limpiar) => {
      const texto = this.esJson() ? this.texto() : null;
      this.json.set(null);
      if (texto !== null)
        limpiar(analizarJsonEnSegundoPlano(texto, (resultado) => this.json.set(resultado)));
    });
    // Salto pedido con `store.saltar` (error de JSON desde la cabecera o la paleta).
    effect(() => {
      const salto = this.store.salto();
      if (!salto || salto.ruta !== this.rutaActiva() || this.carpeta() !== null) return;
      untracked(() => {
        if (this.detalles()) this.detalles.set(false);
        if (this.modo() === 'vista') this.elegirModo(this.modoConCodigo());
      });
      const vista = this.editor()?.vista();
      if (!vista) return;
      untracked(() => {
        if (vista.state !== this.archivo()?.editor) return;
        vista.dispatch({
          selection: { anchor: Math.min(salto.posicion, vista.state.doc.length) },
          scrollIntoView: true,
        });
        vista.focus();
        this.store.salto.set(null);
      });
    });
    // Otro archivo u otra carpeta: vuelve a Contenido y cierra lo que era del anterior.
    effect(() => {
      const ruta = this.rutaActiva();
      this.carpeta();
      untracked(() => {
        if (ruta !== this.buscar()?.ruta) this.buscar.set(null);
        this.detalles.set(false);
        this.menuComparar.set(null);
      });
    });
    // Detalles y la vista de carpeta usan las entradas del árbol: se leen si faltan.
    const pedidas = new Set<string>();
    effect(() => {
      const carpeta = this.carpeta();
      const ruta = this.rutaActiva();
      const padre =
        carpeta !== null
          ? carpeta
          : this.detalles() && ruta
            ? ruta.includes('/')
              ? ruta.slice(0, ruta.lastIndexOf('/'))
              : ''
            : null;
      if (padre === null || !this.store.raizCargada() || this.store.hijosDe(padre)) return;
      const clave = `${this.store.workspaceId()}:${padre}`;
      if (pedidas.has(clave)) return;
      pedidas.add(clave);
      void this.store.cargarCarpeta(padre);
    });
  }

  // ---- Vista de carpeta ----------------------------------------------------

  protected readonly nombreCarpeta = computed(() => {
    const carpeta = this.carpeta();
    if (carpeta === null) return '';
    return carpeta
      ? (carpeta.split('/').pop() ?? carpeta)
      : (this.workspaces.actual()?.nombre ?? '');
  });

  private readonly hijosCarpeta = computed(() => {
    const carpeta = this.carpeta();
    return carpeta === null ? undefined : this.store.hijosDe(carpeta);
  });

  protected readonly entradasCarpeta = computed(() => {
    const verOcultos = this.preferencias().verOcultos;
    return this.hijosCarpeta()?.filter((e) => verOcultos || !e.oculto);
  });

  protected readonly hayOcultas = computed(
    () => !this.preferencias().verOcultos && !!this.hijosCarpeta()?.some((e) => e.oculto),
  );

  /** Presentación de la vista de carpeta: cuadrícula (maqueta) o columnas (Finder). Se recuerda. */
  protected readonly vistaCarpeta = signal<'cuadricula' | 'columnas'>('cuadricula');

  protected elegirVistaCarpeta(vista: 'cuadricula' | 'columnas'): void {
    this.vistaCarpeta.set(vista);
    this.prefs.guardarEstado('vista-carpeta', vista);
  }

  /** Clic derecho o `⇧F10` en la cuadrícula: el mismo menú que en el árbol. */
  protected abrirMenuElemento(ev: MouseEvent | KeyboardEvent, entrada: Entrada): void {
    ev.preventDefault();
    this.menuElemento.set(menuDesde(ev, entrada));
  }

  protected tecladoTile(ev: KeyboardEvent, entrada: Entrada): void {
    if (esTeclaMenu(ev)) this.abrirMenuElemento(ev, entrada);
    else this.accionesElemento.teclaPortapapeles(ev, entrada);
  }

  protected abrirEntrada(entrada: Entrada): void {
    if (this.arrastre.consumirClic()) return;
    if (entrada.tipo === 'carpeta') this.store.verCarpeta(entrada.ruta);
    else void this.store.abrir(entrada.ruta, true);
  }

  // ---- Detalles ------------------------------------------------------------

  protected readonly filasDetalles = computed(() => {
    const datos = this.datosDetalles();
    return datos ? filasDetalles(datos) : [];
  });

  private readonly datosDetalles = computed<DatosDetalles | null>(() => {
    const raiz = this.workspaces.actual()?.raiz ?? '';
    const carpeta = this.carpeta();
    if (carpeta !== null) {
      return {
        raiz,
        ruta: carpeta,
        carpeta: true,
        protegido: false,
        entradas: this.entradasCarpeta()?.length,
        git: null,
        gitCarpeta: this.marcas.carpetaConCambios(carpeta),
      };
    }
    const ruta = this.rutaActiva();
    if (!ruta) return null;
    const entrada = this.store.entradaDe(ruta);
    const estado = this.store.estadoDe(ruta);
    const listo = estado?.estado === 'listo' ? estado : null;
    return {
      raiz,
      ruta,
      carpeta: false,
      protegido:
        !!entrada?.protegido || (estado?.estado === 'error' && estado.error.codigo === 'protegido'),
      tamano: listo?.contenido.tamano ?? entrada?.tamano,
      modificado: listo?.contenido.modificado ?? entrada?.modificado,
      lineas: listo?.editor.doc.lines,
      codificacion: listo?.contenido.codificacion,
      finDeLinea: listo?.contenido.finDeLinea,
      dimensiones: this.medidas()[ruta] ?? null,
      paginas: this.paginas()[ruta] ?? null,
      git: this.marcas.marca(ruta),
    };
  });

  protected anotarMedidas(ruta: string, medidas: { ancho: number; alto: number }): void {
    this.medidas.update((m) => ({ ...m, [ruta]: medidas }));
  }

  protected anotarPaginas(ruta: string, paginas: number): void {
    this.paginas.update((p) => ({ ...p, [ruta]: paginas }));
  }

  // ---- Acciones de la cabecera ---------------------------------------------

  protected elegirModo(modo: ModoVista): void {
    const tipo = this.tipoModos();
    if (!tipo) return;
    if (modo === 'vista') this.buscador()?.cerrarPanel();
    this.store.elegirModo(tipo, modo);
  }

  protected mostrarDetalles(): void {
    this.buscador()?.cerrarPanel();
    this.detalles.set(true);
  }

  protected abrirMenuComparar(ruta: string, ev: MouseEvent): void {
    const motivo = this.comparar.motivo(ruta);
    if (motivo) {
      this.avisos.avisar(motivo, 'warn');
      return;
    }
    const boton = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    this.menuComparar.set({ ruta, x: Math.max(8, boton.right - 290), y: boton.bottom + 4 });
  }

  protected elegirComparar(id: string): void {
    const menu = this.menuComparar();
    this.menuComparar.set(null);
    if (menu && esIdComparar(id)) void ejecutarComparar(id, menu.ruta, this.comparar);
  }

  protected async copiarRuta(ruta: string): Promise<void> {
    try {
      await this.operaciones.copiarRuta(ruta);
      this.avisos.avisar('Ruta copiada', 'ok');
    } catch (error) {
      this.avisos.avisar(ErrorArgos.desde(error).message, 'bad');
    }
  }

  protected async abrirTerminal(ruta: string): Promise<void> {
    try {
      await this.operaciones.abrirTerminal(ruta);
    } catch (error) {
      this.avisos.avisar(ErrorArgos.desde(error).message, 'bad');
    }
  }

  /** Renombrar y Papelera los resuelve el árbol, en su fila y con su confirmación. */
  protected pedirAlArbol(accion: PedidoArbol['accion'], ruta: string): void {
    this.accionesElemento.pedirAlArbol(accion, ruta);
  }

  protected operarJson(ruta: string, operacion: OperacionJson): void {
    if (this.esJson()) this.operacionJson.ejecutar(ruta, operacion);
  }

  protected irAlError(ruta: string): void {
    const json = this.json();
    if (!json || json.valido) return;
    this.store.saltar(ruta, json.posicion);
  }

  protected abrirBusqueda(ruta: string, reemplazar: boolean): void {
    const panel = this.busqueda();
    const estado = this.archivo()?.editor;
    const rango = estado?.selection.main;
    const termino =
      rango && rango.to - rango.from <= 100 ? (estado?.sliceDoc(rango.from, rango.to) ?? '') : '';
    this.detalles.set(false);
    // En la Vista de markdown se busca en el documento, sin pasar al código. Reemplazar
    // sí necesita el editor.
    if (this.modo() === 'vista' && this.markdown() && !reemplazar) {
      const seleccion = document.getSelection()?.toString().trim() ?? '';
      this.buscarVista.set({
        ruta,
        solicitud: (this.buscarVista()?.solicitud ?? 0) + 1,
        termino: seleccion.length <= 100 && !seleccion.includes('\n') ? seleccion : '',
      });
      return;
    }
    this.buscarVista.set(null);
    if (this.modo() === 'vista') this.elegirModo(this.modoConCodigo());
    this.buscar.set({ ruta, reemplazar, solicitud: (panel?.solicitud ?? 0) + 1, termino });
  }

  protected readonly archivo = computed(() => {
    const ruta = this.rutaActiva();
    const activo = ruta ? this.store.estadoDe(ruta) : undefined;
    return activo?.estado === 'listo' ? activo : null;
  });

  private readonly documento = computed(() => this.archivo()?.editor.doc);
  protected readonly texto = computed(() => this.documento()?.toString() ?? null);

  /** Cambio que llega del editor de draw.io: solo se reemplaza lo distinto, con su paso de deshacer. */
  protected cambioDiagrama(ruta: string, xml: string): void {
    const estado = this.store.estadoDe(ruta);
    if (estado?.estado !== 'listo') return;
    const cambio = cambioMinimo(estado.editor.doc.toString(), xml);
    if (cambio) this.store.editarRango(ruta, cambio.from, cambio.to, cambio.insert);
  }

  protected readonly alEditar = (vista: EditorView, anterior: EditorState): void => {
    const ruta = this.rutaActiva();
    if (ruta) this.store.actualizarEditor(ruta, anterior, vista.state);
  };

  protected atajos(ev: KeyboardEvent): void {
    if (!this.esGrupoActual() || ev.defaultPrevented || ev.isComposing) return;
    const comando = ev.metaKey || ev.ctrlKey;
    // ⌥Z: ajuste de línea, como la maqueta. Aplica aunque no haya archivo abierto.
    if (ev.altKey && !comando && !ev.shiftKey && ev.code === 'KeyZ') {
      if (!this.ventanas.archivosActivos() || this.store.confirmacionCierre()) return;
      ev.preventDefault();
      this.prefs.cambiar('ajusteLinea', !this.preferencias().ajusteLinea);
      return;
    }
    const ruta = this.rutaActiva();
    if (
      !ruta ||
      this.carpeta() !== null ||
      this.comparar.actual()?.ruta === ruta ||
      !this.archivo() ||
      this.store.confirmacionCierre()
    )
      return;
    if (this.esJson() && ev.altKey && ev.shiftKey && !comando && ev.code === 'KeyF') {
      ev.preventDefault();
      this.operarJson(ruta, 'formatear');
    } else if (ev.key === 'Escape' && this.buscadorVista()) {
      ev.preventDefault();
      this.buscarVista.set(null);
    } else if (ev.key === 'Escape' && this.buscador()) {
      ev.preventDefault();
      this.buscador()?.cerrarPanel();
    } else if (comando && !ev.shiftKey && ev.code === 'KeyF') {
      ev.preventDefault();
      this.abrirBusqueda(ruta, ev.altKey);
    } else if (comando && !ev.altKey && ev.code === 'KeyG' && this.buscadorVista()) {
      ev.preventDefault();
      this.buscadorVista()?.navegar(ev.shiftKey);
    } else if (comando && !ev.altKey && ev.code === 'KeyG' && this.buscador()) {
      ev.preventDefault();
      this.buscador()?.navegar(ev.shiftKey);
    } else if (
      comando &&
      !ev.altKey &&
      ev.code === 'KeyZ' &&
      !(
        ev.target instanceof HTMLElement &&
        ev.target.closest('input, textarea, [contenteditable="true"]')
      )
    ) {
      ev.preventDefault();
      this.store.historial(ruta, ev.shiftKey);
    } else if (comando && !ev.altKey && ev.code === 'KeyS') {
      ev.preventDefault();
      void this.store.guardar(ruta);
    }
  }

  protected async imprimirMarkdown(): Promise<void> {
    const texto = this.texto();
    if (!this.esMarkdown() || texto === null || this.imprimiendo()) return;
    const ventana = this.docImpresion.defaultView;
    if (!ventana) return;
    const nombre = this.nombre();
    this.imprimiendo.set(true);
    try {
      const { renderizarMarkdown } = await import('./markdown');
      const contenido = renderizarMarkdown(texto);
      this.docImpresion.querySelector('#argos-impresion')?.remove();
      const hoja = this.docImpresion.createElement('article');
      hoja.id = 'argos-impresion';
      hoja.setAttribute('aria-label', nombre);
      // El renderizador compartido sanea el HTML antes de devolverlo.
      const cuerpo = this.docImpresion.createElement('div');
      cuerpo.innerHTML = contenido.html;
      if (contenido.propiedades.length) {
        const propiedades = this.docImpresion.createElement('dl');
        propiedades.className = 'props';
        for (const [clave, valor] of contenido.propiedades) {
          const termino = this.docImpresion.createElement('dt');
          const descripcion = this.docImpresion.createElement('dd');
          termino.textContent = clave;
          descripcion.textContent = valor;
          propiedades.append(termino, descripcion);
        }
        hoja.append(propiedades);
      }
      hoja.append(cuerpo);
      this.docImpresion.body.append(hoja);
      ventana.addEventListener('afterprint', () => hoja.remove(), { once: true });
      try {
        if (this.ipc.disponible) await this.ipc.call('imprimir_vista');
        else ventana.print();
      } catch (error) {
        hoja.remove();
        throw error;
      }
    } catch (error) {
      this.avisos.avisar(ErrorArgos.desde(error).message, 'bad');
    } finally {
      this.imprimiendo.set(false);
    }
  }

  protected readonly markdown = computed(() => {
    if (!this.esMarkdown() || this.modo() === 'codigo') return null;
    const texto = this.texto();
    if (texto === null) return null;
    const renderizar = this.motorMarkdown();
    if (!renderizar || renderizar === 'error') {
      const mensaje = renderizar === 'error' ? 'No se pudo cargar Markdown' : 'Cargando Markdown…';
      return {
        html: '<p role="status">' + mensaje + '</p>',
        propiedades: [],
        tareas: new Set<number>(),
      };
    }
    const r = renderizar(texto);
    // El HTML ya viene saneado por DOMPurify.
    return { ...r, html: this.sanitizer.bypassSecurityTrustHtml(r.html) };
  });

  protected marcarTarea(ev: Event): void {
    const objetivo = ev.target;
    if (!(objetivo instanceof HTMLInputElement) || !objetivo.matches('.md [data-argos-tarea]'))
      return;
    const posicion = Number(objetivo.dataset['argosTarea']);
    const ruta = this.rutaActiva();
    const marca = this.documento()?.sliceString(posicion, posicion + 1);
    if (ruta && this.markdown()?.tareas.has(posicion) && /^[ xX]$/.test(marca ?? '')) {
      this.store.editarRango(ruta, posicion, posicion + 1, objetivo.checked ? 'x' : ' ');
      this.tareaConFoco.set(posicion);
    }
  }

  /** Los enlaces no navegan dentro de la ventana; abrirlos fuera llega con el lote C. */
  protected clicMarkdown(ev: MouseEvent): void {
    const copiar = (ev.target as HTMLElement).closest<HTMLButtonElement>('.copiar-codigo');
    if (copiar) {
      copiarBloque(copiar).catch(() => this.avisos.avisar('No se pudo copiar el código', 'bad'));
      return;
    }
    if ((ev.target as HTMLElement).closest('a')) ev.preventDefault();
  }
}
