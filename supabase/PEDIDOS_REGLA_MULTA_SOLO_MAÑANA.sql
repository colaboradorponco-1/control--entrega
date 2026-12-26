-- Ejecutar manualmente en Supabase SQL Editor.
-- Aplica cierre/multa solo a pedidos cuya fecha requerida sea mañana.

CREATE OR REPLACE FUNCTION public.calcular_regla_multa_pedido(
  p_acepta_multa BOOLEAN,
  p_fecha DATE
)
RETURNS TABLE (
  es_tardio BOOLEAN,
  minutos INTEGER,
  tarifa NUMERIC(10, 2),
  monto NUMERIC(10, 2),
  registrado_en TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_config public.configuracion_multas;
  v_registrado_en TIMESTAMPTZ := clock_timestamp();
  v_hoy DATE;
  v_hora_local TIMESTAMP;
  v_es_tardio BOOLEAN := FALSE;
  v_minutos INTEGER := 0;
  v_monto NUMERIC(10, 2) := 0;
BEGIN
  v_hoy := (v_registrado_en AT TIME ZONE 'America/La_Paz')::DATE;
  IF p_fecha IS NULL OR p_fecha <= v_hoy THEN
    RAISE EXCEPTION 'La fecha requerida debe ser desde mañana en adelante';
  END IF;

  IF p_fecha > v_hoy + 1 THEN
    RETURN QUERY SELECT FALSE, 0, 0::NUMERIC(10,2),
      0::NUMERIC(10,2), v_registrado_en;
    RETURN;
  END IF;

  SELECT * INTO STRICT v_config
    FROM public.configuracion_multas
   WHERE id = 1;

  v_hora_local := v_registrado_en AT TIME ZONE 'America/La_Paz';
  IF v_hora_local::TIME > v_config.hora_cierre THEN
    RAISE EXCEPTION 'El plazo para pedidos de mañana cerró a las %, hora de Bolivia',
      to_char(v_config.hora_cierre, 'HH24:MI');
  END IF;

  v_es_tardio := v_hora_local::TIME >= TIME '16:01:00';
  IF v_es_tardio THEN
    IF p_acepta_multa IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Debes aceptar el recargo de Bs. % para registrar el pedido fuera de horario',
        to_char(LEAST(
          CEIL(EXTRACT(EPOCH FROM (
            v_hora_local - (v_hora_local::DATE + TIME '16:00:00')
          )) / 60) * v_config.monto_por_minuto,
          150.00
        ), 'FM999999990.00');
    END IF;

    v_minutos := CEIL(EXTRACT(EPOCH FROM (
      v_hora_local - (v_hora_local::DATE + TIME '16:00:00')
    )) / 60)::INTEGER;
    v_monto := round(LEAST(v_minutos * v_config.monto_por_minuto, 150.00), 2);
  END IF;

  RETURN QUERY
  SELECT v_es_tardio, v_minutos,
         CASE WHEN v_es_tardio THEN v_config.monto_por_minuto ELSE 0::NUMERIC END::NUMERIC(10,2),
         v_monto, v_registrado_en;
END;
$$;

CREATE OR REPLACE FUNCTION public.crear_pedido_dueno(
  p_sucursal_id INT,
  p_unidades INT,
  p_fecha DATE,
  p_observaciones TEXT,
  p_acepta_multa BOOLEAN
)
RETURNS public.pedidos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pedido public.pedidos;
  v_regla RECORD;
BEGIN
  IF p_sucursal_id IS NULL THEN RAISE EXCEPTION 'Selecciona una sucursal para el pedido'; END IF;
  IF NOT public.get_user_es_dueno()
     OR NOT (p_sucursal_id = ANY(public.get_user_sucursales_dueno())) THEN
    RAISE EXCEPTION 'No tienes permiso para pedir para esa sucursal';
  END IF;
  IF p_unidades IS NULL OR p_unidades <= 0 THEN RAISE EXCEPTION 'Las unidades deben ser mayores que cero'; END IF;
  IF p_fecha IS NULL THEN RAISE EXCEPTION 'Selecciona la fecha que necesitas el pedido'; END IF;

  SELECT * INTO v_regla
    FROM public.calcular_regla_multa_pedido(p_acepta_multa, p_fecha);

  INSERT INTO public.pedidos (
    sucursal_id, fecha, unidades, observaciones, creado_en,
    es_pedido_tardio, minutos_retraso, tarifa_minuto_aplicada, monto_multa
  )
  VALUES (
    p_sucursal_id, p_fecha, p_unidades, NULLIF(btrim(p_observaciones), ''),
    v_regla.registrado_en, v_regla.es_tardio, v_regla.minutos,
    v_regla.tarifa, v_regla.monto
  )
  RETURNING * INTO v_pedido;

  RETURN v_pedido;
END;
$$;

CREATE OR REPLACE FUNCTION public.crear_pedido_emergencia(
  p_sucursal_id BIGINT,
  p_unidades INTEGER,
  p_observaciones TEXT,
  p_fecha DATE,
  p_acepta_multa BOOLEAN
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pedido_id BIGINT;
  v_sucursal_usuario BIGINT;
  v_regla RECORD;
BEGIN
  IF public.get_user_rol() IS DISTINCT FROM 'sucursal' THEN
    RAISE EXCEPTION 'Solo una sucursal puede crear un pedido de emergencia.'
      USING ERRCODE = '42501';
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

  SELECT * INTO v_regla
    FROM public.calcular_regla_multa_pedido(p_acepta_multa, p_fecha);

  INSERT INTO public.pedidos (
    sucursal_id, unidades, fecha, observaciones, estado, emergencia, creado_en,
    es_pedido_tardio, minutos_retraso, tarifa_minuto_aplicada, monto_multa
  )
  VALUES (
    p_sucursal_id, p_unidades, p_fecha,
    COALESCE(NULLIF(btrim(p_observaciones), ''), 'PEDIDO DE EMERGENCIA'),
    'PENDIENTE', TRUE, v_regla.registrado_en,
    v_regla.es_tardio, v_regla.minutos, v_regla.tarifa, v_regla.monto
  )
  RETURNING id INTO v_pedido_id;
  RETURN v_pedido_id;
END;
$$;

REVOKE ALL ON FUNCTION public.calcular_regla_multa_pedido(BOOLEAN, DATE) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crear_pedido_dueno(INT, INT, DATE, TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crear_pedido_emergencia(BIGINT, INTEGER, TEXT, DATE, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crear_pedido_dueno(INT, INT, DATE, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crear_pedido_emergencia(BIGINT, INTEGER, TEXT, DATE, BOOLEAN) TO authenticated;

NOTIFY pgrst, 'reload schema';
