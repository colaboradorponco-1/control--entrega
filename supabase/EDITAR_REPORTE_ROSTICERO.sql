-- Ejecutar manualmente en Supabase SQL Editor despues de
-- VENTAS_STOCK_ROSTICERO.sql.
-- Permite al rosticero corregir un reporte propio sin borrarlo ni duplicarlo.

BEGIN;

CREATE OR REPLACE FUNCTION public.actualizar_reporte_rosticero(
  p_reporte_id BIGINT,
  p_hora_ingreso TIME,
  p_saldo_inicio_dia INTEGER,
  p_ingresos_dia INTEGER,
  p_saldo_final_dia INTEGER,
  p_obs_pollos_enfermos BOOLEAN,
  p_obs_pollos_pequenos BOOLEAN,
  p_obs_otros BOOLEAN,
  p_observaciones_detalle TEXT,
  p_cajero TEXT,
  p_supervisor TEXT,
  p_firma_url TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reporte public.reportes_rosticero%ROWTYPE;
  v_stock_total INTEGER;
  v_ventas_sistema INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sesion requerida';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.perfiles_usuario pu
      JOIN public.roles r ON r.id = pu.rol_id
     WHERE pu.usuario_id = auth.uid()
       AND r.nombre = 'rosticero'
  ) THEN
    RAISE EXCEPTION 'Solo el rol rosticero puede modificar reportes.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_reporte
    FROM public.reportes_rosticero rr
   WHERE rr.id = p_reporte_id
     AND rr.creado_por = auth.uid()
     AND rr.archivado IS FALSE
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontro un reporte activo propio para modificar.';
  END IF;

  IF p_saldo_inicio_dia IS NULL OR p_saldo_inicio_dia < 0
     OR p_ingresos_dia IS NULL OR p_ingresos_dia < 0
     OR p_saldo_final_dia IS NULL OR p_saldo_final_dia < 0 THEN
    RAISE EXCEPTION 'Los saldos e ingresos deben ser iguales o mayores a cero.';
  END IF;

  v_stock_total := p_saldo_inicio_dia + p_ingresos_dia;
  IF p_saldo_final_dia > v_stock_total THEN
    RAISE EXCEPTION 'El saldo final (%) no puede superar el total para hornear (%).',
      p_saldo_final_dia, v_stock_total;
  END IF;

  SELECT COALESCE(pv.unidades, 0)
    INTO v_ventas_sistema
    FROM public.planilla_ventas pv
   WHERE pv.sucursal_id = v_reporte.sucursal_id
     AND pv.fecha = v_reporte.fecha;

  IF FOUND AND v_ventas_sistema > v_stock_total THEN
    RAISE EXCEPTION 'Las ventas registradas (%) superan el stock del reporte (%).',
      v_ventas_sistema, v_stock_total;
  END IF;

  UPDATE public.reportes_rosticero
     SET hora_ingreso = p_hora_ingreso,
         saldo_inicio_dia = p_saldo_inicio_dia,
         ingresos_dia = p_ingresos_dia,
         saldo_final_dia = p_saldo_final_dia,
         obs_pollos_enfermos = COALESCE(p_obs_pollos_enfermos, FALSE),
         obs_pollos_pequenos = COALESCE(p_obs_pollos_pequenos, FALSE),
         obs_otros = COALESCE(p_obs_otros, FALSE),
         observaciones_detalle = p_observaciones_detalle,
         cajero = p_cajero,
         supervisor = p_supervisor,
         firma_url = COALESCE(p_firma_url, v_reporte.firma_url),
         actualizado_en = now()
   WHERE id = p_reporte_id;
END;
$$;

REVOKE ALL ON FUNCTION public.actualizar_reporte_rosticero(
  BIGINT, TIME, INTEGER, INTEGER, INTEGER, BOOLEAN, BOOLEAN, BOOLEAN,
  TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_reporte_rosticero(
  BIGINT, TIME, INTEGER, INTEGER, INTEGER, BOOLEAN, BOOLEAN, BOOLEAN,
  TEXT, TEXT, TEXT, TEXT
) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
