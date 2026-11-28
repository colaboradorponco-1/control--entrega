BEGIN;

ALTER TABLE public.inventario_sucursal_ingresos_manuales
  ADD COLUMN IF NOT EXISTS ajuste_crudos INTEGER;

UPDATE public.inventario_sucursal_ingresos_manuales
   SET ajuste_crudos = unidades
 WHERE ajuste_crudos IS NULL
   AND anulado_en IS NULL;

DROP FUNCTION IF EXISTS public._ingreso_manual_inventario_sucursal(BIGINT, INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION public._ingreso_manual_inventario_sucursal(
  p_inventario_id BIGINT,
  p_valor_guardado INTEGER,
  p_ingresos_automaticos BIGINT
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cantidad INTEGER;
  v_total INTEGER;
BEGIN
  SELECT COUNT(*)::INTEGER,
         COALESCE(SUM(COALESCE(m.ajuste_crudos, m.unidades)), 0)::INTEGER
    INTO v_cantidad, v_total
    FROM public.inventario_sucursal_ingresos_manuales m
   WHERE m.inventario_sucursal_id = p_inventario_id
     AND m.anulado_en IS NULL;

  IF v_cantidad > 0 THEN
    RETURN v_total;
  END IF;

  RETURN GREATEST(
    COALESCE(p_valor_guardado, 0) - COALESCE(p_ingresos_automaticos, 0),
    0
  )::INTEGER;
END;
$$;

CREATE OR REPLACE FUNCTION public.iniciar_planilla_inventario_sucursal(
  p_hora_corte TIME,
  p_observaciones TEXT DEFAULT NULL
)
RETURNS public.inventario_sucursal
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sucursal_id BIGINT;
  v_fecha DATE := (now() AT TIME ZONE 'America/La_Paz')::DATE;
  v_fecha_pendiente DATE;
  v_crudos_iniciales INTEGER := 0;
  v_rostizados_iniciales INTEGER := 0;
  v_ingresos_automaticos INTEGER := 0;
  v_ingreso_manual INTEGER := 0;
  v_inventario public.inventario_sucursal;
BEGIN
  IF public.get_user_rol() IS DISTINCT FROM 'sucursal' THEN
    RAISE EXCEPTION 'Solo el usuario de la sucursal puede iniciar su inventario.'
      USING ERRCODE = '42501';
  END IF;
  IF p_hora_corte IS NULL THEN
    RAISE EXCEPTION 'Indica la hora de corte del inventario.';
  END IF;

  SELECT pu.sucursal_id
    INTO v_sucursal_id
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid();
  IF v_sucursal_id IS NULL THEN
    RAISE EXCEPTION 'Tu usuario no está vinculado a una sucursal.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('inventario-sucursal-' || v_sucursal_id, 0)
  );

  SELECT i.fecha
    INTO v_fecha_pendiente
    FROM public.inventario_sucursal i
   WHERE i.sucursal_id = v_sucursal_id
     AND i.fecha < v_fecha
     AND i.hora_corte IS NOT NULL
     AND i.cerrado_en IS NULL
   ORDER BY i.fecha
   LIMIT 1;
  IF v_fecha_pendiente IS NOT NULL THEN
    RAISE EXCEPTION
      'El inventario del % sigue abierto. Ábrelo desde el historial, ciérralo y luego inicia el de hoy.',
      to_char(v_fecha_pendiente, 'DD/MM/YYYY');
  END IF;

  SELECT COALESCE(i.pollos_crudos, 0), COALESCE(i.pollos_rostizados, 0)
    INTO v_crudos_iniciales, v_rostizados_iniciales
    FROM public.inventario_sucursal i
   WHERE i.sucursal_id = v_sucursal_id
     AND i.fecha < v_fecha
     AND i.hora_corte IS NOT NULL
     AND i.cerrado_en IS NOT NULL
   ORDER BY i.fecha DESC
   LIMIT 1;

  SELECT COALESCE(SUM(m.unidades), 0)::INTEGER
    INTO v_ingresos_automaticos
    FROM public.movimientos_stock_sucursal m
   WHERE m.sucursal_id = v_sucursal_id
     AND m.fecha = v_fecha;

  INSERT INTO public.inventario_sucursal (
    sucursal_id, fecha, pollos_crudos, pollos_rostizados,
    pollos_crudos_iniciales, pollos_rostizados_iniciales,
    pollos_recibidos, pollos_ingreso_manual, pollos_recibidos_en_conteo,
    actualizado_por, actualizado_por_nombre, actualizado_en
  )
  VALUES (
    v_sucursal_id, v_fecha,
    COALESCE(v_crudos_iniciales, 0) + v_ingresos_automaticos,
    COALESCE(v_rostizados_iniciales, 0),
    COALESCE(v_crudos_iniciales, 0), COALESCE(v_rostizados_iniciales, 0),
    v_ingresos_automaticos, 0,
    COALESCE(v_crudos_iniciales, 0) + v_ingresos_automaticos,
    auth.uid(),
    (SELECT pu.nombre_completo
       FROM public.perfiles_usuario pu
      WHERE pu.usuario_id = auth.uid()),
    now()
  )
  ON CONFLICT (sucursal_id, fecha) DO NOTHING;

  SELECT i.*
    INTO v_inventario
    FROM public.inventario_sucursal i
   WHERE i.sucursal_id = v_sucursal_id
     AND i.fecha = v_fecha
   FOR UPDATE;

  IF v_inventario.hora_corte IS NULL THEN
    v_ingreso_manual := public._ingreso_manual_inventario_sucursal(
      v_inventario.id, v_inventario.pollos_ingreso_manual, v_ingresos_automaticos
    );
    UPDATE public.inventario_sucursal
       SET pollos_crudos_iniciales = COALESCE(v_crudos_iniciales, 0),
           pollos_rostizados_iniciales = COALESCE(v_rostizados_iniciales, 0),
           pollos_recibidos = v_ingresos_automaticos + v_ingreso_manual,
           pollos_ingreso_manual = v_ingreso_manual,
           pollos_recibidos_en_conteo =
             COALESCE(v_crudos_iniciales, 0) + v_ingresos_automaticos + v_ingreso_manual,
           pollos_crudos =
             COALESCE(v_crudos_iniciales, 0) + v_ingresos_automaticos + v_ingreso_manual,
           pollos_rostizados = COALESCE(v_rostizados_iniciales, 0)
     WHERE id = v_inventario.id
    RETURNING * INTO v_inventario;
  END IF;

  UPDATE public.inventario_sucursal
     SET hora_corte = COALESCE(hora_corte, p_hora_corte),
         observaciones = COALESCE(observaciones, NULLIF(btrim(p_observaciones), '')),
         actualizado_por = auth.uid(),
         actualizado_por_nombre = (
           SELECT pu.nombre_completo
             FROM public.perfiles_usuario pu
            WHERE pu.usuario_id = auth.uid()
         ),
         actualizado_en = now()
   WHERE id = v_inventario.id
  RETURNING * INTO v_inventario;

  RETURN v_inventario;
END;
$$;

CREATE OR REPLACE FUNCTION public._guardar_conteo_inventario_sucursal(
  p_inventario_id BIGINT,
  p_pollos_crudos INTEGER,
  p_ingreso_manual INTEGER,
  p_observaciones_producto TEXT,
  p_cerrar BOOLEAN,
  p_observaciones TEXT,
  p_cierre_pendiente BOOLEAN
)
RETURNS public.inventario_sucursal
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sucursal_id BIGINT;
  v_nombre TEXT;
  v_hoy DATE := (now() AT TIME ZONE 'America/La_Paz')::DATE;
  v_inventario public.inventario_sucursal;
  v_ingresos_automaticos INTEGER := 0;
  v_manual_anterior INTEGER := 0;
  v_diferencia_manual INTEGER;
  v_disponible INTEGER;
BEGIN
  IF public.get_user_rol() IS DISTINCT FROM 'sucursal' THEN
    RAISE EXCEPTION 'Solo el usuario de la sucursal puede guardar su conteo.'
      USING ERRCODE = '42501';
  END IF;
  IF p_pollos_crudos IS NOT NULL AND p_pollos_crudos < 0 THEN
    RAISE EXCEPTION 'El conteo debe ser un número entero igual o mayor que cero.';
  END IF;
  IF p_ingreso_manual IS NULL OR p_ingreso_manual < 0 THEN
    RAISE EXCEPTION 'El ingreso manual debe ser un número entero igual o mayor que cero.';
  END IF;
  IF COALESCE(p_cerrar, FALSE) AND p_pollos_crudos IS NULL THEN
    RAISE EXCEPTION 'Para cerrar debes ingresar el conteo físico.';
  END IF;
  IF p_cierre_pendiente AND NOT COALESCE(p_cerrar, FALSE) THEN
    RAISE EXCEPTION 'El inventario pendiente solo se puede guardar al cerrarlo.';
  END IF;

  SELECT pu.sucursal_id, pu.nombre_completo
    INTO v_sucursal_id, v_nombre
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid();
  IF v_sucursal_id IS NULL THEN
    RAISE EXCEPTION 'Tu usuario no está vinculado a una sucursal.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('inventario-sucursal-' || v_sucursal_id, 0)
  );

  SELECT i.*
    INTO v_inventario
    FROM public.inventario_sucursal i
   WHERE i.id = p_inventario_id
     AND i.sucursal_id = v_sucursal_id
   FOR UPDATE;
  IF NOT FOUND OR v_inventario.hora_corte IS NULL THEN
    RAISE EXCEPTION 'No se encontró una planilla iniciada para tu sucursal.'
      USING ERRCODE = '42501';
  END IF;
  IF v_inventario.cerrado_en IS NOT NULL THEN
    RAISE EXCEPTION 'Este inventario ya está cerrado.';
  END IF;
  IF p_cierre_pendiente AND v_inventario.fecha >= v_hoy THEN
    RAISE EXCEPTION 'La planilla seleccionada no es un inventario anterior pendiente.';
  END IF;
  IF NOT p_cierre_pendiente AND v_inventario.fecha <> v_hoy THEN
    RAISE EXCEPTION 'Solo puedes guardar el borrador del inventario de hoy.';
  END IF;

  SELECT COALESCE(SUM(m.unidades), 0)::INTEGER
    INTO v_ingresos_automaticos
    FROM public.movimientos_stock_sucursal m
   WHERE m.sucursal_id = v_sucursal_id
     AND m.fecha = v_inventario.fecha;

  v_manual_anterior := public._ingreso_manual_inventario_sucursal(
    v_inventario.id, v_inventario.pollos_ingreso_manual, v_ingresos_automaticos
  );
  v_diferencia_manual := p_ingreso_manual - v_manual_anterior;
  IF v_diferencia_manual <> 0 THEN
    INSERT INTO public.inventario_sucursal_ingresos_manuales (
      inventario_sucursal_id, sucursal_id, fecha, unidades,
      ajuste_crudos, observaciones, creado_por
    )
    VALUES (
      v_inventario.id, v_sucursal_id, v_inventario.fecha,
      ABS(v_diferencia_manual), v_diferencia_manual,
      NULLIF(btrim(p_observaciones_producto), ''), auth.uid()
    );
  END IF;

  v_disponible := COALESCE(v_inventario.pollos_crudos_iniciales, 0)
    + v_ingresos_automaticos + p_ingreso_manual;

  IF COALESCE(p_cerrar, FALSE) THEN
    INSERT INTO public.inventario_sucursal_ajustes (
      inventario_sucursal_id, sucursal_id, fecha,
      ajuste_crudos, ajuste_rostizados, creado_por
    )
    VALUES (
      v_inventario.id, v_sucursal_id, v_inventario.fecha,
      p_pollos_crudos - v_disponible, 0, auth.uid()
    )
    ON CONFLICT (inventario_sucursal_id) DO UPDATE SET
      ajuste_crudos = EXCLUDED.ajuste_crudos,
      creado_por = EXCLUDED.creado_por,
      creado_en = now();
  END IF;

  UPDATE public.inventario_sucursal
     SET pollos_crudos = CASE
           WHEN COALESCE(p_cerrar, FALSE) THEN p_pollos_crudos
           ELSE pollos_crudos
         END,
         pollos_crudos_contados = COALESCE(p_pollos_crudos, pollos_crudos_contados),
         pollos_recibidos = v_ingresos_automaticos + p_ingreso_manual,
         pollos_ingreso_manual = p_ingreso_manual,
         pollos_recibidos_en_conteo = v_disponible,
         conteo_guardado_en = CASE
           WHEN p_pollos_crudos IS NOT NULL THEN now()
           ELSE conteo_guardado_en
         END,
         cerrado_en = CASE WHEN COALESCE(p_cerrar, FALSE) THEN now() ELSE NULL END,
         cerrado_por = CASE WHEN COALESCE(p_cerrar, FALSE) THEN auth.uid() ELSE NULL END,
         actualizado_por = auth.uid(),
         actualizado_por_nombre = v_nombre,
         actualizado_en = now(),
         observaciones = NULLIF(btrim(p_observaciones), ''),
         observaciones_producto = NULLIF(btrim(p_observaciones_producto), '')
   WHERE id = v_inventario.id
  RETURNING * INTO v_inventario;

  RETURN v_inventario;
