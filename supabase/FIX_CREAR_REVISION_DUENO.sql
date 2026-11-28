-- ============================================================
--  FIX 3/3 - public.crear_revision_dueno (versiones viejas)
-- ============================================================
--  BUG: existen 5 versiones VIEJAS de esta RPC en los scripts
--  historicos (NOTIFICACIONES_ENRIQUECIDAS.sql, NOTIFICACIONES_AREAS.sql,
--  AYUDANTE_AREAS.sql, AYUDANTE_VIDEOS.sql y REVISIONES_DUENO.sql).
--  Todas hacen lo mismo:
--
--    SELECT usuario_id INTO v_usuario_id
--      FROM public.perfiles_usuario
--     WHERE dueno_id = p_dueno_id
--     LIMIT 1;
--
--  Sin filtrar el rol ni el estado: el aviso puede terminar en la
--  cuenta de un ayudante, un rosticero o un usuario desactivado
--  que comparta dueno_id. Ademas no reciben p_ayudante_usuario_id,
--  asi que rompen el flujo de revisiones (el superadmin asigna, el
--  ayudante envia la evidencia, el dueno la recibe).
--
--  La version VIVA es la de FLUJO_REVISIONES_AYUDANTE.sql:
--  13 argumentos, con p_ayudante_usuario_id, y busca al dueno
--  filtrando rol = 'dueno' y activo.
--
--  QUE HACE ESTE SCRIPT:
--    1. Comprueba que la version viva exista. Si no existe, NO
--       borra nada (para no dejar la app sin RPC) y avisa que hay
--       que correr FLUJO_REVISIONES_AYUDANTE.sql.
--    2. Borra todas las sobrecargas viejas que queden.
--    3. Comprueba que la version viva filtra rol y usuario activo.
--
--  Es idempotente: se puede correr las veces que haga falta.
--  No toca la tabla revisiones_dueno ni sus avisos.
--
--  Ejecutar en Supabase > SQL Editor.
--  Devuelve UNA sola grilla con el resultado.
-- ============================================================

CREATE OR REPLACE FUNCTION public._fix_crear_revision_dueno()
RETURNS TABLE (orden INT, seccion TEXT, detalle TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_oid OID;
  v_sig TEXT;
  v_borradas INT := 0;
  v_viva TEXT := 'p_dueno_id bigint, p_titulo text, p_descripcion text, p_tipo text, p_sucursal_id bigint, p_area_atencion_cliente boolean, p_area_personal boolean, p_area_comida boolean, p_area_limpieza boolean, p_area_infraestructura boolean, p_documento_url text, p_monto_multa numeric, p_ayudante_usuario_id uuid';
  v_cantidad INT := 0;
  v_def TEXT;
BEGIN
  -- 1) Cuantas versiones hay y si la viva esta.
  SELECT count(*) INTO v_cantidad
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname = 'crear_revision_dueno';

  IF NOT EXISTS (
    SELECT 1
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'crear_revision_dueno'
       AND pg_get_function_identity_arguments(p.oid) = v_viva
  ) THEN
    RETURN QUERY
      SELECT 1, 'version viva',
             'FALTA: no existe la version de 13 argumentos. Corre primero '
             || 'supabase/FLUJO_REVISIONES_AYUDANTE.sql (no se borro nada)';
    RETURN QUERY
      SELECT 2, 'versiones en la base', v_cantidad::TEXT;
    RETURN;
  END IF;

  -- 2) Borrar todas las sobrecargas viejas (las que no son la viva).
  FOR v_oid, v_sig IN
    SELECT p.oid, pg_get_function_identity_arguments(p.oid)
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'crear_revision_dueno'
       AND pg_get_function_identity_arguments(p.oid) <> v_viva
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s CASCADE', v_oid::regprocedure);
    v_borradas := v_borradas + 1;
  END LOOP;

  SELECT pg_get_functiondef(p.oid) INTO v_def
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname = 'crear_revision_dueno'
     AND pg_get_function_identity_arguments(p.oid) = v_viva;

  RETURN QUERY
    SELECT 1, 'version viva',
           'OK: queda una sola version, con p_ayudante_usuario_id';
  RETURN QUERY
    SELECT 2, 'versiones viejas borradas', v_borradas::TEXT;
  RETURN QUERY
    SELECT 3, 'filtra dueno activo',
           CASE
             WHEN v_def IS NOT NULL
              AND position('activo IS NOT FALSE' IN v_def) > 0
              AND position('dueno' IN v_def) > 0
              AND position('r.nombre' IN v_def) > 0
               THEN 'OK: busca al dueno filtrando rol y usuario activo'
             ELSE 'AVISO: revisa que la version viva filtre rol y activo'
           END;
  SELECT count(*) INTO v_cantidad
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname = 'crear_revision_dueno';

  RETURN QUERY
    SELECT 4, 'versiones en la base (antes / ahora)',
           v_cantidad::TEXT || ' / ' || (
             SELECT count(*)::TEXT
               FROM pg_proc p
               JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public'
                AND p.proname = 'crear_revision_dueno'
           );
END;
$$;

SELECT * FROM public._fix_crear_revision_dueno();

DROP FUNCTION public._fix_crear_revision_dueno();
