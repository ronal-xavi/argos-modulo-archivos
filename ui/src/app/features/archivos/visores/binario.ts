/** Archivo binario que entrega Rust: tipo MIME y bytes. */
export interface Binario {
  mime: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/**
 * Separa el búfer de `leer_imagen`: `[largo del MIME: u8][MIME][bytes]`.
 * Es el mismo formato que arma `application::visores::empaquetar` en Rust.
 */
export function desempaquetar(datos: ArrayBuffer | ArrayLike<number>): Binario {
  const todo = datos instanceof ArrayBuffer ? new Uint8Array(datos) : Uint8Array.from(datos);
  const largo = todo[0] ?? 0;
  if (!largo || todo.length < 1 + largo) throw new Error('Respuesta de imagen no válida');
  const mime = new TextDecoder().decode(todo.subarray(1, 1 + largo));
  return { mime, bytes: todo.slice(1 + largo) };
}
