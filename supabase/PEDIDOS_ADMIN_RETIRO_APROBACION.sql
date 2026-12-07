-- ------------------------------------------------------------
-- Acciones administrativas de pedidos:
-- rechazo pendiente y retiro de aprobacion antes de preparacion.
-- Probar primero en Supabase local; no ejecutar en produccion sin
-- autorizacion explicita.
-- ------------------------------------------------------------

BEGIN;

ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS motivo_rechazo TEXT;

ALTER TABLE public.pedido_estado_historial
  ADD COLUMN IF NOT EXISTS motivo TEXT;

DO $$
DECLARE
  v_table RECORD;
  v_attnum SMALLINT;
  v_conname TEXT;
BEGIN
  FOR v_table IN
    SELECT * FROM (VALUES
      ('public.pedidos', 'pedidos_estado_check'),
      ('public.pedido_estado_historial', 'pedido_estado_historial_estado_check')
    ) AS t(table_name, constraint_name)
  LOOP
    SELECT attnum INTO v_attnum
      FROM pg_attribute
     WHERE attrelid = v_table.table_name::regclass
       AND attname = 'estado'
       AND NOT attisdropped;

    FOR v_conname IN
      SELECT conname
        FROM pg_constraint
       WHERE conrelid = v_table.table_name::regclass
         AND contype = 'c'
         AND conkey = ARRAY[v_attnum]
    LOOP
      EXECUTE format(
        'ALTER TABLE %s DROP CONSTRAINT %I',
        v_table.table_name,
        v_conname
      );
    END LOOP;

    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I CHECK (estado IN (%s))',
      v_table.table_name,
      v_table.constraint_name,
      quote_literal('PENDIENTE') || ', ' ||
        quote_literal('APROBADO') || ', ' ||
        quote_literal('EN_PREPARACION') || ', ' ||
        quote_literal('LISTO') || ', ' ||
        quote_literal('RECOGIDO') || ', ' ||
        quote_literal('ENTREGADO') || ', ' ||
        quote_literal('CANCELADO') || ', ' ||
        quote_literal('RECHAZADO')
    );
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.registrar_cambio_estado_pedido()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_nombre TEXT;
  v_motivo TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.estado IS NOT DISTINCT FROM OLD.estado THEN
    RETURN NEW;
  END IF;

  SELECT nombre_completo
    INTO v_nombre
    FROM public.perfiles_usuario
   WHERE usuario_id = auth.uid()
   LIMIT 1;

  v_motivo := NULLIF(BTRIM(COALESCE(current_setting('app.pedido_estado_motivo', true), '')), '');

  INSERT INTO public.pedido_estado_historial (
    pedido_id, estado, cambiado_por, cambiado_por_nombre, motivo
  )
  VALUES (NEW.id, NEW.estado, auth.uid(), v_nombre, v_motivo);

  RETURN NEW;
END;
$$;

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
       SELECT 1
         FROM public.pedido_recepciones r
        WHERE r.pedido_id = OLD.id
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

