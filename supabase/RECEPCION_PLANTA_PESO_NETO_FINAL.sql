-- Ejecutar despues de RECEPCION_PLANTA_DEVOLUCIONES.sql y
-- PLANILLAS_AUTOMATICAS_MANUALES.sql.
-- Consolida el peso pagable y hace que el inventario use el peso y las
-- unidades finales, conservando los kilos y unidades originales del recibo.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.recepcion_devoluciones') IS NULL THEN
    RAISE EXCEPTION 'Ejecuta primero RECEPCION_PLANTA_DEVOLUCIONES.sql';
  END IF;
  IF to_regclass('public.control_inventario_diario') IS NULL
     OR to_regclass('public.ajustes_inventario_planta') IS NULL
     OR to_regprocedure('public.recalcular_inventario(date)') IS NULL
     OR to_regprocedure('public.recalcular_inventario_desde(date)') IS NULL THEN
    RAISE EXCEPTION 'Ejecuta primero PLANILLAS_AUTOMATICAS_MANUALES.sql';
  END IF;
END;
$$;

ALTER TABLE public.recepcion_devoluciones
  ADD COLUMN IF NOT EXISTS peso_neto_1 NUMERIC(10, 2),
  ADD COLUMN IF NOT EXISTS peso_neto_2 NUMERIC(10, 2),
  ADD COLUMN IF NOT EXISTS monto_final NUMERIC(14, 2);

UPDATE public.recepcion_devoluciones d
   SET peso_neto_1 = r.peso_neto_1,
       peso_neto_2 = d.peso_neto_devolucion,
       peso_neto_final = round(r.peso_neto_1 - d.peso_neto_devolucion, 2),
       monto_final = round(
         (r.peso_neto_1 - d.peso_neto_devolucion) * r.precio_por_kilo,
         2
       )
  FROM public.recepcion_pollo r
 WHERE r.id = d.recepcion_id;

ALTER TABLE public.recepcion_devoluciones
  ALTER COLUMN peso_neto_1 SET NOT NULL,
  ALTER COLUMN peso_neto_2 SET NOT NULL,
  ALTER COLUMN monto_final SET NOT NULL;

DROP POLICY IF EXISTS recepcion_devoluciones_lectura
  ON public.recepcion_devoluciones;
CREATE POLICY recepcion_devoluciones_lectura
  ON public.recepcion_devoluciones
  FOR SELECT TO authenticated
  USING (
    public.get_user_rol() IN ('operador_planta', 'administrador')
    OR public.get_user_es_superadmin()
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.recepcion_devoluciones'::REGCLASS
       AND conname = 'recepcion_devoluciones_peso_neto_2_check'
  ) THEN
    ALTER TABLE public.recepcion_devoluciones
      ADD CONSTRAINT recepcion_devoluciones_peso_neto_2_check
      CHECK (
        peso_neto_2 >= 0
        AND peso_neto_2 = peso_neto_devolucion
        AND peso_neto_2 <= peso_neto_1
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.recepcion_devoluciones'::REGCLASS
       AND conname = 'recepcion_devoluciones_formula_final_check'
  ) THEN
    ALTER TABLE public.recepcion_devoluciones
      ADD CONSTRAINT recepcion_devoluciones_formula_final_check
      CHECK (peso_neto_final = round(peso_neto_1 - peso_neto_2, 2));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.recepcion_devoluciones'::REGCLASS
       AND conname = 'recepcion_devoluciones_monto_final_check'
  ) THEN
    ALTER TABLE public.recepcion_devoluciones
      ADD CONSTRAINT recepcion_devoluciones_monto_final_check
      CHECK (monto_final >= 0);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.calcular_peso_neto_final_recepcion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_peso_neto_1 NUMERIC(10, 2);
  v_peso_neto_2 NUMERIC(10, 2);
  v_precio_por_kilo NUMERIC(10, 2);
BEGIN
  SELECT r.peso_neto_1, r.precio_por_kilo
    INTO v_peso_neto_1, v_precio_por_kilo
    FROM public.recepcion_pollo r
   WHERE r.id = NEW.recepcion_id
   FOR UPDATE;

  IF NOT FOUND OR v_peso_neto_1 IS NULL OR v_peso_neto_1 <= 0
     OR v_precio_por_kilo IS NULL OR v_precio_por_kilo < 0 THEN
    RAISE EXCEPTION 'El recibo no tiene Peso Neto 1 o precio por kilo valido';
  END IF;

  v_peso_neto_2 := round(COALESCE(NEW.peso_neto_devolucion, 0), 2);
  IF v_peso_neto_2 < 0 OR v_peso_neto_2 > v_peso_neto_1 THEN
    RAISE EXCEPTION 'El Peso Neto 2 debe estar entre cero y el Peso Neto 1';
  END IF;
  IF NEW.estado_devolucion = 'SIN_DEVOLUCIONES' AND v_peso_neto_2 <> 0 THEN
    RAISE EXCEPTION 'Sin devoluciones, el Peso Neto 2 debe ser cero';
  END IF;
  IF NEW.estado_devolucion = 'CON_DEVOLUCIONES' AND v_peso_neto_2 <= 0 THEN
    RAISE EXCEPTION 'Con devoluciones, el Peso Neto 2 debe ser mayor a cero';
  END IF;

  NEW.peso_neto_1 := v_peso_neto_1;
  NEW.peso_neto_2 := v_peso_neto_2;
  NEW.peso_neto_devolucion := v_peso_neto_2;
  NEW.peso_neto_final := round(v_peso_neto_1 - v_peso_neto_2, 2);
  NEW.monto_final := round(NEW.peso_neto_final * v_precio_por_kilo, 2);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.calcular_peso_neto_final_recepcion()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS recepcion_devolucion_calcular_peso_final
  ON public.recepcion_devoluciones;
