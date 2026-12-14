-- La recepcion final la registra el despachador en la sucursal, con evidencia.
-- Ejecutar manualmente despues de rutas.sql, ARCHIVAR_PEDIDOS_SUCURSAL.sql,
-- ARREGLAR_RECIBOS_Y_EVIDENCIAS.sql y DESPACHO_SOLO_UNIDADES.sql.
-- Para habilitar transporte externo, ejecutar DESPACHO_EXTERNO_PLANTA.sql
-- despues de este archivo. No volver a ejecutar este archivo despues de
-- habilitarlo: reemplazaria las funciones que permiten recibir pedidos externos.
BEGIN;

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
    RAISE EXCEPTION 'La recepcion final debe registrarla el despachador asignado.';
  END IF;

  IF v_rol = 'despachador'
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

CREATE OR REPLACE FUNCTION public.confirmar_recepcion_pedido(
  p_pedido_id INT,
  p_unidades_recibidas INT,
  p_foto_url TEXT,
  p_firma_url TEXT,
  p_recibido_por TEXT DEFAULT NULL,
  p_observaciones TEXT DEFAULT NULL,
  p_latitude NUMERIC DEFAULT NULL,
  p_longitud NUMERIC DEFAULT NULL,
  p_fotos_extra TEXT[] DEFAULT NULL
)
RETURNS public.pedido_recepciones
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pedido_sucursal  INT;
  v_pedido_unidades  INT;
  v_pedido_estado    TEXT;
  v_perfil_id        INT;
  v_faltantes        BOOLEAN;
  v_id_recepcion     INT;
  v_fotos            TEXT[];
  v_sucursal_nombre  TEXT;
  v_origen_nombre    TEXT;
  v_faltantes_n      INT;
  v_sobran_n         INT;
  v_tipo             TEXT;
