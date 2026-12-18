/**
 * «Copiar» de un bloque de código de Markdown (`bloqueDeCodigo`). Vive aparte
 * para que el visor y la Wiki no carguen el resaltador solo por copiar.
 */
export async function copiarBloque(boton: HTMLButtonElement): Promise<void> {
  const codigo = boton.closest('.bloque-codigo')?.querySelector('code')?.textContent ?? '';
  await navigator.clipboard.writeText(codigo);
  boton.textContent = 'Copiado';
  setTimeout(() => (boton.textContent = 'Copiar'), 1500);
}
