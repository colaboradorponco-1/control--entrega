const ESTADOS_FINALIZADOS = ['ENTREGADO', 'CANCELADO', 'RECHAZADO'];
export const HORAS_REPORTE_ENTREGA = 24;
const VENTANA_REPORTE = HORAS_REPORTE_ENTREGA * 60 * 60 * 1000;

export const fechaBoliviaISO = (fecha = new Date()) => {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(fecha);
  const valor = (tipo) => partes.find((parte) => parte.type === tipo)?.value;
  return `${valor('year')}-${valor('month')}-${valor('day')}`;
};

export const puedeEnviarObservacionesEntrega = (recibidoEn, ahora) => {
  if (!recibidoEn) return false;
  const recibido = new Date(recibidoEn).getTime();
  if (!Number.isFinite(recibido)) return false;
  return ahora - recibido <= VENTANA_REPORTE;
};

export const horasRestantesReporte = (recibidoEn, ahora) => {
  if (!recibidoEn) return 0;
  const recibido = new Date(recibidoEn).getTime();
  if (!Number.isFinite(recibido)) return 0;
  const limite = recibido + VENTANA_REPORTE;
  return Math.max(0, Math.ceil((limite - ahora) / (60 * 60 * 1000)));
};

const rangoSemanaBolivia = (fecha = new Date()) => {
  const hoy = fechaBoliviaISO(fecha);
  const [anio, mes, dia] = hoy.split('-').map(Number);
  const cursor = new Date(Date.UTC(anio, mes - 1, dia));
  const desplazamiento = (cursor.getUTCDay() + 6) % 7;
  const lunes = new Date(cursor);
  lunes.setUTCDate(cursor.getUTCDate() - desplazamiento);
  const domingo = new Date(lunes);
  domingo.setUTCDate(lunes.getUTCDate() + 6);
  return {
    desde: lunes.toISOString().slice(0, 10),
    hasta: domingo.toISOString().slice(0, 10),
  };
};

const formatearFechaCorta = (iso) => (
  new Date(`${iso}T12:00:00`).toLocaleDateString('es-BO', { day: '2-digit', month: 'short' })
);

export const calcularResumenPedidosSucursal = (pedidos, ahora = Date.now()) => {
  const esReportePendiente = (pedido) => {
    const recepcion = pedido.pedido_recepciones?.[0];
    return pedido.estado === 'ENTREGADO'
      && Boolean(recepcion?.recibido_en)
      && !pedido.reporte_entrega
      && puedeEnviarObservacionesEntrega(recepcion.recibido_en, ahora);
  };
  const reportesPendientes = pedidos.filter(esReportePendiente);

  const resumen = {
    pendientes: pedidos.filter((pedido) => pedido.estado === 'PENDIENTE').length,
    porRecibir: pedidos.filter((pedido) => ['APROBADO', 'EN_PREPARACION', 'LISTO'].includes(pedido.estado)).length,
    enCamino: pedidos.filter((pedido) => pedido.estado === 'RECOGIDO').length,
    entregados: pedidos.filter((pedido) => pedido.estado === 'ENTREGADO').length,
    rechazados: pedidos.filter((pedido) => ['CANCELADO', 'RECHAZADO'].includes(pedido.estado)).length,
    reportesPendientes: reportesPendientes.length,
  };

  const { desde, hasta } = rangoSemanaBolivia(new Date(ahora));
  const deLaSemana = pedidos.filter((pedido) => pedido.fecha >= desde && pedido.fecha <= hasta);
  const pedidas = deLaSemana.reduce((total, pedido) => total + (Number(pedido.unidades) || 0), 0);
  const recibidas = deLaSemana.reduce(
    (total, pedido) => total + (Number(pedido.pedido_recepciones?.[0]?.unidades_recibidas) || 0),
    0
  );
  const faltantes = deLaSemana.reduce((total, pedido) => {
    const recepcion = pedido.pedido_recepciones?.[0];
    if (!recepcion) return total;
    return total + Math.max(0, (Number(pedido.unidades) || 0) - (Number(recepcion.unidades_recibidas) || 0));
  }, 0);
  const conFaltantes = deLaSemana.filter((pedido) => {
    const recepcion = pedido.pedido_recepciones?.[0];
    return recepcion && Number(recepcion.unidades_recibidas) < Number(pedido.unidades);
  }).length;
  const porcentajeRecibido = pedidas > 0 ? Math.min(100, Math.round((recibidas / pedidas) * 100)) : 0;

  const ordenarPorActualizacion = (a, b) => (
    new Date(b.actualizado_en || b.creado_en || 0) - new Date(a.actualizado_en || a.creado_en || 0)
  );
  const enCamino = pedidos.filter((pedido) => pedido.estado === 'RECOGIDO');
  const activos = pedidos.filter(
    (pedido) => !ESTADOS_FINALIZADOS.includes(pedido.estado)
  );
  const pedidoSeguimiento = enCamino.length
    ? [...enCamino].sort(ordenarPorActualizacion)[0]
    : [...activos].sort(ordenarPorActualizacion)[0] || null;

  return {
    resumen,
    resumenSemana: {
      rango: `${formatearFechaCorta(desde)} – ${formatearFechaCorta(hasta)}`,
      total: deLaSemana.length,
      pedidas,
      recibidas,
      faltantes,
      conFaltantes,
      porcentajeRecibido,
    },
    pedidoSeguimiento,
    pedidoReportePendiente: reportesPendientes[0] || null,
  };
};
