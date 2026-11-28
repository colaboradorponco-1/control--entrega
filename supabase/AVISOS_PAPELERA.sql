-- ============================================================
--  PAPELERA EN LOS AVISOS
-- ------------------------------------------------------------
--  QUE PROBLEMA RESUELVE
--
--    "Eliminar" un aviso lo BORRABA de la base, sin vuelta
--    atras. Si te equivocabas, el aviso (y la evidencia que
--    referenciaba: foto, firma, faltantes) se perdia para
--    siempre. Ahora "Eliminar" manda el aviso a la PAPELERA:
--    deja de estar visible, pero se puede restaurar.
--
--  REGLA DEL SISTEMA (importante)
--
--    La bandeja es de cada uno. TODOS los estados son
--    personales:
--
--      Activo      -> esta en mi bandeja
--      Archivado   -> lo archive yo (solo me afecta a mi)
--      Papelera    -> lo mande yo a la papelera (lo puedo
--                     restaurar)
--
--    No existe ningun estado global. A nadie le sacan un
--    aviso de su bandeja sin su permiso. Cuando un evento se
--    cierra (por ejemplo, el admin aprueba un pedido), el
--    trigger AVISOS_PEDIDOS_COMPLETOS.sql solo marca el aviso
--    como "leido" para todos, pero el aviso SIGUE en la
--    bandeja de cada uno y cada uno lo archiva si quiere.
--
--  Requiere:
--    - public.notificaciones  (REPORTE_ENTREGA_ADMIN.sql)
--    - public.archivado       (ARCHIVAR_ELIMINAR_AVISOS.sql)
--
--  Es idempotente: se puede correr las veces que haga falta.
--  No borra avisos existentes ni toca los pedidos.
--
--  Ejecutar en Supabase > SQL Editor.
--  Devuelve UNA sola grilla con el resultado (6 filas).
-- ============================================================

-- ------------------------------------------------------------
-- 1) Columnas de la papelera
-- ------------------------------------------------------------
ALTER TABLE public.notificaciones
  ADD COLUMN IF NOT EXISTS eliminado BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS eliminado_en TIMESTAMPTZ;

-- Red de seguridad: el script ARCHIVAR_ELIMINAR_AVISOS.sql es el
-- que crea "archivado". Si no se corrio, esta linea lo resuelve
-- (es idempotente: si ya existe, no hace nada).
ALTER TABLE public.notificaciones
  ADD COLUMN IF NOT EXISTS archivado BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS archivado_en TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_notificaciones_eliminado
  ON public.notificaciones (destinatario_usuario_id, eliminado, creado_en DESC);

-- ------------------------------------------------------------
-- 2) Helper: quien puede borrar un aviso definitivamente
--
--    OJO IMPORTANTE: esta funcion va en plpgsql y no en sql a
--    proposito. Una funcion LANGUAGE sql se VALIDA al crearla:
--    si alguna columna que menciona todavia no existe (por
--    ejemplo perfiles_usuario.activo), el CREATE FUNCTION falla
--    y se revierte TODO el script, dejando la app sin ninguna
--    funcion (error "Could not find the function ... in the
--    schema cache"). Con plpgsql el cuerpo se valida recien
--    cuando se usa, y ademas el SQL es dinamico: si la columna
--    "activo" no esta, se consulta sin ese filtro y listo.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.puede_gestionar_avisos()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existe       BOOLEAN := FALSE;
  v_oid         REGCLASS;
  v_tiene_activo BOOLEAN := FALSE;
BEGIN
  v_oid := to_regclass('public.perfiles_usuario');
  IF v_oid IS NULL OR to_regclass('public.roles') IS NULL THEN
    RETURN FALSE;
  END IF;

  -- ¿La columna "activo" existe? (viene de USUARIOS_ACTIVO.sql)
  SELECT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_attribute a
     WHERE a.attrelid = v_oid
       AND a.attname = 'activo'
       AND a.attnum > 0
       AND NOT a.attisdropped
  ) INTO v_tiene_activo;

  IF v_tiene_activo THEN
    EXECUTE '
      SELECT EXISTS (
        SELECT 1
          FROM public.perfiles_usuario pu
          JOIN public.roles r ON r.id = pu.rol_id
         WHERE pu.usuario_id = auth.uid()
           AND r.nombre IN (''administrador'', ''superadministrador'', ''superadmin'')
           AND pu.activo IS NOT FALSE
      )' INTO v_existe;
  ELSE
    EXECUTE '
      SELECT EXISTS (
        SELECT 1
          FROM public.perfiles_usuario pu
          JOIN public.roles r ON r.id = pu.rol_id
         WHERE pu.usuario_id = auth.uid()
           AND r.nombre IN (''administrador'', ''superadministrador'', ''superadmin'')
      )' INTO v_existe;
  END IF;

  RETURN v_existe;
