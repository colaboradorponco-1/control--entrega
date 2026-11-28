import { supabase } from '../config/supabaseClient';
import { tipoDeAviso } from '../utils/tipoAviso';

const CAMPOS_RECIBO =
  'id,tipo,tipo_notificacion,titulo,mensaje,pedido_id,sucursal_id,sucursal_nombre,' +
  'sucursal_nombre_notif,unidades_pedidas,unidades_recibidas,faltantes,recibido_por,' +
  'observaciones_recepcion,foto_url,firma_url,fotos_extra,origen_nombre,leido,leido_en,creado_en';

const CAMPOS_BASE =
  'id,tipo,tipo_notificacion,titulo,mensaje,pedido_id,sucursal_id,sucursal_nombre,' +
  'sucursal_nombre_notif,' +
  'estado_producto,observaciones_entrega,fotos_observaciones,' +
  'unidades_pedidas,unidades_recibidas,faltantes,recibido_por,' +
  'observaciones_recepcion,foto_url,firma_url,fotos_extra,' +
  'videos,documento_url,' +
  'area_atencion_cliente,area_personal,area_comida,area_limpieza,area_infraestructura,' +
  'origen_nombre,leido,leido_en,archivado,archivado_en,' +
  'eliminado,eliminado_en,creado_en,referencia_numero';

// Columnas de calidad: llegan con el aviso de faltantes. Si la base
// todavia no las tiene, la consulta falla y se reintenta con las
// columnas basicas, para que la campana no se rompa.
const CAMPOS_CALIDAD =
  'id,tipo,tipo_notificacion,titulo,mensaje,pedido_id,sucursal_id,sucursal_nombre,' +
  'sucursal_nombre_notif,' +
  'estado_producto,observaciones_entrega,fotos_observaciones,' +
  'unidades_pedidas,unidades_recibidas,faltantes,recibido_por,' +
  'observaciones_recepcion,foto_url,firma_url,fotos_extra,' +
  'videos,documento_url,monto_multa,' +
  'area_atencion_cliente,area_personal,area_comida,area_limpieza,area_infraestructura,' +
  'origen_nombre,leido,leido_en,archivado,archivado_en,' +
  'eliminado,eliminado_en,creado_en,referencia_numero';

// Columnas de estado sin las nuevas (eliminado / eliminado_en). Se
// usa como reintento antes de las minimas: cuando la base todavia
// no tiene AVISOS_PAPELERA.sql corrido, la bandeja sigue
// funcionando y solo pierde la papelera.
const CAMPOS_ESTADO =
  'id,tipo,tipo_notificacion,titulo,mensaje,pedido_id,sucursal_id,sucursal_nombre,' +
  'sucursal_nombre_notif,' +
  'estado_producto,observaciones_entrega,fotos_observaciones,' +
  'videos,documento_url,' +
  'area_atencion_cliente,area_personal,area_comida,area_limpieza,area_infraestructura,' +
  'origen_nombre,leido,leido_en,archivado,archivado_en,creado_en';

// Columnas minimas por si la base no tiene las columnas nuevas todavía.
const CAMPOS_MINIMOS =
  'id,tipo,titulo,mensaje,pedido_id,sucursal_id,sucursal_nombre,' +
  'estado_producto,observaciones_entrega,fotos_observaciones,' +
  'unidades_pedidas,unidades_recibidas,faltantes,recibido_por,' +
  'observaciones_recepcion,foto_url,firma_url,fotos_extra,' +
  'origen_nombre,leido,leido_en,creado_en';

// Ultimo reintento para esquemas antiguos. Solo usa campos que existen
// en la estructura original de notificaciones.
const CAMPOS_ABSOLUTAMENTE_MINIMOS =
  'id,tipo,titulo,mensaje,pedido_id,sucursal_id,leido,leido_en,creado_en';

/**
 * Que script de Supabase crea cada RPC. Si la base todavia no lo
 * tiene, el error dice exactamente que script hay que correr (asi
 * no queda un "no da" sin explicacion).
 */
const SCRIPT_DE_LA_RPC = {
  archivar_notificacion: 'AVISOS_PAPELERA.sql',
  restaurar_notificacion: 'AVISOS_PAPELERA.sql',
  mover_notificacion_a_papelera: 'AVISOS_PAPELERA.sql',
  restaurar_notificacion_de_papelera: 'AVISOS_PAPELERA.sql',
  eliminar_notificacion_definitiva: 'AVISOS_PAPELERA.sql',
};

/**
 * Llama a una RPC y traduce los errores que no entiende el
 * usuario. El clasico es "Could not find the function ... in the
 * schema cache": pasa cuando el script de Supabase todavia no se
 * aplico (o PostgREST no recargo el esquema).
 */
