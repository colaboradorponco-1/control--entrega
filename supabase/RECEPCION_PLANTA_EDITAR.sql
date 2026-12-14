-- Ejecutar despues de RECEPCION_PLANTA_DETALLE_POR_LOTE.sql,
-- RECEPCION_PLANTA_PAGO_NETO.sql, RECEPCION_PLANTA_DEVOLUCIONES.sql,
-- GESTION_PROVEEDORES.sql, PLANILLA_COMPRAS_MANUAL.sql,
-- PLANILLAS_CIERRE.sql y PLANILLAS_COMPRAS_ARCHIVAR.sql.
-- La edicion conserva la evidencia, pasa por los triggers de inventario,
-- auditoria, cierre y archivo, y no permite corregir ingresos con devolucion.
BEGIN;

CREATE OR REPLACE FUNCTION public.validar_edicion_compra_planilla()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_edicion_rpc BOOLEAN :=
    COALESCE(current_setting('app.actualizar_lote_proveedor', TRUE), '') = 'on';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.origen_registro = 'MANUAL' THEN
      IF NOT public.get_user_es_superadmin() THEN
        RAISE EXCEPTION 'Solo el superadministrador puede crear compras manuales';
      END IF;
      IF NEW.proveedor_id IS NULL OR NEW.numero_recibo IS NULL OR btrim(NEW.numero_recibo) = '' THEN
        RAISE EXCEPTION 'El proveedor y el numero de recibo son obligatorios';
      END IF;
    ELSIF NEW.origen_registro <> 'PLANTA' THEN
      RAISE EXCEPTION 'El origen del registro no es valido';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF NOT public.get_user_es_superadmin() THEN
      RAISE EXCEPTION 'Solo el superadministrador puede eliminar compras';
    END IF;
    RETURN OLD;
  END IF;

  IF NOT COALESCE(public.get_user_es_superadmin(), FALSE) AND NOT v_edicion_rpc THEN
    RAISE EXCEPTION 'Solo el superadministrador puede corregir compras';
  END IF;

  IF NEW.origen_registro IS DISTINCT FROM OLD.origen_registro THEN
    RAISE EXCEPTION 'El origen del registro no se puede cambiar manualmente';
  END IF;

  IF NEW.fecha IS DISTINCT FROM OLD.fecha
     OR NEW.proveedor_id IS DISTINCT FROM OLD.proveedor_id
     OR NEW.numero_recibo IS DISTINCT FROM OLD.numero_recibo
     OR NEW.kilos IS DISTINCT FROM OLD.kilos
     OR NEW.unidades IS DISTINCT FROM OLD.unidades
     OR NEW.precio_por_kilo IS DISTINCT FROM OLD.precio_por_kilo
     OR NEW.cantidad_lotes IS DISTINCT FROM OLD.cantidad_lotes
     OR NEW.detalle_lotes IS DISTINCT FROM OLD.detalle_lotes
     OR NEW.total_cajas IS DISTINCT FROM OLD.total_cajas THEN
    IF OLD.origen_registro = 'PLANTA' THEN
      NEW.origen_registro := 'CORREGIDO';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validar_proveedor_activo()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.proveedor_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
         FROM public.proveedores
        WHERE id = NEW.proveedor_id
          AND activo = TRUE
     )
     AND NOT COALESCE(public.get_user_es_superadmin(), FALSE) THEN
    IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'recepcion_pollo' THEN
      IF NEW.proveedor_id IS NOT DISTINCT FROM OLD.proveedor_id
         AND COALESCE(current_setting('app.actualizar_lote_proveedor', TRUE), '') = 'on' THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'No se puede registrar un movimiento con un proveedor inactivo.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.actualizar_lote_proveedor(
  p_recepcion_id INT,
  p_numero_recibo TEXT,
  p_proveedor_id INT,
  p_precio_por_kilo NUMERIC,
  p_detalle_lotes JSONB,
  p_observaciones TEXT
)
RETURNS public.recepcion_pollo
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_recepcion public.recepcion_pollo;
  v_detalle_normalizado JSONB := '[]'::JSONB;
  v_lote JSONB;
  v_cajas_lote NUMERIC;
  v_unidades_lote NUMERIC;
  v_kilos_lote NUMERIC;
  v_cajas_total BIGINT := 0;
  v_unidades_total BIGINT := 0;
  v_kilos_total NUMERIC := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesion para editar un ingreso'
      USING ERRCODE = '42501';
  END IF;
  IF public.get_user_rol() IS DISTINCT FROM 'operador_planta'
     AND public.get_user_rol() IS DISTINCT FROM 'administrador'
     AND NOT COALESCE(public.get_user_es_superadmin(), FALSE) THEN
    RAISE EXCEPTION 'No tienes permiso para editar ingresos de planta'
      USING ERRCODE = '42501';
  END IF;
  IF p_recepcion_id IS NULL THEN
    RAISE EXCEPTION 'El ingreso indicado no es valido';
  END IF;
  IF p_numero_recibo IS NULL OR btrim(p_numero_recibo) = '' THEN
    RAISE EXCEPTION 'Ingresa el numero de recibo';
  END IF;
  IF p_proveedor_id IS NULL THEN
    RAISE EXCEPTION 'Selecciona un proveedor';
  END IF;
  IF p_precio_por_kilo IS NULL
     OR p_precio_por_kilo::TEXT IN ('NaN', 'Infinity', '-Infinity')
     OR p_precio_por_kilo <= 0 THEN
    RAISE EXCEPTION 'El precio por kilo debe ser mayor a cero';
  END IF;
  IF p_detalle_lotes IS NULL
     OR jsonb_typeof(p_detalle_lotes) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'El ingreso debe conservar el desglose de todos sus lotes';
  END IF;
  IF jsonb_array_length(p_detalle_lotes) < 1 THEN
    RAISE EXCEPTION 'El ingreso debe conservar el desglose de todos sus lotes';
  END IF;

  SELECT r.*
    INTO v_recepcion
    FROM public.recepcion_pollo r
   WHERE r.id = p_recepcion_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontro el ingreso indicado';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM public.recepcion_devoluciones d
     WHERE d.recepcion_id = p_recepcion_id
  ) THEN
    RAISE EXCEPTION 'No se puede editar un ingreso con devolucion confirmada';
  END IF;
  IF v_recepcion.detalle_lotes IS NULL
     OR jsonb_typeof(v_recepcion.detalle_lotes) IS DISTINCT FROM 'array'
     OR v_recepcion.total_cajas IS NULL
     OR v_recepcion.cantidad_lotes IS NULL THEN
    RAISE EXCEPTION 'Este ingreso no tiene un desglose por lote editable';
  END IF;
  IF jsonb_array_length(v_recepcion.detalle_lotes) <> v_recepcion.cantidad_lotes THEN
    RAISE EXCEPTION 'Este ingreso no tiene un desglose por lote editable';
  END IF;
  IF jsonb_array_length(p_detalle_lotes) <> v_recepcion.cantidad_lotes THEN
    RAISE EXCEPTION 'No se puede cambiar la cantidad de lotes de un ingreso';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM public.proveedores p
     WHERE p.id = p_proveedor_id
       AND (p.activo = TRUE OR p.id = v_recepcion.proveedor_id)
  ) THEN
    RAISE EXCEPTION 'Selecciona un proveedor activo';
  END IF;

  FOR v_lote IN
    SELECT detalle.elemento
      FROM jsonb_array_elements(p_detalle_lotes) AS detalle(elemento)
  LOOP
    IF jsonb_typeof(v_lote) IS DISTINCT FROM 'object'
       OR jsonb_typeof(v_lote -> 'cajas') IS DISTINCT FROM 'number'
       OR jsonb_typeof(v_lote -> 'unidades') IS DISTINCT FROM 'number'
       OR jsonb_typeof(v_lote -> 'kilos') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Cada lote debe incluir cajas, unidades y kilos numericos';
    END IF;

    v_cajas_lote := (v_lote ->> 'cajas')::NUMERIC;
    v_unidades_lote := (v_lote ->> 'unidades')::NUMERIC;
    v_kilos_lote := (v_lote ->> 'kilos')::NUMERIC;
    IF v_cajas_lote < 1 OR v_cajas_lote <> trunc(v_cajas_lote)
       OR v_cajas_lote > 2147483647 THEN
      RAISE EXCEPTION 'Las cajas de cada lote deben ser un entero mayor a cero';
    END IF;
    IF v_unidades_lote < 1 OR v_unidades_lote <> trunc(v_unidades_lote)
       OR v_unidades_lote > 2147483647 THEN
      RAISE EXCEPTION 'Las unidades de cada lote deben ser un entero mayor a cero';
    END IF;
    IF v_kilos_lote::TEXT IN ('NaN', 'Infinity', '-Infinity') OR v_kilos_lote <= 0 THEN
      RAISE EXCEPTION 'Los kilos de cada lote deben ser mayores a cero';
    END IF;

    v_cajas_total := v_cajas_total + v_cajas_lote::BIGINT;
    v_unidades_total := v_unidades_total + v_unidades_lote::BIGINT;
    v_kilos_lote := round(v_kilos_lote, 2);
    v_kilos_total := v_kilos_total + v_kilos_lote;
    v_detalle_normalizado := v_detalle_normalizado || jsonb_build_array(
      jsonb_build_object(
        'cajas', v_cajas_lote::INT,
        'unidades', v_unidades_lote::INT,
        'kilos', v_kilos_lote
      )
    );
  END LOOP;

  IF round(v_kilos_total - (v_cajas_total * 2), 2) <= 0 THEN
    RAISE EXCEPTION 'El Peso Neto 1 debe ser mayor a cero';
  END IF;
  IF v_cajas_total > 2147483647 OR v_unidades_total > 2147483647 THEN
    RAISE EXCEPTION 'Los totales de cajas o unidades superan el limite permitido';
  END IF;

  PERFORM set_config('app.actualizar_lote_proveedor', 'on', TRUE);

  UPDATE public.recepcion_pollo
     SET numero_recibo = btrim(p_numero_recibo),
         proveedor_id = p_proveedor_id,
         kilos = round(v_kilos_total, 2),
         unidades = v_unidades_total::INT,
         precio_por_kilo = p_precio_por_kilo,
         observaciones = NULLIF(btrim(p_observaciones), ''),
         cantidad_lotes = jsonb_array_length(v_detalle_normalizado),
         detalle_lotes = v_detalle_normalizado,
         total_cajas = v_cajas_total::INT
   WHERE id = p_recepcion_id
   RETURNING * INTO v_recepcion;

  RETURN v_recepcion;
END;
$$;

REVOKE ALL ON FUNCTION public.actualizar_lote_proveedor(INT, TEXT, INT, NUMERIC, JSONB, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_lote_proveedor(INT, TEXT, INT, NUMERIC, JSONB, TEXT)
  TO authenticated;

COMMENT ON FUNCTION public.actualizar_lote_proveedor(INT, TEXT, INT, NUMERIC, JSONB, TEXT) IS
  'Actualiza los datos comerciales y cantidades por lote sin modificar evidencia; valida devoluciones, cierres y archivos.';

NOTIFY pgrst, 'reload schema';
COMMIT;
