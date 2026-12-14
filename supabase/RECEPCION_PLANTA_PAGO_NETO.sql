-- Ejecutar en Supabase SQL Editor despues de RECEPCION_PLANTA_DETALLE_POR_LOTE.sql.
-- Recalcula el monto original con Peso Neto 1, no con los kilos brutos.
-- Los recibos antiguos sin detalle de cajas conservan el calculo bruto.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'recepcion_pollo'
       AND column_name = 'total_cajas'
  ) THEN
    RAISE EXCEPTION 'Primero ejecuta RECEPCION_PLANTA_DETALLE_POR_LOTE.sql';
  END IF;
END;
$$;

ALTER TABLE public.recepcion_pollo
  DROP COLUMN IF EXISTS total_monto;

ALTER TABLE public.recepcion_pollo
  ADD COLUMN total_monto NUMERIC(14, 2)
    GENERATED ALWAYS AS (
      round((kilos - (COALESCE(total_cajas, 0) * 2)) * precio_por_kilo, 2)
    ) STORED;

COMMENT ON COLUMN public.recepcion_pollo.total_monto IS
  'Pago original calculado con Peso Neto 1 por el precio por kilo.';

NOTIFY pgrst, 'reload schema';

COMMIT;
