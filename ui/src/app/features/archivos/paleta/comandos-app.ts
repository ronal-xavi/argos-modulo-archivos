import { Injectable, computed, inject } from '@angular/core';
import { Comando } from '../../../core/comandos/comando';
import { RegistroComandos } from '../../../core/comandos/registro-comandos';
import { PreferenciasService } from '../../../core/preferencias/preferencias.service';
import { WorkspacesService } from '../../../core/workspaces/workspaces.service';
import { AvisosService } from '../../../shell/avisos.service';
import { DisenoService } from '../../../shell/diseno.service';
import { ArchivosStore } from '../archivos.store';
import { ATAJO_CERRAR } from '../pestanas/pestanas';
import { OperarJson } from '../visores/operar-json';
import { COMANDOS_TEXTO, COMANDOS_TEXTO_EXTRA } from './comandos-texto';
import { PaletaService } from './paleta.service';

/** Envía un atajo al documento para que lo atienda quien lo implementa (el visor). */
function pulsar(codigo: string, extra: KeyboardEventInit = {}): void {
  document.dispatchEvent(
    new KeyboardEvent('keydown', { code: codigo, metaKey: true, bubbles: true, ...extra }),
  );
}

/**
 * Comandos que Argos registra en la paleta: archivo, texto, JSON, pestaña,
 * búsqueda, diseño, tema y configuración. Se crea una vez, al montar la paleta.
 */
@Injectable({ providedIn: 'root' })
export class ComandosApp {
  private readonly registro = inject(RegistroComandos);
  private readonly store = inject(ArchivosStore);
  private readonly workspaces = inject(WorkspacesService);
  private readonly diseno = inject(DisenoService);
  private readonly prefs = inject(PreferenciasService);
  private readonly paleta = inject(PaletaService);
  private readonly avisos = inject(AvisosService);
  private readonly operarJson = inject(OperarJson);

  /** Hay un archivo de texto abierto y leído. */
  private readonly hayTexto = computed(
    () => !!this.store.activa() && this.store.contenidoActivo()?.estado === 'listo',
  );
  private readonly hayPestana = computed(() => !!this.store.activa());
  private readonly esJson = computed(
    () => this.hayTexto() && !!this.store.activa()?.toLowerCase().endsWith('.json'),
  );
  private readonly hayCambios = computed(() => {
    const ruta = this.store.activa();
    return !!ruta && this.store.sucias().has(ruta);
  });

  constructor() {
    this.registro.registrar([
      ...this.archivo(),
      ...this.pestana(),
      ...this.buscar(),
      ...this.texto(),
      ...this.json(),
      ...this.vista(),
    ]);
  }

  /** Aplica `accion` al archivo activo. */
  private conActiva(accion: (ruta: string) => void): () => void {
    return () => {
      const ruta = this.store.activa();
      if (ruta) accion(ruta);
    };
  }

  private archivo(): Comando[] {
    return [
      {
        id: 'archivo.guardar',
        nombre: 'Archivo: Guardar',
        atajo: '⌘S',
        cuando: this.hayCambios,
        ejecutar: this.conActiva((ruta) => void this.store.guardar(ruta)),
      },
      {
        id: 'archivo.descartar',
        nombre: 'Archivo: Descartar cambios',
        cuando: this.hayCambios,
        ejecutar: this.conActiva((ruta) => this.store.descartar(ruta)),
      },
      {
        id: 'archivo.copiar-ruta',
        nombre: 'Archivo: Copiar ruta',
        cuando: this.hayPestana,
        ejecutar: this.conActiva((ruta) => {
          const raiz = this.workspaces.actual()?.raiz;
          const completa = raiz ? `${raiz}/${ruta}` : ruta;
          void (
            navigator.clipboard?.writeText(completa) ??
            Promise.reject(new Error('Sin portapapeles'))
          )
            .then(() => this.avisos.avisar('Ruta copiada', 'ok'))
            .catch(() => this.avisos.avisar(`No se pudo copiar: ${completa}`, 'bad'));
        }),
      },
    ];
  }

