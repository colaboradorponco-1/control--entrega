-- Ejecutar en Supabase SQL Editor para habilitar el nuevo formulario de planta.

ALTER TABLE public.recepcion_pollo
  ADD COLUMN IF NOT EXISTS cantidad_lotes INT,
  ADD COLUMN IF NOT EXISTS fotos_lote TEXT[] NOT NULL DEFAULT '{}';

CREATE OR REPLACE FUNCTION public.validar_fotos_recepcion(
  p_fotos TEXT[],
  p_prefijo TEXT,
  p_maximo INT
)
RETURNS TEXT[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limpias TEXT[] := '{}';
  v_foto TEXT;
BEGIN
  IF p_fotos IS NULL OR cardinality(p_fotos) = 0 THEN
    RETURN v_limpias;
  END IF;

  IF p_maximo < 1 OR cardinality(p_fotos) > p_maximo THEN
    RAISE EXCEPTION 'Se permiten como maximo % fotos', p_maximo;
  END IF;

  FOREACH v_foto IN ARRAY p_fotos LOOP
    IF v_foto IS NULL OR btrim(v_foto) = '' THEN
      CONTINUE;
    END IF;
    IF p_prefijo IS NOT NULL AND v_foto NOT LIKE p_prefijo || '%' THEN
      RAISE EXCEPTION 'La foto no pertenece a este ingreso';
    END IF;
    IF NOT EXISTS (
      SELECT 1
        FROM storage.objects
       WHERE bucket_id = 'evidencias'
         AND name = v_foto
    ) THEN
      RAISE EXCEPTION 'Una foto no se subio, volvela a adjuntar';
    END IF;
    v_limpias := array_append(v_limpias, v_foto);
  END LOOP;

  RETURN v_limpias;
END;
$$;

REVOKE ALL ON FUNCTION public.validar_fotos_recepcion(TEXT[], TEXT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validar_fotos_recepcion(TEXT[], TEXT, INT) TO authenticated;

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT oid::regprocedure AS firma
      FROM pg_proc
     WHERE pronamespace = 'public'::regnamespace
       AND proname = 'registrar_lote_proveedor'
  LOOP
    EXECUTE 'DROP FUNCTION ' || r.firma;
  END LOOP;
END $$;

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
  IF p_unidades IS NULL OR p_unidades < 1 OR p_kilos IS NULL OR p_kilos <= 0
     OR p_precio_por_kilo IS NULL OR p_precio_por_kilo <= 0 THEN
    RAISE EXCEPTION 'Revisa unidades, kilos y precio por kilo';
  END IF;
  IF p_entregado_por IS NULL OR btrim(p_entregado_por) = '' THEN
    RAISE EXCEPTION 'Escribe quién trae el pollo';
  END IF;

  v_prefijo := 'lote-' || btrim(p_numero_recibo) || '-';
  v_fotos_lote := public.validar_fotos_recepcion(p_fotos_lote, v_prefijo, 7);
  v_fotos_extra := public.validar_fotos_recepcion(p_fotos_extra, v_prefijo, 14);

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
    cantidad_lotes, fotos_lote, fotos_extra, latitude, longitude
  )
  VALUES (
    btrim(p_numero_recibo), CURRENT_DATE, p_kilos, p_unidades, p_precio_por_kilo,
    p_proveedor_id, v_creado_por, p_observaciones, p_foto_url,
    p_firma_entrega_url, p_firma_recepcion_url,
    btrim(p_entregado_por), v_recibe, auth.uid(),
    p_cantidad_lotes, v_fotos_lote, v_fotos_extra, p_latitude, p_longitud
  )
  RETURNING id INTO v_id;

  RETURN (SELECT r FROM public.recepcion_pollo r WHERE r.id = v_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.registrar_lote_proveedor(
  TEXT, INT, NUMERIC, INT, NUMERIC, TEXT, TEXT, TEXT, TEXT,
  TEXT, TEXT, TEXT[], NUMERIC, NUMERIC, INT, TEXT[]
) TO authenticated;

NOTIFY pgrst, 'reload schema';