BEGIN
  IF public.get_user_rol() IS DISTINCT FROM 'despachador' THEN
    RAISE EXCEPTION 'Solo el despachador puede registrar la entrega final.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.sucursal_id, p.unidades, p.estado
    INTO v_pedido_sucursal, v_pedido_unidades, v_pedido_estado
    FROM public.pedidos p
   WHERE p.id = p_pedido_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pedido no existe.';
  END IF;

  v_pedido_unidades := COALESCE(v_pedido_unidades, 0);

  SELECT pu.id
    INTO v_perfil_id
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid();

  IF v_perfil_id IS NULL THEN
    RAISE EXCEPTION 'No se encontro el perfil del despachador.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
       SELECT 1
         FROM public.despacho_pollo d
        WHERE d.pedido_id = p_pedido_id
          AND d.despachado_por = v_perfil_id
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.rutas ru
         JOIN public.ruta_sucursales rs ON rs.ruta_id = ru.id
        WHERE ru.repartidor_id = v_perfil_id
          AND ru.activo IS TRUE
          AND rs.sucursal_id = v_pedido_sucursal
     ) THEN
    RAISE EXCEPTION 'El pedido no pertenece a una ruta asignada a este despachador.'
      USING ERRCODE = '42501';
  END IF;

  IF v_pedido_estado IS DISTINCT FROM 'RECOGIDO' THEN
    RAISE EXCEPTION 'El pedido debe estar en camino para registrar la entrega (estado actual: %).',
      v_pedido_estado;
  END IF;

  IF p_unidades_recibidas IS NULL OR p_unidades_recibidas < 0 THEN
    RAISE EXCEPTION 'Las unidades recibidas no pueden ser negativas.';
  END IF;
  IF p_unidades_recibidas > v_pedido_unidades THEN
    RAISE EXCEPTION 'No puedes recibir mas de % unidades, pero se pidieron %.',
      v_pedido_unidades, v_pedido_unidades;
  END IF;
  IF p_foto_url IS NULL OR btrim(p_foto_url) = '' THEN
    RAISE EXCEPTION 'Adjunta la foto de la entrega.';
  END IF;
  IF p_firma_url IS NULL OR btrim(p_firma_url) = '' THEN
    RAISE EXCEPTION 'Falta la firma de quien recibio el pedido.';
  END IF;
  IF p_recibido_por IS NULL OR btrim(p_recibido_por) = '' THEN
    RAISE EXCEPTION 'Escribe el nombre de quien recibio el pedido.';
  END IF;

  PERFORM public.verificar_archivo('evidencias', p_foto_url, 'la foto de la entrega');
  PERFORM public.verificar_archivo('evidencias', p_firma_url, 'la firma de quien recibio');

  v_fotos := public.validar_fotos_extra(p_fotos_extra, 'pedido-' || p_pedido_id || '/');
  v_faltantes := p_unidades_recibidas < v_pedido_unidades;

  UPDATE public.despacho_pollo
     SET estado_recepcion = 'RECIBIDO'
   WHERE pedido_id = p_pedido_id;

  INSERT INTO public.pedido_recepciones (
    pedido_id, unidades_recibidas, faltantes, observaciones,
    recibido_por, recibido_por_nombre, foto_url, firma_url,
    latitude, longitud, fotos_extra
  )
  VALUES (
    p_pedido_id,
    p_unidades_recibidas,
    v_faltantes,
    p_observaciones,
    auth.uid(),
    btrim(p_recibido_por),
    p_foto_url,
    p_firma_url,
    p_latitude,
    p_longitud,
    v_fotos
  )
  RETURNING id INTO v_id_recepcion;

  UPDATE public.pedidos SET estado = 'ENTREGADO' WHERE id = p_pedido_id;

  v_faltantes_n := GREATEST(v_pedido_unidades - p_unidades_recibidas, 0);
  v_sobran_n := GREATEST(p_unidades_recibidas - v_pedido_unidades, 0);
  v_tipo := CASE WHEN v_faltantes_n > 0 THEN 'RECEPCION_FALTANTES' ELSE 'RECEPCION_PEDIDO' END;

  SELECT s.nombre
    INTO v_sucursal_nombre
    FROM public.sucursales s
   WHERE s.id = v_pedido_sucursal;

  SELECT pu.nombre_completo
    INTO v_origen_nombre
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid();

  INSERT INTO public.notificaciones (
    tipo, tipo_notificacion, titulo, mensaje, pedido_id, sucursal_id, sucursal_nombre,
    unidades_pedidas, unidades_recibidas, faltantes,
    recibido_por, observaciones_recepcion,
    foto_url, firma_url, fotos_extra,
    origen_usuario_id, origen_nombre, destinatario_usuario_id
  )
  SELECT
    v_tipo,
    v_tipo,
    CASE
      WHEN v_faltantes_n > 0 THEN 'Faltantes en el pedido #' || p_pedido_id
      ELSE 'Pedido #' || p_pedido_id || ' recibido'
    END,
    CASE
      WHEN v_faltantes_n > 0
        THEN 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
             || ' recibió ' || p_unidades_recibidas || ' de ' || v_pedido_unidades
             || ' unidades: faltan ' || v_faltantes_n || '.'
      WHEN v_sobran_n > 0
        THEN 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
             || ' recibió ' || p_unidades_recibidas || ' unidades de las '
             || v_pedido_unidades || ' pedidas: sobran ' || v_sobran_n || '.'
      ELSE 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
           || ' recibió correctamente las ' || p_unidades_recibidas
           || ' unidades del pedido.'
    END,
    p_pedido_id,
    v_pedido_sucursal,
    v_sucursal_nombre,
    v_pedido_unidades,
    p_unidades_recibidas,
    v_faltantes_n,
    NULLIF(btrim(COALESCE(p_recibido_por, '')), ''),
    NULLIF(btrim(COALESCE(p_observaciones, '')), ''),
    p_foto_url,
    p_firma_url,
    v_fotos,
    auth.uid(),
    v_origen_nombre,
    destinatario.usuario_id
  FROM (
    SELECT pu.usuario_id
      FROM public.perfiles_usuario pu
      JOIN public.roles r ON r.id = pu.rol_id
     WHERE r.nombre IN ('administrador', 'superadmin', 'superadministrador')
       AND pu.activo IS NOT FALSE
       AND pu.usuario_id IS NOT NULL
    UNION
    SELECT pu.usuario_id
      FROM public.sucursal_duenos sd
      JOIN public.perfiles_usuario pu ON pu.dueno_id = sd.dueno_id
      JOIN public.roles r ON r.id = pu.rol_id
     WHERE sd.sucursal_id = v_pedido_sucursal
       AND r.nombre = 'dueno'
       AND pu.activo IS NOT FALSE
       AND pu.usuario_id IS NOT NULL
  ) AS destinatario;

  RETURN (SELECT r FROM public.pedido_recepciones r WHERE r.id = v_id_recepcion);
END;
$$;

REVOKE ALL ON FUNCTION public.confirmar_recepcion_pedido(
  INT, INT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT[]
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirmar_recepcion_pedido(
  INT, INT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT[]
) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
