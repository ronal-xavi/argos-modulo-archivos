import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DOCUMENT,
  inject,
  input,
  signal,
} from '@angular/core';
import { Icono } from '../../../shared/ui/icono/icono';
import { esContenedor, HijoJson, hijosJson, ResultadoJson, rutaJson } from './documento-json';

interface FilaJson {
  id: number;
  nivel: number;
  ruta: string;
  etiqueta: string;
  valor: string;
  tipo: string;
  expandida: boolean | null;
}

const LOTE = 300;

@Component({
  selector: 'ar-arbol-json',
  imports: [Icono],
  templateUrl: './arbol-json.html',
  styleUrl: './arbol-json.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ArbolJson {
  private readonly dom = inject(DOCUMENT);
  readonly documento = input.required<Extract<ResultadoJson, { valido: true }>>();
  readonly texto = input.required<string>();
  private readonly alternadas = signal(new Map<number, boolean>());
  private readonly limite = signal(LOTE);
  protected readonly aviso = signal('');

  protected readonly visible = computed(() => {
    const raiz = this.documento().raiz;
    const texto = this.texto();
    const alternadas = this.alternadas();
    const limite = this.limite();
    const filas: FilaJson[] = [];
    let quedan = false;
    const recorrer = (hijo: HijoJson, ruta: string, nivel: number) => {
      if (filas.length === limite) {
        quedan = true;
        return;
      }
      const { nodo, etiqueta } = hijo;
      const id = nodo.from;
      const contenedor = esContenedor(nodo);
      const expandida = contenedor ? (alternadas.get(id) ?? nivel < 3) : null;
      const objeto = nodo.name === 'Object';
      const hijos = contenedor ? hijosJson(nodo, texto) : undefined;
      let valor = contenedor ? (objeto ? '{}' : '[]') : texto.slice(nodo.from, nodo.to);
      if (hijos) {
        let total = 0;
        for (let h = hijos.next(); !h.done; h = hijos.next()) total++;
        valor = objeto ? '{' + total + '}' : '[' + total + ']';
      }
      filas.push({ id, nivel, ruta, etiqueta, valor, tipo: nodo.name, expandida });
      if (expandida) {
        for (const h of hijosJson(nodo, texto)) {
          recorrer(h, rutaJson(ruta, h.clave), nivel + 1);
          if (quedan) break;
        }
      }
    };
    recorrer({ nodo: raiz, etiqueta: '', clave: '' }, '$', 0);
    return { filas, quedan };
  });

  protected alternar(fila: FilaJson): void {
    this.alternadas.update((estado) => new Map(estado).set(fila.id, !fila.expandida));
  }

  protected mostrarMas(): void {
    this.limite.update((limite) => limite + LOTE);
  }

  protected async copiar(fila: FilaJson): Promise<void> {
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(fila.ruta);
      else if (!this.copiarSeleccion(fila.ruta)) throw new Error();
      this.aviso.set('Ruta copiada · ' + fila.ruta);
    } catch {
      if (navigator.clipboard && this.copiarSeleccion(fila.ruta)) {
        this.aviso.set('Ruta copiada · ' + fila.ruta);
      } else {
        this.aviso.set('No se pudo copiar · ' + fila.ruta);
      }
    }
  }

  // Algunos WebViews no exponen Clipboard API en el origen propio de la aplicación.
  private copiarSeleccion(texto: string): boolean {
    const foco = this.dom.activeElement;
    const campo = this.dom.createElement('textarea');
    campo.value = texto;
    campo.readOnly = true;
    campo.style.position = 'fixed';
    campo.style.opacity = '0';
    this.dom.body.append(campo);
    campo.select();
    try {
      return this.dom.execCommand('copy');
    } catch {
      return false;
    } finally {
      campo.remove();
      if (foco instanceof HTMLElement) foco.focus();
    }
  }
}
