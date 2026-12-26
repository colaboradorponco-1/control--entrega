import { supabase } from '../config/supabaseClient';
import { evidenciasRepository } from './evidenciasRepository';
import { esColumnaFaltante } from './columnaFalta';
import { fechaHoyBolivia } from '../utils/horarioPedidos';

const errorSupabaseReadable = (error, fallback) => {
  if (!error) return new Error(fallback);
  const detalle = [error.message, error.details, error.hint]
    .filter((texto) => typeof texto === 'string' && texto.trim())
    .join(' · ');
  return new Error(detalle || fallback);
};

const CAMPOS_PEDIDO_BASE = `
  id,
  sucursal_id,
  fecha,
  unidades,
  estado,
  llegada_estimada_en,
  preparacion_estimada_hasta,
  observaciones,
  creado_en,
  actualizado_en,
  sucursales ( nombre, sector, latitude, longitude )
`;

const CAMPOS_MULTA_PEDIDO = `
  es_pedido_tardio,
  minutos_retraso,
  monto_multa,
  multa_pago_id,
  multa_excluida_en
`;

const CAMPOS_PEDIDO_SIN_EVIDENCIA = `
  ${CAMPOS_PEDIDO_BASE},
  kilos_despachados,
  motivo_rechazo
`;

const CAMPOS_PEDIDO_COMPLETO = `
  ${CAMPOS_PEDIDO_BASE},
  kilos_despachados,
  motivo_rechazo,
  emergencia,
  pedido_recepciones (
    unidades_recibidas,
    faltantes,
    observaciones,
    recibido_por_nombre,
    recibido_en,
    foto_url,
    firma_url,
    fotos_extra
  )
`;

const CAMPOS_PEDIDO_SIN_EMERGENCIA = `
  ${CAMPOS_PEDIDO_BASE},
  kilos_despachados,
  motivo_rechazo,
  pedido_recepciones (
    unidades_recibidas,
    faltantes,
    observaciones,
    recibido_por_nombre,
    recibido_en,
    foto_url,
    firma_url,
    fotos_extra
  )
`;

const quitarKilosDespachados = (campos) => campos.replace('  kilos_despachados,\n', '');

const mensajeErrorDespachoExterno = (error) => (
  error?.code === 'PGRST202' || /schema cache/i.test(error?.message || '')
    ? 'La base de datos no reconoce la función actualizada. Ejecuta el SQL actualizado DESPACHO_EXTERNO_PLANTA.sql y recarga la aplicación.'
    : error?.message || 'No se pudo registrar el retiro externo.'
);

const cargarDespachosExternos = async (pedidos) => {
  if (!pedidos.length) return new Map();
  const { data, error } = await supabase
    .from('despachos_externos_pedidos')
    .select('pedido_id, sucursal_id, transportista_nombre, transportista_documento, transportista_placa, creado_en')
    .in('pedido_id', pedidos.map((pedido) => pedido.id));
  if (error && !esColumnaFaltante(error.message)) {
    throw new Error(`No se pudo cargar el transporte externo: ${error.message}`);
  }
  return new Map((data || []).map((despacho) => [despacho.pedido_id, despacho]));
};

