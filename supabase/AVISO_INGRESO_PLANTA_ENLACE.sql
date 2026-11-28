-- ============================================================
--  AVISO DE INGRESO DE PLANTA CON ENLACE AL RECIBO
-- ------------------------------------------------------------
--  QUE PROBLEMA RESUELVE
--
--    El trigger notificar_ingreso_planta() ya avisa al
--    administrador y al superadministrador cuando entra pollo
--    a planta. Pero el aviso solo decía "Se registro el recibo
--    X del proveedor Y..." en texto: para consultar o imprimir
--    ese comprobante, el admin tenia que entrar a Ingresos y
--    buscar el numero de recibo a mano, y ademas la pantalla
--    arranca filtrando por la fecha de hoy, asi que un ingreso
--    de ayer ni aparecia.
--
--    QUE HACE ESTE SCRIPT
--      1) Agrega la columna referencia_numero a las
--         notificaciones (idempotente).
--      2) Recrea la funcion notificar_ingreso_planta() con
--         ese dato: el aviso guarda el numero de recibo.
--      3) Deja el trigger igual que estaba (AFTER INSERT en
--         public.recepcion_pollo).
--
--  REQUISITOS
--    - public.notificaciones  (REPORTE_ENTREGA_ADMIN.sql)
--    - public.recepcion_pollo (instalar.sql)
--    - El script ACCESO_IMPRESION_RECEPCIONES_ADMIN.sql ya
--      corrido (este lo complementa, no lo reemplaza).
--
--  IMPORTANTE
--    Si volves a correr ACCESO_IMPRESION_RECEPCIONES_ADMIN.sql
--    DESPUES de este, ese script recrea la funcion sin la
--    columna referencia_numero. Vuelve a correr este archivo
--    para dejarla como corresponde.
--
--  Es idempotente: se puede correr las veces que haga falta.
--  No borra avisos existentes ni toca los pedidos ni los
--  ingresos ya registrados.
--
--  Ejecutar en Supabase > SQL Editor.
--  Devuelve UNA sola grilla con el resultado (5 filas).
-- ============================================================

-- ------------------------------------------------------------
-- 1) Columna donde se guarda el numero de recibo
-- ------------------------------------------------------------
ALTER TABLE public.notificaciones
  ADD COLUMN IF NOT EXISTS referencia_numero TEXT;

COMMENT ON COLUMN public.notificaciones.referencia_numero IS
  'Numero de recibo o nota del evento que origino el aviso. Se usa para abrir la pantalla con el registro exacto (por ejemplo, ingresos de planta).';

-- ------------------------------------------------------------
-- 2) Trigger del aviso de ingreso de planta
--
--    Es plpgsql a proposito: si alguna tabla o columna de las
--    que consulta todavia no existe en la base, el CREATE
--    FUNCTION no falla (se valida recien cuando se usa) y el
--    resto del script sigue.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notificar_ingreso_planta()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_operador_nombre TEXT;
  v_proveedor_nombre TEXT;
BEGIN
  SELECT pu.nombre_completo
    INTO v_operador_nombre
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid();

  IF to_regclass('public.proveedores') IS NOT NULL THEN
    SELECT p.nombre
      INTO v_proveedor_nombre
      FROM public.proveedores p
     WHERE p.id = NEW.proveedor_id;
  END IF;

  INSERT INTO public.notificaciones (
    tipo, tipo_notificacion, titulo, mensaje,
    origen_usuario_id, origen_nombre, destinatario_usuario_id,
    referencia_numero
  )
  SELECT
    'RECEPCION_PLANTA',
    'INFO',
    'Nuevo ingreso de planta',
    'Se registró el recibo ' || COALESCE(NEW.numero_recibo, 'sin número')
      || ' del proveedor ' || COALESCE(v_proveedor_nombre, 'sin nombre')
      || ': ' || COALESCE(NEW.unidades, 0) || ' unidades, '
      || COALESCE(NEW.kilos, 0) || ' kg, total Bs '
      || COALESCE(NEW.total_monto, 0) || '.',
    auth.uid(),
    v_operador_nombre,
    pu.usuario_id,
    NEW.numero_recibo
  FROM public.perfiles_usuario pu
  JOIN public.roles r ON r.id = pu.rol_id
  WHERE r.nombre IN ('administrador', 'superadministrador', 'superadmin')
    AND COALESCE(to_jsonb(pu)->>'activo', 'true') <> 'false'
    AND pu.usuario_id IS NOT NULL;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notificar_ingreso_planta
  ON public.recepcion_pollo;
CREATE TRIGGER notificar_ingreso_planta
  AFTER INSERT ON public.recepcion_pollo
  FOR EACH ROW
  EXECUTE FUNCTION public.notificar_ingreso_planta();

REVOKE ALL ON FUNCTION public.notificar_ingreso_planta()
  FROM PUBLIC, anon, authenticated;

-- Sin esto, PostgREST sigue con el esquema viejo en memoria.
NOTIFY pgrst, 'reload schema';

-- ============================================================
--  Comprobacion (una sola grilla, SIEMPRE 5 filas)
-- ============================================================
SELECT 1 AS orden,
       'columna referencia_numero' AS que,
       CASE
         WHEN (
           SELECT count(*) FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'notificaciones'
              AND column_name = 'referencia_numero'
         ) = 1
           THEN 'OK: la columna existe'
         ELSE 'FALTA: no se pudo crear la columna'
       END AS estado
UNION ALL
SELECT 2,
       'el aviso guarda el numero de recibo',
       CASE
         WHEN (
           SELECT count(*)
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'notificar_ingreso_planta'
              AND position('referencia_numero' IN pg_get_functiondef(p.oid)) > 0
         ) = 1
           THEN 'OK: la función escribe el numero de recibo en el aviso'
         ELSE 'FALTA: la función no guarda el numero de recibo'
       END
UNION ALL
SELECT 3,
       'el trigger sigue activo',
       CASE
         WHEN (
           SELECT count(*)
             FROM pg_trigger t
             JOIN pg_class c ON c.oid = t.tgrelid
             JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = 'recepcion_pollo'
              AND t.tgname = 'notificar_ingreso_planta'
              AND NOT t.tgisinternal
         ) = 1
           THEN 'OK: cada ingreso nuevo genera el aviso'
         ELSE 'FALTA: el trigger no esta activo'
       END
UNION ALL
SELECT 4,
       'a quien le llega',
       CASE
         WHEN (
           SELECT count(*)
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'notificar_ingreso_planta'
              AND position('administrador' IN pg_get_functiondef(p.oid)) > 0
              AND position('superadministrador' IN pg_get_functiondef(p.oid)) > 0
         ) = 1
           THEN 'OK: le llega al administrador y al superadministrador'
         ELSE 'FALTA: revisa a que roles se avisa'
       END
UNION ALL
SELECT 5,
       'avisos de ingreso ya guardados',
       CASE
         WHEN (
           SELECT count(*) FROM public.notificaciones
            WHERE tipo = 'RECEPCION_PLANTA'
              AND referencia_numero IS NOT NULL
         ) > 0
           THEN 'OK: hay ' || (
             SELECT count(*)::TEXT FROM public.notificaciones
              WHERE tipo = 'RECEPCION_PLANTA'
                AND referencia_numero IS NOT NULL
           ) || ' aviso(s) con el numero de recibo guardado'
         ELSE 'AVISO: todavia no hay avisos de ingreso con el numero de recibo (normal si no se registro ningun ingreso desde que se aplico este script)'
       END
ORDER BY orden;
