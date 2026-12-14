-- Unifica la disponibilidad de planta y calcula kilos equivalentes al despachar.
-- Antes de aplicarlo en produccion, reconciliar fisicamente el saldo de kilos
-- de Planta: los despachos anteriores sin kilos no pueden reconstruirse.
BEGIN;

-- La disponibilidad operativa y el despacho deben leer el mismo saldo global.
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
BEGIN
  IF public.get_user_rol() NOT IN (
    'operador_planta', 'administrador', 'superadmin', 'superadministrador',
    'dueno', 'sucursal'
  ) THEN
    RAISE EXCEPTION 'No tienes permiso para consultar el inventario.'
      USING ERRCODE = '42501';
  END IF;

  SELECT
    COALESCE(c.unidades_saldo, 0)::INT,
    COALESCE(c.kilos_saldo, 0)
  INTO v_stock_unidades, v_stock_kilos
  FROM public.control_inventario_diario c
  ORDER BY c.fecha DESC
  LIMIT 1;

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
  v_stock_unidades BIGINT;
  v_stock_kilos NUMERIC;
  v_kilos_equivalentes NUMERIC(10, 2);
  v_despacho public.despacho_pollo;
BEGIN
  IF auth.uid() IS NULL
     OR public.get_user_rol() IS DISTINCT FROM 'despachador' THEN
    RAISE EXCEPTION 'Solo el despachador puede registrar la salida del pollo.'
      USING ERRCODE = '42501';
  END IF;

  IF p_kilos IS NOT NULL THEN
    RAISE EXCEPTION 'Los kilos se calculan automaticamente y no se ingresan en el despacho.';
  END IF;

  PERFORM pg_advisory_xact_lock(730241906);

  SELECT estado, sucursal_id
    INTO v_estado, v_sucursal
    FROM public.pedidos
   WHERE id = p_pedido_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pedido no existe.';
  END IF;
  IF v_estado IS DISTINCT FROM 'LISTO' THEN
    RAISE EXCEPTION 'El pedido no esta listo para cargarse (estado actual: %).', v_estado;
  END IF;
  IF p_unidades IS NULL OR p_unidades <= 0 THEN
    RAISE EXCEPTION 'Las unidades tienen que ser mas de cero.';
  END IF;
  IF p_transportista IS NULL OR btrim(p_transportista) = '' THEN
    RAISE EXCEPTION 'Escribe el nombre de quien lleva el pedido.';
  END IF;
  IF p_entregado_por IS NULL OR btrim(p_entregado_por) = '' THEN
    RAISE EXCEPTION 'Falta el nombre de quien registra la salida.';
  END IF;
  IF p_tiempo_estimado_minutos IS NULL
     OR p_tiempo_estimado_minutos < 1
     OR p_tiempo_estimado_minutos > 1440 THEN
    RAISE EXCEPTION 'El tiempo estimado debe estar entre 1 minuto y 24 horas.';
  END IF;
  IF p_precio_por_kilo IS NOT NULL AND p_precio_por_kilo < 0 THEN
    RAISE EXCEPTION 'El precio por kilo no puede ser negativo.';
  END IF;

  SELECT COALESCE(unidades_saldo, 0), COALESCE(kilos_saldo, 0)
    INTO v_stock_unidades, v_stock_kilos
    FROM public.control_inventario_diario
   ORDER BY fecha DESC
   LIMIT 1
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No hay un saldo de inventario de Planta para calcular los kilos equivalentes.';
  END IF;
  IF v_stock_unidades <= 0 OR v_stock_kilos <= 0 THEN
    RAISE EXCEPTION 'El saldo actual de Planta no permite calcular un promedio valido de kilos por unidad.';
  END IF;
  IF p_unidades > v_stock_unidades THEN
    RAISE EXCEPTION 'No hay suficientes unidades en el saldo de Planta para este despacho.';
  END IF;

  v_kilos_equivalentes := ROUND(
    v_stock_kilos * p_unidades::NUMERIC / v_stock_unidades,
    2
  );
  IF v_kilos_equivalentes <= 0 THEN
    RAISE EXCEPTION 'El despacho no produjo un equivalente de kilos valido.';
  END IF;

  PERFORM public.verificar_archivo('evidencias', p_foto_url, 'la foto de la carga');
  PERFORM public.verificar_archivo('evidencias', p_firma_url, 'la firma de quien lleva el pedido');

  SELECT id
    INTO v_creado_por
    FROM public.perfiles_usuario
   WHERE usuario_id = auth.uid();
  IF v_creado_por IS NULL THEN
    RAISE EXCEPTION 'No se encontro el perfil del despachador.'
      USING ERRCODE = '42501';
  END IF;

  v_fotos := public.validar_fotos_extra(p_fotos_extra, 'pedido-' || p_pedido_id || '/');
  IF COALESCE(cardinality(v_fotos), 0) > 6 THEN
    RAISE EXCEPTION 'La carga permite un maximo de 7 fotos en total.';
  END IF;

  INSERT INTO public.despacho_pollo (
    fecha, kilos, unidades, sucursal_id, estado_recepcion,
    precio_por_kilo, transportista, foto_url, firma_url,
    entregado_por_nombre, observaciones,
    despachado_por, pedido_id, fotos_extra,
    latitude, longitude
  )
  VALUES (
    CURRENT_DATE, v_kilos_equivalentes, p_unidades, v_sucursal, 'PENDIENTE',
    p_precio_por_kilo, btrim(p_transportista), p_foto_url, p_firma_url,
    btrim(p_entregado_por), p_observaciones,
    v_creado_por, p_pedido_id, v_fotos,
    p_latitude, p_longitud
  )
  RETURNING id INTO v_id;

  UPDATE public.pedidos
     SET kilos_despachados = v_kilos_equivalentes,
         llegada_estimada_en = now() + make_interval(mins => p_tiempo_estimado_minutos),
         estado = 'RECOGIDO'
   WHERE id = p_pedido_id;

  SELECT d.*
    INTO v_despacho
    FROM public.despacho_pollo d
   WHERE d.id = v_id;

  v_despacho.kilos := NULL;
  RETURN v_despacho;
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
