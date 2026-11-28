BEGIN;

ALTER TABLE public.notificaciones
  ADD COLUMN IF NOT EXISTS archivado BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS archivado_en TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_notificaciones_archivo_destinatario
  ON public.notificaciones (destinatario_usuario_id, archivado, creado_en DESC);

CREATE OR REPLACE FUNCTION public.archivar_notificacion(p_id BIGINT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actualizado BOOLEAN;
BEGIN
  UPDATE public.notificaciones
     SET archivado = TRUE,
         archivado_en = COALESCE(archivado_en, now())
   WHERE id = p_id
     AND destinatario_usuario_id = auth.uid()
  RETURNING TRUE INTO v_actualizado;

  RETURN COALESCE(v_actualizado, FALSE);
END;
$$;

REVOKE ALL ON FUNCTION public.archivar_notificacion(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archivar_notificacion(BIGINT) TO authenticated;

CREATE OR REPLACE FUNCTION public.restaurar_notificacion(p_id BIGINT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actualizado BOOLEAN;
BEGIN
  UPDATE public.notificaciones
     SET archivado = FALSE,
         archivado_en = NULL
   WHERE id = p_id
     AND destinatario_usuario_id = auth.uid()
     AND archivado IS TRUE
  RETURNING TRUE INTO v_actualizado;

  RETURN COALESCE(v_actualizado, FALSE);
END;
$$;

REVOKE ALL ON FUNCTION public.restaurar_notificacion(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restaurar_notificacion(BIGINT) TO authenticated;

DROP POLICY IF EXISTS notificaciones_delete_archivadas ON public.notificaciones;
CREATE POLICY notificaciones_delete_archivadas ON public.notificaciones
  FOR DELETE TO authenticated
  USING (destinatario_usuario_id = auth.uid() AND archivado IS TRUE);

REVOKE DELETE ON public.notificaciones FROM PUBLIC, anon;
GRANT DELETE ON public.notificaciones TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
