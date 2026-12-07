-- Impide que un pedido normal afecte la planificación de planta para hoy.
-- Ejecutar manualmente en Supabase SQL Editor después de COORDINAR_DISPONIBILIDAD_PEDIDOS.sql.

BEGIN;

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
