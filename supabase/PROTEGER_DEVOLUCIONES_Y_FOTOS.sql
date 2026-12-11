-- Ejecutar manualmente despues de RECEPCION_PLANTA_DEVOLUCIONES.sql
-- y PLANILLAS_COMPRAS_ARCHIVAR.sql.
-- Evita borrar historiales de devolucion y permite limpiar solo fotos
-- temporales propias que aun no estan vinculadas a un cierre guardado.
BEGIN;

ALTER TABLE public.recepcion_devoluciones
  DROP CONSTRAINT IF EXISTS recepcion_devoluciones_recepcion_id_fkey;

ALTER TABLE public.recepcion_devoluciones
  ADD CONSTRAINT recepcion_devoluciones_recepcion_id_fkey
  FOREIGN KEY (recepcion_id)
  REFERENCES public.recepcion_pollo(id)
  ON DELETE RESTRICT;

DROP POLICY IF EXISTS evidencias_eliminar_devoluciones_propias ON storage.objects;
CREATE POLICY evidencias_eliminar_devoluciones_propias
  ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'evidencias'
    AND name ~ '^devolucion-[0-9]+-[0-9]+/foto-[1-4]-[0-9]+-[a-z0-9]+[.](jpg|png)$'
    AND owner_id = auth.uid()::TEXT
    AND public.get_user_rol() = 'operador_planta'
    AND NOT EXISTS (
      SELECT 1
        FROM public.recepcion_devoluciones AS d
       WHERE storage.objects.name = ANY(d.fotos_devolucion)
    )
  );

CREATE OR REPLACE FUNCTION public.eliminar_planilla_compras_archivada(
  p_proveedor_id INT,
  p_semana_inicio DATE
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_registros_eliminados INT;
BEGIN
  IF NOT public.get_user_es_superadmin() THEN
    RAISE EXCEPTION 'Solo el superadministrador puede eliminar planillas'
      USING ERRCODE = '42501';
  END IF;
  IF p_proveedor_id IS NULL
     OR p_semana_inicio IS NULL
     OR EXTRACT(ISODOW FROM p_semana_inicio) <> 1 THEN
    RAISE EXCEPTION 'Los datos de la planilla semanal no son validos';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM public.planillas_compras_archivadas
     WHERE proveedor_id = p_proveedor_id
       AND semana_inicio = p_semana_inicio
       AND archivado = TRUE
  ) THEN
    RAISE EXCEPTION 'Solo se puede eliminar una planilla archivada';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM public.recepcion_pollo AS r
      JOIN public.recepcion_devoluciones AS d ON d.recepcion_id = r.id
     WHERE r.proveedor_id = p_proveedor_id
       AND r.fecha BETWEEN p_semana_inicio AND p_semana_inicio + 6
  ) THEN
    RAISE EXCEPTION
      'No se puede eliminar esta planilla: contiene devoluciones y debe conservarse su historial.';
  END IF;

  UPDATE public.planillas_semanales_cerradas
     SET reabierta_en = NOW()
   WHERE tipo = 'compras'
     AND entidad_id = p_proveedor_id
     AND semana_inicio = p_semana_inicio
     AND reabierta_en IS NULL;

  PERFORM set_config('app.eliminar_planilla_compras_archivada', '1', TRUE);
  DELETE FROM public.recepcion_pollo
   WHERE proveedor_id = p_proveedor_id
     AND fecha BETWEEN p_semana_inicio AND p_semana_inicio + 6;
  GET DIAGNOSTICS v_registros_eliminados = ROW_COUNT;

  DELETE FROM public.planillas_semanales_cerradas
   WHERE tipo = 'compras'
     AND entidad_id = p_proveedor_id
     AND semana_inicio = p_semana_inicio;

  DELETE FROM public.planillas_compras_archivadas
   WHERE proveedor_id = p_proveedor_id
     AND semana_inicio = p_semana_inicio
     AND archivado = TRUE;

  RETURN v_registros_eliminados;
END;
$$;

REVOKE ALL ON FUNCTION public.eliminar_planilla_compras_archivada(INT, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.eliminar_planilla_compras_archivada(INT, DATE) TO authenticated;

COMMIT;
