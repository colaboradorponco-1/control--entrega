-- Ejecutar despues de tener instaladas las columnas de fotos, firmas y lotes.
-- Conserva la RPC de 16 parametros para clientes anteriores y agrega una
-- sobrecarga de 17 parametros para guardar cajas, unidades y kilos por lote.

CREATE OR REPLACE FUNCTION public.validar_fotos_recepcion(
  p_fotos TEXT[],
  p_prefijo TEXT,
  p_limite INT
)
RETURNS TEXT[]
LANGUAGE plpgsql
AS $$
DECLARE
  v_limpias TEXT[] := '{}';
  v_foto TEXT;
BEGIN
  IF p_limite IS NULL OR p_limite < 0 THEN
    RAISE EXCEPTION 'El limite de fotos no es valido';
  END IF;
  IF p_fotos IS NULL OR cardinality(p_fotos) = 0 THEN
    RETURN v_limpias;
  END IF;
  IF cardinality(p_fotos) > p_limite THEN
    RAISE EXCEPTION 'Se permiten hasta % fotos por grupo, recibidas %',
      p_limite, cardinality(p_fotos);
  END IF;

  FOREACH v_foto IN ARRAY p_fotos LOOP
    IF v_foto IS NULL OR btrim(v_foto) = '' THEN
      CONTINUE;
    END IF;
    IF p_prefijo IS NULL OR v_foto NOT LIKE p_prefijo || '%' THEN
      RAISE EXCEPTION 'La foto % no pertenece a esta recepcion', v_foto;
    END IF;
    IF NOT EXISTS (
      SELECT 1
        FROM storage.objects
       WHERE bucket_id = 'evidencias'
         AND name = v_foto
    ) THEN
      RAISE EXCEPTION 'La foto % no se encuentra en el almacenamiento', v_foto;
    END IF;
    v_limpias := array_append(v_limpias, v_foto);
  END LOOP;

  RETURN v_limpias;
END;
$$;

ALTER TABLE public.recepcion_pollo
  ADD COLUMN IF NOT EXISTS detalle_lotes JSONB,
  ADD COLUMN IF NOT EXISTS total_cajas INT;

ALTER TABLE public.recepcion_pollo
  ADD COLUMN IF NOT EXISTS peso_neto_1 NUMERIC(10, 2)
    GENERATED ALWAYS AS (
      CASE
        WHEN total_cajas IS NULL THEN NULL
        ELSE round(kilos - (total_cajas * 2), 2)
      END
    ) STORED;

ALTER TABLE public.recepcion_pollo
  DROP COLUMN IF EXISTS total_monto;

ALTER TABLE public.recepcion_pollo
  ADD COLUMN total_monto NUMERIC(14, 2)
    GENERATED ALWAYS AS (
      round((kilos - (COALESCE(total_cajas, 0) * 2)) * precio_por_kilo, 2)
    ) STORED;

COMMENT ON COLUMN public.recepcion_pollo.detalle_lotes IS
  'Cajas, unidades y kilos brutos recibidos por cada lote, como arreglo JSON.';
COMMENT ON COLUMN public.recepcion_pollo.peso_neto_1 IS
  'Kilos brutos menos 2 kg de tara por cada caja.';
COMMENT ON COLUMN public.recepcion_pollo.total_monto IS
  'Pago original calculado con Peso Neto 1 por el precio por kilo.';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.recepcion_pollo'::REGCLASS
       AND conname = 'recepcion_pollo_total_cajas_positivo'
  ) THEN
    ALTER TABLE public.recepcion_pollo
      ADD CONSTRAINT recepcion_pollo_total_cajas_positivo
      CHECK (total_cajas IS NULL OR total_cajas > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.recepcion_pollo'::REGCLASS
       AND conname = 'recepcion_pollo_peso_neto_1_positivo'
  ) THEN
    ALTER TABLE public.recepcion_pollo
      ADD CONSTRAINT recepcion_pollo_peso_neto_1_positivo
      CHECK (peso_neto_1 IS NULL OR peso_neto_1 > 0);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.registrar_lote_proveedor(
  p_numero_recibo TEXT,
  p_proveedor_id INT,
  p_kilos NUMERIC,
  p_unidades INT,
  p_precio_por_kilo NUMERIC,
  p_foto_url TEXT,
  p_firma_entrega_url TEXT,
  p_firma_recepcion_url TEXT,
  p_entregado_por TEXT,
  p_detalle_lotes JSONB,
  p_observaciones TEXT DEFAULT NULL,
  p_recibido_por TEXT DEFAULT NULL,
  p_fotos_extra TEXT[] DEFAULT NULL,
  p_latitude NUMERIC DEFAULT NULL,
  p_longitud NUMERIC DEFAULT NULL,
  p_cantidad_lotes INT DEFAULT NULL,
  p_fotos_lote TEXT[] DEFAULT NULL
)
RETURNS public.recepcion_pollo
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_creado_por INT;
  v_id INT;
  v_recibe TEXT;
  v_prefijo TEXT;
  v_fotos_extra TEXT[];
  v_fotos_lote TEXT[];
  v_lote JSONB;
  v_cajas_lote NUMERIC;
  v_unidades_lote NUMERIC;
  v_kilos_lote NUMERIC;
  v_cajas_total BIGINT := 0;
  v_unidades_total BIGINT := 0;
  v_kilos_total NUMERIC := 0;
  v_detalle_normalizado JSONB := '[]'::JSONB;
