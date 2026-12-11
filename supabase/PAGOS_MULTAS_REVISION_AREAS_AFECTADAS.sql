-- Incluye el dueño y las áreas afectadas en las multas pendientes de revisión.
-- Ejecutar manualmente después de PAGOS_MULTAS_PEDIDOS_Y_REVISIONES.sql.

BEGIN;

DROP FUNCTION IF EXISTS public.listar_multas_revisiones_pendientes();

CREATE FUNCTION public.listar_multas_revisiones_pendientes()
RETURNS TABLE (
  revision_id BIGINT,
  dueno_id BIGINT,
  dueno_nombre TEXT,
  sucursal_id BIGINT,
  sucursal_nombre TEXT,
  titulo TEXT,
  creado_en TIMESTAMPTZ,
  enviada_dueno_en TIMESTAMPTZ,
  monto_multa NUMERIC(10, 2),
  area_atencion_cliente BOOLEAN,
  area_personal BOOLEAN,
  area_comida BOOLEAN,
  area_limpieza BOOLEAN,
  area_infraestructura BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR COALESCE(public.get_user_rol_exacto(), '') NOT IN ('superadministrador', 'superadmin') THEN
    RAISE EXCEPTION 'Solo el superadministrador puede consultar las multas de revisiones.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    r.id,
    r.dueno_id,
    d.nombre,
    r.sucursal_id,
    s.nombre,
    r.titulo,
    r.creado_en,
    r.enviada_dueno_en,
    r.monto_multa,
    r.area_atencion_cliente,
    r.area_personal,
    r.area_comida,
    r.area_limpieza,
    r.area_infraestructura
  FROM public.revisiones_dueno r
  JOIN public.duenos d ON d.id = r.dueno_id
  LEFT JOIN public.sucursales s ON s.id = r.sucursal_id
  WHERE r.tipo = 'MULTA'
    AND r.monto_multa > 0
    AND r.estado_flujo = 'ENVIADA_DUENO'
    AND r.enviada_dueno_en IS NOT NULL
    AND r.multa_pago_id IS NULL
  ORDER BY r.enviada_dueno_en DESC, r.id DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.listar_multas_revisiones_pendientes() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_multas_revisiones_pendientes() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
