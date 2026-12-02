-- Permite que los usuarios rosticero activos de una misma sucursal
-- editen cualquier reporte activo de esa sucursal y registra cada edicion.
-- Ejecutar despues de SEGURIDAD_REPORTES_ROSTICERO_SUCURSAL.sql,
-- ARCHIVAR_REPORTES_ROSTICERO.sql y EDITAR_REPORTE_ROSTICERO.sql.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.reportes_rosticero') IS NULL
     OR to_regclass('public.perfiles_usuario') IS NULL
     OR to_regclass('public.roles') IS NULL THEN
    RAISE EXCEPTION 'Faltan tablas requeridas para habilitar la edicion compartida de reportes de rosticero.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'reportes_rosticero'
       AND column_name = 'archivado'
  ) THEN
    RAISE EXCEPTION 'Ejecuta ARCHIVAR_REPORTES_ROSTICERO.sql antes de esta migracion.';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.reportes_rosticero_historial (
  id BIGSERIAL PRIMARY KEY,
  reporte_id BIGINT NOT NULL REFERENCES public.reportes_rosticero(id) ON DELETE CASCADE,
  sucursal_id BIGINT NOT NULL REFERENCES public.sucursales(id),
  usuario_id UUID NOT NULL REFERENCES auth.users(id),
  usuario_nombre TEXT NOT NULL,
  datos_anteriores JSONB NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reportes_rosticero_historial_reporte_fecha
  ON public.reportes_rosticero_historial(reporte_id, creado_en DESC);

ALTER TABLE public.reportes_rosticero_historial ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS reportes_rosticero_historial_read
  ON public.reportes_rosticero_historial;
CREATE POLICY reportes_rosticero_historial_read
  ON public.reportes_rosticero_historial
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.perfiles_usuario pu
        JOIN public.roles r ON r.id = pu.rol_id
       WHERE pu.usuario_id = auth.uid()
         AND pu.activo IS TRUE
         AND (
           r.nombre IN ('administrador', 'superadmin', 'superadministrador')
           OR (
             r.nombre = 'rosticero'
             AND pu.sucursal_id = reportes_rosticero_historial.sucursal_id
           )
           OR (
             r.nombre = 'dueno'
             AND EXISTS (
               SELECT 1
                 FROM public.sucursal_duenos sd
                 JOIN public.duenos d ON d.id = sd.dueno_id
                WHERE sd.sucursal_id = reportes_rosticero_historial.sucursal_id
                  AND sd.dueno_id = pu.dueno_id
                  AND d.activo IS TRUE
             )
           )
         )
    )
  );

REVOKE ALL ON public.reportes_rosticero_historial FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.reportes_rosticero_historial TO authenticated;

DROP POLICY IF EXISTS reportes_rosticero_update ON public.reportes_rosticero;
CREATE POLICY reportes_rosticero_update
  ON public.reportes_rosticero
  FOR UPDATE TO authenticated
  USING (
    archivado IS FALSE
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
    archivado IS FALSE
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

-- Updates are accepted only through the validated RPC below.
REVOKE UPDATE ON public.reportes_rosticero FROM PUBLIC, anon, authenticated;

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
  v_sucursal_id BIGINT;
  v_usuario_nombre TEXT;
  v_stock_total INTEGER;
  v_ventas_sistema INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sesion requerida';
  END IF;

  SELECT pu.sucursal_id, COALESCE(NULLIF(BTRIM(pu.nombre_completo), ''), 'Rosticero')
    INTO v_sucursal_id, v_usuario_nombre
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
     AND rr.sucursal_id = v_sucursal_id
     AND rr.archivado IS FALSE
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontro un reporte activo de tu sucursal para modificar.';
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

  INSERT INTO public.reportes_rosticero_historial (
    reporte_id, sucursal_id, usuario_id, usuario_nombre, datos_anteriores
  )
  VALUES (
    v_reporte.id, v_reporte.sucursal_id, auth.uid(), v_usuario_nombre, to_jsonb(v_reporte)
  );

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
