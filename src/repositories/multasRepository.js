import { supabase } from '../config/supabaseClient';

const AREAS_REVISION = [
  ['area_atencion_cliente', 'Atención al cliente'],
  ['area_personal', 'Personal'],
  ['area_comida', 'Comida'],
  ['area_limpieza', 'Limpieza'],
  ['area_infraestructura', 'Infraestructura'],
];

export const multasRepository = {
  async listarPedidosPendientes() {
    const { data, error } = await supabase.rpc('listar_multas_pedidos_pendientes_detallado');
    if (error) throw error;

    return (data || []).map((multa) => ({
      id: multa.pedido_id,
      referencia: `Pedido #${multa.pedido_id}`,
      detalle: multa.es_emergencia ? 'Emergencia de sucursal' : 'Pedido normal del dueño',
      grupo: multa.sucursal_nombre,
      sucursalId: multa.sucursal_id,
      sucursal: multa.sucursal_nombre,
      responsable: multa.duenos_nombre,
      duenoIds: (multa.duenos_ids || []).map(Number),
      fecha: multa.creado_en,
      minutosRetraso: multa.minutos_retraso == null ? null : Number(multa.minutos_retraso),
      monto: Number(multa.monto_multa),
      estado: multa.estado_pedido,
      emergencia: multa.es_emergencia === true,
      cancelada: multa.estado_pedido === 'CANCELADO',
      motivo: multa.motivo_cancelacion,
    }));
  },

  async registrarPagoPedidos(pedidoIds) {
    const { data, error } = await supabase.rpc('registrar_pago_multas_pedidos', {
      p_pedido_ids: pedidoIds.map(Number),
    });
    if (error) throw error;
    return data;
  },

  async quitarDeudaPedidoCancelado(pedidoId) {
    const { data, error } = await supabase.rpc('quitar_deuda_multa_pedido_cancelado', {
      p_pedido_id: Number(pedidoId),
    });
    if (error) throw error;
    return data;
  },

  async listarRevisionesPendientes() {
    const { data, error } = await supabase.rpc('listar_multas_revisiones_pendientes');
    if (error) throw error;

    return (data || []).map((multa) => ({
      id: multa.revision_id,
      referencia: `Multa de revisión #${multa.revision_id}`,
      detalle: multa.titulo,
      duenoId: Number(multa.dueno_id),
      grupo: multa.dueno_nombre,
      sucursal: multa.sucursal_nombre || 'Sin sucursal asignada',
      responsable: multa.dueno_nombre,
      fecha: multa.enviada_dueno_en || multa.creado_en,
      monto: Number(multa.monto_multa),
      areasAfectadas: AREAS_REVISION.every(([campo]) => Object.prototype.hasOwnProperty.call(multa, campo))
        ? AREAS_REVISION.filter(([campo]) => multa[campo] === true).map(([, etiqueta]) => etiqueta)
        : null,
      estado: 'PENDIENTE',
      cancelada: false,
      motivo: '',
    }));
  },

  async registrarPagoRevisiones(revisionIds) {
    const { data, error } = await supabase.rpc('registrar_pago_multas_revisiones', {
      p_revision_ids: revisionIds.map(Number),
    });
    if (error) throw error;
    return data;
  },
};
