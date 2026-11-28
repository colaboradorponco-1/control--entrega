-- Ejecutar despues de PLANILLA_VENTAS_INICIAR_CERRAR.sql.
-- Impide iniciar otra planilla mientras exista una planilla iniciada sin cerrar.
BEGIN;

CREATE OR REPLACE FUNCTION public.validar_planilla_ventas_unica_abierta()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_fecha_pendiente DATE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.sucursal_id IS NOT DISTINCT FROM OLD.sucursal_id
       AND NEW.fecha IS NOT DISTINCT FROM OLD.fecha
       AND NEW.iniciada_en IS NOT DISTINCT FROM OLD.iniciada_en
       AND NEW.cerrada_en IS NOT DISTINCT FROM OLD.cerrada_en THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.iniciada_en IS NULL OR NEW.cerrada_en IS NOT NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(301, NEW.sucursal_id);

  SELECT fecha
    INTO v_fecha_pendiente
    FROM public.planilla_ventas
   WHERE sucursal_id = NEW.sucursal_id
     AND fecha <> NEW.fecha
     AND iniciada_en IS NOT NULL
     AND cerrada_en IS NULL
   ORDER BY fecha
   LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'La planilla de ventas del % sigue abierta. Corrígela y ciérrala antes de iniciar una nueva.', v_fecha_pendiente;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS planilla_ventas_una_abierta ON public.planilla_ventas;
CREATE TRIGGER planilla_ventas_una_abierta
  BEFORE INSERT OR UPDATE ON public.planilla_ventas
  FOR EACH ROW EXECUTE FUNCTION public.validar_planilla_ventas_unica_abierta();

REVOKE ALL ON FUNCTION public.validar_planilla_ventas_unica_abierta()
  FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
