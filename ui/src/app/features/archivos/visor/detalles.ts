import { esEntorno } from '../iconos-archivo';
import { tamano } from '../../../core/ipc/ipc.service';
import type { MarcaGit } from '../arbol/marcas-git.service';
import { esCertificadoLocal, tipoVista } from '../archivos.store';
import { lenguajeDe } from './resaltado';

/** Lo que se sabe de un archivo o carpeta para la pestaña Detalles. */
export interface DatosDetalles {
  /** Raíz del workspace en el disco. */
  raiz: string;
  /** Ruta relativa al workspace; `''` es la raíz. */
  ruta: string;
  carpeta: boolean;
  protegido: boolean;
  /** Bytes. */
  tamano?: number;
  /** Milisegundos desde 1970. */
  modificado?: number | null;
  /** Solo texto ya leído. */
  lineas?: number;
  codificacion?: string;
  finDeLinea?: string;
  /** Solo imágenes, cuando ya se abrieron. */
  dimensiones?: { ancho: number; alto: number } | null;
  /** Solo PDF, cuando ya se abrió. */
  paginas?: number | null;
  /** Solo carpetas: entradas visibles. */
  entradas?: number;
  git: MarcaGit | null;
  /** Solo carpetas: contiene archivos con marca. */
  gitCarpeta?: boolean;
}

const FECHA = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' });

/** Llaves privadas, para el Tipo de Detalles. */
export function esLlave(nombre: string): boolean {
  return /\.(?:pem|key|p12|pfx)$|^id_(?:rsa|ed25519|ecdsa|dsa)$/i.test(nombre);
}

/**
 * Filas de Detalles en el orden de `paintBody` de la maqueta: Ruta, Tipo,
 * Tamaño y Modificado (o Contenido, en carpetas), Líneas y Codificación
 * (texto), Dimensiones (imagen), Git y Comando.
 */
export function filasDetalles(d: DatosDetalles): [string, string][] {
  const nombre = d.ruta.split('/').pop() ?? d.ruta;
  const tipoArchivo = d.carpeta ? null : tipoVista(d.ruta);
  const ext = nombre.toLowerCase().split('.').pop() ?? '';
  const llave = d.protegido && esLlave(nombre);
  const filas: [string, string][] = [['Ruta', d.ruta ? `${d.raiz}/${d.ruta}` : d.raiz]];

  let tipo: string;
  if (d.carpeta) tipo = 'Carpeta';
  else if (ext === 'pem') tipo = 'Certificado o llave (.pem)';
  else if (ext === 'crt') tipo = 'Certificado (.crt)';
  else if (d.protegido) tipo = llave ? 'Llave privada' : 'Credenciales';
  else if (esEntorno(nombre)) tipo = 'Variables de entorno (.env)';
  else if (tipoArchivo === 'imagen') tipo = `Imagen .${ext}`;
  else if (tipoArchivo === 'pdf')
    tipo = d.paginas ? `Documento PDF · ${d.paginas} páginas` : 'Documento PDF';
  else tipo = lenguajeDe(nombre).etiqueta;
  filas.push(['Tipo', tipo]);

  if (d.carpeta) {
    filas.push(['Contenido', d.entradas === undefined ? 'Cargando…' : `${d.entradas} entradas`]);
  } else {
    filas.push(['Tamaño', d.tamano === undefined ? 'Sin datos' : tamano(d.tamano)]);
    filas.push(['Modificado', d.modificado == null ? 'Sin fecha' : FECHA.format(d.modificado)]);
  }
  if (!d.carpeta && !d.protegido && tipoArchivo === 'texto' && d.lineas !== undefined) {
    filas.push(['Líneas', String(d.lineas)]);
    filas.push(['Codificación', `${d.codificacion ?? 'UTF-8'} · ${d.finDeLinea ?? 'LF'}`]);
  }
  if (tipoArchivo === 'imagen' && !d.protegido) {
    filas.push([
      'Dimensiones',
      d.dimensiones
        ? `${d.dimensiones.ancho} × ${d.dimensiones.alto} px`
        : 'se calculan al abrir la imagen',
    ]);
  }

  filas.push([
    'Git',
    d.git === 'M'
      ? 'Modificado, sin confirmar'
      : d.git === 'A'
        ? 'Nuevo, sin confirmar'
        : d.carpeta && d.gitCarpeta
          ? 'Contiene cambios sin confirmar'
          : 'Sin cambios',
  ]);
  filas.push([
    'Comando',
    d.carpeta
      ? 'listar_carpeta'
      : esCertificadoLocal(d.ruta)
        ? 'leer_certificado_local (a pedido)'
        : d.protegido
          ? 'ninguno: no se lee'
          : tipoArchivo === 'imagen'
            ? 'leer_imagen'
            : tipoArchivo === 'pdf'
              ? 'leer_pdf'
              : 'leer_archivo',
  ]);
  return filas;
}
