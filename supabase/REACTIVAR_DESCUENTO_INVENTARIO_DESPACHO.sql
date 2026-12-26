-- Ejecutar en Supabase SQL Editor.
-- Reconecta despacho_pollo con el recalculo de inventario de Planta.

CREATE OR REPLACE FUNCTION public.trg_inventario()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_desde DATE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_desde := NEW.fecha;
  ELSIF TG_OP = 'DELETE' THEN
    v_desde := OLD.fecha;
  ELSE
    v_desde := LEAST(OLD.fecha, NEW.fecha);
  END IF;

  IF to_regprocedure('public.recalcular_inventario_desde(date)') IS NOT NULL THEN
    PERFORM public.recalcular_inventario_desde(v_desde);
  ELSE
    PERFORM public.recalcular_inventario(v_desde);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS t_inv_despacho ON public.despacho_pollo;
CREATE TRIGGER t_inv_despacho
  AFTER INSERT OR UPDATE OR DELETE ON public.despacho_pollo
  FOR EACH ROW EXECUTE FUNCTION public.trg_inventario();

DO $$
BEGIN
  IF to_regprocedure('public.recalcular_inventario_desde(date)') IS NOT NULL THEN
    PERFORM public.recalcular_inventario_desde(CURRENT_DATE);
  ELSE
    PERFORM public.recalcular_inventario(CURRENT_DATE);
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