CREATE TRIGGER recepcion_devolucion_calcular_peso_final
  BEFORE INSERT OR UPDATE ON public.recepcion_devoluciones
  FOR EACH ROW
  EXECUTE FUNCTION public.calcular_peso_neto_final_recepcion();

CREATE OR REPLACE FUNCTION public.recalcular_inventario(p_fecha DATE)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_recibidos NUMERIC(10,2) := 0;
  v_despachados NUMERIC(10,2) := 0;
  v_unidades_recibidas INT := 0;
  v_unidades_despachadas INT := 0;
  v_ajuste_kilos NUMERIC(10,2) := 0;
  v_ajuste_unidades INT := 0;
  v_kilos_iniciales NUMERIC(10,2) := 0;
  v_unidades_iniciales INT := 0;
BEGIN
  SELECT COALESCE(SUM(COALESCE(d.peso_neto_final, r.peso_neto_1, r.kilos)), 0),
         COALESCE(SUM(COALESCE(d.unidades_finales, r.unidades)), 0)
    INTO v_recibidos, v_unidades_recibidas
    FROM public.recepcion_pollo r
    LEFT JOIN public.recepcion_devoluciones d ON d.recepcion_id = r.id
   WHERE r.fecha = p_fecha;

  SELECT COALESCE(SUM(d.kilos), 0), COALESCE(SUM(d.unidades), 0)
    INTO v_despachados, v_unidades_despachadas
    FROM public.despacho_pollo d
   WHERE d.fecha = p_fecha;

  SELECT COALESCE(SUM(a.ajuste_kilos), 0), COALESCE(SUM(a.ajuste_unidades), 0)
    INTO v_ajuste_kilos, v_ajuste_unidades
    FROM public.ajustes_inventario_planta a
   WHERE a.fecha = p_fecha;

  v_kilos_iniciales := COALESCE((
    SELECT c.kilos_saldo
      FROM public.control_inventario_diario c
     WHERE c.fecha < p_fecha
     ORDER BY c.fecha DESC
     LIMIT 1
  ), 0);

  v_unidades_iniciales := COALESCE((
    SELECT c.unidades_saldo
      FROM public.control_inventario_diario c
     WHERE c.fecha < p_fecha
     ORDER BY c.fecha DESC
     LIMIT 1
  ), 0);

  INSERT INTO public.control_inventario_diario (
    fecha, kilos_iniciales, kilos_recibidos, kilos_despachados,
    kilos_ajustados, kilos_saldo, unidades_saldo, unidades_ajustadas,
    actualizado_en
  )
  VALUES (
    p_fecha, v_kilos_iniciales, v_recibidos, v_despachados,
    v_ajuste_kilos,
    v_kilos_iniciales + v_recibidos - v_despachados + v_ajuste_kilos,
    GREATEST(v_unidades_iniciales + v_unidades_recibidas - v_unidades_despachadas + v_ajuste_unidades, 0),
    v_ajuste_unidades,
    NOW()
  )
  ON CONFLICT (fecha) DO UPDATE SET
    kilos_iniciales = EXCLUDED.kilos_iniciales,
    kilos_recibidos = EXCLUDED.kilos_recibidos,
    kilos_despachados = EXCLUDED.kilos_despachados,
    kilos_ajustados = EXCLUDED.kilos_ajustados,
    kilos_saldo = EXCLUDED.kilos_saldo,
    unidades_saldo = EXCLUDED.unidades_saldo,
    unidades_ajustadas = EXCLUDED.unidades_ajustadas,
    actualizado_en = NOW();
END;
$$;

