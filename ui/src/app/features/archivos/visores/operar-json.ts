import { inject, Injectable } from '@angular/core';
import { PreferenciasService } from '../../../core/preferencias/preferencias.service';
import { AvisosService } from '../../../shell/avisos.service';
import { ArchivosStore } from '../archivos.store';
import { analizarJson, editarJson, OperacionJson } from '../json/documento-json';

const HECHO: Record<OperacionJson, string> = {
  formatear: 'JSON formateado',
  minificar: 'JSON minificado',
  ordenar: 'Claves ordenadas',
};
const VERBO: Record<OperacionJson, string> = {
  formatear: 'formatear',
  minificar: 'minificar',
  ordenar: 'ordenar las claves',
};
const YA_HECHO: Record<OperacionJson, string> = {
  formatear: 'Ya está formateado',
  minificar: 'Ya está minificado',
  ordenar: 'Las claves ya están ordenadas',
};

/**
 * Formatear, Minificar y Ordenar claves, como `jsonOp` de la maqueta. Es el
 * mismo camino para el botón de la cabecera, `⇧⌥F` y la paleta: con el JSON
 * inválido avisa y lleva el cursor al error; si no hay nada que cambiar, avisa
 * sin tocar el documento.
 */
@Injectable({ providedIn: 'root' })
export class OperarJson {
  private readonly store = inject(ArchivosStore);
  private readonly avisos = inject(AvisosService);
  private readonly prefs = inject(PreferenciasService);

  ejecutar(ruta: string, operacion: OperacionJson): void {
    const estado = this.store.estadoDe(ruta);
    if (estado?.estado !== 'listo') return;
    const texto = estado.editor.doc.toString();
    const json = analizarJson(texto);
    if (!json.valido) {
      this.avisos.avisar(
        `No se puede ${VERBO[operacion]}: ${json.mensaje} (línea ${json.linea})`,
        'bad',
      );
      this.store.saltar(ruta, json.posicion);
      return;
    }
    // Se reutiliza el análisis: un JSON de varios MB no se recorre dos veces.
    const nuevo = editarJson(texto, operacion, this.prefs.valores().sangria, json);
    if (nuevo === texto) {
      this.avisos.avisar(YA_HECHO[operacion], 'info');
      return;
    }
    this.store.transformar(ruta, () => nuevo);
    this.avisos.avisar(HECHO[operacion], 'ok');
  }
}
