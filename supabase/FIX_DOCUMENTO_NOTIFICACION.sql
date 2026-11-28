-- ============================================================
--  FIX 2/3 - public.crear_notificacion_enriquecida
-- ============================================================
--  BUG: la RPC recibe el parametro p_documento_url pero NO lo
--  guarda: la lista de columnas del INSERT no incluye
--  documento_url, asi que el documento que se adjunta se pierde
--  en silencio (la RPC devuelve el id como si todo estuviera bien).
--
--  QUE HACE ESTE SCRIPT:
--    1. Reemplaza la RPC por la misma, pero escribiendo
--       documento_url en el INSERT.
--    2. Normaliza el tipo a uno de los 16 validos, para que el
--       CHECK de la columna no rechace la notificacion.
--    3. Le pone search_path fijo (best practice en funciones
--       SECURITY DEFINER).
--
--  La firma NO cambia: cualquier llamada que ya funciona sigue
--  funcionando igual. Es idempotente.
--
--  Ejecutar en Supabase > SQL Editor.
--  Devuelve UNA sola grilla con el resultado.
-- ============================================================

CREATE OR REPLACE FUNCTION public.crear_notificacion_enriquecida(
  p_destinatario_usuario_id UUID,
  p_tipo TEXT DEFAULT 'INFO',
  p_titulo TEXT DEFAULT NULL,
  p_mensaje TEXT DEFAULT NULL,
  p_videos TEXT[] DEFAULT '{}',
  p_documento_url TEXT DEFAULT NULL,
  p_pedido_id INT DEFAULT NULL,
  p_sucursal_id INT DEFAULT NULL,
  p_sucursal_nombre TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id BIGINT;
  v_origen_nombre TEXT;
  v_tipo TEXT;
BEGIN
  IF p_titulo IS NULL OR btrim(p_titulo) = '' THEN
    RAISE EXCEPTION 'El titulo no puede estar vacio';
  END IF;

  SELECT nombre_completo INTO v_origen_nombre
    FROM public.perfiles_usuario
   WHERE usuario_id = auth.uid();

  -- Tipo valido: el CHECK de la columna no acepta cualquier valor.
  -- Si llega uno raro se usa INFO en vez de perder la notificacion.
  v_tipo := CASE
    WHEN p_tipo IS NULL OR btrim(p_tipo) = '' THEN 'INFO'
    WHEN upper(btrim(p_tipo)) IN (
           'INFO', 'REVISION', 'MULTA', 'ALERTA', 'OBSERVACION',
           'REPORTE_ENTREGA', 'REPORTE_ENTREGA_PENDIENTE_DUENO', 'REPORTE_ROSTICERO',
           'PEDIDO', 'PEDIDO_PENDIENTE', 'PEDIDO_APROBADO', 'PEDIDO_EN_PREPARACION',
           'PEDIDO_LISTO', 'PEDIDO_EN_CAMINO', 'PEDIDO_CANCELADO', 'PEDIDO_RECHAZADO',
           'PEDIDO_ENTREGADO',
           'RECEPCION_PEDIDO', 'RECEPCION_FALTANTES'
         )
      THEN upper(btrim(p_tipo))
    ELSE 'INFO'
  END;

  INSERT INTO public.notificaciones (
    tipo, tipo_notificacion, titulo, mensaje, pedido_id, sucursal_id,
    sucursal_nombre, videos, documento_url,
    origen_usuario_id, origen_nombre, destinatario_usuario_id
  ) VALUES (
    v_tipo, v_tipo, btrim(p_titulo), p_mensaje, p_pedido_id, p_sucursal_id,
    p_sucursal_nombre, COALESCE(p_videos, '{}'::TEXT[]),
    NULLIF(btrim(p_documento_url), ''),
    auth.uid(), v_origen_nombre, p_destinatario_usuario_id
  ) RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- La RPC es SECURITY DEFINER: se limita quien la puede ejecutar.
-- OJO: en Supabase las funciones nuevas nacen con permiso automatico
-- para anon (permisos por defecto del schema public), asi que hay que
-- revocar PUBLIC y anon por separado: con PUBLIC solo no alcanza.
REVOKE ALL ON FUNCTION public.crear_notificacion_enriquecida(
  UUID, TEXT, TEXT, TEXT, TEXT[], TEXT, INT, INT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crear_notificacion_enriquecida(
  UUID, TEXT, TEXT, TEXT, TEXT[], TEXT, INT, INT, TEXT
) TO authenticated, service_role;

-- ============================================================
--  Comprobacion (una sola grilla)
-- ============================================================
SELECT 1 AS orden,
       'rpc' AS seccion,
       'crear_notificacion_enriquecida('
         || pg_get_function_identity_arguments(p.oid) || ')' AS detalle
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname = 'crear_notificacion_enriquecida'
UNION ALL
SELECT 2,
       'guarda documento_url',
       CASE
         WHEN (
           length(pg_get_functiondef(p.oid))
           - length(replace(pg_get_functiondef(p.oid), 'documento_url', ''))
         ) / length('documento_url') >= 2
           THEN 'OK: la RPC escribe documento_url en el INSERT (ya no se pierde)'
         ELSE 'FALTA: la RPC sigue descartando el documento'
       END
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname = 'crear_notificacion_enriquecida'
UNION ALL
SELECT 3,
       'search_path fijo',
       CASE
         WHEN position('SET search_path' IN pg_get_functiondef(p.oid)) > 0
           THEN 'OK: la RPC tiene SET search_path = public, pg_temp'
         ELSE 'AVISO: la RPC no fija search_path'
       END
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname = 'crear_notificacion_enriquecida'
UNION ALL
SELECT 4,
       'permisos',
       CASE
         WHEN EXISTS (
           SELECT 1
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'crear_notificacion_enriquecida'
              AND has_function_privilege('anon', p.oid, 'EXECUTE')
         )
           THEN 'AVISO: anon todavia puede ejecutarla'
         ELSE 'OK: solo los usuarios autenticados (y service_role) pueden llamarla'
       END
UNION ALL
SELECT 5,
       'sin sobrecargas',
       CASE
         WHEN (
           SELECT count(*)
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'crear_notificacion_enriquecida'
         ) = 1
           THEN 'OK: hay una sola version de la rpc'
         ELSE 'AVISO: hay mas de una version de la rpc'
       END
ORDER BY orden;
