-- ============================================================
--  PROTEGER LOS BORRADOS QUE SE LLEVAN EL HISTORIAL
-- ------------------------------------------------------------
--  QUE PROBLEMA RESUELVE
--
--    Hoy, con solo apretar "Eliminar", la base se llevaba por
--    delante datos que NO se deben perder:
--
--    - Borrar un PEDIDO se lleva en cascada la recepcion (foto,
--      firma y faltantes), el historial de estados, el reporte
--      de entrega y el seguimiento GPS. Ademas deja los avisos
--      del pedido huerfanos (sin numero de pedido).
--    - Borrar una SUCURSAL se lleva en cascada las asignaciones
--      de duenos, las planillas de venta y las paradas de las
--      rutas.
--    - Borrar un DUENO deja sus perfiles de usuario sin dueno.
--    - Borrar un PROVEEDOR se lleva las filas de planilla de
--      inventario y sus movimientos de inventario avicola.
--
--    CON ESTE SCRIPT NUNCA SE BORRA NADA CON HISTORIAL.
--    Si algo tiene movimientos, la base lo rechaza y lo que
--    corresponde es archivar (pedidos) o dar de baja
--    (sucursales, duenos y proveedores: activo = FALSE).
--
--    Para los casos excepcionales (datos basura, duplicados),
--    el superadministrador los puede borrar a mano desde el
--    Supabase SQL Editor: la app no es la puerta de salida.
--
--  Requiere:
--    - public.pedidos, public.sucursales, public.duenos,
--      public.proveedores
--
--  Es idempotente: se puede correr las veces que haga falta.
--  No borra ni modifica datos existentes.
--
--  Ejecutar en Supabase > SQL Editor.
--  Devuelve UNA sola grilla con el resultado.
-- ============================================================

-- ------------------------------------------------------------
-- 1) La sucursal necesita baja logica (activo = FALSE)
--    No existia: las sucursales solo se podian borrar.
-- ------------------------------------------------------------
ALTER TABLE public.sucursales
  ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_sucursales_activo
  ON public.sucursales (activo);

-- ------------------------------------------------------------
-- 2) HELPERS: consultar tablas que quizas no existen
--
--    Importante: en PostgreSQL, escribir
--
--        IF to_regclass('public.x') IS NOT NULL
--           AND EXISTS (SELECT 1 FROM public.x ...) THEN
--
--    NO sirve: la tabla se resuelve al PLANIFICAR la sentencia,
--    no al ejecutarla. Si la tabla no existe, el trigger explota
--    con "relation does not exist" en vez de devolver FALSE.
--
--    Por eso estos helpers arman el SQL con EXECUTE: si la tabla
--    o la columna no estan, devuelven FALSE sin romper nada.
-- ------------------------------------------------------------

-- ¿Hay alguna fila en public.<tabla> donde <columna> = <valor>?
CREATE OR REPLACE FUNCTION public.existe_fila_en(
  p_tabla   TEXT,
  p_columna TEXT,
  p_valor   TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existe BOOLEAN := FALSE;
  v_oid REGCLASS;
BEGIN
  v_oid := to_regclass(format('public.%I', p_tabla));
  IF v_oid IS NULL THEN
    RETURN FALSE;  -- la tabla no existe en esta base
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_attribute a
     WHERE a.attrelid = v_oid
       AND a.attname = p_columna
       AND a.attnum > 0
       AND NOT a.attisdropped
  ) THEN
    RETURN FALSE;  -- la columna no existe en esta base
  END IF;

  EXECUTE format(
    'SELECT EXISTS (SELECT 1 FROM public.%I WHERE %I::TEXT = $1)',
    p_tabla, p_columna
  ) INTO v_existe USING p_valor;

  RETURN v_existe;
END;
$$;

REVOKE ALL ON FUNCTION public.existe_fila_en(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.existe_fila_en(TEXT, TEXT, TEXT) TO service_role;

-- ------------------------------------------------------------
-- 3) BLOQUEAR EL BORRADO DE PEDIDOS CON HISTORIAL
--
--    Un pedido se puede borrar solo si:
--      - esta PENDIENTE (nunca fue aprobado), y
--      - no tiene recepcion, ni despacho, ni reporte de
--        entrega, ni seguimiento GPS, y
--      - no tiene historial de estados que no sea PENDIENTE.
--    Todo lo demas: se archiva, no se borra.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bloquear_borrado_pedido_con_historial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_detalle TEXT;
  v_existe BOOLEAN := FALSE;
