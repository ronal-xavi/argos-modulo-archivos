import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { AvisosService } from '../../../shell/avisos.service';
import { DisenoService } from '../../../shell/diseno.service';
import { coincideAtajo } from '../../../core/comandos/atajos';
import { PaletaService } from '../paleta/paleta.service';
import { IconoArchivo } from '../icono-archivo';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  Renderer2,
  signal,
} from '@angular/core';

import { Redimensionar } from '../../../shared/ui/redimensionar/redimensionar';
import { Arbol } from '../arbol/arbol';
import { ArchivosStore } from '../archivos.store';
import { CompararService } from '../comparar/comparar.service';
import { iconoDe } from '../iconos-archivo';
import { Camino, Direccion, Disposicion } from './grupos.store';
import { RecordarPestanas } from './recordar-pestanas';
import { Migas } from '../migas/migas';
import { Pestanas } from '../pestanas/pestanas';
import { Visor } from '../visor/visor';

/** Rectángulo en coordenadas de la ventana. */
export interface Caja {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Dónde caería la pestaña que se arrastra (`dropTarget` de la maqueta). */
export type DestinoArrastre =
  | { tipo: 'barra'; grupo: number; antes?: string; barra: Caja; marca: Caja }
  | { tipo: 'borde'; grupo: number; borde: Direccion; zona: Caja }
  | { tipo: 'grupo'; grupo: number; zona: Caja }
  | { tipo: 'fuera' }
  | { tipo: 'nada' };

/** Alto de la barra de pestañas cuando el grupo no tiene ninguna. */
const ALTO_BARRA = 34;
/** Margen vertical alrededor de la barra que todavía cuenta como barra. */
const MARGEN_BARRA = 14;
/** Parte del grupo, desde su borde derecho o inferior, que divide al soltar. */
const BORDE = 0.3;
/** Tamaño mínimo de un grupo al mover un separador. */
const MINIMO = { x: 200, y: 100 };
/** Paso de las flechas sobre un separador. */
const PASO = 24;

const TEXTOS = {
  derecha: 'Soltar para dividir a la derecha',
  abajo: 'Soltar para dividir hacia abajo',
  grupo: 'Soltar para mover a este grupo',
};

/** `⌘W` (o `Ctrl+W`) sin otros modificadores. */
export function esAtajoCerrar(ev: KeyboardEvent): boolean {
  return (ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey && ev.code === 'KeyW';
}

@Component({
  selector: 'ar-editor-grupos',
  imports: [IconoArchivo, Arbol, Migas, NgTemplateOutlet, Pestanas, Redimensionar, Visor],
  templateUrl: './editor-grupos.html',
  styleUrl: './editor-grupos.scss',
  host: {
    '(document:pointermove)': 'moverPuntero($event)',
    '(document:pointerup)': 'soltarPuntero($event)',
    '(document:pointercancel)': 'cancelarArrastre($event)',
    '(document:keydown)': 'teclado($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditorGrupos {
  protected readonly store = inject(ArchivosStore);
  private readonly avisos = inject(AvisosService);
  private readonly doc = inject(DOCUMENT);
  protected readonly comparar = inject(CompararService);
  private readonly anfitrion = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly diseno = inject(DisenoService);
  private readonly paleta = inject(PaletaService);
  private readonly injector = inject(Injector);
  readonly mostrarExplorador = input(true);
  readonly visible = input(true);
  readonly permiteDesacoplar = input(false);
  readonly desacoplar = output<string>();

  protected readonly destino = signal<DestinoArrastre | null>(null);
  protected readonly arrastrando = signal(false);
  protected readonly arrastrada = signal<string | null>(null);
  protected readonly puntero = signal({ x: 0, y: 0 });
  protected readonly iconoDe = iconoDe;
  private origen?: { ruta: string; puntero: number; x: number; y: number };

  /** Separador que se está arrastrando, con su reparto provisional. */
  protected readonly separador = signal<{ camino: Camino; proporcion: number } | null>(null);
  protected readonly ejeSeparador = signal<'x' | 'y' | null>(null);
  private arrastreSeparador?: { puntero: number; inicio: number; primero: number; total: number };

  protected readonly barraDestino = computed(() => {
    const destino = this.destino();
    return destino?.tipo === 'barra' ? destino : null;
  });
  /** Zona resaltada con su texto: dividir o mover a otro grupo. */
  protected readonly zona = computed(() => {
    const destino = this.destino();
    if (destino?.tipo === 'borde') return { caja: destino.zona, texto: TEXTOS[destino.borde] };
    if (destino?.tipo === 'grupo') return { caja: destino.zona, texto: TEXTOS.grupo };
    return null;
  });
  /** Fuera del editor: la pestaña se abrirá en una ventana aparte. */
  protected readonly flotando = computed(
    () => this.destino()?.tipo === 'fuera' && this.permiteDesacoplar(),
  );

  protected readonly nombreArrastrada = computed(() => {
    const ruta = this.arrastrada();
    return ruta ? (ruta.split('/').at(-1) ?? ruta) : '';
  });

  constructor() {
    inject(RecordarPestanas).iniciar();
    const dejar = inject(Renderer2).listen(
      this.anfitrion.nativeElement,
      'click',
      (evento: MouseEvent) => this.elegirEnArbol(evento),
      { capture: true },
    );
    inject(DestroyRef).onDestroy(dejar);
    inject(DestroyRef).onDestroy(
      this.diseno.registrarEditor(() => {
        if (this.visible()) this.enfocarEditor();
      }),
    );
  }

  private elegirEnArbol(evento: MouseEvent): void {
    if (!evento.altKey || !(evento.target instanceof Element)) return;
    const fila = evento.target.closest<HTMLElement>(
      'ar-arbol [role=treeitem][data-ruta]:not([aria-expanded])',
    );
    const ruta = fila?.dataset['ruta'];
    if (!ruta) return;
    evento.preventDefault();
    evento.stopPropagation();
    this.comparar.elegir(ruta);
  }

  // ---- Atajos de pestañas y grupos ------------------------------------------

  /**
   * `⌘W` cierra la pestaña activa del grupo con foco (pregunta si tiene cambios);
   * `Esc` cancela un arrastre o, desde una herramienta, vuelve al editor. En la
   * ventana de un archivo, `app.ts` atiende `⌘W` antes (acopla la ventana) y
   * marca el evento. El resto, como en IntelliJ: ver `ATAJOS_PESTANAS`.
   */
  protected teclado(ev: KeyboardEvent): void {
    if (ev.key === 'Escape' && this.arrastrando()) {
      ev.preventDefault();
      ev.stopPropagation();
      this.terminarArrastre();
      return;
    }
    if (ev.defaultPrevented || ev.isComposing || !this.visible() || this.paleta.abierta()) return;
    if (this.store.confirmacionCierre()) {
      if (esAtajoCerrar(ev)) ev.preventDefault();
      return;
    }
    const accion = ATAJOS_PESTANAS.find(([atajo]) => coincideAtajo(ev, atajo))?.[1];
    if (accion) {
      ev.preventDefault();
      accion(this);
    } else if (ev.key === 'Escape' && this.puedeVolverAlEditor(ev.target)) {
      ev.preventDefault();
      this.enfocarEditor();
    }
  }

  /** `Esc` en la barra lateral, el explorador o la consola, pero no en un campo de texto. */
  private puedeVolverAlEditor(objetivo: EventTarget | null): boolean {
    const activo = this.doc.activeElement;
    if (objetivo instanceof Element && objetivo.closest('input, textarea, select, [role=menu]'))
      return false;
    return this.diseno.enHerramienta(activo);
  }

  /** Cierra la activa (`⌘W`) o las demás del grupo (`⌥⌘W`). */
  cerrarActiva(otras = false): void {
    const ruta = this.store.activa();
    if (!ruta) return;
    if (otras) this.store.cerrarOtras(ruta);
    else this.store.cerrar(ruta);
  }

  /** Pestaña siguiente (`1`) o anterior (`-1`) del grupo con foco, dando la vuelta. */
  pestanaVecina(paso: number): void {
    const lista = this.pestanasDelGrupo();
    if (!lista.length) return;
    const i = lista.findIndex((p) => p.ruta === this.store.activa());
    this.irA(lista[(i + paso + lista.length) % lista.length].ruta);
  }

  /** `⌘1` a `⌘8` van a esa pestaña; `⌘9`, a la última. */
  pestanaNumero(n: number): void {
    const lista = this.pestanasDelGrupo();
    const pestana = n === 9 ? lista.at(-1) : lista[n - 1];
    if (pestana) this.irA(pestana.ruta);
  }

  /** Corre la pestaña activa un lugar a la izquierda (`-1`) o a la derecha (`1`). */
  correrPestana(paso: -1 | 1): void {
    const ruta = this.store.activa();
    const lista = this.pestanasDelGrupo();
    const i = lista.findIndex((p) => p.ruta === ruta);
    if (!ruta || i < 0 || i + paso < 0 || i + paso >= lista.length) return;
    // Se inserta antes de la vecina; a la derecha, antes de la que sigue a la vecina.
    const antes = paso < 0 ? lista[i - 1].ruta : lista[i + 2]?.ruta;
    this.store.moverPestana(ruta, this.store.grupos.vista().actual, antes);
  }

  /** Grupo siguiente (`1`) o anterior (`-1`), en orden de lectura. */
  grupoVecino(paso: number): void {
    const orden = this.store.grupos.enOrden();
    if (orden.length < 2) return;
    const i = orden.indexOf(this.store.grupos.vista().actual);
    this.store.enfocarGrupo(orden[(i + paso + orden.length) % orden.length]);
    this.enfocarEditor();
  }

  /**
   * Lleva la pestaña activa al grupo vecino en esa dirección. Si no hay uno a
   * la derecha o abajo, lo crea (dividir); a la izquierda o arriba solo mueve.
   * El grupo que queda vacío desaparece solo, así se vuelve a unir.
   */
  moverAGrupo(direccion: Lado): void {
    const ruta = this.store.activa();
    if (!ruta) return;
    const vecino = this.grupoEn(direccion);
    if (vecino !== undefined) {
      this.store.moverPestana(ruta, vecino);
    } else if (direccion === 'derecha' || direccion === 'abajo') {
      if (this.pestanasDelGrupo().length < 2) {
        this.avisos.avisar('Es la única pestaña del grupo: no hay nada que dividir', 'info');
        return;
      }
      this.store.dividirGrupo(direccion, ruta);
    } else {
      return;
    }
    this.enfocarEditor();
  }

  /** El grupo más cercano en esa dirección que se solapa con el actual. */
  private grupoEn(direccion: Lado): number | undefined {
    const secciones = [
      ...this.anfitrion.nativeElement.querySelectorAll<HTMLElement>('[data-grupo-editor]'),
    ];
    const actual = this.store.grupos.vista().actual;
    const origen = secciones.find((s) => Number(s.dataset['grupoEditor']) === actual);
    if (!origen) return undefined;
    const a = origen.getBoundingClientRect();
    const horizontal = direccion === 'derecha' || direccion === 'izquierda';
    let mejor: { grupo: number; distancia: number } | undefined;
    for (const seccion of secciones) {
      if (seccion === origen) continue;
      const r = seccion.getBoundingClientRect();
      const solapa = horizontal
        ? r.top < a.bottom && r.bottom > a.top
        : r.left < a.right && r.right > a.left;
      const distancia = {
        derecha: r.left - a.right,
        izquierda: a.left - r.right,
        abajo: r.top - a.bottom,
        arriba: a.top - r.bottom,
      }[direccion];
      // -1: los grupos se tocan o comparten el separador.
      if (!solapa || distancia < -1) continue;
      if (!mejor || distancia < mejor.distancia)
        mejor = { grupo: Number(seccion.dataset['grupoEditor']), distancia };
    }
    return mejor?.grupo;
  }

  async reabrir(): Promise<void> {
    if (await this.store.reabrirCerrada()) this.enfocarEditor();
    else this.avisos.avisar('No hay pestañas cerradas para reabrir', 'info');
  }

  private pestanasDelGrupo() {
    return this.store.pestanasDe(this.store.grupos.vista().actual);
  }

  private irA(ruta: string): void {
    this.store.activar(ruta);
    this.enfocarEditor();
  }

  /**
   * Lleva el foco al archivo activo del grupo con foco: al texto si es un
   * editor, si no a su pestaña. Espera a que se pinte lo recién activado.
   */
  enfocarEditor(): void {
    afterNextRender(
      () => {
        const grupo = this.anfitrion.nativeElement.querySelector<HTMLElement>(
          `[data-grupo-editor="${this.store.grupos.vista().actual}"]`,
        );
        const destino =
          grupo?.querySelector<HTMLElement>('ar-visor .cm-content') ??
          grupo?.querySelector<HTMLElement>('[role=tab][aria-selected=true]') ??
          grupo?.querySelector<HTMLElement>('[role=tab]');
        destino?.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }

  // ---- Arrastrar pestañas ---------------------------------------------------

  protected iniciarArrastre({ ruta, evento }: { ruta: string; evento: PointerEvent }): void {
    const pestana = evento.currentTarget as HTMLElement | null;
    // Sin esto el navegador empieza a seleccionar texto al arrastrar (WebKit).
    // Al cancelar la acción por defecto, el foco se pone a mano.
    evento.preventDefault();
    pestana?.focus({ preventScroll: true });
    pestana?.setPointerCapture?.(evento.pointerId);
    this.bloquearSeleccion(true);
    this.origen = { ruta, puntero: evento.pointerId, x: evento.clientX, y: evento.clientY };
  }

  protected moverPuntero(evento: PointerEvent): void {
    if (this.arrastreSeparador) {
      this.moverSeparador(evento);
      return;
    }
    const origen = this.origen;
    if (!origen || origen.puntero !== evento.pointerId) return;
    if (!this.arrastrando() && Math.hypot(origen.x - evento.clientX, origen.y - evento.clientY) < 6)
      return;
    this.arrastrando.set(true);
    this.arrastrada.set(origen.ruta);
    this.puntero.set({ x: evento.clientX, y: evento.clientY });
    this.desplazarBarra(evento.clientX, evento.clientY);
    this.destino.set(this.destinoEn(evento.clientX, evento.clientY, origen.ruta));
  }

  protected soltarPuntero(evento: PointerEvent): void {
    if (this.arrastreSeparador) {
      this.soltarSeparador(evento);
      return;
    }
    const origen = this.origen;
    if (!origen || origen.puntero !== evento.pointerId) return;
    const arrastrando = this.arrastrando();
    this.terminarArrastre();
    if (!arrastrando) return;
    this.soltar(origen.ruta, this.destinoEn(evento.clientX, evento.clientY, origen.ruta));
  }

  protected cancelarArrastre(evento: PointerEvent): void {
    if (this.arrastreSeparador?.puntero === evento.pointerId) this.terminarSeparador();
    if (evento.pointerId === this.origen?.puntero) this.terminarArrastre();
  }

  /**
   * Mientras se arrastra una pestaña o un separador no se selecciona texto en
   * ninguna parte de la ventana, como en IntelliJ y en la maqueta (`rz-x`).
   */
  private bloquearSeleccion(activo: boolean): void {
    this.doc.documentElement.classList.toggle('sin-seleccion', activo);
    if (activo) this.doc.getSelection()?.removeAllRanges();
  }

  private terminarArrastre(): void {
    this.bloquearSeleccion(false);
    this.origen = undefined;
    this.destino.set(null);
    this.arrastrando.set(false);
    this.arrastrada.set(null);
  }

  /** Aplica el destino (`pointerup` de la maqueta). */
  private soltar(ruta: string, destino: DestinoArrastre): void {
    switch (destino.tipo) {
      case 'barra':
        this.store.moverPestana(ruta, destino.grupo, destino.antes);
        break;
      case 'grupo':
        this.store.moverPestana(ruta, destino.grupo);
        break;
      case 'borde': {
        this.store.enfocarGrupo(destino.grupo);
        const nuevo = this.store.dividirGrupo(destino.borde);
        if (nuevo !== undefined) this.store.moverPestana(ruta, nuevo);
        break;
      }
      case 'fuera':
        if (this.store.esPestanaCarpeta(ruta))
          this.avisos.avisar('Las carpetas se ven en la ventana principal', 'info');
        else if (this.permiteDesacoplar()) this.desacoplar.emit(ruta);
        break;
      case 'nada':
        break;
    }
  }

  private grupos(): HTMLElement[] {
    return Array.from(
      this.anfitrion.nativeElement.querySelectorAll<HTMLElement>('[data-grupo-editor]'),
    );
  }

  private cajaBarra(grupo: HTMLElement): Caja | null {
    const barra = grupo.querySelector('ar-pestanas')?.getBoundingClientRect();
    if (barra?.width && barra.height) return barra;
    const r = grupo.getBoundingClientRect();
    return r.width ? { left: r.left, top: r.top, width: r.width, height: ALTO_BARRA } : null;
  }

  /** Dónde caería la pestaña con el puntero en `x`, `y` (`dropTarget` de la maqueta). */
  destinoEn(x: number, y: number, ruta: string): DestinoArrastre {
    const grupos = this.grupos();
    const origen = this.store.grupos.grupoDe(ruta);
    const angosta = esAngosta();
    for (const el of grupos) {
      const barra = this.cajaBarra(el);
      if (
        barra &&
        x >= barra.left &&
        x <= barra.left + barra.width &&
        y >= barra.top - MARGEN_BARRA &&
        y <= barra.top + barra.height + MARGEN_BARRA
      )
        return this.enBarra(el, barra, x, ruta);
    }
    for (const el of grupos) {
      const r = el.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom || !r.width || !r.height) continue;
      const grupo = Number(el.dataset['grupoEditor']);
      const dx = (r.right - x) / r.width;
      const dy = (r.bottom - y) / r.height;
      if (!angosta && (dx < BORDE || dy < BORDE)) {
        // Dividir el propio grupo con su única pestaña lo dejaría vacío.
        if (grupo === origen && this.store.pestanasDe(grupo).length <= 1) return { tipo: 'nada' };
        return dx < dy
          ? {
              tipo: 'borde',
              grupo,
              borde: 'derecha',
              zona: {
                left: r.left + r.width / 2,
                top: r.top,
                width: r.width / 2,
                height: r.height,
              },
            }
          : {
              tipo: 'borde',
              grupo,
              borde: 'abajo',
              zona: {
                left: r.left,
                top: r.top + r.height / 2,
                width: r.width,
                height: r.height / 2,
              },
            };
      }
      return grupo === origen
        ? { tipo: 'nada' }
        : {
            tipo: 'grupo',
            grupo,
            zona: { left: r.left, top: r.top, width: r.width, height: r.height },
          };
    }
    return { tipo: 'fuera' };
  }

  /**
   * Punto de inserción en una barra (`insertAt`). Se cuenta sin la pestaña que se
   * arrastra; las fijadas quedan siempre al inicio.
   */
  private enBarra(el: HTMLElement, barra: Caja, x: number, ruta: string): DestinoArrastre {
    const grupo = Number(el.dataset['grupoEditor']);
    const fijada = this.store.pestanas().find((p) => p.ruta === ruta)?.fijada ?? false;
    const lista = this.store.pestanasDe(grupo).filter((p) => p.ruta !== ruta);
    const tabs = new Map(
      Array.from(el.querySelectorAll<HTMLElement>('ar-pestanas [data-ruta]')).map((t) => [
        t.dataset['ruta'],
        t.getBoundingClientRect(),
      ]),
    );
    let indice = lista.findIndex((p) => {
      const r = tabs.get(p.ruta);
      return r !== undefined && x < r.left + r.width / 2;
    });
    if (indice < 0) indice = lista.length;
    const fijadas = lista.filter((p) => p.fijada).length;
    indice = fijada ? Math.min(indice, fijadas) : Math.max(indice, fijadas);
    const siguiente = tabs.get(lista[indice]?.ruta);
    const anterior = tabs.get(lista[indice - 1]?.ruta);
    const left = siguiente ? siguiente.left : anterior ? anterior.right : barra.left + 2;
    return {
      tipo: 'barra',
      grupo,
      antes: lista[indice]?.ruta,
      barra,
      marca: { left: left - 1, top: barra.top + 3, width: 2, height: barra.height - 6 },
    };
  }

  /** Cerca de los extremos de una barra, la desplaza para alcanzar las pestañas ocultas. */
  private desplazarBarra(x: number, y: number): void {
    for (const el of this.grupos()) {
      const barra = el.querySelector<HTMLElement>('ar-pestanas .barra');
      const r = barra?.getBoundingClientRect();
      if (!barra || !r?.width || y < r.top || y > r.bottom) continue;
      if (x < r.left + 36) barra.scrollLeft -= 14;
      else if (x > r.right - 36) barra.scrollLeft += 14;
    }
  }

  // ---- Separadores entre grupos (CA-31) -------------------------------------

  /** Columnas o filas de una división: `primero`, el separador de 1 px y `segundo`. */
  protected plantilla(nodo: Disposicion, camino: Camino): string {
    if ('grupo' in nodo) return '';
    const provisional = this.separador();
    const p = provisional?.camino === camino ? provisional.proporcion : (nodo.proporcion ?? 0.5);
    return `minmax(0, ${p}fr) 1px minmax(0, ${1 - p}fr)`;
  }

  protected iniciarSeparador(ev: PointerEvent, nodo: Disposicion, camino: Camino): void {
    if (ev.button !== 0 || 'grupo' in nodo) return;
    const medidas = this.medidas(ev.currentTarget as HTMLElement, nodo);
    if (!medidas) return;
    ev.preventDefault();
    (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
    this.bloquearSeleccion(true);
    const eje = nodo.direccion === 'abajo' ? 'y' : 'x';
    this.arrastreSeparador = {
      puntero: ev.pointerId,
      inicio: eje === 'x' ? ev.clientX : ev.clientY,
      ...medidas,
    };
    this.ejeSeparador.set(eje);
    this.separador.set({ camino, proporcion: medidas.primero / medidas.total });
  }

  private moverSeparador(ev: PointerEvent): void {
    const arrastre = this.arrastreSeparador;
    const actual = this.separador();
    if (!arrastre || !actual || ev.pointerId !== arrastre.puntero) return;
    const eje = this.ejeSeparador() ?? 'x';
    const delta = (eje === 'x' ? ev.clientX : ev.clientY) - arrastre.inicio;
    this.separador.set({
      camino: actual.camino,
      proporcion: proporcionCon(arrastre.primero + delta, arrastre.total, MINIMO[eje]),
    });
  }

  private soltarSeparador(ev: PointerEvent): void {
    if (ev.pointerId !== this.arrastreSeparador?.puntero) return;
    const final = this.separador();
    this.terminarSeparador();
    if (final) this.store.grupos.redimensionar(final.camino, final.proporcion);
  }

  private terminarSeparador(): void {
    this.bloquearSeleccion(false);
    this.arrastreSeparador = undefined;
    this.separador.set(null);
    this.ejeSeparador.set(null);
  }

  /** Doble clic: mitad y mitad. */
  protected repartir(camino: Camino): void {
    this.store.grupos.redimensionar(camino, null);
  }

  /** Con el foco en el separador, las flechas de su eje lo mueven 24 px. */
  protected tecladoSeparador(ev: KeyboardEvent, nodo: Disposicion, camino: Camino): void {
    if ('grupo' in nodo) return;
    const eje = nodo.direccion === 'abajo' ? 'y' : 'x';
    const teclas = eje === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    const sentido = teclas.indexOf(ev.key);
    if (sentido < 0) return;
    ev.preventDefault();
    const medidas = this.medidas(ev.currentTarget as HTMLElement, nodo);
    if (!medidas) return;
    const delta = sentido ? PASO : -PASO;
    this.store.grupos.redimensionar(
      camino,
      proporcionCon(medidas.primero + delta, medidas.total, MINIMO[eje]),
    );
  }

  /** Tamaño de `primero` y espacio que reparten los dos vecinos del separador. */
  private medidas(
    separador: HTMLElement,
    nodo: Disposicion,
  ): { primero: number; total: number } | null {
    if ('grupo' in nodo) return null;
    const division = separador.parentElement?.getBoundingClientRect();
    if (!division) return null;
    const total = (nodo.direccion === 'abajo' ? division.height : division.width) - 1;
    if (total <= 0) return null;
    return { primero: total * (nodo.proporcion ?? 0.5), total };
  }
}

/** Reparto con un mínimo para cada lado; si no caben los dos, mitad y mitad. */
export function proporcionCon(primero: number, total: number, minimo: number): number {
  if (total < minimo * 2) return 0.5;
  const limitado = Math.min(Math.max(primero, minimo), total - minimo);
  return Math.round((limitado / total) * 1000) / 1000;
}

/** Ventana angosta (`narrow` de la maqueta): no se divide ni se abren ventanas aparte. */
export function esAngosta(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches;
}

type Lado = 'derecha' | 'abajo' | 'izquierda' | 'arriba';

/** Atajos del editor, como en IntelliJ. Se comparan con `coincideAtajo`. */
const ATAJOS_PESTANAS: readonly [string, (e: EditorGrupos) => void][] = [
  ['⌘W', (e) => e.cerrarActiva()],
  ['⌥⌘W', (e) => e.cerrarActiva(true)],
  ['⌘⇧T', (e) => void e.reabrir()],
  ['⌃Tab', (e) => e.pestanaVecina(1)],
  ['⌃⇧Tab', (e) => e.pestanaVecina(-1)],
  ['⌥Tab', (e) => e.grupoVecino(1)],
  ['⌥⇧Tab', (e) => e.grupoVecino(-1)],
  ['⌃⌥⌘→', (e) => e.moverAGrupo('derecha')],
  ['⌃⌥⌘↓', (e) => e.moverAGrupo('abajo')],
  ['⌃⌥⌘←', (e) => e.moverAGrupo('izquierda')],
  ['⌃⌥⌘↑', (e) => e.moverAGrupo('arriba')],
  ['⌥⇧⌘←', (e) => e.correrPestana(-1)],
  ['⌥⇧⌘→', (e) => e.correrPestana(1)],
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(
    (n) =>
      [`⌘${n}`, (e: EditorGrupos) => e.pestanaNumero(n)] as [string, (e: EditorGrupos) => void],
  ),
];
