-- REVISIONES Y MULTAS PARA DUEÑOS
-- Solo el superadministrador crea revisiones/multas
-- que llegan como notificación al dueño con un documento detallado.
--
--  ATENCION: este archivo es HISTORICO. La version vigente del flujo
--  de revisiones (tabla, politicas y RPCs) esta en
--  FLUJO_REVISIONES_AYUDANTE.sql. Si se corre este archivo despues,
--  se revierten la politica de lectura (el ayudante deja de ver sus
--  revisiones) y la RPC marcar_revision_leida.
--  Por eso las partes que chocan con la version vigente estan
--  comentadas con "OBSOLETA - NO CORRER".

-- 1. Tabla de revisiones
CREATE TABLE IF NOT EXISTS public.revisiones_dueno (
  id BIGSERIAL PRIMARY KEY,
  dueno_id BIGINT NOT NULL REFERENCES public.duenos(id),
  titulo TEXT NOT NULL,
  descripcion TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'REVISION' CHECK (tipo IN ('REVISION', 'MULTA', 'OBSERVACION', 'ALERTA')),
  severidad TEXT NOT NULL DEFAULT 'INFO' CHECK (severidad IN ('INFO', 'ADVERTENCIA', 'GRAVE')),
  monto_multa NUMERIC(10,2),
  documento_url TEXT,
  leido BOOLEAN NOT NULL DEFAULT FALSE,
  leido_en TIMESTAMPTZ,
  creado_por UUID REFERENCES auth.users(id),
  creado_por_nombre TEXT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. RLS
ALTER TABLE public.revisiones_dueno ENABLE ROW LEVEL SECURITY;

/*
-- El dueño ve solo sus revisiones
-- OBSOLETA - NO CORRER: esta politica no incluye al ayudante asignado
-- (ayudante_usuario_id = auth.uid()), que es quien tiene que ver la
-- revision mientras trabaja. La version vigente esta en
-- FLUJO_REVISIONES_AYUDANTE.sql.
DROP POLICY IF EXISTS revisiones_dueno_read ON public.revisiones_dueno;
CREATE POLICY revisiones_dueno_read ON public.revisiones_dueno
  FOR SELECT USING (
    dueno_id IN (SELECT dueno_id FROM public.perfiles_usuario WHERE usuario_id = auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.perfiles_usuario pu
      WHERE pu.usuario_id = auth.uid()
      AND pu.rol_id IN (SELECT id FROM public.roles WHERE nombre = 'superadministrador')
    )
  );
*/

-- Solo admin/superadmin pueden crear
DROP POLICY IF EXISTS revisiones_dueno_insert ON public.revisiones_dueno;
CREATE POLICY revisiones_dueno_insert ON public.revisiones_dueno
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.perfiles_usuario pu
      WHERE pu.usuario_id = auth.uid()
      AND pu.rol_id IN (SELECT id FROM public.roles WHERE nombre = 'superadministrador')
    )
  );

-- El superadministrador administra; el dueño solo marca sus revisiones leídas.
DROP POLICY IF EXISTS revisiones_dueno_update ON public.revisiones_dueno;
CREATE POLICY revisiones_dueno_update ON public.revisiones_dueno
  FOR UPDATE USING (
    public.get_user_es_superadmin()
    OR dueno_id IN (SELECT dueno_id FROM public.perfiles_usuario WHERE usuario_id = auth.uid())
  )
  WITH CHECK (
    public.get_user_es_superadmin()
    OR dueno_id IN (SELECT dueno_id FROM public.perfiles_usuario WHERE usuario_id = auth.uid())
  );

/*
-- 3. RPC para crear revisión: OBSOLETA - NO CORRER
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
  p_documento_url TEXT DEFAULT NULL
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
    dueno_id, titulo, descripcion, tipo, severidad, monto_multa, documento_url, creado_por, creado_por_nombre
  ) VALUES (
    p_dueno_id, p_titulo, p_descripcion, p_tipo, p_severidad, p_monto_multa, p_documento_url, auth.uid(), v_nombre
  ) RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;
*/

/*
-- 4. RPC para marcar como leída
-- OBSOLETA - NO CORRER: esta version deja marcar como leida una
-- revision que todavia no fue enviada al dueno. La version vigente
-- (filtra estado_flujo = 'ENVIADA_DUENO') esta en
-- FLUJO_REVISIONES_AYUDANTE.sql.
CREATE OR REPLACE FUNCTION public.marcar_revision_leida(p_revision_id BIGINT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE public.revisiones_dueno
  SET leido = TRUE, leido_en = now()
  WHERE id = p_revision_id
  AND dueno_id IN (SELECT dueno_id FROM public.perfiles_usuario WHERE usuario_id = auth.uid());
END;
$$;
*/

-- 5. Realtime
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1
         FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'revisiones_dueno'
     ) THEN
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
         AND NOT EXISTS (
           SELECT 1
           FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime'
             AND schemaname = 'public'
             AND tablename = 'revisiones_dueno'
         ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.revisiones_dueno;
      END IF;
    END $$;
  END IF;
END;
$$;