CREATE OR REPLACE FUNCTION public.registrar_ajuste_inventario_planta(
  p_fecha DATE,
  p_ajuste_kilos NUMERIC,
  p_ajuste_unidades INT,
  p_motivo TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_stock public.control_inventario_diario%ROWTYPE;
  v_kilos_proyectados NUMERIC(10,2);
  v_unidades_proyectadas INT;
BEGIN
  IF NOT public.get_user_es_superadmin() THEN
    RAISE EXCEPTION 'Solo el superadministrador puede ajustar el inventario.'
      USING ERRCODE = '42501';
  END IF;
  IF p_fecha IS NULL
     OR (COALESCE(p_ajuste_kilos, 0) = 0 AND COALESCE(p_ajuste_unidades, 0) = 0)
     OR p_motivo IS NULL
     OR length(btrim(p_motivo)) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'Ingresa un ajuste distinto de cero y un motivo de 5 a 500 caracteres.';
  END IF;

  SELECT
    COALESCE((
      SELECT SUM(COALESCE(rd.peso_neto_final, r.peso_neto_1, r.kilos))
        FROM public.recepcion_pollo r
        LEFT JOIN public.recepcion_devoluciones rd ON rd.recepcion_id = r.id
       WHERE r.fecha <= p_fecha
    ), 0)
      - COALESCE((SELECT SUM(d.kilos) FROM public.despacho_pollo d WHERE d.fecha <= p_fecha), 0)
      + COALESCE((SELECT SUM(a.ajuste_kilos) FROM public.ajustes_inventario_planta a WHERE a.fecha <= p_fecha), 0)
      + COALESCE(p_ajuste_kilos, 0),
    COALESCE((
      SELECT SUM(COALESCE(rd.unidades_finales, r.unidades))
        FROM public.recepcion_pollo r
        LEFT JOIN public.recepcion_devoluciones rd ON rd.recepcion_id = r.id
       WHERE r.fecha <= p_fecha
    ), 0)
      - COALESCE((SELECT SUM(d.unidades) FROM public.despacho_pollo d WHERE d.fecha <= p_fecha), 0)
      + COALESCE((SELECT SUM(a.ajuste_unidades) FROM public.ajustes_inventario_planta a WHERE a.fecha <= p_fecha), 0)
      + COALESCE(p_ajuste_unidades, 0)
    INTO v_kilos_proyectados, v_unidades_proyectadas;

  IF v_kilos_proyectados < 0 OR v_unidades_proyectadas < 0 THEN
    RAISE EXCEPTION 'El ajuste no puede dejar el inventario en negativo.';
  END IF;

  INSERT INTO public.ajustes_inventario_planta (
    fecha, ajuste_kilos, ajuste_unidades, motivo, creado_por
  )
  VALUES (
    p_fecha, COALESCE(p_ajuste_kilos, 0), COALESCE(p_ajuste_unidades, 0),
    btrim(p_motivo), auth.uid()
  );

  SELECT * INTO v_stock
    FROM public.control_inventario_diario
   WHERE fecha = p_fecha;

  IF v_stock.kilos_saldo < 0 OR v_stock.unidades_saldo < 0 THEN
    RAISE EXCEPTION 'El ajuste no puede dejar el inventario en negativo.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_recalcular_inventario_devolucion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_desde DATE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT MIN(r.fecha)
      INTO v_desde
      FROM public.recepcion_pollo r
     WHERE r.id IN (OLD.recepcion_id, NEW.recepcion_id);
  ELSE
    SELECT r.fecha
      INTO v_desde
      FROM public.recepcion_pollo r
     WHERE r.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.recepcion_id ELSE NEW.recepcion_id END;
  END IF;

  IF v_desde IS NOT NULL THEN
    PERFORM public.recalcular_inventario_desde(v_desde);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_recalcular_inventario_devolucion()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS recepcion_devolucion_recalcular_inventario
  ON public.recepcion_devoluciones;
CREATE TRIGGER recepcion_devolucion_recalcular_inventario
  AFTER INSERT OR UPDATE OR DELETE ON public.recepcion_devoluciones
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_recalcular_inventario_devolucion();

DO $$
DECLARE
  v_primera_fecha DATE;
BEGIN
  SELECT MIN(fecha) INTO v_primera_fecha
    FROM public.recepcion_pollo;
  IF v_primera_fecha IS NOT NULL THEN
    PERFORM public.recalcular_inventario_desde(v_primera_fecha);
  END IF;
END;
$$;

COMMENT ON COLUMN public.recepcion_devoluciones.peso_neto_1 IS
  'Peso Neto 1 original del recibo, conservado como parte del cierre.';
COMMENT ON COLUMN public.recepcion_devoluciones.peso_neto_2 IS
  'Peso neto de la devolución, calculado como kilos devueltos menos la tara de cajas.';
COMMENT ON COLUMN public.recepcion_devoluciones.peso_neto_final IS
  'Peso Neto 1 menos Peso Neto 2; base del pago final y del inventario de planta.';
COMMENT ON COLUMN public.recepcion_devoluciones.monto_final IS
  'Peso Neto Final multiplicado por el precio por kilo del recibo.';

NOTIFY pgrst, 'reload schema';
COMMIT;
