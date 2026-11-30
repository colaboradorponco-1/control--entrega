-- Separa los reportes de rosticero por la sucursal asignada al perfil.
-- Ejecutar manualmente en Supabase SQL Editor despues de las migraciones
-- de cuentas activas, reportes, firma y edicion de reportes.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'perfiles_usuario'
       AND column_name = 'sucursal_id'
  ) OR NOT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'reportes_rosticero'
       AND column_name = 'sucursal_id'
  ) OR NOT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'perfiles_usuario'
       AND column_name = 'activo'
  ) OR NOT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'duenos'
       AND column_name = 'activo'
  ) THEN
    RAISE EXCEPTION 'Faltan columnas requeridas. Aplica primero las migraciones de cuentas activas y reportes.';
  END IF;
END;
$$;

DROP POLICY IF EXISTS reportes_rosticero_read ON public.reportes_rosticero;
CREATE POLICY reportes_rosticero_read ON public.reportes_rosticero
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.perfiles_usuario pu
        JOIN public.roles r ON r.id = pu.rol_id
       WHERE pu.usuario_id = auth.uid()
         AND pu.activo IS TRUE
         AND (
           r.nombre IN ('administrador', 'superadmin', 'superadministrador', 'ayudante')
           OR (
             r.nombre = 'rosticero'
             AND pu.sucursal_id IS NOT NULL
             AND reportes_rosticero.sucursal_id = pu.sucursal_id
           )
           OR (
             r.nombre = 'dueno'
             AND EXISTS (
               SELECT 1
                 FROM public.sucursal_duenos sd
                 JOIN public.duenos d ON d.id = sd.dueno_id
                WHERE sd.sucursal_id = reportes_rosticero.sucursal_id
                  AND sd.dueno_id = pu.dueno_id
                  AND d.activo IS TRUE
             )
           )
         )
    )
  );

DROP POLICY IF EXISTS reportes_rosticero_insert ON public.reportes_rosticero;
CREATE POLICY reportes_rosticero_insert ON public.reportes_rosticero
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
        FROM public.perfiles_usuario pu
        JOIN public.roles r ON r.id = pu.rol_id
       WHERE pu.usuario_id = auth.uid()
         AND pu.activo IS TRUE
         AND r.nombre = 'rosticero'
         AND pu.sucursal_id IS NOT NULL
         AND reportes_rosticero.sucursal_id = pu.sucursal_id
    )
  );

DROP POLICY IF EXISTS reportes_rosticero_update ON public.reportes_rosticero;
CREATE POLICY reportes_rosticero_update ON public.reportes_rosticero
  FOR UPDATE TO authenticated
  USING (
    creado_por = auth.uid()
    AND EXISTS (
      SELECT 1
        FROM public.perfiles_usuario pu
        JOIN public.roles r ON r.id = pu.rol_id
       WHERE pu.usuario_id = auth.uid()
         AND pu.activo IS TRUE
         AND r.nombre = 'rosticero'
         AND pu.sucursal_id IS NOT NULL
         AND reportes_rosticero.sucursal_id = pu.sucursal_id
    )
  )
  WITH CHECK (
    creado_por = auth.uid()
    AND EXISTS (
      SELECT 1
        FROM public.perfiles_usuario pu
        JOIN public.roles r ON r.id = pu.rol_id
       WHERE pu.usuario_id = auth.uid()
         AND pu.activo IS TRUE
         AND r.nombre = 'rosticero'
         AND pu.sucursal_id IS NOT NULL
         AND reportes_rosticero.sucursal_id = pu.sucursal_id
    )
  );

DROP POLICY IF EXISTS reportes_rosticero_delete ON public.reportes_rosticero;
CREATE POLICY reportes_rosticero_delete ON public.reportes_rosticero
  FOR DELETE TO authenticated
  USING (
    creado_por = auth.uid()
    AND EXISTS (
      SELECT 1
        FROM public.perfiles_usuario pu
        JOIN public.roles r ON r.id = pu.rol_id
       WHERE pu.usuario_id = auth.uid()
         AND pu.activo IS TRUE
         AND r.nombre = 'rosticero'
         AND pu.sucursal_id IS NOT NULL
         AND reportes_rosticero.sucursal_id = pu.sucursal_id
    )
  );

DROP POLICY IF EXISTS "Rosticero sube firmas" ON storage.objects;
CREATE POLICY "Rosticero sube firmas" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'revisiones-videos'
    AND name LIKE 'rosticero-firmas/%'
    AND EXISTS (
      SELECT 1
        FROM public.perfiles_usuario pu
        JOIN public.roles r ON r.id = pu.rol_id
       WHERE pu.usuario_id = auth.uid()
         AND pu.activo IS TRUE
         AND r.nombre = 'rosticero'
         AND pu.sucursal_id IS NOT NULL
         AND split_part(split_part(name, '/', 2), '-', 1) = pu.sucursal_id::TEXT
    )
  );

DROP POLICY IF EXISTS "Rosticero elimina firmas propias" ON storage.objects;
CREATE POLICY "Rosticero elimina firmas propias" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'revisiones-videos'
    AND name LIKE 'rosticero-firmas/%'
    AND owner_id = auth.uid()::TEXT
    AND EXISTS (
      SELECT 1
        FROM public.perfiles_usuario pu
        JOIN public.roles r ON r.id = pu.rol_id
       WHERE pu.usuario_id = auth.uid()
         AND pu.activo IS TRUE
         AND r.nombre = 'rosticero'
         AND pu.sucursal_id IS NOT NULL
         AND split_part(split_part(name, '/', 2), '-', 1) = pu.sucursal_id::TEXT
    )
  );