CREATE OR REPLACE FUNCTION public.rechazar_pedido(
  p_pedido_id INT,
  p_motivo TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_estado TEXT;
  v_motivo TEXT;
BEGIN
  IF public.get_user_rol_exacto() IS DISTINCT FROM 'administrador' THEN
    RAISE EXCEPTION 'Solo el administrador puede rechazar pedidos';
  END IF;

  v_motivo := NULLIF(BTRIM(COALESCE(p_motivo, '')), '');
  IF v_motivo IS NULL OR length(v_motivo) < 5 THEN
    RAISE EXCEPTION 'Escribe el motivo del rechazo (minimo 5 caracteres)';
  END IF;
  IF length(v_motivo) > 500 THEN
    RAISE EXCEPTION 'El motivo no puede superar 500 caracteres';
  END IF;

  SELECT estado
    INTO v_estado
    FROM public.pedidos
   WHERE id = p_pedido_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontro el pedido';
  END IF;
  IF v_estado <> 'PENDIENTE' THEN
    RAISE EXCEPTION 'Solo se pueden rechazar pedidos que siguen pendientes';
  END IF;

  PERFORM set_config('app.rechazo_autorizado', '1', true);
  PERFORM set_config('app.pedido_estado_motivo', v_motivo, true);

  UPDATE public.pedidos
     SET estado = 'RECHAZADO',
         motivo_rechazo = v_motivo,
         actualizado_en = now()
   WHERE id = p_pedido_id;

  UPDATE public.notificaciones
     SET mensaje = regexp_replace(
       mensaje,
       '^La sucursal .* rechazó el pedido de ',
       'El administrador rechazó el pedido de '
     )
   WHERE pedido_id = p_pedido_id
     AND tipo = 'PEDIDO_RECHAZADO'
     AND mensaje LIKE 'La sucursal % rechazó el pedido de %';

  RETURN jsonb_build_object(
    'pedido_id', p_pedido_id,
    'estado', 'RECHAZADO',
    'motivo', v_motivo
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rechazar_pedido(INT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rechazar_pedido(INT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.retirar_aprobacion_pedido(
  p_pedido_id INT,
  p_motivo TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_estado TEXT;
  v_sucursal_id INT;
  v_sucursal_nombre TEXT;
  v_motivo TEXT;
BEGIN
  IF public.get_user_rol_exacto() IS DISTINCT FROM 'administrador' THEN
    RAISE EXCEPTION 'Solo el administrador puede retirar una aprobacion';
  END IF;

  v_motivo := NULLIF(BTRIM(COALESCE(p_motivo, '')), '');
  IF v_motivo IS NULL OR length(v_motivo) < 5 THEN
    RAISE EXCEPTION 'Escribe el motivo del retiro (minimo 5 caracteres)';
  END IF;
  IF length(v_motivo) > 500 THEN
    RAISE EXCEPTION 'El motivo no puede superar 500 caracteres';
  END IF;

  SELECT estado, sucursal_id
    INTO v_estado, v_sucursal_id
    FROM public.pedidos
   WHERE id = p_pedido_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontro el pedido';
  END IF;
  IF v_estado <> 'APROBADO' THEN
    RAISE EXCEPTION 'Solo se puede retirar la aprobacion antes de que planta inicie la preparacion';
  END IF;

  SELECT nombre
    INTO v_sucursal_nombre
    FROM public.sucursales
   WHERE id = v_sucursal_id;

  PERFORM set_config('app.aprobacion_retirada_autorizada', '1', true);
  PERFORM set_config('app.pedido_estado_motivo', v_motivo, true);

  UPDATE public.pedidos
     SET estado = 'PENDIENTE',
         actualizado_en = now()
   WHERE id = p_pedido_id;

  UPDATE public.notificaciones
     SET leido = TRUE
   WHERE pedido_id = p_pedido_id
     AND tipo = 'PEDIDO_APROBADO'
     AND leido IS DISTINCT FROM TRUE;

  PERFORM public.avisar_notificaciones_sucursal(
    v_sucursal_id,
    'PEDIDO_PENDIENTE',
    'Aprobacion retirada del pedido #' || p_pedido_id,
    'El administrador retiro la aprobacion. El pedido vuelve a pendiente. Motivo: '
      || v_motivo || '.',
    p_pedido_id,
    v_sucursal_nombre
  );

  PERFORM public.avisar_notificaciones_duenos(
    v_sucursal_id,
    'PEDIDO_PENDIENTE',
    'Aprobacion retirada del pedido #' || p_pedido_id,
    'El administrador retiro la aprobacion del pedido de ' || COALESCE(v_sucursal_nombre, 'la sucursal')
      || '. El pedido vuelve a pendiente. Motivo: ' || v_motivo || '.',
    p_pedido_id,
    v_sucursal_nombre
  );

  PERFORM public.avisar_notificaciones_por_rol(
    ARRAY['operador_planta'],
    'PEDIDO_PENDIENTE',
    'No preparar el pedido #' || p_pedido_id,
    'El administrador retiro la aprobacion. El pedido vuelve a pendiente y no debe prepararse hasta una nueva aprobacion. Motivo: '
      || v_motivo || '.',
    p_pedido_id,
    v_sucursal_id,
    v_sucursal_nombre
  );

  RETURN jsonb_build_object(
    'pedido_id', p_pedido_id,
    'estado', 'PENDIENTE',
    'motivo', v_motivo
  );
END;
$$;

REVOKE ALL ON FUNCTION public.retirar_aprobacion_pedido(INT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.retirar_aprobacion_pedido(INT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
