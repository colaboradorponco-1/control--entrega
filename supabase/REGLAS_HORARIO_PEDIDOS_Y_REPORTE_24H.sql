-- Ejecutar despues de PEDIDOS_DUENO_Y_OBSERVACIONES.sql,
-- REPORTE_ENTREGA_ADMIN.sql y PROTEGER_REPORTE_ENTREGA.sql.
-- No aplica cambios automaticamente.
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
BEGIN
  IF p_sucursal_id IS NULL THEN
    RAISE EXCEPTION 'Selecciona una sucursal para el pedido';
  END IF;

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

  IF p_fecha < (now() AT TIME ZONE 'America/La_Paz')::DATE THEN
    RAISE EXCEPTION 'La fecha del pedido no puede estar en el pasado';
  END IF;

  IF (now() AT TIME ZONE 'America/La_Paz')::TIME >= TIME '16:00' THEN
    RAISE EXCEPTION 'Los pedidos normales se pueden registrar hasta las 16:00, hora de Bolivia';
  END IF;

  INSERT INTO public.pedidos (sucursal_id, fecha, unidades, observaciones)
  VALUES (p_sucursal_id, p_fecha, p_unidades, NULLIF(btrim(p_observaciones), ''))
  RETURNING * INTO v_pedido;

  RETURN v_pedido;
END;
$$;

