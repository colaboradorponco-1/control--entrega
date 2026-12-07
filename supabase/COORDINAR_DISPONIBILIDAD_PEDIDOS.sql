-- Coordina disponibilidad para pedidos normales y emergencias.
-- Ejecutar manualmente en Supabase SQL Editor.

BEGIN;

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
  v_stock_unidades INT := 0;
  v_stock_kilos NUMERIC := 0;
  v_reservadas BIGINT := 0;
  v_fecha_hoy DATE := (now() AT TIME ZONE 'America/La_Paz')::DATE;
  v_avicola_activo BOOLEAN := FALSE;
BEGIN
  IF public.get_user_rol() NOT IN (
    'operador_planta', 'administrador', 'superadmin', 'superadministrador',
    'dueno', 'sucursal'
  ) THEN
    RAISE EXCEPTION 'No tienes permiso para consultar el inventario.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.inventario_avicola_config WHERE id = 1
  ) INTO v_avicola_activo;

  IF v_avicola_activo THEN
    SELECT
      COALESCE(SUM(GREATEST(
        COALESCE(a.unidades, 0)
        + COALESCE(m.unidades_entrantes, 0)
        - COALESCE(m.unidades_salientes, 0),
        0
      ))::INT, 0),
      COALESCE(SUM(GREATEST(
        COALESCE(a.kilos, 0)
        + COALESCE(m.kilos_entrantes, 0)
        - COALESCE(m.kilos_salientes, 0),
        0
      )), 0)
    INTO v_stock_unidades, v_stock_kilos
    FROM public.proveedores p
    LEFT JOIN public.inventario_avicola_apertura a
      ON a.proveedor_id = p.id
    LEFT JOIN LATERAL (
      SELECT
        SUM(mov.unidades) FILTER (WHERE mov.tipo = 'ENTRADA')::INT AS unidades_entrantes,
        SUM(mov.unidades) FILTER (WHERE mov.tipo = 'SALIDA')::INT AS unidades_salientes,
        SUM(mov.kilos) FILTER (WHERE mov.tipo = 'ENTRADA') AS kilos_entrantes,
        SUM(mov.kilos) FILTER (WHERE mov.tipo = 'SALIDA') AS kilos_salientes
      FROM public.inventario_avicola_movimientos mov
      WHERE mov.proveedor_id = p.id
        AND mov.fecha >= (
          SELECT fecha_inicio
          FROM public.inventario_avicola_config
          WHERE id = 1
        )
        AND mov.fecha <= v_fecha_hoy
    ) m ON TRUE
    WHERE p.activo IS DISTINCT FROM FALSE;
  ELSE
    SELECT
      COALESCE(c.unidades_saldo, 0)::INT,
      COALESCE(c.kilos_saldo, 0)
    INTO v_stock_unidades, v_stock_kilos
    FROM public.control_inventario_diario c
    ORDER BY c.fecha DESC
    LIMIT 1;
  END IF;

  SELECT COALESCE(SUM(ped.unidades), 0)::BIGINT
  INTO v_reservadas
  FROM public.pedidos ped
  WHERE ped.estado IN ('EN_PREPARACION', 'LISTO');

  RETURN QUERY
  SELECT
    v_stock_unidades,
    v_reservadas,
    GREATEST(v_stock_unidades::BIGINT - v_reservadas, 0)::BIGINT,
    v_stock_kilos;
END;
$$;

REVOKE ALL ON FUNCTION public.obtener_disponibilidad_pedidos_planta() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_disponibilidad_pedidos_planta() TO authenticated;