const llamarRpc = async (nombre, params) => {
  const { data, error } = await supabase.rpc(nombre, params);
  if (error) {
    const mensaje = error.message || '';
    const script = SCRIPT_DE_LA_RPC[nombre];

    // La RPC no existe todavia (o PostgREST tiene el esquema viejo
    // en memoria). Se marca el error con faltaFuncion para que el
    // llamador pueda usar el respaldo directo.
    const faltaFuncion = mensaje.includes('Could not find the function')
      || /function .* does not exist/i.test(mensaje)
      || ['42883', 'PGRST202', 'PGRST203'].includes(error.code);

    if (faltaFuncion) {
      const fallo = new Error(
        `La base todavia no tiene la funcion "${nombre}".${
          script ? ` Ejecuta el script supabase/${script} en el SQL Editor` : ''
        } y recarga la pagina.`
      );
      fallo.faltaFuncion = true;
      throw fallo;
    }

    // La funcion existe pero le falta una columna (por ejemplo
    // "eliminado"): tambien es un script que no se corrio.
    if (/column .* does not exist/i.test(mensaje) && script) {
      throw new Error(
        `La funcion "${nombre}" fallo porque falta una columna en la base. Ejecuta el script supabase/${script} en el SQL Editor y recarga la pagina.`
      );
    }
    throw new Error(mensaje);
  }
  return data;
};

const esColumnaAusente = (error) => (
  ['42703', 'PGRST204'].includes(error?.code)
  || /column .* does not exist|could not find the .*column|schema cache.*column/i.test(error?.message || '')
);

const describirError = (error) => [
  error?.code ? `Código ${error.code}` : '',
  error?.message || '',
  error?.details ? `Detalle: ${error.details}` : '',
  error?.hint ? `Pista: ${error.hint}` : '',
].filter(Boolean).join(' — ');

const completarEvidenciaRecepcion = async (avisos) => {
  const ids = [...new Set(avisos
    .filter((aviso) => (
      ['RECEPCION_PEDIDO', 'RECEPCION_FALTANTES'].includes(tipoDeAviso(aviso))
      && aviso.pedido_id
      && (!aviso.foto_url || !aviso.firma_url)
    ))
    .map((aviso) => Number(aviso.pedido_id))
    .filter(Number.isInteger))];
  if (!ids.length) return avisos;

  let { data, error } = await supabase
    .from('pedido_recepciones')
    .select('pedido_id, foto_url, firma_url, fotos_extra, unidades_recibidas, faltantes, recibido_por_nombre, observaciones')
    .in('pedido_id', ids);
  if (esColumnaAusente(error)) {
    ({ data, error } = await supabase
      .from('pedido_recepciones')
      .select('pedido_id, foto_url, firma_url')
      .in('pedido_id', ids));
  }
  if (error) throw new Error(`No se pudo recuperar el comprobante de recepción: ${error.message}`);

  const recibos = new Map((data || []).map((recibo) => [Number(recibo.pedido_id), recibo]));
  return avisos.map((aviso) => {
    const recibo = recibos.get(Number(aviso.pedido_id));
    if (!recibo) return aviso;
    return {
      ...aviso,
      foto_url: aviso.foto_url || recibo.foto_url,
      firma_url: aviso.firma_url || recibo.firma_url,
      fotos_extra: aviso.fotos_extra?.length ? aviso.fotos_extra : (recibo.fotos_extra || []),
      unidades_recibidas: aviso.unidades_recibidas ?? recibo.unidades_recibidas,
      faltantes: aviso.faltantes ?? recibo.faltantes,
      recibido_por: aviso.recibido_por || recibo.recibido_por_nombre,
      observaciones_recepcion: aviso.observaciones_recepcion || recibo.observaciones,
    };
  });
};

/**
 * Respaldo cuando la RPC todavia no esta en la base (o PostgREST no
 * recargo el esquema). La policy de UPDATE de la tabla ya permite
 * cambiar estas columnas (filtra por destinatario_usuario_id), asi
 * que el UPDATE directo hace exactamente lo mismo que la RPC.
 */
const actualizarAvisoDirecto = async (id, cambios, mensajeSinColumnas) => {
  const { data, error } = await supabase
    .from('notificaciones')
    .update(cambios)
    .eq('id', id)
    .select('id');

  if (error) {
    if (esColumnaAusente(error)) throw new Error(mensajeSinColumnas);
    throw new Error(error.message);
  }
  if (!data || data.length === 0) {
    throw new Error('No se pudo completar la accion: el aviso no existe o no es tuyo.');
  }
};

