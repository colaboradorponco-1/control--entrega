-- Ejecutar en el SQL Editor de Supabase para cambiar el mínimo de
-- todas las sucursales existentes a 1 y usar 1 en las nuevas.
ALTER TABLE public.sucursales
  ADD COLUMN IF NOT EXISTS stock_minimo INT NOT NULL DEFAULT 1;

UPDATE public.sucursales
SET stock_minimo = 1
WHERE stock_minimo IS DISTINCT FROM 1;

ALTER TABLE public.sucursales
  ALTER COLUMN stock_minimo SET DEFAULT 1;

ALTER TABLE public.sucursales
  DROP CONSTRAINT IF EXISTS sucursales_stock_minimo_check;

ALTER TABLE public.sucursales
  ADD CONSTRAINT sucursales_stock_minimo_check CHECK (stock_minimo >= 1);
