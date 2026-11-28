-- Ejecutar manualmente en Supabase SQL Editor.
-- Usa el reporte activo de Rosticero como fuente del stock rostizado
-- y sincroniza las ventas de la sucursal en pollos_vendidos_sistema.
-- inventario_sucursal.pollos_rostizados queda como saldo teorico: total del
-- reporte menos ventas del sistema.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.reportes_rosticero'::regclass
       AND conname = 'reportes_rosticero_saldo_final_valido'
  ) THEN
    ALTER TABLE public.reportes_rosticero
      ADD CONSTRAINT reportes_rosticero_saldo_final_valido
      CHECK (
        saldo_inicio_dia >= 0
        AND ingresos_dia >= 0
        AND saldo_final_dia >= 0
        AND saldo_final_dia <= saldo_inicio_dia + ingresos_dia
      ) NOT VALID;
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_reportes_rosticero_stock_activo
  ON public.reportes_rosticero (
    sucursal_id, fecha, actualizado_en DESC, creado_en DESC, id DESC
  )
  WHERE archivado IS FALSE;

-- Conserva el registro de ventas aplicadas y su reversa, pero valida contra
-- Rosticero en vez de bloquearse por un saldo antiguo de inventario_sucursal.
CREATE OR REPLACE FUNCTION public.aplicar_venta_a_stock_sucursal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_planilla_id INTEGER;
  v_sucursal_id INTEGER;
  v_fecha DATE;
  v_unidades_nuevas INTEGER;
  v_unidades_aplicadas INTEGER := 0;
  v_diferencia INTEGER;
  v_aplica_desde DATE;
  v_reporte public.reportes_rosticero%ROWTYPE;
  v_reporte_encontrado BOOLEAN;
  v_stock_total INTEGER;
  v_ventas_totales INTEGER;
  v_disponible INTEGER;
  v_venta_adicional INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_planilla_id := OLD.id;
    v_sucursal_id := OLD.sucursal_id;
    v_fecha := OLD.fecha;
    v_unidades_nuevas := 0;
  ELSE
    v_planilla_id := NEW.id;
    v_sucursal_id := NEW.sucursal_id;
    v_fecha := NEW.fecha;
    v_unidades_nuevas := NEW.unidades;
  END IF;

  IF TG_OP = 'UPDATE'
     AND (OLD.sucursal_id IS DISTINCT FROM NEW.sucursal_id
       OR OLD.fecha IS DISTINCT FROM NEW.fecha)
     AND EXISTS (
       SELECT 1
         FROM public.stock_ventas_sucursal_aplicadas a
        WHERE a.planilla_venta_id = OLD.id
     ) THEN
    RAISE EXCEPTION 'No se puede mover una venta que ya afecto el inventario a otra sucursal o fecha.';
  END IF;

  SELECT c.aplica_desde
    INTO v_aplica_desde
    FROM public.stock_ventas_sucursal_config c
   WHERE c.id = TRUE;
  IF v_aplica_desde IS NULL
     OR v_fecha < v_aplica_desde
     OR v_fecha <> (now() AT TIME ZONE 'America/La_Paz')::DATE THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('stock-sucursal-' || v_sucursal_id || '-' || v_fecha, 0)
  );

  SELECT a.unidades
    INTO v_unidades_aplicadas
    FROM public.stock_ventas_sucursal_aplicadas a
   WHERE a.planilla_venta_id = v_planilla_id
   FOR UPDATE;

  v_unidades_aplicadas := COALESCE(v_unidades_aplicadas, 0);
  v_diferencia := v_unidades_nuevas - v_unidades_aplicadas;

  IF v_diferencia <> 0 THEN
    SELECT *
      INTO v_reporte
      FROM public.reportes_rosticero rr
     WHERE rr.sucursal_id = v_sucursal_id
       AND rr.fecha = v_fecha
       AND rr.archivado IS FALSE
     ORDER BY rr.actualizado_en DESC, rr.creado_en DESC, rr.id DESC
     LIMIT 1
     FOR UPDATE;
    v_reporte_encontrado := FOUND;

    IF NOT v_reporte_encontrado AND v_unidades_nuevas > 0 THEN
      RAISE EXCEPTION 'No hay un reporte activo de Rosticero para esta sucursal y fecha.';
    END IF;

    IF v_reporte_encontrado THEN
      v_stock_total := COALESCE(v_reporte.saldo_inicio_dia, 0)
        + COALESCE(v_reporte.ingresos_dia, 0);

      IF v_unidades_nuevas > 0
         AND COALESCE(v_reporte.saldo_final_dia, 0) > v_stock_total THEN
        RAISE EXCEPTION 'El saldo final del reporte (%) supera el total para hornear (%). Corrige el reporte antes de guardar ventas.',
          v_reporte.saldo_final_dia, v_stock_total;
      END IF;

      IF TG_OP = 'DELETE' THEN
        SELECT COALESCE(SUM(pv.unidades), 0)::INTEGER
          INTO v_ventas_totales
          FROM public.planilla_ventas pv
         WHERE pv.sucursal_id = v_sucursal_id
           AND pv.fecha = v_fecha
           AND pv.id <> v_planilla_id;
      ELSE
        SELECT COALESCE(SUM(pv.unidades), 0)::INTEGER
          INTO v_ventas_totales
          FROM public.planilla_ventas pv
         WHERE pv.sucursal_id = v_sucursal_id
           AND pv.fecha = v_fecha;
      END IF;

      IF v_unidades_nuevas > 0 AND v_ventas_totales > v_stock_total THEN
        v_disponible := GREATEST(v_stock_total - v_unidades_aplicadas, 0);
        v_venta_adicional := GREATEST(v_unidades_nuevas - v_unidades_aplicadas, 0);
        RAISE EXCEPTION 'Stock rostizado insuficiente. Disponibles: %, venta adicional: %.',
          v_disponible, v_venta_adicional;
      END IF;

      IF TG_OP <> 'DELETE'
         AND COALESCE(v_reporte.saldo_final_dia, 0) <= v_stock_total
         AND v_ventas_totales <= v_stock_total THEN
        UPDATE public.reportes_rosticero
           SET pollos_vendidos_sistema = v_ventas_totales
         WHERE id = v_reporte.id;
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.stock_ventas_sucursal_aplicadas
     WHERE planilla_venta_id = v_planilla_id;
    RETURN OLD;
  END IF;

  INSERT INTO public.stock_ventas_sucursal_aplicadas (
    planilla_venta_id, sucursal_id, fecha, unidades, actualizado_en
  )
  VALUES (v_planilla_id, v_sucursal_id, v_fecha, v_unidades_nuevas, now())
  ON CONFLICT (planilla_venta_id) DO UPDATE SET
    sucursal_id = EXCLUDED.sucursal_id,
    fecha = EXCLUDED.fecha,
    unidades = EXCLUDED.unidades,
    actualizado_en = now();

  RETURN NEW;
