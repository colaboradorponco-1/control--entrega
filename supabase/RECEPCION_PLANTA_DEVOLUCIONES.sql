-- Ejecutar despues de RECEPCION_PLANTA_DETALLE_POR_LOTE.sql.
-- Conserva los valores originales de la recepcion y guarda el cierre de
-- devoluciones en una tabla relacionada para no alterar inventario ni compras.

CREATE TABLE IF NOT EXISTS public.recepcion_devoluciones (
  recepcion_id INT PRIMARY KEY
    REFERENCES public.recepcion_pollo(id) ON DELETE RESTRICT,
  estado_devolucion TEXT NOT NULL
    CHECK (estado_devolucion IN ('SIN_DEVOLUCIONES', 'CON_DEVOLUCIONES')),
  unidades_devueltas INT NOT NULL CHECK (unidades_devueltas >= 0),
  kilos_devueltos NUMERIC(10, 2) NOT NULL CHECK (kilos_devueltos >= 0),
  cajas_devueltas INT NOT NULL CHECK (cajas_devueltas >= 0),
  fotos_devolucion TEXT[] NOT NULL DEFAULT '{}',
  peso_neto_devolucion NUMERIC(10, 2) NOT NULL CHECK (peso_neto_devolucion >= 0),
  peso_neto_final NUMERIC(10, 2) NOT NULL CHECK (peso_neto_final >= 0),
  unidades_finales INT NOT NULL CHECK (unidades_finales >= 0),
  confirmado_por UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  confirmado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.recepcion_devoluciones
  ADD COLUMN IF NOT EXISTS fotos_devolucion TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE public.recepcion_devoluciones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS recepcion_devoluciones_lectura ON public.recepcion_devoluciones;
CREATE POLICY recepcion_devoluciones_lectura
  ON public.recepcion_devoluciones
  FOR SELECT TO authenticated
  USING (public.get_user_rol() IN ('operador_planta', 'administrador'));

REVOKE ALL ON TABLE public.recepcion_devoluciones FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.recepcion_devoluciones TO authenticated;

DROP FUNCTION IF EXISTS public.confirmar_devolucion_recepcion(INT, TEXT, INT, NUMERIC, INT);

CREATE OR REPLACE FUNCTION public.confirmar_devolucion_recepcion(
  p_recepcion_id INT,
  p_modo TEXT,
  p_unidades_devueltas INT DEFAULT 0,
  p_kilos_devueltos NUMERIC DEFAULT 0,
  p_cajas_devueltas INT DEFAULT 0,
  p_fotos_devolucion TEXT[] DEFAULT '{}'
)
RETURNS public.recepcion_devoluciones
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_recepcion public.recepcion_pollo;
  v_devolucion public.recepcion_devoluciones;
  v_peso_neto_devolucion NUMERIC(10, 2);
  v_peso_neto_final NUMERIC(10, 2);
  v_unidades_finales INT;
  v_unidades_devueltas INT;
  v_kilos_devueltos NUMERIC(10, 2);
  v_cajas_devueltas INT;
  v_fotos_devolucion TEXT[] := '{}';
  v_foto TEXT;
  v_prefijo_fotos TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesion para confirmar la devolucion';
  END IF;
  IF public.get_user_rol() NOT IN ('operador_planta', 'administrador') THEN
    RAISE EXCEPTION 'No tienes permiso para confirmar devoluciones';
  END IF;
  IF p_modo IS NULL OR p_modo NOT IN ('SIN_DEVOLUCIONES', 'CON_DEVOLUCIONES') THEN
    RAISE EXCEPTION 'El tipo de cierre de devolucion no es valido';
  END IF;
  IF cardinality(COALESCE(p_fotos_devolucion, '{}')) > 4 THEN
    RAISE EXCEPTION 'Se permiten como maximo 4 fotos de devolucion';
  END IF;

  v_prefijo_fotos := 'devolucion-' || p_recepcion_id || '-';
  FOREACH v_foto IN ARRAY COALESCE(p_fotos_devolucion, '{}') LOOP
    IF v_foto IS NULL OR btrim(v_foto) = '' THEN
      CONTINUE;
    END IF;
    IF v_foto NOT LIKE v_prefijo_fotos || '%' THEN
      RAISE EXCEPTION 'La foto no pertenece a esta devolucion';
    END IF;
    IF NOT EXISTS (
      SELECT 1
        FROM storage.objects
       WHERE bucket_id = 'evidencias'
         AND name = v_foto
    ) THEN
      RAISE EXCEPTION 'Una foto no se subio, volvela a adjuntar';
    END IF;
    v_fotos_devolucion := array_append(v_fotos_devolucion, v_foto);
  END LOOP;
  IF p_modo = 'SIN_DEVOLUCIONES' AND cardinality(v_fotos_devolucion) > 0 THEN
    RAISE EXCEPTION 'Solo se pueden adjuntar fotos cuando hay una devolucion';
  END IF;

  SELECT r.*
    INTO v_recepcion
    FROM public.recepcion_pollo r
   WHERE r.id = p_recepcion_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontro el recibo indicado';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM public.recepcion_devoluciones d
     WHERE d.recepcion_id = p_recepcion_id
  ) THEN
    RAISE EXCEPTION 'La devolucion de este recibo ya fue confirmada';
  END IF;
  IF v_recepcion.peso_neto_1 IS NULL OR v_recepcion.peso_neto_1 <= 0 THEN
    RAISE EXCEPTION 'El recibo no tiene un Peso Neto 1 valido para confirmar';
  END IF;

  IF p_modo = 'SIN_DEVOLUCIONES' THEN
    v_unidades_devueltas := 0;
    v_kilos_devueltos := 0;
    v_cajas_devueltas := 0;
    v_peso_neto_devolucion := 0;
    v_peso_neto_final := v_recepcion.peso_neto_1;
    v_unidades_finales := v_recepcion.unidades;
  ELSE
    IF p_unidades_devueltas IS NULL OR p_unidades_devueltas < 1
       OR p_unidades_devueltas > v_recepcion.unidades THEN
      RAISE EXCEPTION 'Las unidades devueltas deben estar entre 1 y las unidades recibidas';
    END IF;
    IF p_kilos_devueltos IS NULL OR p_kilos_devueltos <= 0
       OR p_kilos_devueltos > v_recepcion.kilos THEN
      RAISE EXCEPTION 'Los kilos devueltos deben ser mayores a cero y no superar los kilos recibidos';
    END IF;
    IF p_cajas_devueltas IS NULL OR p_cajas_devueltas < 0
       OR v_recepcion.total_cajas IS NULL
       OR p_cajas_devueltas > v_recepcion.total_cajas THEN
      RAISE EXCEPTION 'Las cajas devueltas no pueden superar las cajas recibidas';
    END IF;

    v_peso_neto_devolucion := round(p_kilos_devueltos - (p_cajas_devueltas * 2), 2);
    IF v_peso_neto_devolucion <= 0 THEN
      RAISE EXCEPTION 'El Peso Neto de la Devolucion debe ser mayor a cero';
    END IF;
    IF v_peso_neto_devolucion > v_recepcion.peso_neto_1 THEN
      RAISE EXCEPTION 'El Peso Neto devuelto no puede superar el Peso Neto 1 del recibo';
    END IF;

    v_unidades_devueltas := p_unidades_devueltas;
    v_kilos_devueltos := round(p_kilos_devueltos, 2);
    v_cajas_devueltas := p_cajas_devueltas;
    v_peso_neto_final := round(v_recepcion.peso_neto_1 - v_peso_neto_devolucion, 2);
    v_unidades_finales := v_recepcion.unidades - v_unidades_devueltas;
  END IF;

  INSERT INTO public.recepcion_devoluciones (
    recepcion_id, estado_devolucion, unidades_devueltas, kilos_devueltos,
    cajas_devueltas, fotos_devolucion, peso_neto_devolucion, peso_neto_final, unidades_finales,
    confirmado_por
  )
  VALUES (
    p_recepcion_id, p_modo, v_unidades_devueltas, v_kilos_devueltos,
    v_cajas_devueltas, v_fotos_devolucion, v_peso_neto_devolucion, v_peso_neto_final,
    v_unidades_finales, auth.uid()
  )
  RETURNING * INTO v_devolucion;

  RETURN v_devolucion;
END;
$$;

REVOKE ALL ON FUNCTION public.confirmar_devolucion_recepcion(INT, TEXT, INT, NUMERIC, INT, TEXT[])
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirmar_devolucion_recepcion(INT, TEXT, INT, NUMERIC, INT, TEXT[])
  TO authenticated;

COMMENT ON TABLE public.recepcion_devoluciones IS
  'Cierre unico de devoluciones por recepcion; conserva intactos los valores originales.';

NOTIFY pgrst, 'reload schema';
