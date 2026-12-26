-- Flujo de retiro externo iniciado por Planta.
-- Ejecutar despues de RECEPCION_PEDIDO_POR_DESPACHADOR.sql y
-- DESPACHO_KILOS_EQUIVALENTES_PROMEDIO.sql.
BEGIN;

CREATE TABLE IF NOT EXISTS public.despachos_externos_pedidos (
  id BIGSERIAL PRIMARY KEY,
  pedido_id INT NOT NULL UNIQUE REFERENCES public.pedidos(id) ON DELETE RESTRICT,
  sucursal_id INT NOT NULL REFERENCES public.sucursales(id) ON DELETE RESTRICT,
  despacho_id INT NOT NULL UNIQUE REFERENCES public.despacho_pollo(id) ON DELETE RESTRICT,
  transportista_nombre TEXT NOT NULL CHECK (btrim(transportista_nombre) <> ''),
  transportista_documento TEXT NOT NULL CHECK (btrim(transportista_documento) <> ''),
  transportista_placa TEXT NOT NULL CHECK (btrim(transportista_placa) <> ''),
  registrado_por INT NOT NULL REFERENCES public.perfiles_usuario(id) ON DELETE RESTRICT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.despachos_externos_pedidos
  DROP CONSTRAINT IF EXISTS despachos_externos_pedidos_pedido_id_fkey,
  DROP CONSTRAINT IF EXISTS despachos_externos_pedidos_despacho_id_fkey;

ALTER TABLE public.despachos_externos_pedidos
  ADD CONSTRAINT despachos_externos_pedidos_pedido_id_fkey
    FOREIGN KEY (pedido_id) REFERENCES public.pedidos(id) ON DELETE RESTRICT,
  ADD CONSTRAINT despachos_externos_pedidos_despacho_id_fkey
    FOREIGN KEY (despacho_id) REFERENCES public.despacho_pollo(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_despachos_externos_sucursal
  ON public.despachos_externos_pedidos (sucursal_id, creado_en DESC);

ALTER TABLE public.despachos_externos_pedidos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS despachos_externos_pedidos_read
  ON public.despachos_externos_pedidos;
CREATE POLICY despachos_externos_pedidos_read
  ON public.despachos_externos_pedidos
  FOR SELECT TO authenticated
  USING (
    public.get_user_rol() IN (
      'operador_planta', 'administrador', 'superadmin', 'superadministrador'
    )
    OR sucursal_id = public.get_user_sucursal()
    OR (
      public.get_user_rol() = 'dueno'
      AND EXISTS (
        SELECT 1
          FROM public.sucursal_duenos sd
          JOIN public.perfiles_usuario pu ON pu.dueno_id = sd.dueno_id
         WHERE sd.sucursal_id = despachos_externos_pedidos.sucursal_id
           AND pu.usuario_id = auth.uid()
           AND pu.activo IS NOT FALSE
      )
    )
  );

REVOKE ALL ON TABLE public.despachos_externos_pedidos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.despachos_externos_pedidos TO authenticated;

CREATE OR REPLACE FUNCTION public.guardar_pedido()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_rol TEXT := public.get_user_rol();
  v_cargado BOOLEAN;
  v_retiro_externo BOOLEAN;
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
       AND NOT (
         (OLD.estado = 'PENDIENTE' AND NEW.estado = 'APROBADO')
         OR (
           OLD.estado = 'APROBADO'
           AND NEW.estado = 'PENDIENTE'
           AND COALESCE(current_setting('app.aprobacion_retirada_autorizada', true), '') = '1'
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

  SELECT EXISTS (
    SELECT 1
      FROM public.despachos_externos_pedidos de
     WHERE de.pedido_id = OLD.id
       AND de.sucursal_id = OLD.sucursal_id
  ) INTO v_retiro_externo;

  IF NEW.sucursal_id IS DISTINCT FROM OLD.sucursal_id
     OR NEW.unidades IS DISTINCT FROM OLD.unidades
     OR NEW.fecha IS DISTINCT FROM OLD.fecha
     OR NEW.creado_por IS DISTINCT FROM OLD.creado_por
     OR (
       NEW.kilos_despachados IS DISTINCT FROM OLD.kilos_despachados
       AND NOT (
         (
           v_rol = 'despachador'
           AND OLD.estado = 'LISTO'
           AND NEW.estado = 'RECOGIDO'
           AND v_cargado
         )
         OR (
           v_rol = 'operador_planta'
           AND OLD.estado = 'LISTO'
           AND NEW.estado = 'RECOGIDO'
           AND v_cargado
           AND v_retiro_externo
           AND COALESCE(current_setting('app.despacho_externo_autorizado', true), '') = '1'
         )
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
     AND OLD.sucursal_id = public.get_user_sucursal()
     AND v_retiro_externo
     AND EXISTS (
       SELECT 1 FROM public.pedido_recepciones r WHERE r.pedido_id = OLD.id
     ) THEN
    RETURN NEW;
  END IF;

  IF v_rol = 'sucursal'
     AND NEW.estado = 'ENTREGADO'
     AND OLD.estado = 'RECOGIDO'
     AND EXISTS (
       SELECT 1 FROM public.pedido_recepciones r WHERE r.pedido_id = OLD.id
     ) THEN
    RAISE EXCEPTION 'La sucursal solo puede confirmar la recepcion de pedidos asignados a transporte externo.';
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
       OR (
         OLD.estado = 'LISTO'
         AND NEW.estado = 'RECOGIDO'
         AND v_cargado
         AND v_retiro_externo
         AND COALESCE(current_setting('app.despacho_externo_autorizado', true), '') = '1'
       )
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

DROP FUNCTION IF EXISTS public.registrar_despacho_externo(
  INT[], INT, TEXT, TEXT, TEXT, TEXT[], TEXT[], INT
);
DROP FUNCTION IF EXISTS public.registrar_despacho_externo(
  INT[], INT, TEXT, TEXT, TEXT, TEXT[], JSONB, TEXT[], INT
);

CREATE FUNCTION public.registrar_despacho_externo(
  p_pedido_ids INT[],
  p_sucursal_id INT,
  p_transportista_nombre TEXT,
  p_transportista_documento TEXT,
  p_transportista_placa TEXT,
  p_foto_urls TEXT[],
  p_fotos_extra_urls JSONB,
  p_firma_urls TEXT[],
  p_tiempo_estimado_minutos INT DEFAULT 15
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_perfil_id INT;
  v_perfil_nombre TEXT;
  v_sucursal_nombre TEXT;
  v_cantidad INT;
  v_cantidad_distinta INT;
  v_validos INT;
  v_total_unidades BIGINT;
  v_unidades_reservadas BIGINT;
  v_stock_unidades BIGINT;
  v_stock_kilos NUMERIC;
  v_kilos_equivalentes NUMERIC(10, 2);
  v_kilos_lote NUMERIC(10, 2) := 0;
  v_fotos_extra TEXT[];
  v_pedido RECORD;
  v_indice INT;
  v_despacho_id INT;
BEGIN
  IF auth.uid() IS NULL
     OR public.get_user_rol() IS DISTINCT FROM 'operador_planta' THEN
    RAISE EXCEPTION 'Solo Planta puede registrar un retiro externo.'
      USING ERRCODE = '42501';
  END IF;

  IF p_pedido_ids IS NULL OR cardinality(p_pedido_ids) = 0 THEN
    RAISE EXCEPTION 'Selecciona al menos un pedido listo.';
  END IF;
  IF p_sucursal_id IS NULL THEN
    RAISE EXCEPTION 'Selecciona la sucursal de destino.';
  END IF;
  IF p_transportista_nombre IS NULL OR btrim(p_transportista_nombre) = ''
     OR length(btrim(p_transportista_nombre)) > 150 THEN
    RAISE EXCEPTION 'Escribe el nombre completo del transportista externo.';
  END IF;
  IF p_transportista_documento IS NULL OR btrim(p_transportista_documento) = ''
     OR length(btrim(p_transportista_documento)) > 50 THEN
    RAISE EXCEPTION 'Escribe el carnet del transportista externo.';
  END IF;
  IF upper(btrim(p_transportista_documento))
     !~ '^[0-9]{1,9}-(LP|CB|SC|OR|PT|TJ|CH|BE|PD)$' THEN
    RAISE EXCEPTION 'El carnet debe incluir hasta 9 digitos y la extension de uno de los 9 departamentos.';
  END IF;
  IF p_transportista_placa IS NULL OR btrim(p_transportista_placa) = ''
     OR length(btrim(p_transportista_placa)) > 30 THEN
    RAISE EXCEPTION 'Escribe la placa del vehiculo.';
  END IF;
  IF upper(btrim(p_transportista_placa)) !~ '^[0-9]{3,4}[A-Z]{3}$' THEN
    RAISE EXCEPTION 'La placa debe tener 3 o 4 numeros seguidos de 3 letras.';
  END IF;
  IF cardinality(p_foto_urls) IS DISTINCT FROM cardinality(p_pedido_ids)
     OR cardinality(p_firma_urls) IS DISTINCT FROM cardinality(p_pedido_ids) THEN
    RAISE EXCEPTION 'Falta la evidencia de carga para uno o mas pedidos.';
  END IF;
  IF p_fotos_extra_urls IS NULL
     OR jsonb_typeof(p_fotos_extra_urls) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Falta la lista de fotos adicionales de la carga.';
  END IF;
  IF jsonb_array_length(p_fotos_extra_urls) <> cardinality(p_pedido_ids) THEN
    RAISE EXCEPTION 'La cantidad de evidencias no coincide con los pedidos seleccionados.';
  END IF;
  IF p_tiempo_estimado_minutos IS NULL
     OR p_tiempo_estimado_minutos < 1
     OR p_tiempo_estimado_minutos > 1440 THEN
    RAISE EXCEPTION 'El tiempo estimado debe estar entre 1 minuto y 24 horas.';
  END IF;

  SELECT cardinality(p_pedido_ids), count(DISTINCT pedido_id)
    INTO v_cantidad, v_cantidad_distinta
    FROM unnest(p_pedido_ids) AS ids(pedido_id);
  IF v_cantidad_distinta <> v_cantidad THEN
    RAISE EXCEPTION 'La lista contiene pedidos repetidos.';
  END IF;

  PERFORM pg_advisory_xact_lock(730241906);

  PERFORM 1
    FROM public.pedidos p
    JOIN unnest(p_pedido_ids) AS ids(pedido_id) ON ids.pedido_id = p.id
   ORDER BY p.id
   FOR UPDATE OF p;

  SELECT
    count(p.id),
    count(p.id) FILTER (
      WHERE p.estado = 'LISTO'
        AND p.sucursal_id = p_sucursal_id
        AND NOT EXISTS (
          SELECT 1 FROM public.despacho_pollo d WHERE d.pedido_id = p.id
        )
        AND COALESCE(p.unidades, 0) > 0
    ),
    COALESCE(sum(p.unidades), 0)
    INTO v_cantidad, v_validos, v_total_unidades
    FROM unnest(p_pedido_ids) AS ids(pedido_id)
    LEFT JOIN public.pedidos p ON p.id = ids.pedido_id;

  IF v_cantidad <> cardinality(p_pedido_ids) THEN
    RAISE EXCEPTION 'Uno o mas pedidos ya no existen.';
  END IF;
  IF v_validos <> cardinality(p_pedido_ids) THEN
    RAISE EXCEPTION 'Todos los pedidos deben estar LISTO, pertenecer a la sucursal elegida y no tener un despacho previo.';
  END IF;

  SELECT pu.id, pu.nombre_completo
    INTO v_perfil_id, v_perfil_nombre
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid()
     AND pu.activo IS NOT FALSE;
  IF v_perfil_id IS NULL THEN
    RAISE EXCEPTION 'No se encontro el perfil activo del operador de Planta.'
      USING ERRCODE = '42501';
  END IF;

  SELECT s.nombre
    INTO v_sucursal_nombre
    FROM public.sucursales s
   WHERE s.id = p_sucursal_id;
  IF v_sucursal_nombre IS NULL THEN
    RAISE EXCEPTION 'La sucursal seleccionada no existe.';
  END IF;

  SELECT COALESCE(c.unidades_saldo, 0), COALESCE(c.kilos_saldo, 0)
    INTO v_stock_unidades, v_stock_kilos
    FROM public.control_inventario_diario c
   ORDER BY c.fecha DESC
   LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No hay un saldo de inventario de Planta para calcular los kilos equivalentes.';
  END IF;
  IF v_stock_unidades <= 0 OR v_stock_kilos <= 0 THEN
    RAISE EXCEPTION 'El saldo actual de Planta no permite calcular un promedio valido de kilos por unidad.';
  END IF;
  SELECT COALESCE(sum(p.unidades), 0)
    INTO v_unidades_reservadas
    FROM public.pedidos p
   WHERE p.estado IN ('EN_PREPARACION', 'LISTO');
  IF v_unidades_reservadas > v_stock_unidades THEN
    RAISE EXCEPTION 'Las reservas de pedidos superan el saldo de unidades de Planta; revisa el inventario antes de despachar.';
  END IF;
  IF v_total_unidades > v_stock_unidades THEN
    RAISE EXCEPTION 'No hay suficientes unidades en el saldo de Planta para este retiro externo.';
  END IF;

  PERFORM set_config('app.despacho_externo_autorizado', '1', true);

  FOR v_pedido IN
    SELECT p.id, p.unidades
      FROM unnest(p_pedido_ids) WITH ORDINALITY AS ids(pedido_id, posicion)
      JOIN public.pedidos p ON p.id = ids.pedido_id
     ORDER BY ids.posicion
  LOOP
    v_indice := array_position(p_pedido_ids, v_pedido.id);

    IF p_foto_urls[v_indice] IS NULL OR btrim(p_foto_urls[v_indice]) = ''
       OR p_firma_urls[v_indice] IS NULL OR btrim(p_firma_urls[v_indice]) = '' THEN
      RAISE EXCEPTION 'Adjunta foto de la carga y firma del transportista para cada pedido.';
    END IF;
    PERFORM public.verificar_archivo('evidencias', p_foto_urls[v_indice], 'la foto de la carga');
    PERFORM public.verificar_archivo('evidencias', p_firma_urls[v_indice], 'la firma del transportista');
    IF jsonb_typeof(p_fotos_extra_urls -> (v_indice - 1)) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'La lista de fotos adicionales del pedido #% no es valida.', v_pedido.id;
    END IF;
    v_fotos_extra := ARRAY(
      SELECT jsonb_array_elements_text(p_fotos_extra_urls -> (v_indice - 1))
    );
    IF cardinality(v_fotos_extra) > 4 THEN
      RAISE EXCEPTION 'Se permiten hasta 5 fotos de carga por pedido, incluida la foto principal.';
    END IF;
    v_fotos_extra := public.validar_fotos_extra(
      v_fotos_extra,
      'pedido-' || v_pedido.id || '/'
    );

    v_kilos_equivalentes := ROUND(
      v_stock_kilos * v_pedido.unidades::NUMERIC / v_stock_unidades,
      2
    );
    IF v_kilos_equivalentes <= 0 THEN
      RAISE EXCEPTION 'El pedido #% no produjo un equivalente de kilos valido.', v_pedido.id;
    END IF;
    v_kilos_lote := v_kilos_lote + v_kilos_equivalentes;
    IF v_kilos_lote > v_stock_kilos THEN
      RAISE EXCEPTION 'El equivalente en kilos del retiro supera el saldo actual de Planta.';
    END IF;

    INSERT INTO public.despacho_pollo (
      fecha, kilos, unidades, sucursal_id, estado_recepcion,
      precio_por_kilo, transportista, foto_url, firma_url,
      entregado_por_nombre, observaciones,
      despachado_por, pedido_id, fotos_extra
    )
    VALUES (
      CURRENT_DATE, v_kilos_equivalentes, v_pedido.unidades, p_sucursal_id, 'PENDIENTE',
      NULL, btrim(p_transportista_nombre), p_foto_urls[v_indice], p_firma_urls[v_indice],
      v_perfil_nombre, 'Retiro registrado por Planta como transporte externo.',
      v_perfil_id, v_pedido.id, v_fotos_extra
    )
    RETURNING id INTO v_despacho_id;

    INSERT INTO public.despachos_externos_pedidos (
      pedido_id, sucursal_id, despacho_id,
      transportista_nombre, transportista_documento, transportista_placa,
      registrado_por
    )
    VALUES (
      v_pedido.id, p_sucursal_id, v_despacho_id,
      btrim(p_transportista_nombre), upper(btrim(p_transportista_documento)),
      upper(btrim(p_transportista_placa)), v_perfil_id
    );

    UPDATE public.pedidos
       SET kilos_despachados = v_kilos_equivalentes,
           llegada_estimada_en = now() + make_interval(mins => p_tiempo_estimado_minutos),
           estado = 'RECOGIDO'
     WHERE id = v_pedido.id;

    INSERT INTO public.notificaciones (
      tipo, tipo_notificacion, titulo, mensaje, pedido_id, sucursal_id, sucursal_nombre,
      origen_usuario_id, origen_nombre, destinatario_usuario_id
    )
    SELECT DISTINCT
      'PEDIDO_TRANSPORTE_EXTERNO',
      'PEDIDO',
      'Pedido #' || v_pedido.id || ' asignado a transporte externo',
      'Planta registro que ' || btrim(p_transportista_nombre)
        || ' (placa ' || upper(btrim(p_transportista_placa))
        || ') retiro el pedido para ' || v_sucursal_nombre
        || '. No lo recojas con el despacho de la empresa.',
      v_pedido.id, p_sucursal_id, v_sucursal_nombre,
      auth.uid(), v_perfil_nombre, pu.usuario_id
      FROM public.rutas ru
      JOIN public.ruta_sucursales rs ON rs.ruta_id = ru.id
      JOIN public.perfiles_usuario pu ON pu.id = ru.repartidor_id
      JOIN public.roles r ON r.id = pu.rol_id
     WHERE rs.sucursal_id = p_sucursal_id
       AND ru.activo IS TRUE
       AND r.nombre = 'despachador'
       AND pu.activo IS NOT FALSE
       AND pu.usuario_id IS NOT NULL;
  END LOOP;

  RETURN cardinality(p_pedido_ids);
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_despacho_externo(
  INT[], INT, TEXT, TEXT, TEXT, TEXT[], JSONB, TEXT[], INT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_despacho_externo(
  INT[], INT, TEXT, TEXT, TEXT, TEXT[], JSONB, TEXT[], INT
) TO authenticated;

CREATE OR REPLACE FUNCTION public.listar_ids_despachos_externos()
RETURNS TABLE (pedido_id INT)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_perfil_id INT;
BEGIN
  IF auth.uid() IS NULL
     OR public.get_user_rol() NOT IN ('despachador', 'operador_planta') THEN
    RAISE EXCEPTION 'Solo despachador o planta pueden consultar pedidos externos.'
      USING ERRCODE = '42501';
  END IF;

  IF public.get_user_rol() = 'operador_planta' THEN
    RETURN QUERY
    SELECT DISTINCT de.pedido_id
      FROM public.despachos_externos_pedidos de;
    RETURN;
  END IF;

  SELECT pu.id
    INTO v_perfil_id
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid()
     AND pu.activo IS NOT FALSE;
  IF v_perfil_id IS NULL THEN
    RAISE EXCEPTION 'No se encontro el perfil activo del despachador.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT de.pedido_id
    FROM public.despachos_externos_pedidos de
   WHERE EXISTS (
     SELECT 1
       FROM public.rutas ru
       JOIN public.ruta_sucursales rs ON rs.ruta_id = ru.id
      WHERE ru.repartidor_id = v_perfil_id
        AND rs.sucursal_id = de.sucursal_id
        AND ru.activo IS TRUE
   );
END;
$$;

REVOKE ALL ON FUNCTION public.listar_ids_despachos_externos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_ids_despachos_externos() TO authenticated;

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
  v_rol TEXT := public.get_user_rol();
  v_pedido_sucursal INT;
  v_pedido_unidades INT;
  v_pedido_estado TEXT;
  v_perfil_id INT;
  v_faltantes BOOLEAN;
  v_id_recepcion INT;
  v_fotos TEXT[];
  v_sucursal_nombre TEXT;
  v_origen_nombre TEXT;
  v_faltantes_n INT;
  v_sobran_n INT;
  v_tipo TEXT;
  v_es_externo BOOLEAN;
BEGIN
  IF v_rol IS NULL OR v_rol NOT IN ('despachador', 'sucursal') THEN
    RAISE EXCEPTION 'Solo el despachador o la sucursal receptora de un pedido externo pueden registrar la entrega.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.sucursal_id, p.unidades, p.estado,
         EXISTS (
           SELECT 1
             FROM public.despachos_externos_pedidos de
            WHERE de.pedido_id = p.id
         )
    INTO v_pedido_sucursal, v_pedido_unidades, v_pedido_estado, v_es_externo
    FROM public.pedidos p
   WHERE p.id = p_pedido_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pedido no existe.';
  END IF;

  v_pedido_unidades := COALESCE(v_pedido_unidades, 0);

  IF v_rol = 'sucursal' THEN
    IF NOT v_es_externo OR public.get_user_sucursal() IS DISTINCT FROM v_pedido_sucursal THEN
      RAISE EXCEPTION 'La sucursal solo puede recibir pedidos externos asignados a su propia sucursal.'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    IF v_es_externo THEN
      RAISE EXCEPTION 'Este pedido fue asignado a transporte externo; la sucursal debe registrar su recepcion.'
        USING ERRCODE = '42501';
    END IF;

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

  SELECT pu.id
    INTO v_perfil_id
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid();
  IF v_perfil_id IS NULL THEN
    RAISE EXCEPTION 'No se encontro el perfil del usuario que registra la recepcion.'
      USING ERRCODE = '42501';
  END IF;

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