END;
$$;

REVOKE ALL ON FUNCTION public.puede_gestionar_avisos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.puede_gestionar_avisos() TO authenticated, service_role;

-- ------------------------------------------------------------
-- 3) Archivar / restaurar (SOLO del usuario que lo hace)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.archivar_notificacion(p_id BIGINT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actualizado BOOLEAN;
BEGIN
  UPDATE public.notificaciones
     SET archivado = TRUE,
         archivado_en = COALESCE(archivado_en, now())
   WHERE id = p_id
     AND destinatario_usuario_id = auth.uid()
     AND eliminado IS NOT TRUE
  RETURNING TRUE INTO v_actualizado;

  RETURN COALESCE(v_actualizado, FALSE);
END;
$$;

CREATE OR REPLACE FUNCTION public.restaurar_notificacion(p_id BIGINT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actualizado BOOLEAN;
BEGIN
  UPDATE public.notificaciones
     SET archivado = FALSE,
         archivado_en = NULL
   WHERE id = p_id
     AND destinatario_usuario_id = auth.uid()
     AND archivado IS TRUE
  RETURNING TRUE INTO v_actualizado;

  RETURN COALESCE(v_actualizado, FALSE);
END;
$$;

-- ------------------------------------------------------------
-- 4) Papelera: mandar y restaurar (SOLO del usuario que lo hace)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mover_notificacion_a_papelera(p_id BIGINT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actualizado BOOLEAN;
BEGIN
  UPDATE public.notificaciones
     SET eliminado = TRUE,
         eliminado_en = now()
   WHERE id = p_id
     AND destinatario_usuario_id = auth.uid()
  RETURNING TRUE INTO v_actualizado;

  RETURN COALESCE(v_actualizado, FALSE);
END;
$$;

CREATE OR REPLACE FUNCTION public.restaurar_notificacion_de_papelera(p_id BIGINT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actualizado BOOLEAN;
BEGIN
  UPDATE public.notificaciones
     SET eliminado = FALSE,
         eliminado_en = NULL
   WHERE id = p_id
     AND destinatario_usuario_id = auth.uid()
     AND eliminado IS TRUE
  RETURNING TRUE INTO v_actualizado;

  RETURN COALESCE(v_actualizado, FALSE);
END;
$$;

-- ------------------------------------------------------------
-- 5) Eliminar de verdad: solo administrador o superadmin y
--    solo desde la papelera (y solo de SU propia fila: a las
--    demas personas que tambien lo tienen les sigue apareciendo).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.eliminar_notificacion_definitiva(p_id BIGINT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_borrado BOOLEAN;
BEGIN
  IF NOT public.puede_gestionar_avisos() THEN
    RAISE EXCEPTION 'Solo el administrador o el superadministrador pueden eliminar avisos.'
      USING ERRCODE = 'P0001';
  END IF;

  DELETE FROM public.notificaciones
   WHERE id = p_id
     AND destinatario_usuario_id = auth.uid()
     AND eliminado IS TRUE
  RETURNING TRUE INTO v_borrado;

  RETURN COALESCE(v_borrado, FALSE);
END;
$$;

-- Permisos: en Supabase las funciones nuevas nacen con permiso
-- automatico para anon, asi que hay que revocar PUBLIC y anon.
REVOKE ALL ON FUNCTION public.archivar_notificacion(BIGINT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.restaurar_notificacion(BIGINT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mover_notificacion_a_papelera(BIGINT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.restaurar_notificacion_de_papelera(BIGINT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.eliminar_notificacion_definitiva(BIGINT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.archivar_notificacion(BIGINT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.restaurar_notificacion(BIGINT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mover_notificacion_a_papelera(BIGINT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.restaurar_notificacion_de_papelera(BIGINT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.eliminar_notificacion_definitiva(BIGINT) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 6) La politica de borrado: ahora solo se puede borrar desde
--    la papelera (antes se borraba cualquier aviso archivado).
-- ------------------------------------------------------------
DROP POLICY IF EXISTS notificaciones_delete_archivadas ON public.notificaciones;
CREATE POLICY notificaciones_delete_archivadas ON public.notificaciones
  FOR DELETE TO authenticated
  USING (destinatario_usuario_id = auth.uid() AND eliminado IS TRUE);

-- Sin esto, PostgREST sigue con el esquema viejo en memoria y
-- la app tira "Could not find the function ... in the schema cache".
NOTIFY pgrst, 'reload schema';

-- ============================================================
--  Comprobacion (una sola grilla, SIEMPRE 6 filas)
-- ============================================================
SELECT 1 AS orden,
       'columnas de la papelera' AS que,
       CASE
         WHEN (
           SELECT count(*) FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'notificaciones'
              AND column_name IN ('eliminado', 'eliminado_en')
         ) = 2
           THEN 'OK: la papelera esta lista'
         ELSE 'FALTA: hay ' || (
           SELECT count(*)::TEXT FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'notificaciones'
              AND column_name IN ('eliminado', 'eliminado_en')
         ) || ' de 2 columnas'
       END AS estado
UNION ALL
SELECT 2,
       'las 6 funciones de la bandeja',
       CASE
         WHEN (
           SELECT count(DISTINCT p.proname) FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'archivar_notificacion', 'restaurar_notificacion',
                'mover_notificacion_a_papelera', 'restaurar_notificacion_de_papelera',
                'eliminar_notificacion_definitiva', 'puede_gestionar_avisos'
              )
         ) = 6
           THEN 'OK: las 6 funciones existen (la papelera ya funciona)'
         ELSE 'FALTA: existen ' || (
           SELECT count(DISTINCT p.proname)::TEXT FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'archivar_notificacion', 'restaurar_notificacion',
                'mover_notificacion_a_papelera', 'restaurar_notificacion_de_papelera',
                'eliminar_notificacion_definitiva', 'puede_gestionar_avisos'
              )
         ) || ' de 6 funciones. FALTAN: ' || (
           SELECT string_agg(x.nombre, ', ')
             FROM unnest(ARRAY[
               'archivar_notificacion', 'restaurar_notificacion',
               'mover_notificacion_a_papelera', 'restaurar_notificacion_de_papelera',
               'eliminar_notificacion_definitiva', 'puede_gestionar_avisos'
             ]) AS x(nombre)
            WHERE NOT EXISTS (
              SELECT 1 FROM pg_proc p
               JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname = 'public' AND p.proname = x.nombre
            )
         )
       END
UNION ALL
SELECT 3,
       'todo es personal (nadie le saca un aviso a otro)',
       CASE
         WHEN (
           SELECT count(*) FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'archivar_notificacion', 'restaurar_notificacion',
                'mover_notificacion_a_papelera', 'restaurar_notificacion_de_papelera'
              )
              AND position('destinatario_usuario_id = auth.uid()'
                IN pg_get_functiondef(p.oid)) > 0
         ) = 4
           THEN 'OK: archivar, restaurar y la papelera solo tocan los avisos del usuario'
         ELSE 'FALTA: alguna de esas funciones no filtra por destinatario'
       END
UNION ALL
SELECT 4,
       'eliminar definitivo sale de la papelera',
       CASE
         WHEN (
           SELECT count(*) FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'eliminar_notificacion_definitiva'
              AND position('eliminado IS TRUE' IN pg_get_functiondef(p.oid)) > 0
              AND position('puede_gestionar_avisos' IN pg_get_functiondef(p.oid)) > 0
         ) >= 1
           THEN 'OK: solo admin y superadmin borran, y solo desde la papelera'
         ELSE 'FALTA: el borrado no esta protegido'
       END
UNION ALL
SELECT 5,
       'anon bloqueado',
       CASE
         WHEN (
           SELECT count(*)
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'archivar_notificacion', 'restaurar_notificacion',
                'mover_notificacion_a_papelera', 'restaurar_notificacion_de_papelera',
                'eliminar_notificacion_definitiva', 'puede_gestionar_avisos'
              )
              AND has_function_privilege('anon', p.oid, 'EXECUTE')
         ) = 0
           THEN 'OK: anon no puede ejecutar ninguna de estas funciones'
         ELSE 'AVISO: anon todavia puede ejecutar alguna funcion'
       END
UNION ALL
SELECT 6,
       'borrado solo desde la papelera',
       CASE
         WHEN (
           SELECT count(*) FROM pg_policies
            WHERE schemaname = 'public'
              AND tablename = 'notificaciones'
              AND policyname = 'notificaciones_delete_archivadas'
              AND qual LIKE '%eliminado IS TRUE%'
         ) = 1
           THEN 'OK: la politica de borrado exige que el aviso este en la papelera'
         ELSE 'FALTA: la politica de borrado no exige la papelera'
       END
ORDER BY orden;
