-- El despacho descuenta unidades del inventario general, sin peso ni origen por avicola.
-- Ejecutar manualmente en Supabase despues de ARCHIVAR_PEDIDOS_SUCURSAL.sql
-- y DESPACHO_SIN_PRECIO_7_FOTOS_Y_AVISOS.sql.
BEGIN;

ALTER TABLE public.despacho_pollo
  ALTER COLUMN kilos DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.guardar_pedido()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_rol TEXT := public.get_user_rol();
  v_cargado BOOLEAN;
BEGIN
  IF NEW.archivado IS DISTINCT FROM OLD.archivado
     AND NEW.estado IS NOT DISTINCT FROM OLD.estado
     AND NEW.sucursal_id IS NOT DISTINCT FROM OLD.sucursal_id
     AND NEW.unidades IS NOT DISTINCT FROM OLD.unidades
     AND NEW.fecha IS NOT DISTINCT FROM OLD.fecha
     AND NEW.creado_por IS NOT DISTINCT FROM OLD.creado_por
     AND NEW.kilos_despachados IS NOT DISTINCT FROM OLD.kilos_despachados
     AND NEW.observaciones IS NOT DISTINCT FROM OLD.observaciones THEN
    RETURN NEW;
  END IF;

  IF NEW.estado = 'RECHAZADO'
     AND OLD.estado IS DISTINCT FROM 'RECHAZADO'
     AND coalesce(current_setting('app.rechazo_autorizado', true), '') = '1' THEN
    RETURN NEW;
  END IF;

  IF v_rol = 'administrador' THEN
    IF NEW.estado IS DISTINCT FROM OLD.estado
       AND NOT (
         (OLD.estado = 'PENDIENTE' AND NEW.estado = 'APROBADO')
         OR (
           OLD.estado = 'APROBADO'
           AND NEW.estado = 'PENDIENTE'
           AND coalesce(current_setting('app.aprobacion_retirada_autorizada', true), '') = '1'
         )
       ) THEN
      RAISE EXCEPTION 'El administrador solo puede aprobar pedidos pendientes o retirar una aprobacion antes de iniciar la preparacion';
    END IF;
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.despacho_pollo d
     WHERE d.pedido_id = OLD.id
       AND d.foto_url IS NOT NULL
       AND d.firma_url IS NOT NULL
  ) INTO v_cargado;

  IF NEW.sucursal_id IS DISTINCT FROM OLD.sucursal_id
     OR NEW.unidades IS DISTINCT FROM OLD.unidades
     OR NEW.fecha IS DISTINCT FROM OLD.fecha
     OR NEW.creado_por IS DISTINCT FROM OLD.creado_por
     OR (
       NEW.kilos_despachados IS DISTINCT FROM OLD.kilos_despachados
       AND NOT (
         v_rol = 'despachador'
         AND OLD.estado = 'LISTO'
         AND NEW.estado = 'RECOGIDO'
         AND v_cargado
       )
     ) THEN
    RAISE EXCEPTION 'Solo el administrador puede modificar los datos de un pedido';
  END IF;

  IF NEW.estado IS NOT DISTINCT FROM OLD.estado THEN
    RETURN NEW;
  END IF;

  IF NEW.estado = 'CANCELADO' AND v_rol = 'dueno' THEN
    IF OLD.estado <> 'PENDIENTE' THEN
      RAISE EXCEPTION 'Solo se pueden cancelar pedidos pendientes.';
    END IF;
    IF OLD.sucursal_id IS NULL
       OR NOT public.get_user_es_dueno()
       OR NOT (OLD.sucursal_id = ANY(public.get_user_sucursales_dueno())) THEN
      RAISE EXCEPTION 'Solo puedes cancelar pedidos de tus sucursales asignadas.'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF v_rol = 'sucursal'
     AND NEW.estado = 'ENTREGADO'
     AND OLD.estado = 'RECOGIDO'
     AND EXISTS (
       SELECT 1 FROM public.pedido_recepciones r WHERE r.pedido_id = OLD.id
     ) THEN
    RETURN NEW;
  END IF;

  IF v_rol = 'operador_planta'
     AND (
       (OLD.estado = 'APROBADO' AND NEW.estado = 'EN_PREPARACION')
       OR (OLD.estado = 'EN_PREPARACION' AND NEW.estado = 'LISTO')
     ) THEN
    RETURN NEW;
  END IF;

  IF v_rol = 'despachador'
     AND OLD.estado = 'LISTO'
     AND NEW.estado = 'RECOGIDO'
     AND v_cargado THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Cambio de estado no permitido para este rol o etapa del pedido';
END;
$$;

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
    RAISE EXCEPTION 'El pedido no esta listo para cargarse (estado actual: %).', v_estado;
  END IF;
  IF p_unidades IS NULL OR p_unidades <= 0 THEN
    RAISE EXCEPTION 'Las unidades tienen que ser mas de cero.';
  END IF;
  IF p_kilos IS NOT NULL AND p_kilos <= 0 THEN
    RAISE EXCEPTION 'Los kilos deben ser mayores que cero cuando se registran.';
  END IF;
  IF p_precio_por_kilo IS NOT NULL AND p_precio_por_kilo < 0 THEN
    RAISE EXCEPTION 'El precio por kilo no puede ser negativo.';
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

  PERFORM public.verificar_archivo('evidencias', p_foto_url, 'la foto de la carga');
  PERFORM public.verificar_archivo('evidencias', p_firma_url, 'la firma de quien lleva el pedido');

  SELECT id
    INTO v_creado_por
    FROM public.perfiles_usuario
   WHERE usuario_id = auth.uid();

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

CREATE OR REPLACE FUNCTION public.avisar_despacho_a_administradores()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sucursal_nombre TEXT;
BEGIN
  IF NEW.pedido_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT s.nombre
    INTO v_sucursal_nombre
    FROM public.sucursales s
   WHERE s.id = NEW.sucursal_id;

  PERFORM public.avisar_notificaciones_por_rol(
    ARRAY['administrador', 'superadministrador', 'superadmin'],
    'PEDIDO_EN_CAMINO',
    'Despacho registrado · Pedido #' || NEW.pedido_id,
    'Se registró la salida de ' || NEW.unidades || ' pollos hacia la sucursal '
      || COALESCE(v_sucursal_nombre, 'sin nombre') || '.',
    NEW.pedido_id,
    NEW.sucursal_id,
    v_sucursal_nombre
  );

  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
