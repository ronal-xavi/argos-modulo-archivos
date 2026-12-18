import { DOCUMENT, Injectable, Injector, afterNextRender, inject, signal } from '@angular/core';

export type PanelDiseno = 'barraLateral' | 'explorador' | 'consola' | 'barraEstado';

/** Paneles que se abren y enfocan con `⌥1`, `⌥2` y `⌥3`. */
export type Herramienta = 'barraLateral' | 'explorador' | 'consola';

/** Dónde está cada herramienta y qué recibe el foco, en orden de preferencia. */
const HERRAMIENTAS: Record<Herramienta, { zona: string; foco: string[] }> = {
  barraLateral: {
    zona: 'aside.lateral',
    foco: ['[aria-current="page"]', 'button.item:not(:disabled)'],
  },
  explorador: {
    zona: '.explorador',
    foco: ['[role="tree"] [tabindex="0"]', '[role="treeitem"]', 'input'],
  },
  consola: { zona: 'ar-consola-ipc', foco: ['.log', 'button'] },
};

export type Maximizado = 'ventana' | 'pantalla';

/**
 * Un panel maximizado desde su propia cabecera. `panel` lo elige quien pinta el
 * panel: `explorador`, `consola`, `vista` o `vista:<grupo>` si hay varios.
 */
export interface PanelMaximizado {
  panel: string;
  modo: Maximizado;
}

interface Paneles {
  barraLateral: boolean;
  explorador: boolean;
  consola: boolean;
  barraEstado: boolean;
}

const INICIAL: Paneles = { barraLateral: true, explorador: true, consola: true, barraEstado: true };

/** Qué paneles de la ventana están visibles y si el contenido está maximizado. */
@Injectable({ providedIn: 'root' })
export class DisenoService {
  private readonly doc = inject(DOCUMENT);
  private readonly injector = inject(Injector);

  readonly barraLateral = signal(INICIAL.barraLateral);
  /** El explorador de archivos y las listas a la izquierda del contenido. */
  readonly explorador = signal(INICIAL.explorador);
  readonly consola = signal(INICIAL.consola);
  readonly barraEstado = signal(INICIAL.barraEstado);

  /** `null` si el contenido no está maximizado. */
  readonly maximizado = signal<Maximizado | null>(null);
  /** Panel que ocupa la ventana (o la pantalla) por encima de los demás. */
  readonly panelMaximizado = signal<PanelMaximizado | null>(null);
  /** La ventana de la app está en pantalla completa. */
  readonly pantallaCompleta = signal(false);

  /** Paneles que había antes de maximizar, para devolverlos al restaurar. */
  private previos: Paneles | null = null;
  /** Lo que tenía el foco antes de saltar a una herramienta, para volver al ocultarla. */
  private focoPrevio: HTMLElement | null = null;
  /** Lo registra el editor: lleva el foco al archivo activo. */
  private alEditor: (() => void) | null = null;

  constructor() {
    this.doc.addEventListener?.('fullscreenchange', () => {
      const activa = !!this.doc.fullscreenElement;
      this.pantallaCompleta.set(activa);
      if (!activa && this.maximizado() === 'pantalla') this.restaurar();
      if (!activa && this.panelMaximizado()?.modo === 'pantalla') this.panelMaximizado.set(null);
    });
  }

  alternar(panel: PanelDiseno): void {
    if (this.maximizado()) this.restaurar();
    this[panel].update((visible) => !visible);
  }

  /**
   * Como las ventanas de herramientas de IntelliJ: si está oculta, se muestra y
   * toma el foco; si está visible sin foco, lo toma; si ya lo tiene, se oculta y
   * el foco vuelve a donde estaba.
   */
  herramienta(panel: Herramienta): void {
    const activo = this.doc.activeElement;
    const dentro = !!activo && !!this.zona(panel)?.contains(activo);
    if (this[panel]() && dentro) {
      this[panel].set(false);
      const previo = this.focoPrevio;
      this.focoPrevio = null;
      if (previo?.isConnected) previo.focus();
      else this.volverAlEditor();
      return;
    }
    if (!dentro && activo instanceof HTMLElement && activo !== this.doc.body)
      this.focoPrevio = activo;
    if (this.hayMaximizado()) this.restaurar();
    if (this[panel]()) {
      this.enfocar(panel);
      return;
    }
    this[panel].set(true);
    afterNextRender(() => this.enfocar(panel), { injector: this.injector });
  }

