-- NOTIFICACIONES ENRIQUECIDAS (como bandeja de mensajes)
-- Agrega soporte de videos, documentos y unifica revisiones/multas como notificaciones.

-- 1. Agregar columnas de videos y tipo a notificaciones
ALTER TABLE public.notificaciones
  ADD COLUMN IF NOT EXISTS videos TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE public.notificaciones
  ADD COLUMN IF NOT EXISTS tipo_notificacion TEXT NOT NULL DEFAULT 'INFO';

-- El CHECK va aparte (no dentro del ADD COLUMN) para poder recrearlo
-- con la lista completa de tipos sin romper el script.
-- FIX: la lista anterior solo admitia 6 valores y rechazaba
-- OBSERVACION, REPORTE_ROSTICERO, PEDIDO_APROBADO, RECEPCION_FALTANTES...
-- Con esa lista, esos INSERT fallaban y el aviso se perdia.
ALTER TABLE public.notificaciones
  DROP CONSTRAINT IF EXISTS notificaciones_tipo_notificacion_check;

UPDATE public.notificaciones
   SET tipo_notificacion = 'INFO'
 WHERE tipo_notificacion IS NULL
    OR tipo_notificacion NOT IN (
         'INFO', 'REVISION', 'MULTA', 'ALERTA', 'OBSERVACION',
         'REPORTE_ENTREGA', 'REPORTE_ENTREGA_PENDIENTE_DUENO', 'REPORTE_ROSTICERO',
         'PEDIDO', 'PEDIDO_PENDIENTE', 'PEDIDO_APROBADO', 'PEDIDO_EN_PREPARACION',
         'PEDIDO_LISTO', 'PEDIDO_EN_CAMINO', 'PEDIDO_CANCELADO', 'PEDIDO_RECHAZADO',
         'PEDIDO_ENTREGADO',
         'RECEPCION_PEDIDO', 'RECEPCION_FALTANTES'
       );

ALTER TABLE public.notificaciones
  ADD CONSTRAINT notificaciones_tipo_notificacion_check
  CHECK (tipo_notificacion IN (
           'INFO', 'REVISION', 'MULTA', 'ALERTA', 'OBSERVACION',
           'REPORTE_ENTREGA', 'REPORTE_ENTREGA_PENDIENTE_DUENO', 'REPORTE_ROSTICERO',
           'PEDIDO', 'PEDIDO_PENDIENTE', 'PEDIDO_APROBADO', 'PEDIDO_EN_PREPARACION',
           'PEDIDO_LISTO', 'PEDIDO_EN_CAMINO', 'PEDIDO_CANCELADO', 'PEDIDO_RECHAZADO',
           'PEDIDO_ENTREGADO',
           'RECEPCION_PEDIDO', 'RECEPCION_FALTANTES'
         ));

-- 2. RPC para crear notificación enriquecida (con videos)
-- FIX: la versión anterior recibía p_documento_url pero NO lo
-- guardaba (la columna no estaba en el INSERT), así que el documento
-- se perdía en silencio. Ahora sí se escribe.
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
  FROM public.perfiles_usuario WHERE usuario_id = auth.uid();

  -- Tipo válido: el CHECK de la columna no acepta cualquier valor.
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

REVOKE ALL ON FUNCTION public.crear_notificacion_enriquecida(
  UUID, TEXT, TEXT, TEXT, TEXT[], TEXT, INT, INT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crear_notificacion_enriquecida(
  UUID, TEXT, TEXT, TEXT, TEXT[], TEXT, INT, INT, TEXT
) TO authenticated, service_role;

/*
-- 3. crear_revision_dueno: OBSOLETA - NO CORRER
-- -----------------------------------------------------------------------------
--  La definición de abajo quedó REEMPLAZADA por la de
--  FLUJO_REVISIONES_AYUDANTE.sql (13 argumentos, con
--  p_ayudante_usuario_id), que es la que usa la app.
--
--  Problemas que traía la versión vieja:
--    - Buscaba al destinatario con LIMIT 1 SIN filtrar el rol ni el
--      estado: el aviso podía terminar en la cuenta de un ayudante,
--      un rosticero o un usuario desactivado.
--    - No recibía p_ayudante_usuario_id, así que rompía el flujo de
--      revisiones (el superadmin asigna, el ayudante manda la
--      evidencia y el dueño la recibe).
--    - Si se corre, deja una sobrecarga vieja junto a la nueva y la
--      llamada de la app puede quedar ambigua.
--
--  Versión vigente:  supabase/FLUJO_REVISIONES_AYUDANTE.sql
--  Limpieza de sobrantes: supabase/FIX_CREAR_REVISION_DUENO.sql

CREATE OR REPLACE FUNCTION public.crear_revision_dueno(
  p_dueno_id BIGINT,
  p_titulo TEXT,
  p_descripcion TEXT,
  p_tipo TEXT DEFAULT 'REVISION',
  p_severidad TEXT DEFAULT 'INFO',
  p_monto_multa NUMERIC DEFAULT NULL,
  p_documento_url TEXT DEFAULT NULL,
  p_videos TEXT[] DEFAULT '{}'
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_id BIGINT;
  v_nombre TEXT;
  v_usuario_id UUID;
BEGIN
  IF NOT public.get_user_es_superadmin() THEN
    RAISE EXCEPTION 'Solo el superadministrador puede crear revisiones y multas.'
      USING ERRCODE = '42501';
  END IF;

  SELECT nombre_completo INTO v_nombre
  FROM public.perfiles_usuario WHERE usuario_id = auth.uid();

  -- Obtener usuario_id del dueño
  SELECT usuario_id INTO v_usuario_id
  FROM public.perfiles_usuario
  WHERE dueno_id = p_dueno_id
  LIMIT 1;

  INSERT INTO public.revisiones_dueno (
    dueno_id, titulo, descripcion, tipo, severidad, monto_multa, documento_url, videos, creado_por, creado_por_nombre
  ) VALUES (
    p_dueno_id, p_titulo, p_descripcion, p_tipo, p_severidad, p_monto_multa, p_documento_url, p_videos, auth.uid(), v_nombre
  ) RETURNING id INTO v_id;

  -- Crear notificación enriquecida para el dueño
  IF v_usuario_id IS NOT NULL THEN
    INSERT INTO public.notificaciones (
      tipo, tipo_notificacion, titulo, mensaje, videos, origen_usuario_id, origen_nombre, destinatario_usuario_id
    ) VALUES (
      COALESCE(p_tipo, 'REVISION'), COALESCE(p_tipo, 'REVISION'), p_titulo, p_descripcion,
      p_videos, auth.uid(), v_nombre, v_usuario_id
    );
  END IF;

  RETURN v_id;
END;
$$;
*/

-- 4. Realtime para notificaciones (ya existe, asegurar)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'notificaciones'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.notificaciones;
    END IF;
  END IF;
END $$;
