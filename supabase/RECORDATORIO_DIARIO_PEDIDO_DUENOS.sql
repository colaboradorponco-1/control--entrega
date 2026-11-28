-- Recordatorio diario para dueños sin pedidos activos registrados ese día.
-- Supabase Cron usa UTC: 19:00 UTC equivale a las 15:00 en Bolivia.

CREATE OR REPLACE FUNCTION public.enviar_recordatorio_pedido_diario_duenos()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inicio_dia TIMESTAMPTZ;
  v_fin_dia TIMESTAMPTZ;
  v_total INT := 0;
BEGIN
  v_inicio_dia := (
    (now() AT TIME ZONE 'America/La_Paz')::DATE::TIMESTAMP
    AT TIME ZONE 'America/La_Paz'
  );
  v_fin_dia := v_inicio_dia + INTERVAL '1 day';

  INSERT INTO public.notificaciones (
    tipo,
    tipo_notificacion,
    titulo,
    mensaje,
    sucursal_nombre,
    origen_nombre,
    destinatario_usuario_id
  )
  SELECT
    'PEDIDO_RECORDATORIO',
    'INFO',
    'Recordatorio: haz tu pedido',
    '¡En una hora serán las 4! No olvides registrar tu pedido antes de las 16:00, hora de Bolivia.',
    'Todos tus pedidos',
    'Sistema',
    pu.usuario_id
  FROM public.perfiles_usuario pu
  JOIN public.roles rol
    ON rol.id = pu.rol_id
   AND rol.nombre = 'dueno'
  JOIN public.duenos d
    ON d.id = pu.dueno_id
   AND d.activo IS TRUE
  WHERE pu.activo IS NOT FALSE
    AND pu.usuario_id IS NOT NULL
    AND EXISTS (
      SELECT 1
        FROM public.sucursal_duenos sd
       WHERE sd.dueno_id = pu.dueno_id
    )
    AND NOT EXISTS (
      SELECT 1
        FROM public.pedidos p
       WHERE p.creado_por = pu.usuario_id
         AND p.creado_en >= v_inicio_dia
         AND p.creado_en < v_fin_dia
         AND p.estado NOT IN ('CANCELADO', 'RECHAZADO')
    )
    AND NOT EXISTS (
      SELECT 1
        FROM public.notificaciones n
       WHERE n.tipo = 'PEDIDO_RECORDATORIO'
         AND n.destinatario_usuario_id = pu.usuario_id
         AND n.creado_en >= v_inicio_dia
         AND n.creado_en < v_fin_dia
    );

  GET DIAGNOSTICS v_total = ROW_COUNT;
  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION public.enviar_recordatorio_pedido_diario_duenos()
  FROM PUBLIC, anon, authenticated;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

DO $$
DECLARE
  v_job_id BIGINT;
BEGIN
  FOR v_job_id IN
    SELECT jobid
      FROM cron.job
     WHERE jobname = 'recordatorio-diario-pedido-duenos'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  PERFORM cron.schedule(
    'recordatorio-diario-pedido-duenos',
    '0 19 * * *',
    'SELECT public.enviar_recordatorio_pedido_diario_duenos();'
  );
END;
$$;

SELECT jobid, jobname, schedule, command
  FROM cron.job
 WHERE jobname = 'recordatorio-diario-pedido-duenos';
