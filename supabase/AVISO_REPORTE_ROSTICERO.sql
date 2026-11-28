-- AVISO DE REPORTE ROSTICERO AL DUEÑO
--
-- Que hace: cuando el rosticero guarda el reporte diario de pollos
-- rostizados, el dueño de esa sucursal recibe un aviso en la bandeja.
-- Antes el reporte se guardaba en silencio y el dueño tenia que
-- entrar a mirarlo.
--
-- Como esta hecho: se reemplaza la RPC public.crear_reporte_rosticero
-- por una version identica mas un INSERT en public.notificaciones.
-- No se toca ninguna otra tabla, trigger ni aviso que ya funcione.
--
-- Ejecutar manualmente en Supabase SQL Editor.
-- Requiere: ROSTICERO_REPORTES.sql y FIRMA_ROSTICERO.sql aplicados.

-- 1. La columna de firma (por si el script de firma todavia no esta).
ALTER TABLE public.reportes_rosticero
  ADD COLUMN IF NOT EXISTS firma_url TEXT;

-- 2. Se borran TODAS las versiones de la RPC y se deja una sola.
--    Si quedara la version de 13 argumentos al lado de la de 14, la
--    llamada de la app quedaria ambigua y fallaria al guardar.
DROP FUNCTION IF EXISTS public.crear_reporte_rosticero(
  BIGINT, DATE, TIME, INTEGER, INTEGER, INTEGER, INTEGER,
  BOOLEAN, BOOLEAN, BOOLEAN, TEXT, TEXT, TEXT
);
DROP FUNCTION IF EXISTS public.crear_reporte_rosticero(
  BIGINT, DATE, TIME, INTEGER, INTEGER, INTEGER, INTEGER,
  BOOLEAN, BOOLEAN, BOOLEAN, TEXT, TEXT, TEXT, TEXT
);

DO $$
DECLARE
  v_oid OID;
BEGIN
  FOR v_oid IN
    SELECT p.oid
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'crear_reporte_rosticero'
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s CASCADE', v_oid::regprocedure);
  END LOOP;
END $$;

-- 3. RPC con el aviso al dueño.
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
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id BIGINT;
  v_nombre TEXT;
  v_sucursal_nombre TEXT;
  v_mensaje TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM public.perfiles_usuario pu
      JOIN public.roles r ON r.id = pu.rol_id
     WHERE pu.usuario_id = auth.uid()
       AND r.nombre = 'rosticero'
  ) THEN
    RAISE EXCEPTION 'Solo el rol rosticero puede registrar reportes.'
      USING ERRCODE = '42501';
  END IF;

  SELECT nombre_completo INTO v_nombre
  FROM public.perfiles_usuario WHERE usuario_id = auth.uid();

  INSERT INTO public.reportes_rosticero (
    sucursal_id, fecha, hora_ingreso, saldo_inicio_dia, ingresos_dia,
    saldo_final_dia, pollos_vendidos_sistema,
    obs_pollos_enfermos, obs_pollos_pequenos, obs_otros,
    observaciones_detalle, cajero, supervisor, firma_url, creado_por, creado_por_nombre
  ) VALUES (
    p_sucursal_id, p_fecha, p_hora_ingreso, p_saldo_inicio_dia, p_ingresos_dia,
    p_saldo_final_dia, p_pollos_vendidos_sistema,
    p_obs_pollos_enfermos, p_obs_pollos_pequenos, p_obs_otros,
    p_observaciones_detalle, p_cajero, p_supervisor, p_firma_url, auth.uid(), v_nombre
  ) RETURNING id INTO v_id;

  -- ─── Aviso al dueño de la sucursal ───────────────────────────────────────
  -- Va dentro de un bloque con EXCEPTION: si por algún motivo el aviso
  -- no se puede guardar, el reporte se conserva igual.
  BEGIN
    SELECT s.nombre INTO v_sucursal_nombre
      FROM public.sucursales s
     WHERE s.id = p_sucursal_id;

    v_mensaje := 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
      || ' registró su reporte diario de pollos rostizados del '
      || TO_CHAR(p_fecha, 'DD/MM/YYYY') || '.';

    INSERT INTO public.notificaciones (
      tipo, titulo, mensaje, sucursal_id, sucursal_nombre,
      origen_usuario_id, origen_nombre, destinatario_usuario_id
    )
    SELECT
      'REPORTE_ROSTICERO',
      'Reporte de rosticero - ' || COALESCE(v_sucursal_nombre, 'Sucursal'),
      v_mensaje,
      p_sucursal_id,
      v_sucursal_nombre,
      auth.uid(),
      v_nombre,
      pu.usuario_id
    FROM public.sucursal_duenos sd
    JOIN public.duenos d ON d.id = sd.dueno_id
    JOIN public.perfiles_usuario pu ON pu.dueno_id = sd.dueno_id
    JOIN public.roles r ON r.id = pu.rol_id
    WHERE sd.sucursal_id = p_sucursal_id
      AND d.activo IS TRUE
      AND r.nombre = 'dueno'
      AND pu.activo IS NOT FALSE
      AND pu.usuario_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
          FROM public.notificaciones n
         WHERE n.tipo = 'REPORTE_ROSTICERO'
           AND n.sucursal_id = p_sucursal_id
           AND n.destinatario_usuario_id = pu.usuario_id
           AND n.mensaje = v_mensaje
      );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'El reporte se guardo, pero no se pudo enviar el aviso al dueno: %', SQLERRM;
  END;

  RETURN v_id;
END;
$$;

-- 4. Comprobacion: cuantos avisos de rosticero hay y quien los tiene.
SELECT
  n.tipo,
  n.sucursal_nombre,
  COUNT(*) AS avisos,
  COUNT(*) FILTER (WHERE n.leido IS FALSE) AS sin_leer
FROM public.notificaciones n
WHERE n.tipo = 'REPORTE_ROSTICERO'
GROUP BY n.tipo, n.sucursal_nombre
ORDER BY n.sucursal_nombre;