END;
$$;

-- El trigger BEFORE DELETE existente elimina primero el registro aplicado
-- (que referencia la planilla); este trigger sincroniza luego los saldos.
CREATE OR REPLACE FUNCTION public.sincronizar_reporte_rosticero_despues_eliminar_venta()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reporte public.reportes_rosticero%ROWTYPE;
  v_ventas_totales INTEGER;
  v_stock_total INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtextextended('stock-sucursal-' || OLD.sucursal_id || '-' || OLD.fecha, 0)
  );

  SELECT *
    INTO v_reporte
    FROM public.reportes_rosticero rr
   WHERE rr.sucursal_id = OLD.sucursal_id
     AND rr.fecha = OLD.fecha
     AND rr.archivado IS FALSE
   ORDER BY rr.actualizado_en DESC, rr.creado_en DESC, rr.id DESC
   LIMIT 1
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN OLD;
  END IF;

  SELECT COALESCE(SUM(pv.unidades), 0)::INTEGER
    INTO v_ventas_totales
    FROM public.planilla_ventas pv
   WHERE pv.sucursal_id = OLD.sucursal_id
     AND pv.fecha = OLD.fecha;

  v_stock_total := COALESCE(v_reporte.saldo_inicio_dia, 0)
    + COALESCE(v_reporte.ingresos_dia, 0);

  IF COALESCE(v_reporte.saldo_final_dia, 0) <= v_stock_total
     AND v_ventas_totales <= v_stock_total THEN
    UPDATE public.reportes_rosticero
       SET pollos_vendidos_sistema = v_ventas_totales
     WHERE id = v_reporte.id;
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS planilla_ventas_sincronizar_reporte_stock ON public.planilla_ventas;
CREATE TRIGGER planilla_ventas_sincronizar_reporte_stock
  AFTER DELETE ON public.planilla_ventas
  FOR EACH ROW
  EXECUTE FUNCTION public.sincronizar_reporte_rosticero_despues_eliminar_venta();

