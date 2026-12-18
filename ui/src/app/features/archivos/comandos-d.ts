import { computed, DestroyRef, inject, Injectable } from '@angular/core';
import { Comando } from '../../core/comandos/comando';
import { RegistroComandos } from '../../core/comandos/registro-comandos';
import { PreferenciasService } from '../../core/preferencias/preferencias.service';
import { VentanasService } from '../../core/ventanas/ventanas.service';
import { AvisosService } from '../../shell/avisos.service';
import { ArchivosStore, ETIQUETAS_MODO, MODOS, tipoConModos, TipoConModos } from './archivos.store';
import { CompararService } from './comparar/comparar.service';
import { analizarJson } from './json/documento-json';

@Injectable({ providedIn: 'root' })
export class ComandosD {
  private readonly archivos = inject(ArchivosStore);
  private readonly comparar = inject(CompararService);
  private readonly ventanas = inject(VentanasService);
  private readonly prefs = inject(PreferenciasService);
  private readonly avisos = inject(AvisosService);
  private readonly ruta = computed(() =>
    this.ventanas.archivosActivos() ? this.archivos.activa() : null,
  );
  private readonly comparacionVisible = computed(() => {
    const comparacion = this.comparar.actual();
    return !!comparacion && comparacion.ruta === this.ruta();
  });

  constructor() {
    const comparar = this.comparar;
    const archivos = this.archivos;
    const ventanas = this.ventanas;
    const editorDisponible = () => ventanas.archivosActivos() && !!archivos.workspaceId();
    const puedeComparar = () => {
      const ruta = this.ruta();
      return !!ruta && !comparar.motivo(ruta) && archivos.estadoDe(ruta)?.estado === 'listo';
    };
    const recorrer = () => this.comparacionVisible() && comparar.hayCambios();
    const enComparacion = (modo?: 'lado' | 'linea') => () =>
      this.comparacionVisible() && (!modo || comparar.opciones().modo !== modo);
    const prefs = this.prefs;
    const quitar = inject(RegistroComandos).registrar([
      {
        id: 'json.validar',
        nombre: 'JSON: Validar',
        cuando: () => this.textoListo() && /\.json$/i.test(this.ruta() ?? ''),
        ejecutar: this.conRuta((ruta) => this.validarJson(ruta)),
      },
      {
        id: 'comparar.workspace',
        nombre: 'Archivo: Comparar con…',
        cuando: () => puedeComparar() && !this.comparacionVisible(),
        ejecutar: this.conRuta((ruta) => comparar.paletaDeArchivos(ruta)),
      },
      {
        id: 'comparar.guardada',
        nombre: 'Archivo: Comparar con la versión guardada',
        cuando: () =>
          puedeComparar() && !this.comparacionVisible() && archivos.sucias().has(this.ruta() ?? ''),
        ejecutar: this.conRuta((ruta) => void comparar.guardada(ruta)),
      },
      {
        id: 'comparar.pc',
        nombre: 'Archivo: Comparar con un archivo de tu PC…',
        cuando: () => ventanas.disponible && puedeComparar() && !this.comparacionVisible(),
        ejecutar: this.conRuta((ruta) => void comparar.externo(ruta)),
      },
      {
        id: 'comparar.siguiente',
        nombre: 'Comparar: Cambio siguiente',
        atajo: 'F7',
        cuando: recorrer,
        ejecutar: () => comparar.navegar(1),
      },
      {
        id: 'comparar.anterior',
        nombre: 'Comparar: Cambio anterior',
        atajo: '⇧F7',
        cuando: recorrer,
        ejecutar: () => comparar.navegar(-1),
      },
      {
        id: 'comparar.intercambiar',
        nombre: 'Comparar: Intercambiar lados',
        cuando: this.comparacionVisible,
        ejecutar: () => comparar.intercambiar(),
      },
      {
        id: 'comparar.en-linea',
        nombre: 'Comparar: Ver en línea',
        cuando: enComparacion('linea'),
        ejecutar: () => comparar.cambiarModo('linea'),
      },
      {
        id: 'comparar.lado-a-lado',
        nombre: 'Comparar: Ver lado a lado',
        cuando: enComparacion('lado'),
        ejecutar: () => comparar.cambiarModo('lado'),
      },
      {
        id: 'comparar.ignorar-espacios',
        nombre: 'Comparar: Ignorar los espacios',
        cuando: () => this.comparacionVisible() && !comparar.opciones().espacios,
        ejecutar: () => comparar.alternarEspacios(),
      },
      {
        id: 'comparar.considerar-espacios',
        nombre: 'Comparar: Tener en cuenta los espacios',
        cuando: () => this.comparacionVisible() && comparar.opciones().espacios,
        ejecutar: () => comparar.alternarEspacios(),
      },
      {
        id: 'comparar.cerrar',
        nombre: 'Comparar: Cerrar',
        atajo: 'Esc',
        cuando: this.comparacionVisible,
        ejecutar: () => comparar.cerrar(),
      },
      ...this.modos(),
      {
        id: 'ver.ajuste-activar',
        nombre: 'Ver: Activar ajuste de línea',
        atajo: '⌥Z',
        cuando: () => !prefs.valores().ajusteLinea,
        ejecutar: () => prefs.cambiar('ajusteLinea', true),
      },
      {
        id: 'ver.ajuste-desactivar',
        nombre: 'Ver: Desactivar ajuste de línea',
        atajo: '⌥Z',
        cuando: () => prefs.valores().ajusteLinea,
        ejecutar: () => prefs.cambiar('ajusteLinea', false),
      },
      {
        id: 'ver.numeros-mostrar',
        nombre: 'Ver: Mostrar números de línea',
        cuando: () => !prefs.valores().numerosLinea,
        ejecutar: () => prefs.cambiar('numerosLinea', true),
      },
      {
        id: 'ver.numeros-ocultar',
        nombre: 'Ver: Ocultar números de línea',
        cuando: () => prefs.valores().numerosLinea,
        ejecutar: () => prefs.cambiar('numerosLinea', false),
      },
      {
        id: 'editor.dividir-derecha',
        nombre: 'Editor: Dividir a la derecha',
        cuando: editorDisponible,
        ejecutar: () => archivos.dividirGrupo('derecha', this.ruta() ?? undefined),
      },
      {
        id: 'editor.dividir-abajo',
        nombre: 'Editor: Dividir abajo',
        cuando: editorDisponible,
        ejecutar: () => archivos.dividirGrupo('abajo', this.ruta() ?? undefined),
      },
      {
        id: 'editor.unir',
        nombre: 'Editor: Unir todos los grupos',
        cuando: () => editorDisponible() && 'direccion' in archivos.grupos.vista().disposicion,
        ejecutar: () => archivos.unirGrupos(),
      },
    ]);
    inject(DestroyRef).onDestroy(quitar);
  }