REVOKE ALL ON FUNCTION public.crear_pedido_dueno(INT, INT, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crear_pedido_dueno(INT, INT, DATE, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.enviar_observaciones_entrega_pedido(
  p_pedido_id INT,
  p_observaciones TEXT DEFAULT NULL,
  p_estado_producto TEXT DEFAULT NULL,
  p_fotos TEXT[] DEFAULT NULL
)
RETURNS public.pedido_reportes_entrega
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reporte public.pedido_reportes_entrega;
  v_estado TEXT;
  v_sucursal_id INT;
  v_sucursal_nombre TEXT;
  v_recibido_en TIMESTAMPTZ;
  v_limite TIMESTAMPTZ;
  v_fotos TEXT[];
  v_observaciones TEXT;
  v_origen_nombre TEXT;
  v_duenos_activos INT;
  v_reporte_existente BOOLEAN;
BEGIN
  IF public.get_user_rol() IS DISTINCT FROM 'sucursal' THEN
    RAISE EXCEPTION 'Solo la sucursal receptora puede enviar esta respuesta';
  END IF;

  IF p_observaciones IS NOT NULL AND length(btrim(p_observaciones)) > 2000 THEN
    RAISE EXCEPTION 'Las observaciones no pueden superar 2000 caracteres';
  END IF;

  IF p_estado_producto IS NULL THEN
    RAISE EXCEPTION 'Indica si todo llego bien o reporta un problema';
  END IF;
  IF p_estado_producto NOT IN ('CONFORME', 'FRESCO', 'TIBIO', 'EMBALAJE', 'DETERIORO', 'OTRO') THEN
    RAISE EXCEPTION 'El estado del producto no es valido';
  END IF;
  IF p_estado_producto <> 'CONFORME'
     AND NULLIF(btrim(COALESCE(p_observaciones, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Describe el problema antes de enviar el reporte';
  END IF;

  SELECT p.estado, p.sucursal_id, r.recibido_en
    INTO v_estado, v_sucursal_id, v_recibido_en
    FROM public.pedidos p
    JOIN public.pedido_recepciones r ON r.pedido_id = p.id
   WHERE p.id = p_pedido_id
   FOR UPDATE OF r;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontro la recepcion de este pedido';
  END IF;
  IF v_sucursal_id IS DISTINCT FROM public.get_user_sucursal() THEN
    RAISE EXCEPTION 'Solo la sucursal del pedido puede enviar esta respuesta';
  END IF;
  IF v_estado <> 'ENTREGADO' THEN
    RAISE EXCEPTION 'El pedido debe estar entregado antes de enviar la respuesta';
  END IF;

  SELECT *
    INTO v_reporte
    FROM public.pedido_reportes_entrega
   WHERE pedido_id = p_pedido_id
   FOR UPDATE;
  v_reporte_existente := FOUND;
  IF v_reporte_existente AND v_reporte.enviado_admin_en IS NOT NULL THEN
    RAISE EXCEPTION 'El dueño ya envio esta respuesta al administrador; no se puede modificar';
  END IF;

  v_limite := v_recibido_en + INTERVAL '24 hours';
  IF now() > v_limite THEN
    RAISE EXCEPTION 'El plazo para responder vencio (24 horas despues de recibir el pedido)';
  END IF;

  v_fotos := public.validar_fotos_extra(
    p_fotos,
    'pedido-' || p_pedido_id || '/observaciones/'
  );
  v_observaciones := NULLIF(btrim(COALESCE(p_observaciones, '')), '');

  SELECT COUNT(DISTINCT pu.usuario_id)
    INTO v_duenos_activos
    FROM public.sucursal_duenos sd
    JOIN public.duenos d ON d.id = sd.dueno_id
    JOIN public.perfiles_usuario pu ON pu.dueno_id = sd.dueno_id
    JOIN public.roles rol ON rol.id = pu.rol_id
   WHERE sd.sucursal_id = v_sucursal_id
     AND d.activo IS TRUE
     AND rol.nombre = 'dueno'
     AND pu.activo IS NOT FALSE
     AND pu.usuario_id IS NOT NULL;

  IF v_duenos_activos = 0 THEN
    RAISE EXCEPTION 'No hay un dueño activo asignado a esta sucursal para recibir la respuesta.';
  END IF;

  SELECT pu.nombre_completo
    INTO v_origen_nombre
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid();

  IF v_reporte_existente THEN
    UPDATE public.pedido_reportes_entrega
       SET observaciones = v_observaciones,
           estado_producto = p_estado_producto,
           fotos = v_fotos,
           enviado_en = now(),
           enviado_por = auth.uid(),
           enviado_por_nombre = v_origen_nombre
     WHERE pedido_id = p_pedido_id
     RETURNING * INTO v_reporte;
  ELSE
    INSERT INTO public.pedido_reportes_entrega (
      pedido_id, sucursal_id, observaciones, estado_producto, fotos,
      enviado_en, enviado_por, enviado_por_nombre
    )
    VALUES (
      p_pedido_id, v_sucursal_id, v_observaciones, p_estado_producto, v_fotos,
      now(), auth.uid(), v_origen_nombre
    )
    RETURNING * INTO v_reporte;
  END IF;

  SELECT s.nombre
    INTO v_sucursal_nombre
    FROM public.sucursales s
   WHERE s.id = v_sucursal_id;

  UPDATE public.notificaciones n
     SET titulo = CASE
           WHEN p_estado_producto = 'CONFORME'
             THEN 'Recepción confirmada - Pedido #' || p_pedido_id
           ELSE 'Problema de entrega pendiente - Pedido #' || p_pedido_id
         END,
         mensaje = CASE
           WHEN p_estado_producto = 'CONFORME'
             THEN 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
               || ' confirmó que todo llegó bien. Revisa la respuesta y envíala al administrador.'
           ELSE 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
               || ' reportó un problema con el pedido. Revisa la respuesta y envíala al administrador.'
         END || CASE
           WHEN v_observaciones IS NOT NULL THEN ' ' || v_observaciones
           ELSE ''
         END,
         sucursal_nombre = v_sucursal_nombre,
         estado_producto = p_estado_producto,
         observaciones_entrega = v_observaciones,
         fotos_observaciones = v_fotos,
         origen_usuario_id = auth.uid(),
         origen_nombre = v_origen_nombre,
         leido = FALSE,
         leido_en = NULL,
         creado_en = now()
   WHERE n.tipo = 'REPORTE_ENTREGA_PENDIENTE_DUENO'
     AND n.pedido_id = p_pedido_id
     AND n.destinatario_usuario_id IN (
       SELECT pu.usuario_id
         FROM public.sucursal_duenos sd
         JOIN public.duenos d ON d.id = sd.dueno_id
         JOIN public.perfiles_usuario pu ON pu.dueno_id = sd.dueno_id
         JOIN public.roles r ON r.id = pu.rol_id
        WHERE sd.sucursal_id = v_sucursal_id
          AND d.activo IS TRUE
          AND r.nombre = 'dueno'
          AND pu.activo IS NOT FALSE
          AND pu.usuario_id IS NOT NULL
     );

  INSERT INTO public.notificaciones (
    tipo, titulo, mensaje, pedido_id, sucursal_id, sucursal_nombre,
    estado_producto, observaciones_entrega, fotos_observaciones,
    origen_usuario_id, origen_nombre, destinatario_usuario_id
  )
  SELECT
    'REPORTE_ENTREGA_PENDIENTE_DUENO',
    CASE
      WHEN p_estado_producto = 'CONFORME'
        THEN 'Recepción confirmada - Pedido #' || p_pedido_id
      ELSE 'Problema de entrega pendiente - Pedido #' || p_pedido_id
    END,
    CASE
      WHEN p_estado_producto = 'CONFORME'
        THEN 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
          || ' confirmó que todo llegó bien. Revisa la respuesta y envíala al administrador.'
      ELSE 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
          || ' reportó un problema con el pedido. Revisa la respuesta y envíala al administrador.'
    END || CASE
      WHEN v_observaciones IS NOT NULL THEN ' ' || v_observaciones
      ELSE ''
    END,
    p_pedido_id,
    v_sucursal_id,
    v_sucursal_nombre,
    p_estado_producto,
    v_observaciones,
    v_fotos,
    auth.uid(),
    v_origen_nombre,
    pu.usuario_id
  FROM public.sucursal_duenos sd
  JOIN public.duenos d ON d.id = sd.dueno_id
  JOIN public.perfiles_usuario pu ON pu.dueno_id = sd.dueno_id
  JOIN public.roles r ON r.id = pu.rol_id
 WHERE sd.sucursal_id = v_sucursal_id
   AND d.activo IS TRUE
   AND r.nombre = 'dueno'
   AND pu.activo IS NOT FALSE
   AND pu.usuario_id IS NOT NULL
   AND NOT EXISTS (
     SELECT 1
       FROM public.notificaciones n
      WHERE n.tipo = 'REPORTE_ENTREGA_PENDIENTE_DUENO'
        AND n.pedido_id = p_pedido_id
        AND n.destinatario_usuario_id = pu.usuario_id
   );

  RETURN v_reporte;
END;
$$;

REVOKE ALL ON FUNCTION public.enviar_observaciones_entrega_pedido(
  INT, TEXT, TEXT, TEXT[]
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enviar_observaciones_entrega_pedido(
  INT, TEXT, TEXT, TEXT[]
) TO authenticated;

COMMIT;