  /** El foco está en una herramienta (barra lateral, explorador o consola). */
  enHerramienta(elemento: Element | null): boolean {
    return (Object.keys(HERRAMIENTAS) as Herramienta[]).some(
      (panel) => !!elemento && !!this.zona(panel)?.contains(elemento),
    );
  }

  /** `Esc` desde una herramienta, como en IntelliJ: el foco vuelve al editor. */
  volverAlEditor(): void {
    this.focoPrevio = null;
    this.alEditor?.();
  }

  registrarEditor(enfocar: () => void): () => void {
    this.alEditor = enfocar;
    return () => {
      if (this.alEditor === enfocar) this.alEditor = null;
    };
  }

  /** La zona visible de la herramienta: las de un módulo oculto no cuentan. */
  private zona(panel: Herramienta): HTMLElement | undefined {
    return [...this.doc.querySelectorAll<HTMLElement>(HERRAMIENTAS[panel].zona)].find(
      (el) => !el.closest('[hidden]'),
    );
  }

  private enfocar(panel: Herramienta): void {
    const zona = this.zona(panel);
    if (!zona) return;
    for (const selector of HERRAMIENTAS[panel].foco) {
      const destino = zona.querySelector<HTMLElement>(selector);
      if (destino) {
        destino.focus();
        return;
      }
    }
  }

  /** Oculta todo menos el contenido principal. `pantalla` también oculta la barra de título. */
  maximizar(modo: Maximizado): void {
    this.panelMaximizado.set(null);
    if (!this.maximizado()) this.previos = this.paneles();
    this.aplicar({ barraLateral: false, explorador: false, consola: false, barraEstado: false });
    this.maximizado.set(modo);
    if (modo === 'pantalla') this.pedirPantallaCompleta();
  }

  /** Maximiza un panel desde su cabecera; `pantalla` además pide la pantalla completa. */
  maximizarPanel(panel: string, modo: Maximizado): void {
    if (this.maximizado()) this.restaurar();
    const antes = this.panelMaximizado();
    this.panelMaximizado.set({ panel, modo });
    if (modo === 'pantalla') this.pedirPantallaCompleta();
    else if (antes?.modo === 'pantalla') this.salirDePantallaCompleta();
  }

  /** Modo en que está maximizado `panel`, o `null`. */
  modoPanel(panel: string): Maximizado | null {
    const actual = this.panelMaximizado();
    return actual?.panel === panel ? actual.modo : null;
  }

  /** Hay algo que `Esc` puede restaurar. */
  hayMaximizado(): boolean {
    return !!this.maximizado() || !!this.panelMaximizado();
  }

  /** Devuelve los paneles a como estaban antes de maximizar. */
  restaurar(): void {
    if (this.panelMaximizado()) {
      const modo = this.panelMaximizado()?.modo;
      this.panelMaximizado.set(null);
      if (modo === 'pantalla') this.salirDePantallaCompleta();
    }
    if (!this.maximizado()) return;
    this.maximizado.set(null);
    this.aplicar(this.previos ?? INICIAL);
    this.previos = null;
    this.salirDePantallaCompleta();
  }

  /** Toda la app en pantalla completa, sin tocar los paneles. */
  alternarPantallaCompleta(): void {
    if (this.doc.fullscreenElement) this.salirDePantallaCompleta();
    else this.pedirPantallaCompleta();
  }

  /** Vuelve a la disposición inicial. */
  restablecer(): void {
    this.maximizado.set(null);
    this.panelMaximizado.set(null);
    this.previos = null;
    this.aplicar(INICIAL);
    this.salirDePantallaCompleta();
  }

  private paneles(): Paneles {
    return {
      barraLateral: this.barraLateral(),
      explorador: this.explorador(),
      consola: this.consola(),
      barraEstado: this.barraEstado(),
    };
  }

  private aplicar(p: Paneles): void {
    this.barraLateral.set(p.barraLateral);
    this.explorador.set(p.explorador);
    this.consola.set(p.consola);
    this.barraEstado.set(p.barraEstado);
  }

  private pedirPantallaCompleta(): void {
    // El navegador puede negarla; el diseño sigue funcionando sin ella.
    void this.doc.documentElement.requestFullscreen?.().catch(() => undefined);
  }

  private salirDePantallaCompleta(): void {
    if (this.doc.fullscreenElement) void this.doc.exitFullscreen?.().catch(() => undefined);
  }
}