  private pestana(): Comando[] {
    return [
      {
        id: 'pestana.cerrar',
        nombre: 'Pestaña: Cerrar',
        atajo: ATAJO_CERRAR,
        cuando: this.hayPestana,
        ejecutar: this.conActiva((ruta) => this.store.cerrar(ruta)),
      },
      {
        id: 'pestana.cerrar-otras',
        nombre: 'Pestaña: Cerrar las demás',
        atajo: '⌥⌘W',
        cuando: computed(() => this.store.pestanas().length > 1),
        ejecutar: this.conActiva((ruta) => this.store.cerrarOtras(ruta)),
      },
      {
        id: 'pestana.cerrar-todas',
        nombre: 'Pestaña: Cerrar todas',
        cuando: this.hayPestana,
        ejecutar: () => this.store.cerrarTodas(),
      },
      {
        id: 'pestana.fijar',
        nombre: 'Pestaña: Fijar o desfijar',
        cuando: this.hayPestana,
        ejecutar: this.conActiva((ruta) => this.store.alternarFijada(ruta)),
      },
      // Los atiende `EditorGrupos`: la paleta solo pulsa el atajo.
      {
        id: 'pestana.reabrir',
        nombre: 'Pestaña: Reabrir la última cerrada',
        atajo: '⌘⇧T',
        ejecutar: () => pulsar('KeyT', { shiftKey: true }),
      },
      {
        id: 'pestana.siguiente',
        nombre: 'Pestaña: Siguiente',
        atajo: '⌃Tab',
        cuando: this.hayPestana,
        ejecutar: () => pulsar('Tab', { metaKey: false, ctrlKey: true }),
      },
      {
        id: 'pestana.anterior',
        nombre: 'Pestaña: Anterior',
        atajo: '⌃⇧Tab',
        cuando: this.hayPestana,
        ejecutar: () => pulsar('Tab', { metaKey: false, ctrlKey: true, shiftKey: true }),
      },
      {
        id: 'pestana.mover-izquierda',
        nombre: 'Pestaña: Mover a la izquierda',
        atajo: '⌥⇧⌘←',
        cuando: this.hayPestana,
        ejecutar: () => pulsar('ArrowLeft', { altKey: true, shiftKey: true }),
      },
      {
        id: 'pestana.mover-derecha',
        nombre: 'Pestaña: Mover a la derecha',
        atajo: '⌥⇧⌘→',
        cuando: this.hayPestana,
        ejecutar: () => pulsar('ArrowRight', { altKey: true, shiftKey: true }),
      },
      {
        id: 'editor.mover-derecha',
        nombre: 'Editor: Mover la pestaña al grupo de la derecha',
        atajo: '⌃⌥⌘→',
        cuando: this.hayPestana,
        ejecutar: () => pulsar('ArrowRight', { ctrlKey: true, altKey: true }),
      },
      {
        id: 'editor.mover-abajo',
        nombre: 'Editor: Mover la pestaña al grupo de abajo',
        atajo: '⌃⌥⌘↓',
        cuando: this.hayPestana,
        ejecutar: () => pulsar('ArrowDown', { ctrlKey: true, altKey: true }),
      },
      {
        id: 'editor.mover-izquierda',
        nombre: 'Editor: Mover la pestaña al grupo de la izquierda',
        atajo: '⌃⌥⌘←',
        cuando: this.hayPestana,
        ejecutar: () => pulsar('ArrowLeft', { ctrlKey: true, altKey: true }),
      },
      {
        id: 'editor.mover-arriba',
        nombre: 'Editor: Mover la pestaña al grupo de arriba',
        atajo: '⌃⌥⌘↑',
        cuando: this.hayPestana,
        ejecutar: () => pulsar('ArrowUp', { ctrlKey: true, altKey: true }),
      },
      {
        id: 'grupo.siguiente',
        nombre: 'Grupo: Ir al siguiente',
        atajo: '⌥Tab',
        cuando: computed(() => this.store.grupos.enOrden().length > 1),
        ejecutar: () => pulsar('Tab', { metaKey: false, altKey: true }),
      },
      {
        id: 'grupo.anterior',
        nombre: 'Grupo: Ir al anterior',
        atajo: '⌥⇧Tab',
        cuando: computed(() => this.store.grupos.enOrden().length > 1),
        ejecutar: () => pulsar('Tab', { metaKey: false, altKey: true, shiftKey: true }),
      },
      {
        id: 'archivo.recientes',
        nombre: 'Archivo: Recientes',
        atajo: '⌘E',
        ejecutar: () => pulsar('KeyE'),
      },
    ];
  }

