-- ============================================================
--  FIX 1/3 - CHECK de public.notificaciones.tipo_notificacion
-- ============================================================
--  BUG: el CHECK de la columna tipo_notificacion solo permite 6
--  valores:
--    INFO, REVISION, MULTA, ALERTA, REPORTE_ENTREGA, PEDIDO
--  Los tipos que usa la app (OBSERVACION, REPORTE_ROSTICERO,
--  PEDIDO_APROBADO, PEDIDO_LISTO, PEDIDO_EN_CAMINO,
--  PEDIDO_CANCELADO, PEDIDO_RECHAZADO, RECEPCION_PEDIDO,
--  RECEPCION_FALTANTES, REPORTE_ENTREGA_PENDIENTE_DUENO) NO
--  entran en esa lista, asi que cualquier INSERT con esos tipos
--  falla y el aviso se pierde.
--
--  QUE HACE ESTE SCRIPT:
--    1. Normaliza a 'INFO' los valores que no estan en la lista
--       nueva (hoy deberian ser 0; el script lo reporta).
--    2. Borra TODOS los CHECK de esa columna. No se asume el
--       nombre: se buscan por nombre y por columna, asi que
--       funciona aunque se hayan creado con nombres distintos.
--    3. Recrea el CHECK con los 16 tipos que usa la app.
--
--  Es idempotente: se puede correr las veces que haga falta.
--  No toca pedidos, usuarios ni el contenido de los avisos.
--
--  Ejecutar en Supabase > SQL Editor.
--  Devuelve UNA sola grilla con el resultado.
-- ============================================================

CREATE OR REPLACE FUNCTION public._fix_tipos_notificacion()
RETURNS TABLE (orden INT, seccion TEXT, detalle TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_columna INT;
  v_nombre TEXT;
  v_normalizadas INT := 0;
  v_quitados INT := 0;
  v_def TEXT;
BEGIN
  -- 0) La columna tiene que existir (la app la usa siempre).
  SELECT attnum INTO v_columna
    FROM pg_attribute
   WHERE attrelid = 'public.notificaciones'::regclass
     AND attname = 'tipo_notificacion'
     AND NOT attisdropped;

  IF v_columna IS NULL THEN
    RETURN QUERY
      SELECT 1, 'columna tipo_notificacion',
             'FALTA: public.notificaciones no tiene la columna tipo_notificacion';
    RETURN;
  END IF;

  -- 1) Normalizar. Los 16 tipos conocidos quedan igual de siempre;
  --    solo se corrigen los valores que no existen en la lista.
  UPDATE public.notificaciones
     SET tipo_notificacion = 'INFO'
   WHERE tipo_notificacion IS NULL
      OR tipo_notificacion NOT IN (
           'INFO', 'REVISION', 'MULTA', 'ALERTA', 'OBSERVACION',
           'REPORTE_ENTREGA', 'REPORTE_ENTREGA_PENDIENTE_DUENO', 'REPORTE_ROSTICERO',
           'PEDIDO', 'PEDIDO_PENDIENTE', 'PEDIDO_APROBADO', 'PEDIDO_EN_PREPARACION',
           'PEDIDO_LISTO', 'PEDIDO_EN_CAMINO', 'PEDIDO_CANCELADO', 'PEDIDO_RECHAZADO',
           'PEDIDO_ENTREGADO',
           'RECEPCION_PEDIDO', 'RECEPCION_FALTANTES'
         );
  GET DIAGNOSTICS v_normalizadas = ROW_COUNT;

  -- 2) Borrar todos los CHECK de esa columna (puede haber mas de
  --    uno y con nombres distintos).
  FOR v_nombre IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'public.notificaciones'::regclass
       AND c.contype = 'c'
       AND (
            c.conname = 'notificaciones_tipo_notificacion_check'
         OR c.conkey = ARRAY[v_columna]::smallint[]
         OR pg_get_constraintdef(c.oid) ILIKE '%tipo_notificacion%'
       )
  LOOP
    EXECUTE format('ALTER TABLE public.notificaciones DROP CONSTRAINT %I', v_nombre);
    v_quitados := v_quitados + 1;
  END LOOP;

  -- 3) Recrear el CHECK con la lista completa.
  ALTER TABLE public.notificaciones
    ADD CONSTRAINT notificaciones_tipo_notificacion_check
    CHECK (tipo_notificacion IN (
             'INFO', 'REVISION', 'MULTA', 'ALERTA', 'OBSERVACION',
             'REPORTE_ENTREGA', 'REPORTE_ENTREGA_PENDIENTE_DUENO', 'REPORTE_ROSTICERO',
             'PEDIDO', 'PEDIDO_PENDIENTE', 'PEDIDO_APROBADO', 'PEDIDO_EN_PREPARACION',
             'PEDIDO_LISTO', 'PEDIDO_EN_CAMINO', 'PEDIDO_CANCELADO', 'PEDIDO_RECHAZADO',
             'PEDIDO_ENTREGADO',
             'RECEPCION_PEDIDO', 'RECEPCION_FALTANTES'
           ));

  SELECT pg_get_constraintdef(c.oid) INTO v_def
    FROM pg_constraint c
   WHERE c.conrelid = 'public.notificaciones'::regclass
     AND c.conname = 'notificaciones_tipo_notificacion_check';

  RETURN QUERY
    SELECT 1, 'check recreado',
           'notificaciones_tipo_notificacion_check: ' || COALESCE(v_def, 'no se pudo leer');
  RETURN QUERY
    SELECT 2, 'checks viejos eliminados', v_quitados::TEXT;
  RETURN QUERY
    SELECT 3, 'filas normalizadas a INFO', v_normalizadas::TEXT;
  RETURN QUERY
    SELECT 4, 'tipos en uso',
           COALESCE(
             (
               SELECT string_agg(
                        t.tipo_notificacion || ': ' || t.total::TEXT,
                        ' | ' ORDER BY t.tipo_notificacion
                      )
                 FROM (
                   SELECT tipo_notificacion, count(*) AS total
                     FROM public.notificaciones
                    GROUP BY tipo_notificacion
                 ) t
             ),
             'sin avisos'
           );
END;
$$;

SELECT * FROM public._fix_tipos_notificacion();

DROP FUNCTION public._fix_tipos_notificacion();
