BEGIN;

ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS llegada_estimada_en TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS preparacion_estimada_hasta TIMESTAMPTZ;

DROP FUNCTION IF EXISTS public.iniciar_preparacion_pedido(INT, INT);

CREATE OR REPLACE FUNCTION public.actualizar_tiempo_preparacion_pedido(
  p_pedido_id INT,
  p_tiempo_estimado_minutos INT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_estado TEXT;
BEGIN
  IF auth.uid() IS NULL
     OR public.get_user_rol() IS DISTINCT FROM 'operador_planta' THEN
    RAISE EXCEPTION 'Solo el operador de planta puede informar el tiempo de preparación.'
      USING ERRCODE = '42501';
  END IF;
  IF p_tiempo_estimado_minutos IS NULL
     OR p_tiempo_estimado_minutos < 1
     OR p_tiempo_estimado_minutos > 1440 THEN
    RAISE EXCEPTION 'El tiempo estimado debe estar entre 1 y 1440 minutos.';
  END IF;

  SELECT estado
    INTO v_estado
    FROM public.pedidos
   WHERE id = p_pedido_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pedido no existe.';
  END IF;
  IF v_estado <> 'EN_PREPARACION' THEN
    RAISE EXCEPTION 'El pedido debe estar en preparación para informar el tiempo estimado.';
  END IF;

  UPDATE public.pedidos
     SET preparacion_estimada_hasta = now() + make_interval(mins => p_tiempo_estimado_minutos)
   WHERE id = p_pedido_id;
END;
$$;

REVOKE ALL ON FUNCTION public.actualizar_tiempo_preparacion_pedido(INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_tiempo_preparacion_pedido(INT, INT) TO authenticated;

DROP FUNCTION IF EXISTS public.despachar_pedido(
  INT, INT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT[], NUMERIC, NUMERIC
);

CREATE OR REPLACE FUNCTION public.despachar_pedido(
  p_pedido_id INT,
  p_unidades INT,
  p_kilos NUMERIC,
  p_precio_por_kilo NUMERIC,
  p_transportista TEXT,
  p_foto_url TEXT,
  p_firma_url TEXT,
  p_entregado_por TEXT,
  p_observaciones TEXT DEFAULT NULL,
  p_fotos_extra TEXT[] DEFAULT NULL,
  p_latitude NUMERIC DEFAULT NULL,
  p_longitud NUMERIC DEFAULT NULL,
  p_tiempo_estimado_minutos INT DEFAULT 15
)
RETURNS public.despacho_pollo
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_estado TEXT;
  v_sucursal INT;
  v_creado_por INT;
  v_id INT;
  v_fotos TEXT[];
BEGIN
  IF auth.uid() IS NULL
     OR public.get_user_rol() IS DISTINCT FROM 'despachador' THEN
    RAISE EXCEPTION 'Solo el despachador puede registrar la salida del pollo.'
      USING ERRCODE = '42501';
  END IF;

  SELECT estado, sucursal_id
    INTO v_estado, v_sucursal
    FROM public.pedidos
   WHERE id = p_pedido_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pedido no existe.';
  END IF;
  IF v_estado <> 'LISTO' THEN
    RAISE EXCEPTION 'El pedido no está listo para cargarse (estado actual: %).', v_estado;
  END IF;
  IF p_unidades IS NULL OR p_unidades <= 0 THEN
    RAISE EXCEPTION 'Las unidades tienen que ser más de cero.';
  END IF;
  IF p_kilos IS NULL OR p_kilos <= 0 THEN
    RAISE EXCEPTION 'Ingresa el peso que sale de la planta.';
  END IF;
  IF p_precio_por_kilo IS NULL OR p_precio_por_kilo < 0 THEN
    RAISE EXCEPTION 'Ingresa el precio por kilo de la venta.';
  END IF;
  IF p_transportista IS NULL OR btrim(p_transportista) = '' THEN
    RAISE EXCEPTION 'Escribe con quién va el pollo.';
  END IF;
  IF p_entregado_por IS NULL OR btrim(p_entregado_por) = '' THEN
    RAISE EXCEPTION 'Falta el nombre de quien autoriza la salida.';
  END IF;
  IF p_tiempo_estimado_minutos IS NULL
     OR p_tiempo_estimado_minutos < 1
     OR p_tiempo_estimado_minutos > 1440 THEN
    RAISE EXCEPTION 'El tiempo estimado debe estar entre 1 y 1440 minutos.';
  END IF;

  PERFORM public.verificar_archivo('evidencias', p_foto_url, 'la foto de la carga');
  PERFORM public.verificar_archivo('evidencias', p_firma_url, 'la firma de quien autoriza');

  SELECT id
    INTO v_creado_por
    FROM public.perfiles_usuario
   WHERE usuario_id = auth.uid();

  v_fotos := public.validar_fotos_extra(p_fotos_extra, 'pedido-' || p_pedido_id || '/');

  INSERT INTO public.despacho_pollo (
    fecha, kilos, unidades, sucursal_id, estado_recepcion,
    precio_por_kilo, transportista, foto_url, firma_url,
    entregado_por_nombre, observaciones,
    despachado_por, pedido_id, fotos_extra,
    latitude, longitude
  )
  VALUES (
    CURRENT_DATE, p_kilos, p_unidades, v_sucursal, 'PENDIENTE',
    p_precio_por_kilo, btrim(p_transportista), p_foto_url, p_firma_url,
    btrim(p_entregado_por), p_observaciones,
    v_creado_por, p_pedido_id, v_fotos,
    p_latitude, p_longitud
  )
  RETURNING id INTO v_id;

  UPDATE public.pedidos
     SET kilos_despachados = p_kilos,
         llegada_estimada_en = now() + make_interval(mins => p_tiempo_estimado_minutos),
         estado = 'RECOGIDO'
   WHERE id = p_pedido_id;

  RETURN (SELECT d FROM public.despacho_pollo d WHERE d.id = v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.despachar_pedido(
  INT, INT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT[], NUMERIC, NUMERIC, INT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.despachar_pedido(
  INT, INT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT[], NUMERIC, NUMERIC, INT
) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
