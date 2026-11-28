import { supabase } from '../config/supabaseClient';

export const TIPOS_ARCHIVO_PERSONAL = {
  PEDIDOS: 'PEDIDO',
  REPORTES_ROSTICERO: 'REPORTE_ROSTICERO',
  PLANILLAS_COMPRAS: 'PLANILLA_COMPRAS',
  PLANILLAS_VENTAS_SUCURSAL: 'PLANILLA_VENTAS_SUCURSAL',
  PLANILLAS_VENTAS_SEMANAL: 'PLANILLA_VENTAS_SEMANAL',
  INVENTARIOS_SUCURSAL: 'INVENTARIO_SUCURSAL',
  RECEPCIONES_PLANTA: 'RECEPCION_PLANTA',
};

export const archivoPersonalRepository = {
  async listarIds(tipo) {
    const { data, error } = await supabase
      .from('archivos_personales')
      .select('registro_id')
      .eq('tipo_registro', tipo);
    if (error) throw error;
    return new Set((data || []).map((registro) => registro.registro_id));
  },

  async archivar(tipo, registroId) {
    const { error } = await supabase.rpc('archivar_registro_personal', {
      p_tipo_registro: tipo,
      p_registro_id: String(registroId),
    });
    if (error) throw error;
  },

  async restaurar(tipo, registroId) {
    const { error } = await supabase.rpc('restaurar_registro_personal', {
      p_tipo_registro: tipo,
      p_registro_id: String(registroId),
    });
    if (error) throw error;
  },
};
