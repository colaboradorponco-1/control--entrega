-- Habilita filtrar deudas por dueño y distinguir pedidos normales de emergencias.
-- Ejecutar manualmente despues de PAGOS_MULTAS_PEDIDOS_Y_REVISIONES.sql.

BEGIN;

DROP FUNCTION IF EXISTS public.listar_multas_pedidos_pendientes_detallado();

CREATE FUNCTION public.listar_multas_pedidos_pendientes_detallado()
RETURNS TABLE (
  pedido_id INTEGER,
  sucursal_id INTEGER,
  sucursal_nombre TEXT,
  duenos_nombre TEXT,
  duenos_ids INTEGER[],
  creado_en TIMESTAMPTZ,
  minutos_retraso INTEGER,
  monto_multa NUMERIC(10, 2),
  estado_pedido TEXT,
  motivo_cancelacion TEXT,
  es_emergencia BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR COALESCE(public.get_user_rol_exacto(), '') NOT IN ('superadministrador', 'superadmin') THEN
    RAISE EXCEPTION 'Solo el superadministrador puede consultar las multas de pedidos.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.sucursal_id,
    s.nombre,
    COALESCE(
      string_agg(DISTINCT d.nombre, ', ' ORDER BY d.nombre),
      'Sin dueño asignado'
    ),
    COALESCE(
      array_agg(DISTINCT sd.dueno_id ORDER BY sd.dueno_id)
        FILTER (WHERE sd.dueno_id IS NOT NULL),
      ARRAY[]::INTEGER[]
    ),
    p.creado_en,
    p.minutos_retraso,
    p.monto_multa,
    p.estado,
    CASE WHEN p.estado = 'CANCELADO' THEN p.motivo_rechazo ELSE NULL END,
    COALESCE(p.emergencia, FALSE)
  FROM public.pedidos p
  JOIN public.sucursales s ON s.id = p.sucursal_id
  LEFT JOIN public.sucursal_duenos sd ON sd.sucursal_id = p.sucursal_id
  LEFT JOIN public.duenos d ON d.id = sd.dueno_id
  WHERE p.es_pedido_tardio IS TRUE
    AND p.monto_multa > 0
    AND p.multa_pago_id IS NULL
    AND p.multa_excluida_en IS NULL
  GROUP BY p.id, p.sucursal_id, s.nombre, p.creado_en, p.minutos_retraso, p.monto_multa,
           p.estado, p.motivo_rechazo, p.emergencia
  ORDER BY p.creado_en DESC, p.id DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.listar_multas_pedidos_pendientes_detallado() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_multas_pedidos_pendientes_detallado() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