BEGIN
  IF public.get_user_rol() NOT IN ('operador_planta','administrador') THEN
    RAISE EXCEPTION 'Solo el encargado de planta puede registrar la llegada de un lote';
  END IF;

  IF p_numero_recibo IS NULL OR btrim(p_numero_recibo) = '' THEN
    RAISE EXCEPTION 'Ingresa el numero de recibo o lote';
  END IF;
  IF p_proveedor_id IS NULL THEN
    RAISE EXCEPTION 'Elige el proveedor';
  END IF;
  IF p_cantidad_lotes IS NULL OR p_cantidad_lotes < 1 THEN
    RAISE EXCEPTION 'Escribe cuántos lotes llegan';
  END IF;
  IF p_detalle_lotes IS NULL OR jsonb_typeof(p_detalle_lotes) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'El detalle debe ser una lista de lotes';
  END IF;
  IF jsonb_array_length(p_detalle_lotes) <> p_cantidad_lotes THEN
    RAISE EXCEPTION 'El detalle debe incluir todos los lotes indicados';
  END IF;
  IF p_unidades IS NULL OR p_unidades < 1 OR p_kilos IS NULL OR p_kilos <= 0
     OR p_precio_por_kilo IS NULL OR p_precio_por_kilo <= 0 THEN
    RAISE EXCEPTION 'Revisa unidades, kilos y precio por kilo';
  END IF;
  IF p_entregado_por IS NULL OR btrim(p_entregado_por) = '' THEN
    RAISE EXCEPTION 'Escribe quién trae el pollo';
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

    IF v_cajas_lote < 1 OR v_cajas_lote <> trunc(v_cajas_lote) THEN
      RAISE EXCEPTION 'Las cajas de cada lote deben ser un entero mayor a cero';
    END IF;
    IF v_unidades_lote < 1 OR v_unidades_lote <> trunc(v_unidades_lote) THEN
      RAISE EXCEPTION 'Las unidades de cada lote deben ser un entero mayor a cero';
    END IF;
    IF v_kilos_lote <= 0 THEN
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

  IF v_unidades_total <> p_unidades OR round(v_kilos_total, 2) <> round(p_kilos, 2) THEN
    RAISE EXCEPTION 'Los totales no coinciden con la suma del detalle de los lotes';
  END IF;
  IF round(v_kilos_total - (v_cajas_total * 2), 2) <= 0 THEN
    RAISE EXCEPTION 'El peso neto 1 debe ser mayor a cero';
  END IF;

  v_prefijo := 'lote-' || btrim(p_numero_recibo) || '-';
  v_fotos_lote := public.validar_fotos_recepcion(p_fotos_lote, v_prefijo, 24);
  v_fotos_extra := public.validar_fotos_recepcion(p_fotos_extra, v_prefijo, 8);

  IF cardinality(v_fotos_lote) < 1 THEN
    RAISE EXCEPTION 'Adjunta al menos una foto del lote';
  END IF;
  IF p_foto_url IS DISTINCT FROM v_fotos_lote[1] THEN
    RAISE EXCEPTION 'La foto principal debe coincidir con la primera foto del lote';
  END IF;

  IF p_firma_entrega_url IS NULL OR NOT EXISTS (
    SELECT 1 FROM storage.objects
     WHERE bucket_id = 'evidencias' AND name = p_firma_entrega_url
  ) THEN
    RAISE EXCEPTION 'Falta la firma de quien trae el pollo';
  END IF;
  IF p_firma_recepcion_url IS NULL OR NOT EXISTS (
    SELECT 1 FROM storage.objects
     WHERE bucket_id = 'evidencias' AND name = p_firma_recepcion_url
  ) THEN
    RAISE EXCEPTION 'Falta la firma de quien recibe';
  END IF;

  SELECT id INTO v_creado_por
    FROM public.perfiles_usuario
   WHERE usuario_id = auth.uid();

  v_recibe := COALESCE(
    NULLIF(btrim(p_recibido_por), ''),
    (SELECT nombre_completo FROM public.perfiles_usuario WHERE usuario_id = auth.uid())
  );

  INSERT INTO public.recepcion_pollo (
    numero_recibo, fecha, kilos, unidades, precio_por_kilo, proveedor_id,
    creado_por, observaciones, foto_url,
    firma_entrega_url, firma_recepcion_url,
    entregado_por_nombre, recibido_por_nombre, recibido_por,
    cantidad_lotes, detalle_lotes, total_cajas, fotos_lote, fotos_extra,
    latitude, longitude
  )
  VALUES (
    btrim(p_numero_recibo), CURRENT_DATE, round(v_kilos_total, 2), v_unidades_total::INT,
    p_precio_por_kilo, p_proveedor_id, v_creado_por, p_observaciones, p_foto_url,
    p_firma_entrega_url, p_firma_recepcion_url,
    btrim(p_entregado_por), v_recibe, auth.uid(),
    p_cantidad_lotes, v_detalle_normalizado, v_cajas_total::INT,
    v_fotos_lote, v_fotos_extra, p_latitude, p_longitud
  )
  RETURNING id INTO v_id;

  RETURN (SELECT r FROM public.recepcion_pollo r WHERE r.id = v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_lote_proveedor(
  TEXT, INT, NUMERIC, INT, NUMERIC, TEXT, TEXT, TEXT, TEXT, JSONB,
  TEXT, TEXT, TEXT[], NUMERIC, NUMERIC, INT, TEXT[]
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.registrar_lote_proveedor(
  TEXT, INT, NUMERIC, INT, NUMERIC, TEXT, TEXT, TEXT, TEXT, JSONB,
  TEXT, TEXT, TEXT[], NUMERIC, NUMERIC, INT, TEXT[]
) TO authenticated;

NOTIFY pgrst, 'reload schema';
