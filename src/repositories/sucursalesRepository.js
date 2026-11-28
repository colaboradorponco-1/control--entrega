import { supabase } from '../config/supabaseClient';

export const sucursalesRepository = {
  async listar() {
    // La columna "activo" (baja logica) viene de
    // PROTEGER_BORRADOS_CON_HISTORIAL.sql. Si todavia no se corrio
    // ese script, se reintenta sin ella para que el listado no se
    // rompa: en ese caso todas las sucursales se consideran activas.
    const pedir = (columnas) =>
      supabase
        .from('sucursales')
        .select(columnas)
        .order('sector', { ascending: true })
        .order('nombre', { ascending: true });

    const { data, error } = await pedir(
      'id, nombre, sector, latitude, longitude, map_url, stock_minimo, activo'
    );

    if (error) {
      const reintento = await pedir('id, nombre, sector, latitude, longitude, map_url, stock_minimo');
      if (!reintento.error) {
        return (reintento.data || []).map((s) => ({ ...s, activo: true }));
      }

      const reintentoBasico = await pedir('id, nombre, sector');
      if (reintentoBasico.error) throw reintentoBasico.error;
      return (reintentoBasico.data || []).map((s) => ({
        ...s,
        latitude: null,
        longitude: null,
        map_url: null,
        stock_minimo: 0,
        activo: true,
      }));
    }

    return data || [];
  },

  async listarSectores() {
    const { data, error } = await supabase
      .from('sucursales')
      .select('sector')
      .order('sector', { ascending: true });

    if (error) throw error;

    return [...new Set((data || []).map((s) => s.sector).filter(Boolean))];
  },

  // Cuenta pedidos ademas de despachos: pedidos.sucursal_id usa ON DELETE RESTRICT.
  async contarUsos(id) {
    const [despachos, pedidos, perfiles] = await Promise.all([
      supabase
        .from('despacho_pollo')
        .select('id', { count: 'exact', head: true })
        .eq('sucursal_id', id),
      supabase
        .from('pedidos')
        .select('id', { count: 'exact', head: true })
        .eq('sucursal_id', id),
      supabase
        .from('perfiles_usuario')
        .select('id', { count: 'exact', head: true })
        .eq('sucursal_id', id),
    ]);

    if (despachos.error) throw despachos.error;
    if (pedidos.error) throw pedidos.error;
    if (perfiles.error) throw perfiles.error;

    return {
      despachos: despachos.count || 0,
      pedidos: pedidos.count || 0,
      usuarios: perfiles.count || 0,
    };
  },

  async crear({ nombre, sector, latitude, longitude, map_url, stock_minimo }) {
    const { data, error } = await supabase
      .from('sucursales')
      .insert([{ nombre, sector, latitude, longitude, map_url, stock_minimo }])
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  async actualizar(id, { nombre, sector, latitude, longitude, map_url, stock_minimo }) {
    const { data, error } = await supabase
      .from('sucursales')
      .update({ nombre, sector, latitude, longitude, map_url, stock_minimo })
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  async eliminar(id) {
    const { error } = await supabase.from('sucursales').delete().eq('id', id);
    if (error) throw error;
  },

  // Dar de baja: la sucursal deja de operar pero no se borra nada
  // de su historial. La base bloquea el borrado si tiene pedidos,
  // duenos, planillas o rutas.
  async cambiarEstado(id, activo) {
    const { error } = await supabase
      .from('sucursales')
      .update({ activo })
      .eq('id', id);
    if (error) throw error;
  },
};