CREATE OR REPLACE FUNCTION public.sincronizar_ventas_sistema_rosticero()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_unidades INTEGER;
  v_stock_total INTEGER;
  v_nombre TEXT;
BEGIN
  SELECT pv.unidades
    INTO v_unidades
    FROM public.planilla_ventas pv
   WHERE pv.sucursal_id = NEW.sucursal_id
     AND pv.fecha = NEW.fecha;

  v_stock_total := COALESCE(NEW.saldo_inicio_dia, 0)
    + COALESCE(NEW.ingresos_dia, 0);

  IF FOUND THEN
    IF v_unidades > v_stock_total THEN
      RAISE EXCEPTION 'Las ventas registradas (%) superan el stock rostizado del reporte (%). Corrige el reporte antes de guardarlo.',
        v_unidades, v_stock_total;
    END IF;
    NEW.pollos_vendidos_sistema := v_unidades;
  ELSE
    NEW.pollos_vendidos_sistema := NULL;
  END IF;

  IF COALESCE(NEW.saldo_final_dia, 0) <= v_stock_total THEN
    SELECT pu.nombre_completo
      INTO v_nombre
      FROM public.perfiles_usuario pu
     WHERE pu.usuario_id = auth.uid();

    UPDATE public.inventario_sucursal
       SET pollos_rostizados = v_stock_total - COALESCE(v_unidades, 0),
           actualizado_por = auth.uid(),
           actualizado_por_nombre = v_nombre,
           actualizado_en = now()
     WHERE sucursal_id = NEW.sucursal_id
       AND fecha = NEW.fecha;
  END IF;

  NEW.actualizado_en := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reportes_rosticero_sincronizar_ventas ON public.reportes_rosticero;
CREATE TRIGGER reportes_rosticero_sincronizar_ventas
  BEFORE INSERT OR UPDATE OF
    sucursal_id, fecha, saldo_inicio_dia, ingresos_dia,
    saldo_final_dia, pollos_vendidos_sistema
  ON public.reportes_rosticero
  FOR EACH ROW
  EXECUTE FUNCTION public.sincronizar_ventas_sistema_rosticero();

