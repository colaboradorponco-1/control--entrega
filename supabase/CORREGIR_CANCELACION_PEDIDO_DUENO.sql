BEGIN;

ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS archivado BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS motivo_rechazo TEXT;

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
     AND COALESCE(current_setting('app.rechazo_autorizado', true), '') = '1' THEN
    RETURN NEW;
  END IF;

  IF v_rol = 'administrador' THEN
    IF NEW.estado IS DISTINCT FROM OLD.estado
       AND NOT (OLD.estado = 'PENDIENTE' AND NEW.estado = 'APROBADO') THEN
      RAISE EXCEPTION 'El administrador solo puede aprobar pedidos pendientes.';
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
    RAISE EXCEPTION 'Solo el administrador puede modificar los datos de un pedido.';
  END IF;

  IF NEW.estado IS NOT DISTINCT FROM OLD.estado THEN
    RETURN NEW;
  END IF;

  IF NEW.estado = 'CANCELADO' AND v_rol = 'dueno' THEN
    IF OLD.estado IS DISTINCT FROM 'PENDIENTE' THEN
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
     AND v_cargado
     AND NEW.kilos_despachados IS NOT NULL
     AND NEW.kilos_despachados > 0 THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Cambio de estado no permitido para este rol o etapa del pedido.';
END;
$$;

DROP TRIGGER IF EXISTS t_pedidos_guardar ON public.pedidos;
CREATE TRIGGER t_pedidos_guardar
  BEFORE UPDATE ON public.pedidos
  FOR EACH ROW EXECUTE FUNCTION public.guardar_pedido();

DROP POLICY IF EXISTS pedidos_cancelar ON public.pedidos;
CREATE POLICY pedidos_cancelar ON public.pedidos
  FOR UPDATE TO authenticated
  USING (
    public.get_user_es_dueno()
    AND sucursal_id = ANY(public.get_user_sucursales_dueno())
  )
  WITH CHECK (
    public.get_user_es_dueno()
    AND sucursal_id = ANY(public.get_user_sucursales_dueno())
  );

CREATE OR REPLACE FUNCTION public.cancelar_pedido(
  p_pedido_id INT,
  p_motivo TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pedido_sucursal INT;
  v_pedido_estado TEXT;
  v_sucursal_nombre TEXT;
  v_origen_nombre TEXT;
BEGIN
  IF auth.uid() IS NULL OR NOT public.get_user_es_dueno() THEN
    RAISE EXCEPTION 'Solo un dueño activo puede cancelar pedidos.'
      USING ERRCODE = '42501';
  END IF;

  SELECT sucursal_id, estado
    INTO v_pedido_sucursal, v_pedido_estado
    FROM public.pedidos
   WHERE id = p_pedido_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pedido no existe.';
  END IF;
  IF v_pedido_estado IS DISTINCT FROM 'PENDIENTE' THEN
    RAISE EXCEPTION 'Solo se pueden cancelar pedidos pendientes (estado actual: %).', v_pedido_estado;
  END IF;
  IF v_pedido_sucursal IS NULL
     OR NOT (v_pedido_sucursal = ANY(public.get_user_sucursales_dueno())) THEN
    RAISE EXCEPTION 'Solo puedes cancelar pedidos de tus sucursales asignadas.'
      USING ERRCODE = '42501';
  END IF;
  IF p_motivo IS NULL OR length(btrim(p_motivo)) < 5 OR length(btrim(p_motivo)) > 500 THEN
    RAISE EXCEPTION 'El motivo debe tener entre 5 y 500 caracteres.';
  END IF;

  UPDATE public.pedidos
     SET estado = 'CANCELADO',
         motivo_rechazo = btrim(p_motivo),
         observaciones = COALESCE(observaciones, '') || E'\nMotivo cancelación: ' || btrim(p_motivo)
   WHERE id = p_pedido_id;

  SELECT nombre INTO v_sucursal_nombre
    FROM public.sucursales
   WHERE id = v_pedido_sucursal;
  SELECT nombre_completo INTO v_origen_nombre
    FROM public.perfiles_usuario
   WHERE usuario_id = auth.uid();

  INSERT INTO public.notificaciones (
    tipo, titulo, mensaje, pedido_id, sucursal_id, sucursal_nombre,
    origen_usuario_id, origen_nombre, destinatario_usuario_id
  )
  SELECT
    'PEDIDO_CANCELADO',
    'Pedido #' || p_pedido_id || ' cancelado por su dueño',
    'El dueño de ' || COALESCE(v_sucursal_nombre, 'la sucursal')
      || ' canceló el pedido #' || p_pedido_id || '. Motivo: ' || btrim(p_motivo),
    p_pedido_id,
    v_pedido_sucursal,
    v_sucursal_nombre,
    auth.uid(),
    v_origen_nombre,
    pu.usuario_id
  FROM public.perfiles_usuario pu
  JOIN public.roles r ON r.id = pu.rol_id
  WHERE r.nombre IN ('administrador', 'superadmin', 'superadministrador')
    AND pu.activo IS NOT FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.cancelar_pedido(INT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancelar_pedido(INT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