CREATE OR REPLACE FUNCTION public.crear_reporte_rosticero(
  p_sucursal_id BIGINT,
  p_fecha DATE,
  p_hora_ingreso TIME,
  p_saldo_inicio_dia INTEGER,
  p_ingresos_dia INTEGER,
  p_saldo_final_dia INTEGER,
  p_pollos_vendidos_sistema INTEGER,
  p_obs_pollos_enfermos BOOLEAN,
  p_obs_pollos_pequenos BOOLEAN,
  p_obs_otros BOOLEAN,
  p_observaciones_detalle TEXT,
  p_cajero TEXT,
  p_supervisor TEXT,
  p_firma_url TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id BIGINT;
  v_sucursal_id BIGINT;
  v_nombre TEXT;
BEGIN
  SELECT pu.sucursal_id, pu.nombre_completo
    INTO v_sucursal_id, v_nombre
    FROM public.perfiles_usuario pu
    JOIN public.roles r ON r.id = pu.rol_id
   WHERE pu.usuario_id = auth.uid()
     AND pu.activo IS TRUE
     AND r.nombre = 'rosticero'
   LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solo una cuenta rosticero activa puede registrar reportes.'
      USING ERRCODE = '42501';
  END IF;

  IF v_sucursal_id IS NULL OR p_sucursal_id IS DISTINCT FROM v_sucursal_id THEN
    RAISE EXCEPTION 'Solo puedes registrar reportes para tu sucursal asignada.'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.reportes_rosticero (
    sucursal_id, fecha, hora_ingreso, saldo_inicio_dia, ingresos_dia,
    saldo_final_dia, pollos_vendidos_sistema,
    obs_pollos_enfermos, obs_pollos_pequenos, obs_otros,
    observaciones_detalle, cajero, supervisor, firma_url, creado_por, creado_por_nombre
  ) VALUES (
    v_sucursal_id, p_fecha, p_hora_ingreso, p_saldo_inicio_dia, p_ingresos_dia,
    p_saldo_final_dia, p_pollos_vendidos_sistema,
    p_obs_pollos_enfermos, p_obs_pollos_pequenos, p_obs_otros,
    p_observaciones_detalle, p_cajero, p_supervisor, p_firma_url, auth.uid(), v_nombre
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.crear_reporte_rosticero(
  p_sucursal_id BIGINT,
  p_fecha DATE,
  p_hora_ingreso TIME,
  p_saldo_inicio_dia INTEGER,
  p_ingresos_dia INTEGER,
  p_saldo_final_dia INTEGER,
  p_pollos_vendidos_sistema INTEGER,
  p_obs_pollos_enfermos BOOLEAN,
  p_obs_pollos_pequenos BOOLEAN,
  p_obs_otros BOOLEAN,
  p_observaciones_detalle TEXT,
  p_cajero TEXT,
  p_supervisor TEXT
)
RETURNS BIGINT
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.crear_reporte_rosticero(
    p_sucursal_id, p_fecha, p_hora_ingreso, p_saldo_inicio_dia, p_ingresos_dia,
    p_saldo_final_dia, p_pollos_vendidos_sistema, p_obs_pollos_enfermos,
    p_obs_pollos_pequenos, p_obs_otros, p_observaciones_detalle, p_cajero,
    p_supervisor, NULL::TEXT
  );
$function$;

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
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_reporte public.reportes_rosticero%ROWTYPE;
  v_sucursal_id BIGINT;
  v_stock_total INTEGER;
  v_ventas_sistema INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sesion requerida';
  END IF;

  SELECT pu.sucursal_id
    INTO v_sucursal_id
    FROM public.perfiles_usuario pu
    JOIN public.roles r ON r.id = pu.rol_id
   WHERE pu.usuario_id = auth.uid()
     AND pu.activo IS TRUE
     AND r.nombre = 'rosticero'
   LIMIT 1;

  IF NOT FOUND OR v_sucursal_id IS NULL THEN
    RAISE EXCEPTION 'Solo un rosticero activo con sucursal asignada puede modificar reportes.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_reporte
    FROM public.reportes_rosticero rr
   WHERE rr.id = p_reporte_id
     AND rr.creado_por = auth.uid()
     AND rr.sucursal_id = v_sucursal_id
     AND rr.archivado IS FALSE
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontro un reporte activo propio de tu sucursal para modificar.';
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
$function$;

REVOKE ALL ON FUNCTION public.crear_reporte_rosticero(
  BIGINT, DATE, TIME, INTEGER, INTEGER, INTEGER, INTEGER, BOOLEAN, BOOLEAN,
  BOOLEAN, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crear_reporte_rosticero(
  BIGINT, DATE, TIME, INTEGER, INTEGER, INTEGER, INTEGER, BOOLEAN, BOOLEAN,
  BOOLEAN, TEXT, TEXT, TEXT, TEXT
) TO authenticated;

REVOKE ALL ON FUNCTION public.crear_reporte_rosticero(
  BIGINT, DATE, TIME, INTEGER, INTEGER, INTEGER, INTEGER, BOOLEAN, BOOLEAN,
  BOOLEAN, TEXT, TEXT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crear_reporte_rosticero(
  BIGINT, DATE, TIME, INTEGER, INTEGER, INTEGER, INTEGER, BOOLEAN, BOOLEAN,
  BOOLEAN, TEXT, TEXT, TEXT
) TO authenticated;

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
