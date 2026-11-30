import { supabase } from '../config/supabaseClient';

/**
 * foto, firma y comprobante van al mismo lugar.
 * los tres formularios los usan, asi que vive en un solo lado.
 */
const BUCKET = 'evidencias';
const URLS_FIRMADAS = new Map();
const MINIATURAS_FIRMADAS = new Map();
const VIDA_URL_FIRMADA_MS = 14 * 60 * 1000;

// la firma viene del canvas como dataURL y hay que volverla archivo
function dataUrlABlob(dataUrl) {
  const partes = dataUrl.split(',');
  const binario = atob(partes[1]);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i);
  return new Blob([bytes], { type: 'image/png' });
}

export const evidenciasRepository = {
  dataUrlABlob,

  /**
   * sube un archivo y devuelve la ruta, que es lo que se guarda
   * en la base. el nombre lleva un sello para que dos fotos del
   * mismo lote no se pisen entre si.
   */
  async subir(archivo, tipo, referencia) {
    if (!archivo) return null;

    const archivoSubida = typeof archivo === 'string' && archivo.startsWith('data:')
      ? this.dataUrlABlob(archivo)
      : archivo;
    const sello = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    // las fotos llegan en jpeg y las firmas en png, se respeta cada una
    const tipoArchivo = archivoSubida.type || 'image/png';
    const esPng = tipoArchivo === 'image/png';
    const ruta = `${referencia}/${tipo}-${sello}.${esPng ? 'png' : 'jpg'}`;

    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(ruta, archivoSubida, { contentType: tipoArchivo, upsert: false });

    if (error) throw error;
    return ruta;
  },

  /** sube varias de una vez, y falla entero si alguna no se puede */
  async subirVarias(archivos) {
    const entradas = Object.entries(archivos).filter(([, archivo]) => archivo);
    const subidas = await Promise.all(entradas.map(async ([clave, archivo]) => {
      const { tipo, referencia } = archivo;
      return [clave, await this.subir(archivo.archivo, tipo, referencia)];
    }));
    return Object.fromEntries(subidas);
  },

  /**
   * sube la lista de fotos de apoyo de las observaciones.
   * devuelve las rutas ya guardadas, en el mismo orden.
   */
  async subirFotosExtra(fotos, referencia) {
    const validas = (fotos || []).filter(Boolean);
    return Promise.all(validas.map((foto) => (
      typeof foto === 'string' ? foto : this.subir(foto, 'extra', referencia)
    )));
  },

  async subirFotosLote(fotos, referencia) {
    if (fotos.length > 7) throw new Error('Solo se permiten 7 fotos del lote');
    return Promise.all(fotos.map((foto, index) => (
      this.subir(foto, `foto-lote-${index + 1}`, referencia)
    )));
  },

  /** los archivos son privados: la base devuelve un enlace que expira */
  async url(ruta) {
    if (!ruta) return null;
    const cacheada = URLS_FIRMADAS.get(ruta);
    if (cacheada && cacheada.expiraEn > Date.now()) {
      if (cacheada.error) throw cacheada.error;
      return cacheada.url;
    }
    const { data, error } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(ruta, 900);
    if (error) {
      const detalle = [
        error.message,
        error.error,
        error.code,
        error.statusCode,
      ].filter(Boolean).join(' ').toLowerCase();
      if (/object not found|no such key|nosuchkey|not found|404/.test(detalle)) {
        const falloInexistente = new Error('Object not found');
        falloInexistente.statusCode = '404';
        falloInexistente.code = 'NoSuchKey';
        URLS_FIRMADAS.set(ruta, {
          url: null,
          expiraEn: Date.now() + VIDA_URL_FIRMADA_MS,
          error: falloInexistente,
        });
        throw falloInexistente;
      }
      URLS_FIRMADAS.set(ruta, {
        url: null,
        expiraEn: Date.now() + VIDA_URL_FIRMADA_MS,
        error,
      });
      throw error;
    }
    URLS_FIRMADAS.set(ruta, {
      url: data.signedUrl,
      expiraEn: Date.now() + VIDA_URL_FIRMADA_MS,
    });
    return data.signedUrl;
  },

  async miniaturaUrl(ruta) {
    if (!ruta) return null;
    const cacheada = MINIATURAS_FIRMADAS.get(ruta);
    if (cacheada && cacheada.expiraEn > Date.now()) {
      if (cacheada.error) throw cacheada.error;
      return cacheada.url;
    }

    const { data, error } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(ruta, 900, {
        transform: { width: 160, height: 160, resize: 'contain', quality: 55 },
      });
    if (error) {
      MINIATURAS_FIRMADAS.set(ruta, {
        url: null,
        expiraEn: Date.now() + VIDA_URL_FIRMADA_MS,
        error,
      });
      throw error;
    }

    MINIATURAS_FIRMADAS.set(ruta, {
      url: data.signedUrl,
      expiraEn: Date.now() + VIDA_URL_FIRMADA_MS,
    });
    return data.signedUrl;
  },
};
