import { supabase } from '../config/supabaseClient';

export const configuracionMultasRepository = {
  async obtener() {
    const { data, error } = await supabase.rpc('obtener_configuracion_multas');
    if (error) throw error;
    return data;
  },

  async actualizar({ montoPorMinuto, horaCierre }) {
    const { data, error } = await supabase.rpc('actualizar_configuracion_multas', {
      p_monto_por_minuto: Number(montoPorMinuto),
      p_hora_cierre: horaCierre,
    });
    if (error) throw error;
    return data;
  },
};