export const pedidosRepository = {
  async listarParaAdministrador({ estado } = {}) {
    const campos = 'id, sucursal_id, fecha, unidades, estado, llegada_estimada_en, preparacion_estimada_hasta, observaciones, motivo_rechazo, creado_en, sucursales(nombre, sector)';
    let query = supabase
      .from('pedidos')
      .select(campos)
      .order('creado_en', { ascending: false });
    if (estado && estado !== 'TODOS') query = query.eq('estado', estado);
    let { data, error } = await query;
    if (error && esColumnaFaltante(error.message)) {
      let consultaAnterior = supabase
        .from('pedidos')
        .select(campos.replace('llegada_estimada_en, ', '').replace('preparacion_estimada_hasta, ', ''))
        .order('creado_en', { ascending: false });
      if (estado && estado !== 'TODOS') consultaAnterior = consultaAnterior.eq('estado', estado);
      const resultadoAnterior = await consultaAnterior;
      data = resultadoAnterior.data;
      error = resultadoAnterior.error;
    }
    if (error) throw error;
    const pedidos = data || [];
    const despachoExternoPorPedido = await cargarDespachosExternos(pedidos);
    return pedidos.map((pedido) => ({
      ...pedido,
      despacho_externo: despachoExternoPorPedido.get(pedido.id) || null,
    }));
  },

  async aprobar(pedidoId) {
    const { data, error } = await supabase
      .from('pedidos')
      .update({ estado: 'APROBADO' })
      .eq('id', pedidoId)
      .eq('estado', 'PENDIENTE')
      .select('id, estado')
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      throw new Error('El pedido ya no está pendiente o no tienes permiso para aprobarlo. Actualiza la lista.');
    }
    return data;
  },

  async guardarUbicacionRepartidor({ pedidoId, despachadorId, latitude, longitude, precisionM }) {
    const { error } = await supabase
      .from('seguimiento_pedidos')
      .upsert({
        pedido_id: pedidoId,
        despachador_id: despachadorId,
        latitude,
        longitude,
        precision_m: precisionM,
      }, { onConflict: 'pedido_id' });
    if (error) throw error;
  },
  async listar({
    estados,
    incluirKilosEquivalentes = true,
    incluirDatosTransporteExterno = true,
    incluirMultasPendientes = false,
  } = {}) {
    const camposPedidoCompleto = incluirKilosEquivalentes
      ? CAMPOS_PEDIDO_COMPLETO
      : quitarKilosDespachados(CAMPOS_PEDIDO_COMPLETO);
    const camposPedidoSinEmergencia = incluirKilosEquivalentes
      ? CAMPOS_PEDIDO_SIN_EMERGENCIA
      : quitarKilosDespachados(CAMPOS_PEDIDO_SIN_EMERGENCIA);
    const camposPedidoSinEvidencia = incluirKilosEquivalentes
      ? CAMPOS_PEDIDO_SIN_EVIDENCIA
      : quitarKilosDespachados(CAMPOS_PEDIDO_SIN_EVIDENCIA);

    const consultar = async (
      campos,
      incluirEstimaciones = true,
      incluirMultas = incluirMultasPendientes,
    ) => {
      const seleccionBase = incluirEstimaciones
        ? campos
        : campos
          .replace('llegada_estimada_en,', '')
          .replace('preparacion_estimada_hasta,', '');
      const seleccion = incluirMultas
        ? `${seleccionBase}, ${CAMPOS_MULTA_PEDIDO}`
        : seleccionBase;
      let query = supabase.from('pedidos').select(seleccion).order('creado_en', { ascending: false });
      if (estados?.length) query = query.in('estado', estados);
      return query;
    };

    // Si la base todavia no tiene las columnas nuevas se reintenta
    // sin ellas, para que la pantalla no quede en blanco mientras se
    // corren los SQL de emergencia o reportes.
    let { data, error } = await consultar(camposPedidoCompleto);
    if (error && incluirMultasPendientes && esColumnaFaltante(error.message)) {
      const sinMultas = await consultar(camposPedidoCompleto, true, false);
      if (!sinMultas.error) {
        data = sinMultas.data;
        error = null;
      }
    }
    if (error && esColumnaFaltante(error.message)) {
      const sinEstimaciones = await consultar(camposPedidoCompleto, false, false);
      if (!sinEstimaciones.error) {
        data = sinEstimaciones.data;
        error = null;
      }
    }
    if (error && esColumnaFaltante(error.message)) {
      const sinEmergencia = await consultar(camposPedidoSinEmergencia, false, false);
      if (!sinEmergencia.error) {
        data = sinEmergencia.data;
        error = null;
      }
    }
    if (error && esColumnaFaltante(error.message)) {
      const sinEvidencia = await consultar(camposPedidoSinEvidencia, false, false);
      if (!sinEvidencia.error) {
        data = sinEvidencia.data;
        error = null;
      }
    }
    if (error && esColumnaFaltante(error.message)) {
      const base = await consultar(CAMPOS_PEDIDO_BASE, false, false);
      if (!base.error) {
        data = base.data;
        error = null;
      }
    }

    if (error) throw error;

    const pedidos = data || [];
    if (!pedidos.length) return pedidos;

    const { data: historial, error: historialError } = await supabase
      .from('pedido_estado_historial')
      .select('id, pedido_id, estado, cambiado_en, cambiado_por_nombre')
      .in('pedido_id', pedidos.map((pedido) => pedido.id))
      .order('cambiado_en', { ascending: true });

    if (historialError) {
      throw new Error(`No se pudo cargar el historial de pedidos: ${historialError.message}`);
    }

    const historialPorPedido = new Map();
    for (const evento of historial || []) {
      const eventos = historialPorPedido.get(evento.pedido_id) || [];
      eventos.push(evento);
      historialPorPedido.set(evento.pedido_id, eventos);
    }

    // El reporte de entrega vive en su propia tabla y tiene RLS: el
    // superadministrador no lo ve aunque pida el pedido. Si el SQL todavia no
    // se corrio, la lista sigue funcionando sin el reporte.
    let { data: reportes, error: errorReportes } = await supabase
      .from('pedido_reportes_entrega')
      .select('pedido_id, observaciones, estado_producto, fotos, enviado_en, enviado_admin_en')
      .in('pedido_id', pedidos.map((pedido) => pedido.id));
    let estadoReenvioDisponible = true;
    if (errorReportes && esColumnaFaltante(errorReportes.message)) {
      const resultadoAnterior = await supabase
        .from('pedido_reportes_entrega')
        .select('pedido_id, observaciones, estado_producto, fotos, enviado_en')
        .in('pedido_id', pedidos.map((pedido) => pedido.id));
      reportes = resultadoAnterior.data;
      errorReportes = resultadoAnterior.error;
      estadoReenvioDisponible = false;
    }
    if (errorReportes) {
      throw new Error(`No se pudieron cargar las observaciones de entrega: ${errorReportes.message}`);
    }

    const reportesPorPedido = new Map();
    for (const reporte of reportes || []) {
      reportesPorPedido.set(reporte.pedido_id, {
        observaciones_entrega: reporte.observaciones,
        estado_producto: reporte.estado_producto,
        fotos_observaciones: reporte.fotos || [],
        observaciones_entrega_en: reporte.enviado_en,
        enviado_admin_en: estadoReenvioDisponible ? reporte.enviado_admin_en : reporte.enviado_en,
      });
    }

    const despachoExternoPorPedido = incluirDatosTransporteExterno
      ? await cargarDespachosExternos(pedidos)
      : new Map();

    return pedidos.map((pedido) => ({
      ...pedido,
      pedido_recepciones: Array.isArray(pedido.pedido_recepciones)
        ? pedido.pedido_recepciones
        : pedido.pedido_recepciones
          ? [pedido.pedido_recepciones]
          : [],
      historial_estado: historialPorPedido.get(pedido.id) || [],
      reporte_entrega: reportesPorPedido.get(pedido.id) || null,
      despacho_externo: despachoExternoPorPedido.get(pedido.id) || null,
    }));
  },

  async listarIdsDespachosExternos() {
    const { data, error } = await supabase.rpc('listar_ids_despachos_externos');
    if (!error) return (data || []).map((registro) => Number(registro.pedido_id));
    if (esColumnaFaltante(error.message)) return [];

    const { data: registrosExternos, error: errorTabla } = await supabase
      .from('despachos_externos_pedidos')
      .select('pedido_id');
    if (errorTabla) throw error;
    return (registrosExternos || []).map((registro) => Number(registro.pedido_id));
  },

  async listarConflictosLlegadaDespacho(sucursalId, llegadaEstimada) {
    const sucursalNumero = Number(sucursalId);
    const llegadaMs = new Date(llegadaEstimada).getTime();
    if (!Number.isSafeInteger(sucursalNumero) || sucursalNumero <= 0 || !Number.isFinite(llegadaMs)) {
      throw new Error('No se pudo calcular la llegada estimada para revisar horarios.');
    }

    const margenMs = 15 * 60 * 1000;
    const desde = new Date(llegadaMs - margenMs).toISOString();
    const hasta = new Date(llegadaMs + margenMs).toISOString();
    const { data, error } = await supabase
      .from('pedidos')
      .select('id, llegada_estimada_en')
      .eq('sucursal_id', sucursalNumero)
      .eq('estado', 'RECOGIDO')
      .gte('llegada_estimada_en', desde)
      .lte('llegada_estimada_en', hasta)
      .order('llegada_estimada_en', { ascending: true });

    if (error) {
      throw new Error(`No se pudieron comprobar los horarios de llegada: ${error.message}`);
    }
    return data || [];
  },

  async listarResumenPedidosPorCompletar() {
    const tamanoPaginaSolicitado = 500;
    const { data: primeraPagina, error, count } = await supabase
      .from('pedidos')
      .select('id, fecha, unidades, estado, sucursal_id, sucursales(nombre, sector)', { count: 'exact' })
      .in('estado', ['APROBADO', 'EN_PREPARACION'])
      .order('id', { ascending: true })
      .range(0, tamanoPaginaSolicitado - 1);

    if (error) throw error;
    if (!Number.isInteger(count)) {
      throw new Error('No se pudo obtener el total de pedidos por completar.');
    }

    const primera = primeraPagina || [];
    if (count > 0 && !primera.length) {
      throw new Error('No se pudo completar la carga de pedidos por completar.');
    }

    const tamanoPagina = primera.length;
    const iniciosRestantes = [];
    for (let inicio = tamanoPagina; inicio < count; inicio += tamanoPagina) {
      iniciosRestantes.push(inicio);
    }

    const paginasRestantes = await Promise.all(iniciosRestantes.map(async (inicio) => {
      const { data, error: errorPagina } = await supabase
        .from('pedidos')
        .select('id, fecha, unidades, estado, sucursal_id, sucursales(nombre, sector)')
        .in('estado', ['APROBADO', 'EN_PREPARACION'])
        .order('id', { ascending: true })
        .range(inicio, inicio + tamanoPagina - 1);

      if (errorPagina) throw errorPagina;
      const pagina = data || [];
      const cantidadEsperada = Math.min(tamanoPagina, count - inicio);
      if (pagina.length !== cantidadEsperada) {
        throw new Error('No se pudo completar la carga de pedidos por completar.');
      }
      return pagina;
    }));

    const totalesPorFecha = new Map();
    for (const pedido of [primera, ...paginasRestantes].flat()) {
      if (!pedido.fecha) {
        throw new Error(`El pedido #${pedido.id} no tiene fecha requerida.`);
      }

      const unidades = Number(pedido.unidades);
      if (!Number.isFinite(unidades)) {
        throw new Error(`El pedido #${pedido.id} tiene una cantidad inválida.`);
      }

      const total = totalesPorFecha.get(pedido.fecha) || {
        fecha: pedido.fecha,
        cantidadPedidos: 0,
        totalUnidades: 0,
        sucursales: new Map(),
      };
      total.cantidadPedidos += 1;
      total.totalUnidades += unidades;

      const nombreSucursal = pedido.sucursales?.nombre || 'Sucursal no identificada';
      const claveSucursal = String(pedido.sucursal_id ?? nombreSucursal);
      const detalleSucursal = total.sucursales.get(claveSucursal) || {
        sucursalId: pedido.sucursal_id ?? null,
        nombre: nombreSucursal,
        sector: pedido.sucursales?.sector || '',
        cantidadPedidos: 0,
        totalUnidades: 0,
        pedidos: [],
      };
      detalleSucursal.cantidadPedidos += 1;
      detalleSucursal.totalUnidades += unidades;
      detalleSucursal.pedidos.push({
        id: pedido.id,
        unidades,
        estado: pedido.estado,
      });
      total.sucursales.set(claveSucursal, detalleSucursal);

      totalesPorFecha.set(pedido.fecha, total);
    }

    return [...totalesPorFecha.values()]
      .map(({ sucursales, ...total }) => ({
        ...total,
        sucursales: [...sucursales.values()].sort((a, b) => a.nombre.localeCompare(b.nombre)),
      }))
      .sort((a, b) => a.fecha.localeCompare(b.fecha));
  },

  async obtenerDisponibilidadPedidosPlanta() {
    const { data, error } = await supabase.rpc('obtener_disponibilidad_pedidos_planta');
    if (error) throw error;
    return data?.[0] || {
      unidades_stock: 0,
      unidades_reservadas: 0,
      unidades_disponibles: 0,
      kilos_stock: 0,
    };
  },

  async listarSucursalesParaPedidoDueno() {
    const { data, error } = await supabase.rpc('listar_sucursales_pedido_dueno');
    if (error) throw error;
    return data || [];
  },

  async crearParaDueno({ sucursalId, unidades, fecha, observaciones, aceptaMulta = false }) {
    const sucursalIdNumerico = Number(sucursalId);
    const unidadesNumericas = Number(unidades);
    if (!Number.isInteger(sucursalIdNumerico) || sucursalIdNumerico <= 0) {
      throw new Error('Selecciona una sucursal válida para el pedido.');
    }
    if (!Number.isInteger(unidadesNumericas) || unidadesNumericas <= 0) {
      throw new Error('Las unidades deben ser un número entero mayor que cero.');
    }
    if (typeof fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha <= fechaHoyBolivia()) {
      throw new Error('La fecha requerida debe ser desde mañana en adelante.');
    }

    const { data, error } = await supabase.rpc('crear_pedido_dueno', {
      p_sucursal_id: sucursalIdNumerico,
      p_unidades: unidadesNumericas,
      p_fecha: fecha,
      p_observaciones: observaciones?.trim() || null,
      p_acepta_multa: aceptaMulta,
    });
    if (error) throw error;
    return data;
  },

  // Reporte de entrega que manda la sucursal. Las fotos se suben con el
  // prefijo que exige la base: pedido-<id>/observaciones/.
  async enviarObservacionesEntrega(pedidoId, datos = {}) {
    const { observaciones, estadoProducto, fotos } = typeof datos === 'string'
      ? { observaciones: datos }
      : datos;

    const rutas = await evidenciasRepository.subirFotosExtra(
      fotos,
      `pedido-${pedidoId}/observaciones`
    );

    const { data, error } = await supabase.rpc('enviar_observaciones_entrega_pedido', {
      p_pedido_id: pedidoId,
      p_observaciones: observaciones?.trim() || null,
      p_estado_producto: estadoProducto || null,
      p_fotos: rutas,
    });
    if (error) throw errorSupabaseReadable(error, 'No se pudo marcar el pedido en camino.');
    return data;
  },

  async enviarReporteEntregaAlAdministrador(pedidoId) {
    const { error } = await supabase.rpc('enviar_reporte_entrega_administrador', {
      p_pedido_id: pedidoId,
    });
    if (error) throw error;
  },

  async rechazar(pedidoId, motivo) {
    const { data, error } = await supabase.rpc('rechazar_pedido', {
      p_pedido_id: pedidoId,
      p_motivo: motivo?.trim(),
    });
    if (error) throw error;
    return data;
  },

  async retirarAprobacion(pedidoId, motivo) {
    const { data, error } = await supabase.rpc('retirar_aprobacion_pedido', {
      p_pedido_id: pedidoId,
      p_motivo: motivo?.trim(),
    });
    if (error) throw error;
    return data;
  },

  // Crear un pedido desde la sucursal. Solo unidades.
  // La sucursal y el autor los completa la base de datos; no se envian.
  async crear({ unidades, fecha, observaciones }) {
    const { data, error } = await supabase
      .from('pedidos')
      .insert([
        {
          unidades: Number(unidades),
          fecha: fecha || new Date().toISOString().split('T')[0],
          observaciones: observaciones?.trim() || null,
        },
      ])
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  // El servidor calcula los kilos equivalentes; el despachador solo registra unidades.
  async despachar(pedidoId, datos) {
    const {
      unidades, transportista,
      entregado_por, observaciones, foto, firma, fotosExtra, ubicacion,
      tiempoEstimadoMinutos,
    } = datos;

    const rutas = await evidenciasRepository.subirVarias({
      foto: foto && { archivo: foto, tipo: 'foto', referencia: `pedido-${pedidoId}` },
      firma: firma && { archivo: firma, tipo: 'firma', referencia: `pedido-${pedidoId}` },
    });

    const rutasExtra = await evidenciasRepository.subirFotosExtra(fotosExtra, `pedido-${pedidoId}`);

    const { data, error } = await supabase.rpc('despachar_pedido', {
      p_pedido_id: pedidoId,
      p_unidades: Number(unidades),
      p_kilos: null,
      p_precio_por_kilo: null,
      p_transportista: transportista?.trim() || null,
      p_foto_url: rutas.foto ?? null,
      p_firma_url: rutas.firma ?? null,
      p_entregado_por: entregado_por?.trim() || null,
      p_observaciones: observaciones?.trim() || null,
      p_fotos_extra: rutasExtra,
      p_latitude: ubicacion?.lat ?? null,
      p_longitud: ubicacion?.longitude ?? null,
      p_tiempo_estimado_minutos: Number(tiempoEstimadoMinutos),
    });

    if (error) throw error;
    return data;
  },

  async registrarEnCaminoPlanta(pedidoId, datos) {
    const { unidades, foto, firma, fotosExtra = [], entregado_por, observaciones } = datos;
    if (!Number.isSafeInteger(Number(pedidoId)) || Number(pedidoId) <= 0
      || !Number.isSafeInteger(Number(unidades)) || Number(unidades) <= 0
      || !foto || !firma || !entregado_por?.trim()) {
      throw new Error('Completa las unidades, quién autoriza y las evidencias.');
    }
    const rutas = await evidenciasRepository.subirVarias({
      foto: { archivo: foto, tipo: 'foto', referencia: `pedido-${pedidoId}` },
      firma: { archivo: firma, tipo: 'firma', referencia: `pedido-${pedidoId}` },
    });
    const rutasExtra = await evidenciasRepository.subirFotosExtra(fotosExtra, `pedido-${pedidoId}`);
    const { data, error } = await supabase.rpc('registrar_en_camino_planta', {
      p_pedido_id: pedidoId,
      p_unidades: Number(unidades),
      p_foto_url: rutas.foto,
      p_firma_url: rutas.firma,
      p_entregado_por: entregado_por.trim(),
      p_observaciones: observaciones?.trim() || null,
      p_fotos_extra: rutasExtra,
    });
    if (error) throw errorSupabaseReadable(error, 'No se pudo marcar el pedido en camino.');
    return data;
  },

  async registrarLoteEnCaminoPlanta(pedidos, datos) {
    if (!Array.isArray(pedidos) || pedidos.length === 0) {
      throw new Error('Selecciona una fecha con pedidos LISTO.');
    }
    const { foto, firma, fotosExtra = [], entregado_por, observaciones } = datos;
    if (!foto || !firma || !entregado_por?.trim()) {
      throw new Error('Completa quién autoriza y las evidencias.');
    }
    if (pedidos.some(({ unidades }) => !Number.isSafeInteger(Number(unidades)) || Number(unidades) <= 0)) {
      throw new Error('Todas las unidades deben ser números mayores a cero.');
    }

    const resultados = [];
    for (const pedido of pedidos) {
      const pedidoId = Number(pedido.id);
      const unidades = Number(pedido.unidades);
      const rutas = await evidenciasRepository.subirVarias({
        foto: { archivo: foto, tipo: 'foto', referencia: `pedido-${pedidoId}` },
        firma: { archivo: firma, tipo: 'firma', referencia: `pedido-${pedidoId}` },
      });
      const rutasExtra = await evidenciasRepository.subirFotosExtra(fotosExtra, `pedido-${pedidoId}`);
      const { data, error } = await supabase.rpc('registrar_en_camino_planta', {
        p_pedido_id: pedidoId,
        p_unidades: unidades,
        p_foto_url: rutas.foto,
        p_firma_url: rutas.firma,
        p_entregado_por: entregado_por.trim(),
        p_observaciones: observaciones?.trim() || null,
        p_fotos_extra: rutasExtra,
      });
      if (error) throw errorSupabaseReadable(error, 'No se pudo marcar el lote en camino.');
      resultados.push(data);
    }
    return resultados;
  },

  async despacharExterno(pedidoIds, datos) {
    if (!Array.isArray(pedidoIds) || pedidoIds.length === 0) {
      throw new Error('Selecciona al menos un pedido listo.');
    }
    const {
      sucursalId,
      nombre,
      documento,
      placa,
      fotosCarga,
      firma,
      tiempoEstimadoMinutos = 15,
    } = datos;
    if (!Number.isSafeInteger(Number(sucursalId)) || Number(sucursalId) <= 0 || !nombre?.trim()
      || !documento?.trim() || !placa?.trim() || !firma) {
      throw new Error('Completa los datos del transportista, la sucursal y las evidencias.');
    }
    if (!/^[0-9]{1,9}-(LP|CB|SC|OR|PT|TJ|CH|BE|PD)$/i.test(documento.trim())) {
      throw new Error('El carnet debe incluir hasta 9 dígitos y la extensión de uno de los 9 departamentos.');
    }
    if (!/^(?:[0-9]{3}|[0-9]{4})[A-Z]{3}$/i.test(placa.trim())) {
      throw new Error('La placa debe tener 3 o 4 números seguidos de 3 letras.');
    }
    if (!Array.isArray(fotosCarga) || fotosCarga.length === 0 || fotosCarga.length > 5
      || fotosCarga.some((foto) => !foto)) {
      throw new Error('Adjunta entre 1 y 5 fotos de la carga.');
    }
    if (!Number.isInteger(tiempoEstimadoMinutos)
      || tiempoEstimadoMinutos < 1
      || tiempoEstimadoMinutos > 1440) {
      throw new Error('El tiempo estimado debe estar entre 1 minuto y 24 horas.');
    }
    const idsUnicos = new Set(pedidoIds.map(Number));
    if (idsUnicos.size !== pedidoIds.length || pedidoIds.some((id) => !Number.isSafeInteger(Number(id)) || Number(id) <= 0)) {
      throw new Error('La selección de pedidos no es válida.');
    }

    const subidas = await Promise.allSettled(pedidoIds.map(async (pedidoId) => {
      const referencia = `pedido-${pedidoId}`;
      const resultados = await Promise.allSettled([
        ...fotosCarga.map((foto, indice) => (
          evidenciasRepository.subir(foto, indice === 0 ? 'foto' : 'extra', referencia)
        )),
        evidenciasRepository.subir(firma, 'firma', referencia),
      ]);
      const rutas = resultados
        .filter((resultado) => resultado.status === 'fulfilled')
        .map((resultado) => resultado.value);
      const fallo = resultados.find((resultado) => resultado.status === 'rejected');

      if (fallo) {
        const detalleFallo = fallo.reason instanceof Error
          ? fallo.reason.message
          : String(fallo.reason);
        try {
          await evidenciasRepository.eliminarVarias(rutas);
        } catch (errorLimpieza) {
          throw new Error(
            `No se pudieron subir todas las evidencias (${detalleFallo}) ni limpiar las que sí se subieron (${errorLimpieza.message}).`,
            { cause: errorLimpieza }
          );
        }
        throw fallo.reason;
      }

      const rutasEvidencias = resultados.map((resultado) => resultado.value);
      return {
        pedidoId,
        foto: rutasEvidencias[0],
        fotosExtra: rutasEvidencias.slice(1, -1),
        firma: rutasEvidencias[rutasEvidencias.length - 1],
      };
    }));
    const evidenciasSubidas = subidas
      .filter((resultado) => resultado.status === 'fulfilled')
      .map((resultado) => resultado.value);
    const rutasSubidas = evidenciasSubidas.flatMap((evidencia) => [
      evidencia.foto,
      ...evidencia.fotosExtra,
      evidencia.firma,
    ].filter(Boolean));
    const falloSubida = subidas.find((resultado) => resultado.status === 'rejected');

    const limpiarEvidencias = async () => {
      if (rutasSubidas.length > 0) await evidenciasRepository.eliminarVarias(rutasSubidas);
    };

    if (falloSubida) {
      try {
        await limpiarEvidencias();
      } catch (errorLimpieza) {
        const detalleSubida = falloSubida.reason instanceof Error
          ? falloSubida.reason.message
          : String(falloSubida.reason);
        throw new Error(
          `No se pudieron subir todas las evidencias (${detalleSubida}) ni limpiar las que sí se subieron (${errorLimpieza.message}).`,
          { cause: errorLimpieza }
        );
      }
      throw falloSubida.reason;
    }

    let data;
    let error;
    try {
      ({ data, error } = await supabase.rpc('registrar_despacho_externo', {
        p_pedido_ids: pedidoIds.map(Number),
        p_sucursal_id: Number(sucursalId),
        p_transportista_nombre: nombre.trim(),
        p_transportista_documento: documento.trim().toUpperCase(),
        p_transportista_placa: placa.trim().toUpperCase(),
        p_foto_urls: evidenciasSubidas.map((evidencia) => evidencia.foto),
        p_fotos_extra_urls: evidenciasSubidas.map((evidencia) => evidencia.fotosExtra),
        p_firma_urls: evidenciasSubidas.map((evidencia) => evidencia.firma),
        p_tiempo_estimado_minutos: tiempoEstimadoMinutos,
      }));
    } catch (errorRpc) {
      throw new Error(
        `No se pudo confirmar el resultado del retiro externo (${mensajeErrorDespachoExterno(errorRpc)}). Verifica la lista antes de volver a intentarlo.`,
        { cause: errorRpc }
      );
    }

    if (error) {
      try {
        await limpiarEvidencias();
      } catch (errorLimpieza) {
        throw new Error(
          `No se pudo registrar el retiro externo (${mensajeErrorDespachoExterno(error)}) ni limpiar las evidencias subidas (${errorLimpieza.message}).`,
          { cause: errorLimpieza }
        );
      }
      throw new Error(mensajeErrorDespachoExterno(error), { cause: error });
    }
    return data;
  },

  // Avanzar el estado del pedido (planta / despachador / admin)
  async actualizarEstado(id, estado) {
    const { data, error } = await supabase
      .from('pedidos')
      .update({ estado })
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  async actualizarTiempoPreparacionDeFecha(fecha, tiempoEstimadoMinutos) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha || '')) {
      throw new Error('Selecciona una fecha válida.');
    }
    if (!Number.isInteger(tiempoEstimadoMinutos)
      || tiempoEstimadoMinutos < 1
      || tiempoEstimadoMinutos > 1440) {
      throw new Error('El tiempo estimado debe estar entre 1 y 1440 minutos.');
    }

    const { data, error } = await supabase.rpc('actualizar_tiempo_preparacion_pedidos_fecha', {
      p_fecha: fecha,
      p_tiempo_estimado_minutos: tiempoEstimadoMinutos,
    });
    if (error) throw error;
    const cantidadActualizada = Number(data);
    if (!Number.isSafeInteger(cantidadActualizada) || cantidadActualizada < 0) {
      throw new Error('No se pudo confirmar cuántos pedidos recibieron el tiempo estimado.');
    }
    return cantidadActualizada;
  },

  // Solo el dueño puede cancelar un pedido pendiente de una sucursal asignada.
  async cancelar(id, motivo) {
    const { error } = await supabase.rpc('cancelar_pedido', {
      p_pedido_id: id,
      p_motivo: motivo,
    });
    if (error) throw error;
  },

  async cancelarEmergenciaSucursal(pedidoId) {
    const { error } = await supabase.rpc('cancelar_emergencia_sucursal', {
      p_pedido_id: pedidoId,
    });
    if (error) throw error;
  },

  // Recibir el pedido dejando comprobante: quien recibio, cuantas
  // unidades, foto y firma. Sin foto o sin firma no se puede cerrar.
  async confirmarRecepcion(pedidoId, datos) {
    const { unidades_recibidas, observaciones, recibido_por, foto, firma, ubicacion, fotosExtra, fotosEntrega } = datos;
    const entregaMultiple = (fotosEntrega || []).filter(Boolean);
    if (entregaMultiple.length > 10) {
      throw new Error('Solo se permiten 10 fotos de la entrega.');
    }
    const fotoPrincipal = entregaMultiple.length > 0 ? entregaMultiple[0] : foto;
    const fotosAdicionales = entregaMultiple.length > 0
      ? entregaMultiple.slice(1)
      : (fotosExtra || []);
    if (fotosAdicionales.length > 9 && entregaMultiple.length > 0) {
      throw new Error('Solo se permiten 10 fotos de la entrega.');
    }

    // Primero suben las pruebas, y recien despues se confirma.
    // Si el confirmarse falla, quedan huerfanas pero el pedido
    // sigue abierto, que es lo importante.
    let rutas;
    let rutasExtra = [];
    try {
      rutas = await evidenciasRepository.subirVarias({
        foto: fotoPrincipal && { archivo: fotoPrincipal, tipo: 'foto', referencia: `pedido-${pedidoId}` },
        firma: firma && { archivo: firma, tipo: 'firma', referencia: `pedido-${pedidoId}` },
      });
      rutasExtra = await evidenciasRepository.subirFotosExtra(fotosAdicionales, `pedido-${pedidoId}`);
    } catch (err) {
      throw new Error('No se pudo subir la evidencia: ' + (err.message || 'revisa tu conexión'), { cause: err });
    }

    const { data, error } = await supabase.rpc('confirmar_recepcion_pedido', {
      p_pedido_id: pedidoId,
      p_unidades_recibidas: Number(unidades_recibidas),
      p_foto_url: rutas.foto ?? null,
      p_firma_url: rutas.firma ?? null,
      p_recibido_por: recibido_por?.trim() || null,
      p_observaciones: observaciones?.trim() || null,
      p_latitude: ubicacion?.lat ?? null,
      p_longitud: ubicacion?.longitude ?? null,
      p_fotos_extra: rutasExtra,
    });

    if (error) throw error;
    return data;
  },

  // Ver la foto o la firma. Los archivos son privados, asi que
  // la base entrega un enlace que dura unos minutos.
  async verEvidencia(ruta) {
    return evidenciasRepository.url(ruta);
  },
};
