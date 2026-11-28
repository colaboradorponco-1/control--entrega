import { supabase } from '../config/supabaseClient';
import { proveedoresRepository } from './proveedoresRepository';
import { esColumnaFaltante } from './columnaFalta';

export const planillaRepository = {
  async listarSucursales() {
    const { data, error } = await supabase
      .from('sucursales')
      .select('id, nombre, sector')
      .order('sector', { ascending: true })
      .order('nombre', { ascending: true });
    if (error) throw error;
    return data || [];
  },

  async listarProveedores() {
    return proveedoresRepository.listar();
  },

  // Compras y costos promedio de la semana: reporte desde recepcion_pollo
  async comprasSemana({ desde, hasta }) {
    const consultar = (campos) => supabase
      .from('recepcion_pollo')
      .select(campos)
      .gte('fecha', desde)
      .lte('fecha', hasta)
      .order('fecha', { ascending: true });
    const camposBase = 'id, fecha, kilos, unidades, precio_por_kilo, total_monto, numero_recibo, proveedor_id, proveedores ( nombre )';
    let { data, error } = await consultar(`${camposBase}, origen_registro`);
    if (error && esColumnaFaltante(error.message)) {
      ({ data, error } = await consultar(camposBase));
      if (!error) data = (data || []).map((compra) => ({ ...compra, origen_registro: 'PLANTA' }));
    }
    if (error) throw error;
    return data || [];
  },

  async crearCompraManual({ fecha, proveedorId, numeroRecibo, kilos, unidades, precioPorKilo, creadoPor }) {
    const { data, error } = await supabase
      .from('recepcion_pollo')
      .insert({
        fecha,
        proveedor_id: Number(proveedorId),
        numero_recibo: numeroRecibo.trim(),
        kilos: Number(kilos),
        unidades: Number(unidades),
        precio_por_kilo: Number(precioPorKilo),
        creado_por: creadoPor ?? null,
        origen_registro: 'MANUAL',
      })
      .select('id')
      .single();
    if (error) throw error;
    return data;
  },

  async actualizarCompra({ id, fecha, proveedorId, numeroRecibo, kilos, unidades, precioPorKilo }) {
    const { data, error } = await supabase
      .from('recepcion_pollo')
      .update({
        fecha,
        proveedor_id: Number(proveedorId),
        numero_recibo: numeroRecibo.trim(),
        kilos: Number(kilos),
        unidades: Number(unidades),
        precio_por_kilo: Number(precioPorKilo),
      })
      .eq('id', id)
      .select('id')
      .single();
    if (error) throw error;
    return data;
  },

  async listarVentas({ desde, hasta }) {
    const { data, error } = await supabase
      .from('planilla_ventas')
      .select('id, fecha, sucursal_id, unidades, transacciones, importe_bs')
      .gte('fecha', desde)
      .lte('fecha', hasta);
    if (error) throw error;
    return data || [];
  },

  async listarVentasSucursal({ sucursalId, desde, hasta }) {
    let consultaCompleta = supabase
      .from('planilla_ventas')
      .select('fecha, sucursal_id, unidades, transacciones, importe_bs, actualizado_en, iniciada_en, cerrada_en')
      .eq('sucursal_id', Number(sucursalId));
    if (desde) consultaCompleta = consultaCompleta.gte('fecha', desde);
    if (hasta) consultaCompleta = consultaCompleta.lte('fecha', hasta);
    let { data, error } = await consultaCompleta.order('fecha', { ascending: false });
    if (!error) return data || [];

    let consultaBase = supabase
      .from('planilla_ventas')
      .select('fecha, sucursal_id, unidades, transacciones, importe_bs, actualizado_en')
      .eq('sucursal_id', Number(sucursalId));
    if (desde) consultaBase = consultaBase.gte('fecha', desde);
    if (hasta) consultaBase = consultaBase.lte('fecha', hasta);
    ({ data, error } = await consultaBase.order('fecha', { ascending: false }));
    if (error) throw error;
    return data || [];
  },

  async obtenerVentaSucursal({ sucursalId, fecha }) {
    if (!sucursalId || !fecha) return null;

    let { data, error } = await supabase
      .from('planilla_ventas')
      .select('fecha, sucursal_id, unidades, transacciones, importe_bs, actualizado_en, iniciada_en, cerrada_en')
      .eq('sucursal_id', Number(sucursalId))
      .eq('fecha', fecha)
      .maybeSingle();

    if (!error) return data || null;

    ({ data, error } = await supabase
      .from('planilla_ventas')
      .select('fecha, sucursal_id, unidades, transacciones, importe_bs, actualizado_en')
      .eq('sucursal_id', Number(sucursalId))
      .eq('fecha', fecha)
      .maybeSingle());
    if (error) throw error;
    return data || null;
  },

  async listarVentasSucursales({ sucursalIds, desde, hasta }) {
    if (!sucursalIds?.length) return [];
    let consulta = supabase
      .from('planilla_ventas')
      .select('fecha, sucursal_id, unidades, transacciones, importe_bs, actualizado_en');
    if (desde) consulta = consulta.gte('fecha', desde);
    if (hasta) consulta = consulta.lte('fecha', hasta);
    const { data, error } = await consulta
      .in('sucursal_id', sucursalIds.map(Number))
      .order('fecha', { ascending: false });
    if (error) throw error;
    return data || [];
  },

  async registrarVentaSucursal({ sucursalId, fecha, unidades, transacciones, importeBs }) {
    const { data, error } = await supabase.rpc('registrar_venta_sucursal', {
      p_sucursal_id: Number(sucursalId),
      p_fecha: fecha,
      p_unidades: Number(unidades),
      p_transacciones: Number(transacciones),
      p_importe_bs: Number(importeBs),
    });
    if (error) throw error;
    return data;
  },

  async iniciarPlanillaVentas({ sucursalId, fecha }) {
    const { data, error } = await supabase.rpc('iniciar_planilla_ventas_sucursal', {
      p_sucursal_id: Number(sucursalId),
      p_fecha: fecha,
    });
    if (error) throw error;
    return data;
  },

  async cerrarPlanillaVentas({ sucursalId, fecha }) {
    const { data, error } = await supabase.rpc('cerrar_planilla_ventas_sucursal', {
      p_sucursal_id: Number(sucursalId),
      p_fecha: fecha,
    });
    if (error) throw error;
    return data;
  },

  async reabrirPlanillaVentas({ sucursalId, fecha }) {
    const { data, error } = await supabase.rpc('reabrir_planilla_ventas_sucursal', {
      p_sucursal_id: Number(sucursalId),
      p_fecha: fecha,
    });
    if (error) throw error;
    return data;
  },

  async listarVentasCerradas({ semanaInicio }) {
    const { data, error } = await supabase
      .from('planillas_semanales_cerradas')
      .select('entidad_id')
      .eq('tipo', 'ventas')
      .eq('semana_inicio', semanaInicio)
      .is('reabierta_en', null);
    if (error) throw error;
    return data || [];
  },

  async listarPlanillasVentasGuardadas() {
    const { data, error } = await supabase
      .from('planillas_ventas_semanales')
      .select('semana_inicio, guardada_en')
      .order('semana_inicio', { ascending: false });
    if (error) throw error;
    return data || [];
  },

  async listarCierresVentas() {
    const { data, error } = await supabase
      .from('planillas_semanales_cerradas')
      .select('semana_inicio, entidad_id')
      .eq('tipo', 'ventas')
      .is('reabierta_en', null);
    if (error) throw error;
    return data || [];
  },

  async registrarPlanillaVentasGuardada({ semanaInicio }) {
    const { error } = await supabase.rpc('registrar_planilla_ventas_guardada', {
      p_semana_inicio: semanaInicio,
    });
    if (error) throw error;
  },

  async listarEntregas({ desde, hasta }) {
    const { data, error } = await supabase.rpc('listar_entregas_planilla', {
      p_desde: desde,
      p_hasta: hasta,
    });
    if (error) throw error;
    return data || [];
  },

  async guardarVenta({ fecha, sucursalId, unidades, transacciones, importeBs, creadoPor }) {
    const { data, error } = await supabase
      .from('planilla_ventas')
      .upsert(
        {
          fecha,
          sucursal_id: Number(sucursalId),
          unidades: Number(unidades) || 0,
          transacciones: Number(transacciones) || 0,
          importe_bs: Number(importeBs) || 0,
          creado_por: creadoPor ?? null,
        },
        { onConflict: 'fecha,sucursal_id' }
      )
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  async listarInventario({ desde, hasta }) {
    const { data, error } = await supabase
      .from('planilla_inventario')
      .select('id, fecha, proveedor_id, kilos_ayer, kilos_entrante, kilos_saliente, kilos_hoy')
      .gte('fecha', desde)
      .lte('fecha', hasta);
    if (error) throw error;
    return data || [];
  },

  async listarInventarioPlanta({ desde, hasta }) {
    const { data, error } = await supabase.rpc('listar_inventario_planta_planilla', {
      p_desde: desde,
      p_hasta: hasta,
    });
    if (error) throw error;
    return data || [];
  },

  async listarAjustesInventarioPlanta({ desde, hasta }) {
    const { data, error } = await supabase.rpc('listar_ajustes_inventario_planta', {
      p_desde: desde,
      p_hasta: hasta,
    });
    if (error) throw error;
    return data || [];
  },

  async obtenerFechaInicioInventarioAvicola() {
    const { data, error } = await supabase.rpc('obtener_fecha_inicio_inventario_avicola');
    if (error) throw error;
    return data || null;
  },

  async listarInventarioPorAvicola({ desde, hasta }) {
    const { data, error } = await supabase.rpc('listar_inventario_por_avicola', {
      p_desde: desde,
      p_hasta: hasta,
    });
    if (error) throw error;
    return data || [];
  },

  async iniciarInventarioPorAvicola({ fechaInicio, saldos }) {
    const { error } = await supabase.rpc('iniciar_inventario_por_avicola', {
      p_fecha_inicio: fechaInicio,
      p_saldos: saldos,
    });
    if (error) throw error;
  },

  async obtenerInventarioGlobalActual() {
    const { data, error } = await supabase
      .from('control_inventario_diario')
      .select('fecha, kilos_saldo, unidades_saldo')
      .order('fecha', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  },

  async registrarAjusteInventarioPlanta({ fecha, ajusteKilos, ajusteUnidades, motivo }) {
    const { error } = await supabase.rpc('registrar_ajuste_inventario_planta', {
      p_fecha: fecha,
      p_ajuste_kilos: Number(ajusteKilos) || 0,
      p_ajuste_unidades: Number(ajusteUnidades) || 0,
      p_motivo: motivo.trim(),
    });
    if (error) throw error;
  },

  async guardarInventario({ fecha, proveedorId, kilosAyer, kilosEntrante, kilosSaliente, creadoPor }) {
    const { data, error } = await supabase
      .from('planilla_inventario')
      .upsert(
        {
          fecha,
          proveedor_id: Number(proveedorId),
          kilos_ayer: Number(kilosAyer) || 0,
          kilos_entrante: Number(kilosEntrante) || 0,
          kilos_saliente: Number(kilosSaliente) || 0,
          creado_por: creadoPor ?? null,
        },
        { onConflict: 'fecha,proveedor_id' }
      )
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  async obtenerEstadoCerrado({ tipo, entidadId, semanaInicio }) {
    const { data, error } = await supabase
      .from('planillas_semanales_cerradas')
      .select('tipo')
      .eq('tipo', tipo)
      .eq('entidad_id', Number(entidadId))
      .eq('semana_inicio', semanaInicio)
      .is('reabierta_en', null)
      .maybeSingle();
    if (error) throw error;
    return Boolean(data);
  },

  async cerrarPlantilla({ tipo, entidadId, semanaInicio }) {
    const { error } = await supabase.rpc('cerrar_plantilla_semanal', {
      p_tipo: tipo,
      p_entidad_id: Number(entidadId),
      p_semana_inicio: semanaInicio,
    });
    if (error) throw error;
  },

  async reabrirPlantilla({ tipo, entidadId, semanaInicio }) {
    const { error } = await supabase.rpc('reabrir_plantilla_semanal', {
      p_tipo: tipo,
      p_entidad_id: Number(entidadId),
      p_semana_inicio: semanaInicio,
    });
    if (error) throw error;
  },
};