  /** El archivo activo es texto ya leído y no está en una comparación ni tapado por una carpeta. */
  private textoListo(): boolean {
    const ruta = this.ruta();
    return (
      !!ruta &&
      this.archivos.estadoDe(ruta)?.estado === 'listo' &&
      !this.comparacionVisible() &&
      this.archivos.carpetaVista() === null
    );
  }

  /** «Ver: Modo …» con las etiquetas de cada tipo, solo los que no están activos. */
  private modos(): Comando[] {
    return (Object.keys(ETIQUETAS_MODO) as TipoConModos[]).flatMap((tipo) =>
      ETIQUETAS_MODO[tipo].map((etiqueta, i) => ({
        id: `ver.modo.${tipo}.${MODOS[i]}`,
        nombre: `Ver: Modo ${etiqueta}`,
        cuando: () => {
          const ruta = this.ruta();
          if (!ruta || !this.textoListo() || tipoConModos(ruta) !== tipo) return false;
          const estado = this.archivos.estadoDe(ruta);
          const tamano = estado?.estado === 'listo' ? estado.contenido.tamano : 0;
          return this.archivos.modoDe(tipo, tamano) !== MODOS[i];
        },
        ejecutar: () => this.archivos.elegirModo(tipo, MODOS[i]),
      })),
    );
  }

  private validarJson(ruta: string): void {
    const estado = this.archivos.estadoDe(ruta);
    if (estado?.estado !== 'listo') return;
    const resultado = analizarJson(estado.editor.doc.toString());
    if (resultado.valido) {
      this.avisos.avisar('JSON válido', 'ok');
      return;
    }
    this.avisos.avisar(`${resultado.mensaje} (línea ${resultado.linea})`, 'bad');
    this.archivos.saltar(ruta, resultado.posicion);
  }

  private conRuta(accion: (ruta: string) => void): () => void {
    return () => {
      const ruta = this.ruta();
      if (ruta) accion(ruta);
    };
  }
}
