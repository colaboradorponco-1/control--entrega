-- La sucursal solo puede cancelar emergencias propias que sigan pendientes.
-- Ejecutar despues de EMERGENCIA_INVENTARIO.sql,
-- ARCHIVAR_PEDIDOS_SUCURSAL.sql y ESTADO_RECHAZADO.sql.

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
       AND NOT (OLD.estado = 'PENDIENTE' AND NEW.estado = 'APROBADO') THEN
      RAISE EXCEPTION 'El administrador solo puede aprobar pedidos pendientes';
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

  IF v_rol = 'dueno' AND NEW.estado = 'CANCELADO' THEN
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
     AND NEW.estado = 'CANCELADO'
     AND OLD.estado = 'PENDIENTE'
     AND OLD.emergencia IS TRUE
     AND NEW.emergencia IS TRUE
     AND OLD.sucursal_id = public.get_user_sucursal()
     AND coalesce(current_setting('app.cancelar_emergencia_sucursal', true), '') = '1' THEN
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
     AND v_cargado
     AND NEW.kilos_despachados IS NOT NULL
     AND NEW.kilos_despachados > 0 THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Cambio de estado no permitido para este rol o etapa del pedido';
END;
$$;

CREATE OR REPLACE FUNCTION public.cancelar_emergencia_sucursal(p_pedido_id INT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_estado TEXT;
  v_emergencia BOOLEAN;
  v_sucursal_id BIGINT;
  v_sucursal_nombre TEXT;
  v_origen_nombre TEXT;
BEGIN
  IF auth.uid() IS NULL OR public.get_user_rol() IS DISTINCT FROM 'sucursal' THEN
    RAISE EXCEPTION 'Solo la sucursal puede cancelar su pedido de emergencia.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.estado, p.emergencia, p.sucursal_id
    INTO v_estado, v_emergencia, v_sucursal_id
    FROM public.pedidos p
   WHERE p.id = p_pedido_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontro el pedido.';
  END IF;

  IF v_sucursal_id IS DISTINCT FROM public.get_user_sucursal() THEN
    RAISE EXCEPTION 'Solo puedes cancelar pedidos de tu sucursal.'
      USING ERRCODE = '42501';
  END IF;
  IF v_emergencia IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Solo se pueden cancelar pedidos de emergencia.';
  END IF;
  IF v_estado IS DISTINCT FROM 'PENDIENTE' THEN
    RAISE EXCEPTION 'Solo se pueden cancelar pedidos de emergencia pendientes.';
  END IF;

  PERFORM set_config('app.cancelar_emergencia_sucursal', '1', true);

  UPDATE public.pedidos
     SET estado = 'CANCELADO',
         actualizado_en = now()
   WHERE id = p_pedido_id;

  SELECT s.nombre INTO v_sucursal_nombre
    FROM public.sucursales s
   WHERE s.id = v_sucursal_id;
  SELECT pu.nombre_completo INTO v_origen_nombre
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid();

  INSERT INTO public.notificaciones (
    tipo, titulo, mensaje, pedido_id, sucursal_id, sucursal_nombre,
    origen_usuario_id, origen_nombre, destinatario_usuario_id
  )
  SELECT
    'PEDIDO_CANCELADO',
    'Pedido de emergencia #' || p_pedido_id || ' cancelado',
    'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
      || ' canceló su pedido de emergencia pendiente.',
    p_pedido_id,
    v_sucursal_id,
    v_sucursal_nombre,
    auth.uid(),
    v_origen_nombre,
    pu.usuario_id
  FROM public.perfiles_usuario pu
  JOIN public.roles r ON r.id = pu.rol_id
  WHERE r.nombre IN ('administrador', 'superadmin', 'superadministrador')
    AND pu.activo IS NOT FALSE;

  RETURN jsonb_build_object('pedido_id', p_pedido_id, 'estado', 'CANCELADO');
END;
$$;

REVOKE ALL ON FUNCTION public.cancelar_emergencia_sucursal(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancelar_emergencia_sucursal(INT) TO authenticated;

CREATE OR REPLACE FUNCTION public.pedidos_validar_rechazo()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_autorizado TEXT;
BEGIN
  IF NEW.estado = 'RECHAZADO'
     AND (TG_OP = 'INSERT' OR OLD.estado IS DISTINCT FROM 'RECHAZADO') THEN
    IF public.get_user_rol_exacto() = 'sucursal' THEN
      RAISE EXCEPTION 'La sucursal solo puede cancelar pedidos de emergencia pendientes.';
    END IF;

    v_autorizado := current_setting('app.rechazo_autorizado', true);
    IF coalesce(v_autorizado, '') <> '1' THEN
      RAISE EXCEPTION 'Los pedidos se rechazan desde la opcion "Rechazar pedido"';
    END IF;

    IF NEW.motivo_rechazo IS NULL OR btrim(NEW.motivo_rechazo) = '' THEN
      RAISE EXCEPTION 'El rechazo necesita un motivo';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
