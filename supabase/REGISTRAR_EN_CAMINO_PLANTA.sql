-- Ejecutar manualmente en Supabase SQL Editor.
-- Este RPC separa el flujo interno de planta del despacho externo.

CREATE OR REPLACE FUNCTION public.registrar_en_camino_planta(
  p_pedido_id INT,
  p_unidades INT,
  p_foto_url TEXT,
  p_firma_url TEXT,
  p_entregado_por TEXT,
  p_observaciones TEXT DEFAULT NULL,
  p_fotos_extra TEXT[] DEFAULT NULL
)
RETURNS public.despacho_pollo
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rol TEXT;
  v_estado TEXT;
  v_sucursal INT;
  v_perfil INT;
  v_despacho_id INT;
  v_stock_unidades INT;
  v_stock_kilos NUMERIC;
  v_kilos_equivalentes NUMERIC;
BEGIN
  v_rol := public.get_user_rol();
  IF v_rol IS DISTINCT FROM 'operador_planta' THEN
    RAISE EXCEPTION 'Solo planta puede marcar un pedido en camino.'
      USING ERRCODE = '42501';
  END IF;

  SELECT estado, sucursal_id
    INTO v_estado, v_sucursal
    FROM public.pedidos
   WHERE id = p_pedido_id;

  IF NOT FOUND THEN RAISE EXCEPTION 'El pedido no existe.';
  END IF;
  IF v_estado IS DISTINCT FROM 'LISTO' THEN
    RAISE EXCEPTION 'El pedido debe estar LISTO para marcarlo en camino.';
  END IF;
  IF p_unidades IS NULL OR p_unidades <= 0 THEN
    RAISE EXCEPTION 'Las unidades tienen que ser mayores a cero.';
  END IF;
  IF p_entregado_por IS NULL OR btrim(p_entregado_por) = '' THEN
    RAISE EXCEPTION 'Falta quién autoriza la salida.';
  END IF;

  SELECT COALESCE(c.unidades_saldo, 0), COALESCE(c.kilos_saldo, 0)
    INTO v_stock_unidades, v_stock_kilos
    FROM public.control_inventario_diario c
   ORDER BY c.fecha DESC
   LIMIT 1;
  IF NOT FOUND OR v_stock_unidades <= 0 OR v_stock_kilos <= 0 THEN
    RAISE EXCEPTION 'No hay saldo suficiente de Planta para calcular el peso equivalente.';
  END IF;
  IF p_unidades > v_stock_unidades THEN
    RAISE EXCEPTION 'Las unidades superan el saldo disponible de Planta.';
  END IF;

  v_kilos_equivalentes := ROUND(v_stock_kilos * p_unidades::NUMERIC / v_stock_unidades, 2);
  IF v_kilos_equivalentes <= 0 THEN
    RAISE EXCEPTION 'El peso equivalente del pedido no es válido.';
  END IF;

  PERFORM public.verificar_archivo('evidencias', p_foto_url, 'la foto de la carga');
  PERFORM public.verificar_archivo('evidencias', p_firma_url, 'la firma de autorización');

  SELECT id INTO v_perfil
    FROM public.perfiles_usuario
   WHERE usuario_id = auth.uid();

  INSERT INTO public.despacho_pollo (
    fecha, kilos, unidades, sucursal_id, estado_recepcion,
    precio_por_kilo, transportista, foto_url, firma_url,
    entregado_por_nombre, observaciones, despachado_por, pedido_id,
    fotos_extra
  ) VALUES (
    (clock_timestamp() AT TIME ZONE 'America/La_Paz')::date,
    v_kilos_equivalentes, p_unidades, v_sucursal, 'PENDIENTE',
    0, 'Flota interna / planta', p_foto_url, p_firma_url,
    btrim(p_entregado_por), p_observaciones, v_perfil, p_pedido_id,
    public.validar_fotos_extra(p_fotos_extra, 'pedido-' || p_pedido_id || '/')
  )
  RETURNING id INTO v_despacho_id;

  UPDATE public.pedidos
     SET estado = 'RECOGIDO',
         kilos_despachados = v_kilos_equivalentes
   WHERE id = p_pedido_id;

  RETURN (SELECT d FROM public.despacho_pollo d WHERE d.id = v_despacho_id);
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_en_camino_planta(INT, INT, TEXT, TEXT, TEXT, TEXT, TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_en_camino_planta(INT, INT, TEXT, TEXT, TEXT, TEXT, TEXT[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
