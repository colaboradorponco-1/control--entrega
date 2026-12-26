-- Solo consulta; no modifica datos.

SELECT conname, pg_get_constraintdef(oid) AS definicion
FROM pg_constraint
WHERE conrelid = 'public.despacho_pollo'::regclass
  AND conname = 'despacho_pollo_kilos_check';

SELECT tgname, tgenabled
FROM pg_trigger
WHERE tgrelid = 'public.despacho_pollo'::regclass
  AND NOT tgisinternal;

SELECT proname, pg_get_functiondef(p.oid) AS definicion
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'registrar_en_camino_planta',
    'trg_inventario',
    'recalcular_inventario',
    'recalcular_inventario_desde'
  )
ORDER BY p.proname;

SELECT *
FROM public.control_inventario_diario
ORDER BY fecha DESC
LIMIT 5;

SELECT tgname, tgenabled, pg_get_triggerdef(oid) AS definicion
FROM pg_trigger
WHERE tgrelid = 'public.despacho_pollo'::regclass
  AND NOT tgisinternal;

SELECT id, fecha, kilos, unidades, pedido_id, transportista, creado_en
FROM public.despacho_pollo
WHERE fecha = CURRENT_DATE
ORDER BY creado_en DESC
LIMIT 20;