BEGIN
  v_detalle := NULL;

  IF public.existe_fila_en('pedido_recepciones', 'pedido_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene la recepcion con su evidencia (foto, firma y faltantes)';
  ELSIF public.existe_fila_en('despacho_pollo', 'pedido_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene el registro de despacho';
  ELSIF public.existe_fila_en('pedido_reportes_entrega', 'pedido_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene el reporte de entrega';
  ELSIF public.existe_fila_en('seguimiento_pedidos', 'pedido_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene el seguimiento GPS';
  ELSIF to_regclass('public.pedido_estado_historial') IS NOT NULL THEN
    -- OJO: todo pedido tiene al menos una fila de historial (se
    -- inserta al crearlo con estado PENDIENTE). Solo bloquea si
    -- el pedido AVANZO alguna vez: por eso se busca un estado
    -- distinto de PENDIENTE, no "cualquier fila".
    EXECUTE
      'SELECT EXISTS (
         SELECT 1 FROM public.pedido_estado_historial h
          WHERE h.pedido_id = $1 AND h.estado <> ''PENDIENTE''
       )' INTO v_existe USING OLD.id;
    IF v_existe THEN
      v_detalle := 'tiene historial de estados';
    END IF;
  END IF;

  IF v_detalle IS NOT NULL THEN
    RAISE EXCEPTION 'Este pedido no se puede eliminar: % . Archivalo en vez de borrarlo.', v_detalle
      USING ERRCODE = 'P0001';
  END IF;

  -- En un trigger BEFORE DELETE, NEW es NULL: el estado a mirar
  -- es el de OLD (la fila que se esta por borrar).
  IF OLD.estado IS DISTINCT FROM 'PENDIENTE' THEN
    RAISE EXCEPTION 'Este pedido no se puede eliminar: ya no esta pendiente (%). Archivalo en vez de borrarlo.', OLD.estado
      USING ERRCODE = 'P0001';
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS pedidos_bloquear_borrado_con_historial ON public.pedidos;
CREATE TRIGGER pedidos_bloquear_borrado_con_historial
  BEFORE DELETE ON public.pedidos
  FOR EACH ROW
  EXECUTE FUNCTION public.bloquear_borrado_pedido_con_historial();

-- ------------------------------------------------------------
-- 4) BLOQUEAR EL BORRADO DE SUCURSALES CON MOVIMIENTOS
--    Una sucursal con pedidos, con duenos asignados, con
--    planillas o con rutas: se da de baja (activo = FALSE).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bloquear_borrado_sucursal_con_historial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_detalle TEXT;
BEGIN
  v_detalle := NULL;

  IF public.existe_fila_en('pedidos', 'sucursal_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene pedidos';
  ELSIF public.existe_fila_en('despacho_pollo', 'sucursal_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene despachos registrados';
  ELSIF public.existe_fila_en('sucursal_duenos', 'sucursal_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene duenos asignados';
  ELSIF public.existe_fila_en('planilla_ventas', 'sucursal_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene planillas de venta';
  ELSIF public.existe_fila_en('ruta_sucursales', 'sucursal_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene rutas asignadas';
  ELSIF public.existe_fila_en('transferencias_sucursal', 'sucursal_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene transferencias registradas';
  END IF;

  IF v_detalle IS NOT NULL THEN
    RAISE EXCEPTION 'Esta sucursal no se puede eliminar: % . Dasela de baja en vez de eliminarla.', v_detalle
      USING ERRCODE = 'P0001';
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS sucursales_bloquear_borrado_con_historial ON public.sucursales;
CREATE TRIGGER sucursales_bloquear_borrado_con_historial
  BEFORE DELETE ON public.sucursales
  FOR EACH ROW
  EXECUTE FUNCTION public.bloquear_borrado_sucursal_con_historial();

-- ------------------------------------------------------------
-- 5) BLOQUEAR EL BORRADO DE DUENOS CON ASIGNACIONES
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bloquear_borrado_dueno_con_historial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_detalle TEXT;
BEGIN
  v_detalle := NULL;

  IF public.existe_fila_en('sucursal_duenos', 'dueno_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene sucursales asignadas';
  ELSIF public.existe_fila_en('perfiles_usuario', 'dueno_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene usuarios de acceso asociados';
  ELSIF public.existe_fila_en('revisiones_dueno', 'dueno_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene revisiones registradas';
  END IF;

  IF v_detalle IS NOT NULL THEN
    RAISE EXCEPTION 'Este dueno no se puede eliminar: % . Daselo de baja en vez de eliminarlo.', v_detalle
      USING ERRCODE = 'P0001';
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS duenos_bloquear_borrado_con_historial ON public.duenos;
CREATE TRIGGER duenos_bloquear_borrado_con_historial
  BEFORE DELETE ON public.duenos
  FOR EACH ROW
  EXECUTE FUNCTION public.bloquear_borrado_dueno_con_historial();

-- ------------------------------------------------------------
-- 6) BLOQUEAR EL BORRADO DE PROVEEDORES CON MOVIMIENTOS
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bloquear_borrado_proveedor_con_historial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_detalle TEXT;
  v_existe BOOLEAN := FALSE;
BEGIN
  v_detalle := NULL;

  IF public.existe_fila_en('planilla_inventario', 'proveedor_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene movimientos en planillas de inventario';
  ELSIF public.existe_fila_en('planillas_compras_archivadas', 'proveedor_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene planillas de compra archivadas';
  ELSIF to_regclass('public.planillas_semanales_cerradas') IS NOT NULL THEN
    -- La llave es (tipo, entidad_id): hay que buscar las dos.
    EXECUTE
      'SELECT EXISTS (
         SELECT 1 FROM public.planillas_semanales_cerradas psc
          WHERE psc.tipo = ''compras'' AND psc.entidad_id = $1
       )' INTO v_existe USING OLD.id;
    IF v_existe THEN
      v_detalle := 'tiene planillas semanales cerradas';
    END IF;
  ELSIF public.existe_fila_en('inventario_avicola_movimientos', 'proveedor_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene movimientos de inventario';
  ELSIF public.existe_fila_en('inventario_avicola_apertura', 'proveedor_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene inventario abierto';
  ELSIF public.existe_fila_en('recepcion_pollo', 'proveedor_id', OLD.id::TEXT) THEN
    v_detalle := 'tiene recepciones registradas';
  END IF;

  IF v_detalle IS NOT NULL THEN
    RAISE EXCEPTION 'Este proveedor no se puede eliminar: % . Daselo de baja en vez de eliminarlo.', v_detalle
      USING ERRCODE = 'P0001';
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS proveedores_bloquear_borrado_con_historial ON public.proveedores;
CREATE TRIGGER proveedores_bloquear_borrado_con_historial
  BEFORE DELETE ON public.proveedores
  FOR EACH ROW
  EXECUTE FUNCTION public.bloquear_borrado_proveedor_con_historial();

NOTIFY pgrst, 'reload schema';

-- ============================================================
--  Comprobacion (una sola grilla)
-- ============================================================
SELECT 1 AS orden,
       'sucursales con baja logica' AS que,
       CASE
         WHEN (
           SELECT count(*) FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'sucursales'
              AND column_name = 'activo'
         ) = 1
           THEN 'OK: la sucursal se puede dar de baja (activo = FALSE)'
         ELSE 'FALTA: falta la columna activo en sucursales'
       END AS estado
UNION ALL
SELECT 2,
       'no se borran pedidos con historial',
       CASE
         WHEN (
           SELECT count(*) FROM pg_trigger tg
            WHERE NOT tg.tgisinternal
              AND tg.tgname = 'pedidos_bloquear_borrado_con_historial'
              AND tg.tgrelid = 'public.pedidos'::regclass
         ) = 1
           THEN 'OK: un pedido con recepcion, despacho, reporte o historial no se puede borrar'
         ELSE 'FALTA: el trigger de pedidos no quedo instalado'
       END
UNION ALL
SELECT 3,
       'no se borran sucursales con movimientos',
       CASE
         WHEN (
           SELECT count(*) FROM pg_trigger tg
            WHERE NOT tg.tgisinternal
              AND tg.tgname = 'sucursales_bloquear_borrado_con_historial'
              AND tg.tgrelid = 'public.sucursales'::regclass
         ) = 1
           THEN 'OK: una sucursal con pedidos, duenos, planillas o rutas no se puede borrar'
         ELSE 'FALTA: el trigger de sucursales no quedo instalado'
       END
UNION ALL
SELECT 4,
       'no se borran duenos con asignaciones',
       CASE
         WHEN (
           SELECT count(*) FROM pg_trigger tg
            WHERE NOT tg.tgisinternal
              AND tg.tgname = 'duenos_bloquear_borrado_con_historial'
              AND tg.tgrelid = 'public.duenos'::regclass
         ) = 1
           THEN 'OK: un dueno con sucursales o usuarios no se puede borrar'
         ELSE 'FALTA: el trigger de duenos no quedo instalado'
       END
UNION ALL
SELECT 5,
       'no se borran proveedores con movimientos',
       CASE
         WHEN (
           SELECT count(*) FROM pg_trigger tg
            WHERE NOT tg.tgisinternal
              AND tg.tgname = 'proveedores_bloquear_borrado_con_historial'
              AND tg.tgrelid = 'public.proveedores'::regclass
         ) = 1
           THEN 'OK: un proveedor con movimientos no se puede borrar'
         ELSE 'FALTA: el trigger de proveedores no quedo instalado'
       END
UNION ALL
SELECT 6,
       'las funciones de bloqueo existen',
       CASE
         WHEN (
           SELECT count(*) FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'bloquear_borrado_pedido_con_historial',
                'bloquear_borrado_sucursal_con_historial',
                'bloquear_borrado_dueno_con_historial',
                'bloquear_borrado_proveedor_con_historial',
                'existe_fila_en'
              )
         ) = 5
           THEN 'OK: las 4 protecciones y el helper estan instalados'
         ELSE 'FALTA: falta alguna proteccion'
       END
ORDER BY orden;