CREATE OR REPLACE FUNCTION public.registrar_venta_sucursal(
  p_sucursal_id INTEGER,
  p_fecha DATE,
  p_unidades INTEGER,
  p_transacciones INTEGER,
  p_importe_bs NUMERIC
)
RETURNS public.planilla_ventas
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_perfil public.perfiles_usuario%ROWTYPE;
  v_registro public.planilla_ventas%ROWTYPE;
  v_reporte public.reportes_rosticero%ROWTYPE;
  v_rol TEXT := public.get_user_rol();
  v_planilla_encontrada BOOLEAN;
  v_reporte_encontrado BOOLEAN := FALSE;
  v_ventas_previas INTEGER := 0;
  v_stock_total INTEGER;
  v_disponible INTEGER;
  v_venta_adicional INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sesion requerida';
  END IF;

  SELECT pu.* INTO v_perfil
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid();

  IF v_perfil.id IS NULL THEN
    RAISE EXCEPTION 'Perfil no encontrado';
  END IF;
  IF p_sucursal_id IS NULL OR p_sucursal_id < 1 THEN
    RAISE EXCEPTION 'Sucursal invalida';
  END IF;
  IF p_fecha IS NULL OR p_fecha > (now() AT TIME ZONE 'America/La_Paz')::DATE THEN
    RAISE EXCEPTION 'Fecha invalida';
  END IF;
  IF p_unidades IS NULL OR p_unidades < 0
     OR p_transacciones IS NULL OR p_transacciones < 0
     OR p_importe_bs IS NULL OR p_importe_bs < 0 THEN
    RAISE EXCEPTION 'Los valores deben ser iguales o mayores a cero';
  END IF;
  IF NOT (
    v_rol IN ('administrador', 'superadmin', 'superadministrador')
    OR (v_rol = 'sucursal' AND p_sucursal_id = public.get_user_sucursal())
  ) THEN
    RAISE EXCEPTION 'No puedes registrar ventas para esta sucursal';
  END IF;

  SELECT *
    INTO v_registro
    FROM public.planilla_ventas
   WHERE fecha = p_fecha
     AND sucursal_id = p_sucursal_id
   FOR UPDATE;
  v_planilla_encontrada := FOUND;

  IF NOT v_planilla_encontrada THEN
    RAISE EXCEPTION 'Primero inicia la planilla de ventas del dia';
  END IF;
  IF v_registro.cerrada_en IS NOT NULL THEN
    RAISE EXCEPTION 'La planilla de ventas esta cerrada; no puedes modificarla';
  END IF;
  IF v_registro.iniciada_en IS NULL THEN
    RAISE EXCEPTION 'Primero inicia la planilla de ventas del dia';
  END IF;

  v_ventas_previas := COALESCE(v_registro.unidades, 0);

  SELECT *
    INTO v_reporte
    FROM public.reportes_rosticero rr
   WHERE rr.sucursal_id = p_sucursal_id
     AND rr.fecha = p_fecha
     AND rr.archivado IS FALSE
   ORDER BY rr.actualizado_en DESC, rr.creado_en DESC, rr.id DESC
   LIMIT 1
   FOR UPDATE;
  v_reporte_encontrado := FOUND;

  IF v_reporte_encontrado THEN
    v_stock_total := COALESCE(v_reporte.saldo_inicio_dia, 0)
      + COALESCE(v_reporte.ingresos_dia, 0);

    IF COALESCE(v_reporte.saldo_final_dia, 0) > v_stock_total THEN
      RAISE EXCEPTION 'El saldo final del reporte (%) supera el total para hornear (%). Corrige el saldo inicial o los ingresos del reporte antes de guardar ventas.',
        v_reporte.saldo_final_dia, v_stock_total;
    END IF;

    IF p_unidades > 0 THEN
      v_disponible := GREATEST(v_stock_total - v_ventas_previas, 0);
      v_venta_adicional := GREATEST(p_unidades - v_ventas_previas, 0);

      IF v_venta_adicional > v_disponible THEN
        RAISE EXCEPTION 'Stock rostizado insuficiente. Disponibles: %, venta adicional: %.',
          v_disponible, v_venta_adicional;
      END IF;
    END IF;
  ELSIF p_unidades > 0 THEN
    RAISE EXCEPTION 'No hay un reporte activo de Rosticero para esta sucursal y fecha.';
  END IF;

  INSERT INTO public.planilla_ventas (
    fecha, sucursal_id, unidades, transacciones, importe_bs,
    creado_por, iniciada_en, iniciada_por
  )
  VALUES (
    p_fecha, p_sucursal_id, p_unidades, p_transacciones, p_importe_bs,
    v_perfil.id, now(), v_perfil.id
  )
  ON CONFLICT (fecha, sucursal_id)
  DO UPDATE SET
    unidades = EXCLUDED.unidades,
    transacciones = EXCLUDED.transacciones,
    importe_bs = EXCLUDED.importe_bs,
    creado_por = EXCLUDED.creado_por,
    actualizado_en = now()
  RETURNING * INTO v_registro;

  IF v_reporte_encontrado THEN
    UPDATE public.reportes_rosticero
       SET pollos_vendidos_sistema = p_unidades
     WHERE id = v_reporte.id;
  END IF;

  RETURN v_registro;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_venta_sucursal(
  INTEGER, DATE, INTEGER, INTEGER, NUMERIC
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_venta_sucursal(
  INTEGER, DATE, INTEGER, INTEGER, NUMERIC
) TO authenticated;

REVOKE ALL ON FUNCTION public.sincronizar_ventas_sistema_rosticero()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.aplicar_venta_a_stock_sucursal()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sincronizar_reporte_rosticero_despues_eliminar_venta()
  FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
