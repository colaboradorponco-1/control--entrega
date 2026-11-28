-- AYUDANTE: agregar soporte de videos a revisiones_dueno
-- El ayudante revisa establecimientos y envía videos como evidencia.

-- 1. Agregar columna de videos (array de URLs)
ALTER TABLE public.revisiones_dueno
  ADD COLUMN IF NOT EXISTS videos TEXT[] DEFAULT '{}';

/*
-- 2. Actualizar RPC: OBSOLETA - NO CORRER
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
BEGIN
  IF NOT public.get_user_es_superadmin() THEN
    RAISE EXCEPTION 'Solo el superadministrador puede crear revisiones y multas.'
      USING ERRCODE = '42501';
  END IF;

  SELECT nombre_completo INTO v_nombre
  FROM public.perfiles_usuario WHERE usuario_id = auth.uid();

  INSERT INTO public.revisiones_dueno (
    dueno_id, titulo, descripcion, tipo, severidad, monto_multa, documento_url, videos, creado_por, creado_por_nombre
  ) VALUES (
    p_dueno_id, p_titulo, p_descripcion, p_tipo, p_severidad, p_monto_multa, p_documento_url, p_videos, auth.uid(), v_nombre
  ) RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;
*/

-- 3. Asegurar que el rol ayudante existe
INSERT INTO public.roles (nombre) VALUES ('ayudante') ON CONFLICT (nombre) DO NOTHING;
