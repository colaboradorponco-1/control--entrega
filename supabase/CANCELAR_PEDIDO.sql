-- ============================================================
-- RPC: CANCELAR_PEDIDO
-- ------------------------------------------------------------
-- Cancela un pedido pendiente de una sucursal asignada al dueño,
-- registra el motivo y avisa a los administradores.
--
-- Idempotente: se puede correr varias veces.
-- ============================================================

ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS motivo_rechazo TEXT;

CREATE OR REPLACE FUNCTION public.cancelar_pedido(
  p_pedido_id INT,
  p_motivo TEXT
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pedido_sucursal INT;
  v_pedido_estado   TEXT;
  v_sucursal_nombre TEXT;
  v_origen_nombre   TEXT;
BEGIN
  IF auth.uid() IS NULL OR NOT public.get_user_es_dueno() THEN
    RAISE EXCEPTION 'Solo un dueño activo puede cancelar pedidos.'
      USING ERRCODE = '42501';
  END IF;

  -- 1) Validar existencia y estado
  SELECT sucursal_id, estado
    INTO v_pedido_sucursal, v_pedido_estado
    FROM public.pedidos
   WHERE id = p_pedido_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pedido no existe';
  END IF;

  IF v_pedido_estado IS DISTINCT FROM 'PENDIENTE' THEN
    RAISE EXCEPTION 'Solo se pueden cancelar pedidos pendientes (estado actual: %)', v_pedido_estado;
  END IF;

  -- 2) Validar que el pedido pertenezca a una sucursal asignada al dueño.
  IF v_pedido_sucursal IS NULL
     OR NOT (v_pedido_sucursal = ANY(public.get_user_sucursales_dueno())) THEN
    RAISE EXCEPTION 'Solo puedes cancelar pedidos de tus sucursales asignadas.'
      USING ERRCODE = '42501';
  END IF;

  IF p_motivo IS NULL OR length(btrim(p_motivo)) < 5 OR length(btrim(p_motivo)) > 500 THEN
    RAISE EXCEPTION 'El motivo debe tener entre 5 y 500 caracteres.';
  END IF;

  -- 3) Cancelar
  UPDATE public.pedidos
     SET estado = 'CANCELADO',
         motivo_rechazo = btrim(p_motivo),
         observaciones = COALESCE(observaciones, '') || E'\nMotivo cancelación: ' || btrim(p_motivo)
   WHERE id = p_pedido_id;

  -- 4) Avisar a administradores
  SELECT nombre INTO v_sucursal_nombre FROM public.sucursales WHERE id = v_pedido_sucursal;
  SELECT nombre_completo INTO v_origen_nombre FROM public.perfiles_usuario WHERE usuario_id = auth.uid();

  INSERT INTO public.notificaciones (
    tipo, titulo, mensaje, pedido_id, sucursal_id, sucursal_nombre,
    origen_usuario_id, origen_nombre, destinatario_usuario_id
  )
  SELECT
    'PEDIDO_CANCELADO',
    'Pedido #' || p_pedido_id || ' cancelado por su dueño',
    'El dueño de ' || COALESCE(v_sucursal_nombre, 'la sucursal') || ' canceló el pedido #' || p_pedido_id || '. Motivo: ' || btrim(p_motivo),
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
