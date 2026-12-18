/**
 * Atajos escritos como se muestran: `⌘⇧P`, `⌥⌘B`, `⌃G`, `F1`, `⌥⇧⌘←`, `⌃Tab`.
 * `⌘` acepta Cmd o Ctrl (como el resto de la app); `⌃` exige Ctrl sin Cmd.
 */
const MODIFICADORES = '⌘⌃⌥⇧';
const FLECHAS: Record<string, string> = {
  '←': 'ArrowLeft',
  '→': 'ArrowRight',
  '↑': 'ArrowUp',
  '↓': 'ArrowDown',
};

interface AtajoAnalizado {
  cmd: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  codigo: string;
}

function analizar(atajo: string): AtajoAnalizado {
  const tecla = [...atajo].filter((c) => !MODIFICADORES.includes(c)).join('');
  const codigo = /^[A-Za-z]$/.test(tecla)
    ? 'Key' + tecla.toUpperCase()
    : /^[0-9]$/.test(tecla)
      ? 'Digit' + tecla
      : tecla === ','
        ? 'Comma'
        : (FLECHAS[tecla] ?? tecla);
  return {
    cmd: atajo.includes('⌘'),
    ctrl: atajo.includes('⌃'),
    alt: atajo.includes('⌥'),
    shift: atajo.includes('⇧'),
    codigo,
  };
}

/** Indica si el evento corresponde al atajo, sin modificadores de más. */
export function coincideAtajo(ev: KeyboardEvent, atajo: string): boolean {
  const a = analizar(atajo);
  if (ev.code !== a.codigo || ev.altKey !== a.alt || ev.shiftKey !== a.shift) return false;
  if (a.cmd && a.ctrl) return ev.metaKey && ev.ctrlKey;
  if (a.cmd) return ev.metaKey || ev.ctrlKey;
  if (a.ctrl) return ev.ctrlKey && !ev.metaKey;
  return !ev.metaKey && !ev.ctrlKey;
}