END;
$$;

CREATE OR REPLACE FUNCTION public.guardar_conteo_inventario_crudo_sucursal(
  p_pollos_crudos INTEGER,
  p_ingreso_manual INTEGER,
  p_observaciones_producto TEXT,
  p_cerrar BOOLEAN,
  p_observaciones TEXT
)
RETURNS public.inventario_sucursal
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sucursal_id BIGINT;
  v_inventario_id BIGINT;
BEGIN
  SELECT pu.sucursal_id
    INTO v_sucursal_id
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid();

  SELECT i.id
    INTO v_inventario_id
    FROM public.inventario_sucursal i
   WHERE i.sucursal_id = v_sucursal_id
     AND i.fecha = (now() AT TIME ZONE 'America/La_Paz')::DATE;
  IF v_inventario_id IS NULL THEN
    RAISE EXCEPTION 'Inicia primero el inventario de hoy.';
  END IF;

  RETURN public._guardar_conteo_inventario_sucursal(
    v_inventario_id, p_pollos_crudos, p_ingreso_manual,
    p_observaciones_producto, p_cerrar, p_observaciones, FALSE
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cerrar_planilla_inventario_sucursal_pendiente(
  p_inventario_id BIGINT,
  p_pollos_crudos INTEGER,
  p_ingreso_manual INTEGER,
  p_observaciones_producto TEXT,
  p_observaciones TEXT
)
RETURNS public.inventario_sucursal
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN public._guardar_conteo_inventario_sucursal(
    p_inventario_id, p_pollos_crudos, p_ingreso_manual,
    p_observaciones_producto, TRUE, p_observaciones, TRUE
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sincronizar_movimiento_real_inventario_sucursal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total BIGINT;
  v_total_anterior BIGINT;
  v_delta INTEGER;
  v_manual INTEGER;
  v_manual_anterior INTEGER;
  v_inicial INTEGER := 0;
  v_rostizados INTEGER := 0;
  v_inventario public.inventario_sucursal;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.sucursal_id IS DISTINCT FROM NEW.sucursal_id
       OR OLD.fecha IS DISTINCT FROM NEW.fecha THEN
      SELECT COALESCE(SUM(m.unidades), 0)::BIGINT
        INTO v_total_anterior
        FROM public.movimientos_stock_sucursal m
       WHERE m.sucursal_id = OLD.sucursal_id
         AND m.fecha = OLD.fecha;

      SELECT i.*
        INTO v_inventario
        FROM public.inventario_sucursal i
       WHERE i.sucursal_id = OLD.sucursal_id
         AND i.fecha = OLD.fecha
       FOR UPDATE;
      IF FOUND THEN
        v_manual_anterior := public._ingreso_manual_inventario_sucursal(
          v_inventario.id, v_inventario.pollos_ingreso_manual,
          v_total_anterior + OLD.unidades
        );
        UPDATE public.inventario_sucursal
           SET pollos_recibidos = v_total_anterior + v_manual_anterior,
               pollos_ingreso_manual = v_manual_anterior,
               pollos_recibidos_en_conteo = CASE
                 WHEN conteo_guardado_en IS NOT NULL THEN pollos_recibidos_en_conteo - OLD.unidades
                 ELSE pollos_crudos_iniciales + v_total_anterior + v_manual_anterior
               END,
               pollos_crudos = CASE
                 WHEN cerrado_en IS NOT NULL THEN pollos_crudos - OLD.unidades
                 ELSE pollos_crudos
               END,
               actualizado_en = now()
         WHERE id = v_inventario.id;
      END IF;
    END IF;
  END IF;

  SELECT COALESCE(SUM(m.unidades), 0)::BIGINT
    INTO v_total
    FROM public.movimientos_stock_sucursal m
   WHERE m.sucursal_id = NEW.sucursal_id
     AND m.fecha = NEW.fecha;

  IF TG_OP = 'INSERT' THEN
    v_delta := NEW.unidades;
  ELSIF OLD.sucursal_id IS DISTINCT FROM NEW.sucursal_id
     OR OLD.fecha IS DISTINCT FROM NEW.fecha THEN
    v_delta := NEW.unidades;
  ELSE
    v_delta := NEW.unidades - OLD.unidades;
  END IF;

  SELECT i.*
    INTO v_inventario
    FROM public.inventario_sucursal i
   WHERE i.sucursal_id = NEW.sucursal_id
     AND i.fecha = NEW.fecha
   FOR UPDATE;

  IF NOT FOUND THEN
    SELECT COALESCE(i.pollos_crudos, 0), COALESCE(i.pollos_rostizados, 0)
      INTO v_inicial, v_rostizados
      FROM public.inventario_sucursal i
     WHERE i.sucursal_id = NEW.sucursal_id
       AND i.fecha < NEW.fecha
       AND i.hora_corte IS NOT NULL
       AND i.cerrado_en IS NOT NULL
     ORDER BY i.fecha DESC
     LIMIT 1;

    INSERT INTO public.inventario_sucursal (
      sucursal_id, fecha, pollos_crudos, pollos_rostizados,
      pollos_crudos_iniciales, pollos_rostizados_iniciales,
      pollos_recibidos, pollos_ingreso_manual, pollos_recibidos_en_conteo,
      actualizado_en
    )
    VALUES (
      NEW.sucursal_id, NEW.fecha,
      COALESCE(v_inicial, 0) + v_total, COALESCE(v_rostizados, 0),
      COALESCE(v_inicial, 0), COALESCE(v_rostizados, 0),
      v_total, 0, COALESCE(v_inicial, 0) + v_total, now()
    );
  ELSE
    v_manual := public._ingreso_manual_inventario_sucursal(
      v_inventario.id,
      v_inventario.pollos_ingreso_manual,
      v_total - v_delta
    );

    UPDATE public.inventario_sucursal
       SET pollos_recibidos = v_total + v_manual,
           pollos_ingreso_manual = v_manual,
           pollos_recibidos_en_conteo = CASE
             WHEN conteo_guardado_en IS NOT NULL THEN pollos_recibidos_en_conteo + v_delta
             ELSE pollos_crudos_iniciales + v_total + v_manual
           END,
           pollos_crudos = CASE
             WHEN cerrado_en IS NOT NULL THEN pollos_crudos + v_delta
             ELSE pollos_crudos
           END,
           actualizado_en = now()
     WHERE id = v_inventario.id;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.registrar_movimiento_stock_sucursal_desde_recepcion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sucursal_id BIGINT;
  v_fecha DATE;
BEGIN
  IF COALESCE(NEW.unidades_recibidas, 0) <= 0 THEN
    RETURN NEW;
  END IF;

  SELECT p.sucursal_id
    INTO v_sucursal_id
    FROM public.pedidos p
   WHERE p.id = NEW.pedido_id;
  IF v_sucursal_id IS NULL THEN
    RAISE EXCEPTION 'No se encontró la sucursal del pedido recibido.';
  END IF;

  v_fecha := COALESCE(
    (NEW.recibido_en AT TIME ZONE 'America/La_Paz')::DATE,
    (now() AT TIME ZONE 'America/La_Paz')::DATE
  );

  INSERT INTO public.movimientos_stock_sucursal (
    pedido_recepcion_id, despacho_id, sucursal_id, fecha, unidades, origen
  )
  VALUES (
    NEW.id, NULL, v_sucursal_id, v_fecha, NEW.unidades_recibidas, 'PEDIDO'
  )
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS pedido_recepcion_actualizar_inventario_sucursal
  ON public.pedido_recepciones;
DROP TRIGGER IF EXISTS pedido_recepcion_registrar_movimiento_stock
  ON public.pedido_recepciones;
CREATE TRIGGER pedido_recepcion_registrar_movimiento_stock
  AFTER INSERT ON public.pedido_recepciones
  FOR EACH ROW
  EXECUTE FUNCTION public.registrar_movimiento_stock_sucursal_desde_recepcion();

DROP TRIGGER IF EXISTS movimientos_stock_sincronizar_ingreso_real
  ON public.movimientos_stock_sucursal;
CREATE TRIGGER movimientos_stock_sincronizar_ingreso_real
  AFTER INSERT OR UPDATE ON public.movimientos_stock_sucursal
  FOR EACH ROW
  WHEN (NEW.unidades >= 0)
  EXECUTE FUNCTION public.sincronizar_movimiento_real_inventario_sucursal();

INSERT INTO public.movimientos_stock_sucursal (
  pedido_recepcion_id, despacho_id, sucursal_id, fecha, unidades, origen
)
SELECT
  pr.id,
  NULL,
  p.sucursal_id,
  (COALESCE(pr.recibido_en, now()) AT TIME ZONE 'America/La_Paz')::DATE,
  pr.unidades_recibidas,
  'PEDIDO'
FROM public.pedido_recepciones pr
JOIN public.pedidos p ON p.id = pr.pedido_id
WHERE pr.unidades_recibidas > 0
  AND NOT EXISTS (
    SELECT 1
      FROM public.inventario_sucursal i
     WHERE i.sucursal_id = p.sucursal_id
       AND i.fecha = (COALESCE(pr.recibido_en, now()) AT TIME ZONE 'America/La_Paz')::DATE
       AND i.cerrado_en IS NOT NULL
       AND COALESCE(pr.recibido_en, now()) <= i.cerrado_en
  )
ON CONFLICT DO NOTHING;

WITH movimientos AS (
  SELECT sucursal_id, fecha, SUM(unidades)::INTEGER AS total
    FROM public.movimientos_stock_sucursal
   GROUP BY sucursal_id, fecha
),
totales AS (
  SELECT i.id,
         COALESCE(m.total, 0) AS automaticos,
         public._ingreso_manual_inventario_sucursal(
           i.id, i.pollos_ingreso_manual, COALESCE(m.total, 0)
         ) AS manual
    FROM public.inventario_sucursal i
    LEFT JOIN movimientos m
      ON m.sucursal_id = i.sucursal_id
     AND m.fecha = i.fecha
)
UPDATE public.inventario_sucursal i
   SET pollos_ingreso_manual = t.manual,
       pollos_recibidos = t.automaticos + t.manual,
       pollos_recibidos_en_conteo = CASE
         WHEN i.conteo_guardado_en IS NOT NULL
          AND i.fecha < (now() AT TIME ZONE 'America/La_Paz')::DATE
           THEN i.pollos_recibidos_en_conteo
         ELSE COALESCE(i.pollos_crudos_iniciales, 0) + t.automaticos + t.manual
       END,
       actualizado_en = now()
  FROM totales t
 WHERE t.id = i.id;

DROP FUNCTION IF EXISTS public.eliminar_planilla_inventario_sucursal();

CREATE OR REPLACE FUNCTION public.eliminar_planilla_inventario_sucursal(
  p_inventario_id BIGINT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rol TEXT := public.get_user_rol();
  v_sucursal_usuario BIGINT;
  v_inventario public.inventario_sucursal;
BEGIN
  IF p_inventario_id IS NULL THEN
    RAISE EXCEPTION 'Indica la planilla que deseas eliminar.';
  END IF;

  SELECT i.*
    INTO v_inventario
    FROM public.inventario_sucursal i
   WHERE i.id = p_inventario_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontró la planilla de inventario.';
  END IF;

  SELECT pu.sucursal_id
    INTO v_sucursal_usuario
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid();

  IF v_rol NOT IN ('administrador', 'superadministrador', 'sucursal') THEN
    RAISE EXCEPTION 'No tienes permiso para eliminar planillas de inventario.'
      USING ERRCODE = '42501';
  END IF;
  IF v_rol = 'sucursal'
     AND v_sucursal_usuario IS DISTINCT FROM v_inventario.sucursal_id THEN
    RAISE EXCEPTION 'Solo puedes eliminar planillas de tu sucursal.'
      USING ERRCODE = '42501';
  END IF;
  IF COALESCE(v_inventario.archivado, FALSE) IS NOT TRUE THEN
    RAISE EXCEPTION 'Primero debes archivar la planilla antes de eliminarla.';
  END IF;

  DELETE FROM public.inventario_sucursal_ajustes
   WHERE inventario_sucursal_id = v_inventario.id;
  DELETE FROM public.inventario_sucursal_ingresos_manuales
   WHERE inventario_sucursal_id = v_inventario.id;
  DELETE FROM public.inventario_sucursal
   WHERE id = v_inventario.id;
END;
$$;

REVOKE ALL ON FUNCTION public._ingreso_manual_inventario_sucursal(BIGINT, INTEGER, BIGINT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._guardar_conteo_inventario_sucursal(
  BIGINT, INTEGER, INTEGER, TEXT, BOOLEAN, TEXT, BOOLEAN
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sincronizar_movimiento_real_inventario_sucursal()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.registrar_movimiento_stock_sucursal_desde_recepcion()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guardar_conteo_inventario_crudo_sucursal(
  INTEGER, INTEGER, TEXT, BOOLEAN, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guardar_conteo_inventario_crudo_sucursal(
  INTEGER, INTEGER, TEXT, BOOLEAN, TEXT
) TO authenticated;

REVOKE ALL ON FUNCTION public.cerrar_planilla_inventario_sucursal_pendiente(
  BIGINT, INTEGER, INTEGER, TEXT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cerrar_planilla_inventario_sucursal_pendiente(
  BIGINT, INTEGER, INTEGER, TEXT, TEXT
) TO authenticated;

REVOKE ALL ON FUNCTION public.iniciar_planilla_inventario_sucursal(TIME, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.iniciar_planilla_inventario_sucursal(TIME, TEXT)
  TO authenticated;

REVOKE ALL ON FUNCTION public.eliminar_planilla_inventario_sucursal(BIGINT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.eliminar_planilla_inventario_sucursal(BIGINT)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
