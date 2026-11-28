-- Permite que las sucursales consulten el saldo de planta al solicitar
-- un pedido de emergencia, sin cambiar el calculo de unidades disponibles.
CREATE OR REPLACE FUNCTION public.obtener_disponibilidad_pedidos_planta()
RETURNS TABLE (
  unidades_stock INT,
  unidades_reservadas BIGINT,
  unidades_disponibles BIGINT,
  kilos_stock NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_stock public.control_inventario_diario;
BEGIN
  IF public.get_user_rol() NOT IN (
    'operador_planta', 'administrador', 'superadmin', 'superadministrador', 'dueno', 'sucursal'
  ) THEN
    RAISE EXCEPTION 'No tienes permiso para consultar la disponibilidad de planta.'
      USING ERRCODE = '42501';
  END IF;

  SELECT c.*
    INTO v_stock
    FROM public.control_inventario_diario c
   ORDER BY c.fecha DESC
   LIMIT 1;

  RETURN QUERY
  SELECT
    COALESCE(v_stock.unidades_saldo, 0),
    COALESCE((
      SELECT SUM(p.unidades)::BIGINT
        FROM public.pedidos p
       WHERE p.estado IN ('EN_PREPARACION', 'LISTO')
    ), 0),
    GREATEST(
      COALESCE(v_stock.unidades_saldo, 0)::BIGINT
      - COALESCE((
        SELECT SUM(p.unidades)::BIGINT
          FROM public.pedidos p
         WHERE p.estado IN ('EN_PREPARACION', 'LISTO')
      ), 0),
      0
    ),
    COALESCE(v_stock.kilos_saldo, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.obtener_disponibilidad_pedidos_planta() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_disponibilidad_pedidos_planta() TO authenticated;
