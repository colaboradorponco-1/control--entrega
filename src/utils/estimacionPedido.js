export const obtenerEstimacionPedido = (pedido, ahora = Date.now()) => {
  const preparacion = pedido.estado === 'EN_PREPARACION';
  const enCamino = pedido.estado === 'RECOGIDO';
  if (!preparacion && !enCamino) return null;

  const fecha = preparacion
    ? pedido.preparacion_estimada_hasta
    : pedido.llegada_estimada_en;
  if (!fecha) return null;

  const timestamp = new Date(fecha).getTime();
  if (!Number.isFinite(timestamp)) return null;

  const minutosRestantes = Math.max(0, Math.ceil((timestamp - ahora) / 60000));
  const hora = new Date(timestamp).toLocaleTimeString('es-BO', {
    timeZone: 'America/La_Paz',
    hour: '2-digit',
    minute: '2-digit',
  });

  return {
    tipo: preparacion ? 'preparacion' : 'llegada',
    minutosRestantes,
    hora,
    vencida: timestamp < ahora,
  };
};