  private buscar(): Comando[] {
    return [
      {
        id: 'buscar.en-archivo',
        nombre: 'Buscar en el archivo',
        atajo: '⌘F',
        cuando: this.hayTexto,
        ejecutar: () => pulsar('KeyF'),
      },
      {
        id: 'buscar.reemplazar',
        nombre: 'Reemplazar en el archivo',
        atajo: '⌘⌥F',
        cuando: this.hayTexto,
        ejecutar: () => pulsar('KeyF', { altKey: true }),
      },
      {
        id: 'buscar.ir-a-linea',
        nombre: 'Ir a la línea…',
        atajo: '⌃G',
        cuando: this.hayTexto,
        ejecutar: () => this.paleta.abrir(':'),
      },
    ];
  }

  private texto(): Comando[] {
    return [...COMANDOS_TEXTO, ...COMANDOS_TEXTO_EXTRA].map((c) => ({
      id: `texto.${c.id}`,
      nombre: `Texto: ${c.nombre}`,
      cuando: this.hayTexto,
      ejecutar: this.conActiva((ruta) => {
        if (c.id !== 'salto') {
          this.store.transformar(ruta, c.ejecutar);
          return;
        }
        // Como la maqueta: avisa si ya terminaba con un solo salto de línea.
        const texto = this.textoDe(ruta);
        if (texto === null) return;
        if (/[^\n]\n$/.test(texto) || texto === '\n') {
          this.avisos.avisar('Ya termina con un salto de línea', 'info');
          return;
        }
        this.store.transformar(ruta, c.ejecutar);
        this.avisos.avisar('Listo: termina con un salto de línea', 'ok');
      }),
    }));
  }

  /** Texto actual del archivo, con los cambios sin guardar; `null` si no está leído. */
  private textoDe(ruta: string): string | null {
    const estado = this.store.estadoDe(ruta);
    return estado?.estado === 'listo' ? estado.editor.doc.toString() : null;
  }

  /** Usan el mismo camino que los botones de la cabecera (`OperarJson`). */
  private json(): Comando[] {
    const operaciones = [
      { id: 'formatear', nombre: 'Formatear', atajo: '⇧⌥F' },
      { id: 'minificar', nombre: 'Minificar' },
      { id: 'ordenar', nombre: 'Ordenar claves alfabéticamente' },
    ] as const;
    return operaciones.map((o) => ({
      id: `json.${o.id}`,
      nombre: `JSON: ${o.nombre}`,
      atajo: 'atajo' in o ? o.atajo : undefined,
      cuando: this.esJson,
      ejecutar: this.conActiva((ruta) => this.operarJson.ejecutar(ruta, o.id)),
    }));
  }

  /** Los comandos de vista, diseño, tema y configuración los registra Core en su paleta. */
  private vista(): Comando[] {
    const d = this.diseno;
    return [
      {
        id: 'diseno.explorador',
        nombre: 'Diseño: Mostrar u ocultar el explorador',
        atajo: '⌥⌘B',
        ejecutar: () => d.alternar('explorador'),
      },
      {
        id: 'diseno.ir-explorador',
        nombre: 'Diseño: Ir al explorador',
        atajo: '⌥2',
        ejecutar: () => d.herramienta('explorador'),
      },
    ];
  }
}