/**
 * Avisos de la administracion.
 *
 * La base guarda cada aviso con un destinatario concreto (el
 * administrador que lo tiene que recibir) y las politicas solo
 * dejan leer al destinatario. Por eso el superadministrador no ve los
 * reportes de las sucursales: no esta en la lista de destinatarios.
 */
export const notificacionesRepository = {
  async listar({ limite = 100 } = {}) {
    const pedir = (campos) =>
      supabase
        .from('notificaciones')
        .select(campos)
        .order('creado_en', { ascending: false })
        .limit(limite);

    const consultas = [
      CAMPOS_CALIDAD,
      CAMPOS_RECIBO,
      CAMPOS_BASE,
      CAMPOS_ESTADO,
      CAMPOS_MINIMOS,
      CAMPOS_ABSOLUTAMENTE_MINIMOS,
    ];

    // Se prueban de a una (la siguiente solo sirve si a la anterior
    // le falta una columna). Va con recursion y no con un for para
    // que el linter no se queje del await dentro del lazo.
    const intentar = async (indice) => {
      const { data, error } = await pedir(consultas[indice]);
      if (!error) return completarEvidenciaRecepcion(data || []);
      if (!esColumnaAusente(error) || indice === consultas.length - 1) {
        throw new Error(describirError(error) || 'No se pudieron consultar las notificaciones.');
      }
      return intentar(indice + 1);
    };

    return intentar(0);
  },

  async marcarLeida(id) {
    const { error } = await supabase.rpc('marcar_notificacion_leida', { p_id: id });
    if (error) throw new Error(error.message);
  },

  async marcarTodasLeidas() {
    const { error } = await supabase.rpc('marcar_todas_notificaciones_leidas');
    if (error) throw new Error(error.message);
  },

  async archivar(id) {
    try {
      const data = await llamarRpc('archivar_notificacion', { p_id: id });
      if (data !== true) throw new Error('No se pudo archivar este aviso.');
    } catch (error) {
      if (!error.faltaFuncion) throw error;
      await actualizarAvisoDirecto(
        id,
        { archivado: true, archivado_en: new Date().toISOString() },
        'La base todavia no tiene las columnas de archivo. Ejecuta el script supabase/ARREGLAR_PAPELERA_BOTON.sql en el SQL Editor y recarga la pagina.'
      );
    }
  },

  async restaurar(id) {
    try {
      const data = await llamarRpc('restaurar_notificacion', { p_id: id });
      if (data !== true) throw new Error('No se pudo restaurar este aviso.');
    } catch (error) {
      if (!error.faltaFuncion) throw error;
      await actualizarAvisoDirecto(
        id,
        { archivado: false, archivado_en: null },
        'La base todavia no tiene las columnas de archivo. Ejecuta el script supabase/ARREGLAR_PAPELERA_BOTON.sql en el SQL Editor y recarga la pagina.'
      );
    }
  },

  // Mandar a la papelera: deja de verse, pero no se borra. Se
  // puede restaurar desde la pestana Papelera.
  async moverAPapelera(id) {
    try {
      const data = await llamarRpc('mover_notificacion_a_papelera', { p_id: id });
      if (data !== true) throw new Error('No se pudo mandar este aviso a la papelera.');
    } catch (error) {
      if (!error.faltaFuncion) throw error;
      // Respaldo: si la RPC no esta todavia, el UPDATE directo
      // deja el aviso en la papelera igual.
      await actualizarAvisoDirecto(
        id,
        { eliminado: true, eliminado_en: new Date().toISOString() },
        'La base todavia no tiene las columnas de la papelera. Ejecuta el script supabase/ARREGLAR_PAPELERA_BOTON.sql en el SQL Editor y recarga la pagina.'
      );
    }
  },

  async restaurarDePapelera(id) {
    try {
      const data = await llamarRpc('restaurar_notificacion_de_papelera', { p_id: id });
      if (data !== true) throw new Error('No se pudo restaurar este aviso de la papelera.');
    } catch (error) {
      if (!error.faltaFuncion) throw error;
      await actualizarAvisoDirecto(
        id,
        { eliminado: false, eliminado_en: null },
        'La base todavia no tiene las columnas de la papelera. Ejecuta el script supabase/ARREGLAR_PAPELERA_BOTON.sql en el SQL Editor y recarga la pagina.'
      );
    }
  },

  // Borrado definitivo: solo administrador o superadministrador y
  // solo desde la papelera. La base lo valida.
  async eliminarDefinitivo(id) {
    const data = await llamarRpc('eliminar_notificacion_definitiva', { p_id: id });
    if (data !== true) throw new Error('No se pudo eliminar este aviso.');
  },
};
