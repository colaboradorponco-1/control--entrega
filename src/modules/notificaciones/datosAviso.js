import { tipoDeAviso } from '../../utils/tipoAviso';

/**
 * Datos normalizados de los avisos.
 *
 * La tabla public.notificaciones se armó con varios scripts SQL, asi
 * que cada fila puede tener columnas distintas: si a tu base le falta
 * una (por ejemplo los montos de multa o las areas), la consulta
 * simply no la devuelve y el campo llega como undefined.
 *
 * Aqui se deja todo en un mismo formato:
 *   - lo que no llega pasa a null (nunca undefined),
 *   - las listas quedan siempre como arreglo,
 *   - cada aviso tiene una "seccion" (pedidos, recepciones, reportes,
 *     revisiones, general) y un "detalle" corto para leerlo de un
 *     vistazo, como los hilos de Gmail.
 */

// Todas las columnas que usa la app. Las que no existan en la base
// quedan en null y se muestran como "—".
export const COLUMNAS_AVISO = [
  'id',
  'tipo',
  'tipo_notificacion',
  'titulo',
  'mensaje',
  'pedido_id',
  'sucursal_id',
  'sucursal_nombre',
  'sucursal_nombre_notif',
  'estado_producto',
  'observaciones_entrega',
  'fotos_observaciones',
  'unidades_pedidas',
  'unidades_recibidas',
  'faltantes',
  'recibido_por',
  'observaciones_recepcion',
  'foto_url',
  'firma_url',
  'fotos_extra',
  'videos',
  'documento_url',
  'monto_multa',
  'area_atencion_cliente',
  'area_personal',
  'area_comida',
  'area_limpieza',
  'area_infraestructura',
  'origen_usuario_id',
  'origen_nombre',
  'destinatario_usuario_id',
  'leido',
  'leido_en',
  'archivado',
  'archivado_en',
  'eliminado',
  'eliminado_en',
  'referencia_numero',
  'creado_en',
];

const LISTAS = ['fotos_observaciones', 'fotos_extra', 'videos'];

/**
 * Devuelve el aviso con todas las columnas conocidas. Las que faltan
 * en la base quedan en null, para que la interfaz no muestre
 * "undefined" ni deje huecos raro.
 */
export const normalizarAviso = (aviso) => {
  if (!aviso) return null;
  const completo = {};
  COLUMNAS_AVISO.forEach((columna) => {
    const valor = aviso[columna];
    completo[columna] = valor === undefined ? null : valor;
  });
  LISTAS.forEach((columna) => {
    if (!Array.isArray(completo[columna])) completo[columna] = [];
  });
  return { ...aviso, ...completo };
};

/** Normaliza una lista de avisos. */
export const normalizarAvisos = (lista) => (lista || []).map(normalizarAviso);

/**
 * Estado de un aviso. Hay TRES, y todos son personales:
 *
 *   Papelera  >  Archivado  >  Activo
 *
 * - ACTIVO: esta en mi bandeja, pendiente de mirarlo.
 * - ARCHIVADO: lo archive yo (solo me afecta a mi).
 * - PAPELERA: lo mande yo a la papelera (se puede restaurar).
 *
 * Regla del sistema: la bandeja es de cada uno. A nadie le sacan
 * un aviso sin su permiso. Por eso no existe ningun estado global:
 * cuando un evento se cierra (por ejemplo, el admin aprueba un
 * pedido), el trigger solo lo marca como "leido" para todos, pero
 * el aviso sigue en la bandeja y cada uno lo archiva si quiere.
 */
export const estaEnPapelera = (aviso) => aviso?.eliminado === true;

export const estaArchivado = (aviso) => (
  aviso?.archivado === true && !estaEnPapelera(aviso)
);

export const estaActivo = (aviso) => (
  !estaEnPapelera(aviso) && !estaArchivado(aviso)
);

/** Texto legible de un valor: null y vacio se muestran como "—". */
export const textoONulo = (valor) => {
  if (valor === null || valor === undefined) return '—';
  const limpio = String(valor).trim();
  return limpio || '—';
};

/**
 * Nombre de la sucursal del aviso. La tabla tiene dos columnas: la
 * normal (sucursal_nombre) y la de las revisiones viejas
 * (sucursal_nombre_notif). Se usa la que tenga dato.
 */
export const nombreSucursal = (aviso) =>
  aviso?.sucursal_nombre || aviso?.sucursal_nombre_notif || null;

// Secciones de la bandeja unificada.
// Cada chip lleva una "ayuda" que se ve al pasar el mouse y explica
// que avisos entran en esa seccion, para que nadie tenga que adivinar.
export const SECCIONES = [
  {
    id: 'todos',
    texto: 'Todos',
    ayuda: 'Todos tus avisos, menos los que ya archivaste',
  },
  {
    id: 'sin-leer',
    texto: 'Sin leer',
    ayuda: 'Solo los avisos que todavia no abriste',
  },
  {
    id: 'pedidos',
    texto: 'Pedidos',
    ayuda: 'El ciclo de tus pedidos: por aprobar, aprobado, en preparacion, listo, en camino, cancelado o rechazado',
  },
  {
    id: 'recepciones',
    texto: 'Recepciones',
    ayuda: 'Cuando una sucursal recibe el pollo: unidades recibidas, faltantes y evidencia',
  },
  {
    id: 'ingresos-planta',
    texto: 'Ingresos de planta',
    ayuda: 'Cuando planta registra la entrada de pollo de un proveedor (recibo de ingreso)',
  },
  {
    id: 'reportes',
    texto: 'Reportes',
    ayuda: 'Reportes de entrega de las sucursales y reportes del rosticero',
  },
  {
    id: 'revisiones',
    texto: 'Revisiones y multas',
    ayuda: 'Revisiones, observaciones, alertas y multas que envia el ayudante',
  },
  {
    id: 'general',
    texto: 'Otros avisos',
    ayuda: 'Avisos sueltos que no son de pedidos, recepciones, reportes ni revisiones',
  },
  {
    id: 'archivados',
    texto: 'Archivados',
    ayuda: 'Los avisos que vos mismo archivaste (solo los vos ves asi)',
  },
  {
    id: 'papelera',
    texto: 'Papelera',
    ayuda: 'Avisos que mandaste a la papelera. Los podes restaurar',
  },
];