CREATE OR REPLACE FUNCTION public.crear_pedido_emergencia(
  p_sucursal_id BIGINT,
  p_unidades INTEGER,
  p_observaciones TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pedido_id BIGINT;
  v_sucursal_usuario BIGINT;
  v_disponible BIGINT;
BEGIN
  IF public.get_user_rol() IS DISTINCT FROM 'sucursal' THEN
    RAISE EXCEPTION 'Solo una sucursal puede crear un pedido de emergencia.'
      USING ERRCODE = '42501';
  END IF;
  IF (now() AT TIME ZONE 'America/La_Paz')::TIME >= TIME '16:00' THEN
    RAISE EXCEPTION 'Los pedidos de emergencia se reciben hasta las 16:00, hora de Bolivia.';
  END IF;
  IF p_unidades IS NULL OR p_unidades <= 0 THEN
    RAISE EXCEPTION 'Las unidades deben ser un número entero mayor que cero.';
  END IF;

  SELECT pu.sucursal_id INTO v_sucursal_usuario
  FROM public.perfiles_usuario pu
  WHERE pu.usuario_id = auth.uid();

  IF v_sucursal_usuario IS NULL OR v_sucursal_usuario IS DISTINCT FROM p_sucursal_id THEN
    RAISE EXCEPTION 'Solo puedes crear una emergencia para tu sucursal.'
      USING ERRCODE = '42501';
  END IF;

  SELECT d.unidades_disponibles
  INTO v_disponible
  FROM public.obtener_disponibilidad_pedidos_planta() d;

  IF p_unidades > v_disponible THEN
    RAISE EXCEPTION 'Solo hay % unidades disponibles en planta.', v_disponible;
  END IF;

  INSERT INTO public.pedidos (sucursal_id, unidades, fecha, observaciones, estado, emergencia)
  VALUES (
    p_sucursal_id,
    p_unidades,
    (now() AT TIME ZONE 'America/La_Paz')::DATE,
    COALESCE(NULLIF(btrim(p_observaciones), ''), 'PEDIDO DE EMERGENCIA'),
    'PENDIENTE',
    TRUE
  )
  RETURNING id INTO v_pedido_id;

  RETURN v_pedido_id;
END;
$$;

REVOKE ALL ON FUNCTION public.crear_pedido_emergencia(BIGINT, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crear_pedido_emergencia(BIGINT, INTEGER, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.crear_pedido_dueno(
  p_sucursal_id INT,
  p_unidades INT,
  p_fecha DATE DEFAULT CURRENT_DATE,
  p_observaciones TEXT DEFAULT NULL
)
RETURNS public.pedidos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pedido public.pedidos;
  v_disponible BIGINT;
BEGIN
  IF NOT public.get_user_es_dueno()
     OR NOT (p_sucursal_id = ANY(public.get_user_sucursales_dueno())) THEN
    RAISE EXCEPTION 'No tienes permiso para pedir para esa sucursal';
  END IF;

  IF p_unidades IS NULL OR p_unidades <= 0 THEN
    RAISE EXCEPTION 'Las unidades deben ser mayores que cero';
  END IF;
  IF p_fecha IS NULL THEN
    RAISE EXCEPTION 'Selecciona la fecha que necesitas el pedido';
  END IF;
  IF p_fecha <= (now() AT TIME ZONE 'America/La_Paz')::DATE THEN
    RAISE EXCEPTION 'La fecha requerida debe ser desde mañana en adelante';
  END IF;
  IF (now() AT TIME ZONE 'America/La_Paz')::TIME >= TIME '16:00' THEN
    RAISE EXCEPTION 'Los pedidos normales se pueden registrar hasta las 16:00, hora de Bolivia';
  END IF;

  SELECT d.unidades_disponibles
  INTO v_disponible
  FROM public.obtener_disponibilidad_pedidos_planta() d;

  IF p_unidades > v_disponible THEN
    RAISE EXCEPTION 'Solo hay % unidades disponibles en planta.', v_disponible;
  END IF;

  INSERT INTO public.pedidos (sucursal_id, fecha, unidades, observaciones)
  VALUES (p_sucursal_id, p_fecha, p_unidades, NULLIF(btrim(p_observaciones), ''))
  RETURNING * INTO v_pedido;

  RETURN v_pedido;
END;
$$;

REVOKE ALL ON FUNCTION public.crear_pedido_dueno(INT, INT, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crear_pedido_dueno(INT, INT, DATE, TEXT) TO authenticated;

COMMIT;
