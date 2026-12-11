BEGIN;

CREATE OR REPLACE FUNCTION public.actualizar_tiempo_preparacion_pedidos_fecha(
  p_fecha DATE,
  p_tiempo_estimado_minutos INT
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pedidos_actualizados INT;
BEGIN
  IF auth.uid() IS NULL
     OR public.get_user_rol() IS DISTINCT FROM 'operador_planta' THEN
    RAISE EXCEPTION 'Solo el operador de planta puede informar el tiempo de preparación.'
      USING ERRCODE = '42501';
  END IF;
  IF p_fecha IS NULL THEN
    RAISE EXCEPTION 'Selecciona una fecha válida.';
  END IF;
  IF p_tiempo_estimado_minutos IS NULL
     OR p_tiempo_estimado_minutos < 1
     OR p_tiempo_estimado_minutos > 1440 THEN
    RAISE EXCEPTION 'El tiempo estimado debe estar entre 1 y 1440 minutos.';
  END IF;

  UPDATE public.pedidos
     SET preparacion_estimada_hasta = now() + make_interval(mins => p_tiempo_estimado_minutos)
   WHERE fecha = p_fecha
     AND estado = 'EN_PREPARACION';

  GET DIAGNOSTICS v_pedidos_actualizados = ROW_COUNT;
  RETURN v_pedidos_actualizados;
END;
$$;

REVOKE ALL ON FUNCTION public.actualizar_tiempo_preparacion_pedidos_fecha(DATE, INT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_tiempo_preparacion_pedidos_fecha(DATE, INT)
  TO authenticated;

COMMIT;
