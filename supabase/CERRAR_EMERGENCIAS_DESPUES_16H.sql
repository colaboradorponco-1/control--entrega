-- Ejecutar en Supabase SQL Editor para bloquear pedidos de emergencia
-- a partir de las 16:00, hora de Bolivia, incluyendo inserciones directas.

BEGIN;

CREATE OR REPLACE FUNCTION public.validar_horario_pedido_emergencia()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.emergencia IS TRUE
     AND (now() AT TIME ZONE 'America/La_Paz')::TIME >= TIME '16:00' THEN
    RAISE EXCEPTION 'Los pedidos de emergencia se reciben hasta las 16:00, hora de Bolivia.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS pedidos_bloquear_emergencia_fuera_horario ON public.pedidos;
CREATE TRIGGER pedidos_bloquear_emergencia_fuera_horario
  BEFORE INSERT ON public.pedidos
  FOR EACH ROW
  EXECUTE FUNCTION public.validar_horario_pedido_emergencia();

COMMIT;

SELECT
  t.tgname AS trigger_instalado,
  p.proname AS funcion
FROM pg_trigger t
JOIN pg_proc p ON p.oid = t.tgfoid
WHERE t.tgrelid = 'public.pedidos'::regclass
  AND t.tgname = 'pedidos_bloquear_emergencia_fuera_horario'
  AND NOT t.tgisinternal;