export const TEXTO_SECCION = {
  pedidos: 'Pedidos',
  recepciones: 'Recepciones',
  'ingresos-planta': 'Ingresos de planta',
  reportes: 'Reportes',
  revisiones: 'Revisiones y multas',
  general: 'Otros avisos',
};

// Tipos que se usan para clasificar. Se comparan sin underscore
// porque algunos scripts viejo escriben "PEDIDO" y otros "PEDIDO_APROBADO".
const TIPOS_PEDIDO = ['PEDIDO', 'PEDIDOS'];
const TIPOS_RECEPCION = ['RECEPCION', 'RECEPCIONES'];
const TIPOS_REPORTE = ['REPORTE', 'REPORTES'];
const TIPOS_REVISION = ['REVISION', 'MULTA', 'OBSERVACION', 'ALERTA'];

/** Devuelve la seccion que corresponde a un tipo de aviso, o null. */
const seccionPorTipo = (valor) => {
  const tipo = String(valor || '').trim().toUpperCase();
  if (!tipo) return null;
  if (TIPOS_PEDIDO.includes(tipo) || tipo.startsWith('PEDIDO_')) return 'pedidos';
  // El ingreso de planta (entrada de pollo de un proveedor) se revisa
  // ANTES que el resto de las recepciones: no es una sucursal
  // recibiendo, es la planta registrando la mercaderia que entra.
  if (tipo === 'RECEPCION_PLANTA') return 'ingresos-planta';
  if (TIPOS_RECEPCION.includes(tipo) || tipo.startsWith('RECEPCION_')) return 'recepciones';
  if (TIPOS_REPORTE.includes(tipo) || tipo.startsWith('REPORTE_')) return 'reportes';
  if (TIPOS_REVISION.includes(tipo)) return 'revisiones';
  return null;
};

/**
 * Seccion a la que pertenece un aviso.
 *
 * Primero se mira el tipo que escribio la base (PEDIDO_*, RECEPCION_*,
 * REPORTE_*, REVISION/MULTA/OBSERVACION/ALERTA). Si el tipo es viejo o
 * no se reconoce, se deduce por el contenido del aviso, para que no
 * terminen todos amontonados en "Otros avisos".
 */
export const seccionDe = (aviso) => {
  const porTipo =
    seccionPorTipo(aviso?.tipo) || seccionPorTipo(aviso?.tipo_notificacion);
  if (porTipo) return porTipo;

  // Fallback por contenido (avisos viejos con tipo generico).
  if (
    aviso?.unidades_recibidas != null
    || aviso?.faltantes != null
    || aviso?.firma_url
    || aviso?.observaciones_recepcion
  ) {
    return 'recepciones';
  }
  if (aviso?.estado_producto || aviso?.fotos_observaciones?.length) return 'reportes';
  if (aviso?.monto_multa != null) return 'revisiones';
  if (aviso?.pedido_id) return 'pedidos';

  return 'general';
};

/**
 * Detalle corto del aviso. Si la columna mensaje viene en null, se
 * arma con las columnas de calidad (unidades, estado, observaciones)
 * y, si tampoco hay, queda en null.
 */
export const detalleDe = (aviso) => {
  const mensaje = String(aviso?.mensaje ?? '').trim();
  if (mensaje) return mensaje;

  const tipo = tipoDeAviso(aviso);

  if (aviso?.unidades_recibidas != null) {
    const pedidas = aviso?.unidades_pedidas ?? null;
    const faltan = aviso?.faltantes ?? (pedidas != null ? pedidas - aviso.unidades_recibidas : null);
    if (faltan != null && faltan > 0) {
      return `Recibió ${aviso.unidades_recibidas} de ${pedidas ?? '—'} unidades: faltan ${faltan}.`;
    }
    return `Recibió ${aviso.unidades_recibidas} de ${pedidas ?? '—'} unidades.`;
  }

  if (aviso?.estado_producto) return `Estado del pollo: ${aviso.estado_producto}.`;
  if (aviso?.observaciones_entrega) return String(aviso.observaciones_entrega).trim();
  if (aviso?.observaciones_recepcion) return String(aviso.observaciones_recepcion).trim();
  if (aviso?.monto_multa != null) return `Multa de Bs. ${Number(aviso.monto_multa).toFixed(2)}.`;
  if (tipo.startsWith('PEDIDO_')) return `Pedido #${aviso?.pedido_id ?? '—'}.`;
  if (aviso?.origen_nombre) return `Enviado por ${aviso.origen_nombre}.`;

  return null;
};
