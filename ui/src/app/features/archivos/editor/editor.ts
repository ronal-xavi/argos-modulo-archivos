import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  effect,
  inject,
  input,
  OnDestroy,
  signal,
  untracked,
} from '@angular/core';
import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { motorEditor } from './cargar-editor';

@Component({
  selector: 'ar-editor',
  host: { class: 'codigo' },
  template: '',
  styles: ':host { display: block; min-width: 0; min-height: 0; height: 100%; }',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Editor implements OnDestroy {
  readonly estado = input.required<EditorState>();
  readonly alActualizar = input<(vista: EditorView, anterior: EditorState) => void>();
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly _vista = signal<EditorView | undefined>(undefined);
  readonly vista = this._vista.asReadonly();

  constructor() {
    effect(() => {
      const state = this.estado();
      untracked(() => {
        const vista = this.vista();
        if (!vista) {
          const { EditorView } = motorEditor();
          this._vista.set(
            new EditorView({
              state,
              parent: this.elemento.nativeElement,
              dispatchTransactions: (transacciones, vista) => {
                const anterior = vista.state;
                vista.update(transacciones);
                if (vista.state !== anterior) this.alActualizar()?.(vista, anterior);
              },
            }),
          );
        } else if (vista.state !== state) {
          vista.setState(state);
        }
      });
    });
  }

  ngOnDestroy(): void {
    this.vista()?.destroy();
  }
}
