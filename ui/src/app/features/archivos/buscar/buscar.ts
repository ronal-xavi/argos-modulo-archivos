import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { motorEditor } from '../editor/cargar-editor';
import { Icono } from '../../../shared/ui/icono/icono';

@Component({
  selector: 'ar-buscar-texto',
  imports: [Icono],
  templateUrl: './buscar.html',
  styleUrl: './buscar.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuscarTexto {
  private readonly motor = motorEditor().busqueda;
  readonly vista = input<EditorView>();
  readonly estado = input.required<EditorState>();
  readonly reemplazar = input.required<boolean>();
  readonly terminoInicial = input('');
  readonly solicitud = input.required<number>();
  readonly alternar = output<void>();
  readonly cerrar = output<void>();
  private readonly campo = viewChild<ElementRef<HTMLInputElement>>('campo');

  protected readonly texto = signal('');
  protected readonly sustituto = signal('');
  protected readonly mayusculas = signal(false);
  protected readonly palabra = signal(false);
  protected readonly regex = signal(false);

  private readonly consultaBusqueda = computed(
    () =>
      new this.motor.SearchQuery({
        search: this.texto(),
        caseSensitive: this.mayusculas(),
        wholeWord: this.palabra(),
        regexp: this.regex(),
      }),
  );

  protected readonly consulta = computed(
    () =>
      new this.motor.SearchQuery({
        ...this.consultaBusqueda(),
        replace: this.sustituto(),
      }),
  );

  private readonly documento = computed(() => this.estado().doc);
  private readonly seleccion = computed(() => this.estado().selection.main);

  // Contar una vez por documento y consulta, incluso al navegar entre coincidencias.
  private readonly coincidencias = computed(() => {
    const consulta = this.consultaBusqueda();
    const doc = this.documento();
    if (!consulta.valid) return [];
    const estado = untracked(this.estado);
    const rangos: number[] = [];
    const cursor = consulta.getCursor(estado.doc === doc ? estado : doc);
    for (let siguiente = cursor.next(); !siguiente.done; siguiente = cursor.next()) {
      rangos.push(siguiente.value.from, siguiente.value.to);
    }
    return rangos;
  });

  protected readonly cuenta = computed(() => {
    const rangos = this.coincidencias();
    const { from, to } = this.seleccion();
    let inicio = 0;
    let fin = rangos.length / 2;
    while (inicio < fin) {
      const medio = Math.floor((inicio + fin) / 2);
      if (rangos[medio * 2] < from) inicio = medio + 1;
      else fin = medio;
    }
    const actual = rangos[inicio * 2] === from && rangos[inicio * 2 + 1] === to ? inicio + 1 : 0;
    return { actual, total: rangos.length / 2 };
  });

  constructor() {
    effect(() => {
      const inicial = this.terminoInicial();
      untracked(() => {
        if (!this.texto() && inicial) this.texto.set(inicial);
      });
    });
    effect(() => {
      this.solicitud();
      const campo = this.campo()?.nativeElement;
      campo?.focus();
      campo?.select();
    });
    effect(() => {
      const vista = this.vista();
      const consulta = this.consulta();
      untracked(() => {
        if (!vista) return;
        const anterior = this.motor.getSearchQuery(vista.state);
        const cambioBusqueda =
          anterior.search !== consulta.search ||
          anterior.caseSensitive !== consulta.caseSensitive ||
          anterior.wholeWord !== consulta.wholeWord ||
          anterior.regexp !== consulta.regexp;
        if (!this.motor.searchPanelOpen(vista.state)) this.motor.openSearchPanel(vista);
        vista.dispatch({ effects: this.motor.setSearchQuery.of(consulta) });
        if (consulta.valid && cambioBusqueda) this.motor.findNext(vista);
      });
    });
  }

  navegar(anterior: boolean): void {
    const vista = this.vista();
    if (vista && this.consulta().valid)
      (anterior ? this.motor.findPrevious : this.motor.findNext)(vista);
  }

  protected sustituir(todas: boolean): void {
    const vista = this.vista();
    if (!vista || !this.cuenta().total) return;
    if (!todas && !this.cuenta().actual) this.motor.findNext(vista);
    (todas ? this.motor.replaceAll : this.motor.replaceNext)(vista);
  }

  cerrarPanel(): void {
    const vista = this.vista();
    if (vista) {
      this.motor.closeSearchPanel(vista);
      vista.focus();
    }
    this.cerrar.emit();
  }

  protected teclado(ev: KeyboardEvent): void {
    if (ev.key !== 'Enter' || ev.isComposing) return;
    ev.preventDefault();
    this.navegar(ev.shiftKey);
  }
}
