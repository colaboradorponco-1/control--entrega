-- ============================================================
--  ARREGLAR EL BOTON "MANDAR A LA PAPELERA" DE LAS NOTIFICACIONES
-- ------------------------------------------------------------
--  PARA QUE SIRVA
--
--    Si ya corriste AVISOS_PAPELERA.sql y el boton "Mandar a la
--    papelera" todavia no hace nada (o dice "Could not find the
--    function ... in the schema cache"), corre ESTE script.
--
--    Hace tres cosas:
--
--      1) Agrega las columnas de la papelera (eliminado,
--         eliminado_en) y las de archivo (archivado, archivado_en)
--         si no existen. Es idempotente.
--
--      2) BORRA todas las versiones de las 6 funciones de la
--         bandeja y las vuelve a crear. Esto tapa el problema
--         mas comun: que quede una version vieja con otra firma
--         (por ejemplo p_id INT) y, al existir dos funciones con
--         el mismo nombre, PostgREST no sepa cual usar y tire
--         "could not choose the best candidate function".
--
--      3) Devuelve UNA sola grilla con el resultado.
--
--  QUE NO TOCA
--    - No borra avisos.
--    - No cambia los pedidos.
--    - No toca las evidencias.
--    - No le saca un aviso a nadie: todo es personal
--      (destinatario_usuario_id = auth.uid()).
--
--  REQUISITOS
--    - public.notificaciones (REPORTE_ENTREGA_ADMIN.sql)
--
--  Ejecutar en Supabase > SQL Editor.
--  Devuelve UNA sola grilla con el resultado (6 filas).
-- ============================================================

-- ------------------------------------------------------------
-- 1) Columnas: papelera (eliminado) y archivo (archivado)
-- ------------------------------------------------------------
ALTER TABLE public.notificaciones
  ADD COLUMN IF NOT EXISTS eliminado BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS eliminado_en TIMESTAMPTZ;

ALTER TABLE public.notificaciones
  ADD COLUMN IF NOT EXISTS archivado BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS archivado_en TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_notificaciones_eliminado
  ON public.notificaciones (destinatario_usuario_id, eliminado, creado_en DESC);

-- ------------------------------------------------------------
-- 2) Borrar TODAS las versiones de las funciones de la bandeja
--
--    Se borran por OID (no por firma) y con CASCADE: asi tambien
--    se va cualquier version vieja con otra firma, que es la que
--    confunde a PostgREST.
--
--    El helper va en plpgsql a proposito: una funcion LANGUAGE sql
--    se valida al crearse y, si menciona algo que todavia no
--    existe, el CREATE falla y se revierte TODO el script.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._borrar_funciones_papelera()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_oid OID;
  v_total INT := 0;
BEGIN
  FOR v_oid IN
    SELECT p.oid
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN (
         'archivar_notificacion',
         'restaurar_notificacion',
         'mover_notificacion_a_papelera',
         'restaurar_notificacion_de_papelera',
         'eliminar_notificacion_definitiva',
         'puede_gestionar_avisos'
       )
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s CASCADE', v_oid::regprocedure);
    v_total := v_total + 1;
  END LOOP;
  RETURN v_total;
END;
$$;

SELECT public._borrar_funciones_papelera();

-- ------------------------------------------------------------
-- 3) Helper: quien puede borrar un aviso definitivamente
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

-- ------------------------------------------------------------
-- 4) Archivar / restaurar (SOLO del usuario que lo hace)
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
-- 5) Papelera: mandar y restaurar (SOLO del usuario que lo hace)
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
-- 6) Eliminar de verdad: solo administrador o superadmin y
--    solo desde la papelera (y solo de SU propia fila).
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

-- ------------------------------------------------------------
-- 7) Permisos
--
--    En Supabase las funciones nuevas nacen con permiso para
--    anon, asi que hay que revocar PUBLIC y anon por separado.
-- ------------------------------------------------------------
REVOKE ALL ON FUNCTION public.puede_gestionar_avisos() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.archivar_notificacion(BIGINT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.restaurar_notificacion(BIGINT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mover_notificacion_a_papelera(BIGINT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.restaurar_notificacion_de_papelera(BIGINT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.eliminar_notificacion_definitiva(BIGINT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.puede_gestionar_avisos() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.archivar_notificacion(BIGINT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.restaurar_notificacion(BIGINT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mover_notificacion_a_papelera(BIGINT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.restaurar_notificacion_de_papelera(BIGINT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.eliminar_notificacion_definitiva(BIGINT) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 8) La politica de borrado: solo se borra desde la papelera
-- ------------------------------------------------------------
DROP POLICY IF EXISTS notificaciones_delete_archivadas ON public.notificaciones;
CREATE POLICY notificaciones_delete_archivadas ON public.notificaciones
  FOR DELETE TO authenticated
  USING (destinatario_usuario_id = auth.uid() AND eliminado IS TRUE);

REVOKE DELETE ON public.notificaciones FROM PUBLIC, anon;
GRANT DELETE ON public.notificaciones TO authenticated;

-- Sin esto, PostgREST sigue con el esquema viejo en memoria y
-- la app tira "Could not find the function ... in the schema cache".
NOTIFY pgrst, 'reload schema';

-- ------------------------------------------------------------
-- 9) Comprobacion: UNA sola grilla (6 filas)
-- ------------------------------------------------------------
SELECT 1 AS orden,
       'columnas de la papelera' AS que,
       CASE
         WHEN (
           SELECT count(*) FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'notificaciones'
              AND column_name IN ('eliminado', 'eliminado_en')
         ) = 2
           THEN 'OK: eliminado y eliminado_en existen'
         ELSE 'FALTA: hay ' || (
           SELECT count(*)::TEXT FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'notificaciones'
              AND column_name IN ('eliminado', 'eliminado_en')
         ) || ' de 2 columnas'
       END AS estado
UNION ALL
SELECT 2,
       'las 4 funciones de la papelera',
       CASE
         WHEN (
           SELECT count(DISTINCT p.proname) FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'mover_notificacion_a_papelera',
                'restaurar_notificacion_de_papelera',
                'eliminar_notificacion_definitiva',
                'archivar_notificacion'
              )
         ) = 4
           THEN 'OK: las 4 funciones existen'
         ELSE 'FALTA: existen ' || (
           SELECT count(DISTINCT p.proname)::TEXT FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'mover_notificacion_a_papelera',
                'restaurar_notificacion_de_papelera',
                'eliminar_notificacion_definitiva',
                'archivar_notificacion'
              )
         ) || ' de 4'
       END
UNION ALL
SELECT 3,
       'sin funciones duplicadas',
       CASE
         WHEN (
           SELECT count(*) FROM (
             SELECT p.proname
               FROM pg_proc p
               JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public'
                AND p.proname IN (
                  'archivar_notificacion',
                  'restaurar_notificacion',
                  'mover_notificacion_a_papelera',
                  'restaurar_notificacion_de_papelera',
                  'eliminar_notificacion_definitiva',
                  'puede_gestionar_avisos'
                )
              GROUP BY p.proname
             HAVING count(*) > 1
           ) d
         ) = 0
           THEN 'OK: hay una sola version de cada funcion'
         ELSE 'FALTA: hay funciones con el mismo nombre y distinta firma'
       END
UNION ALL
SELECT 4,
       'la firma correcta (p_id BIGINT)',
       CASE
         WHEN (
           SELECT count(*) FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'mover_notificacion_a_papelera',
                'restaurar_notificacion_de_papelera',
                'eliminar_notificacion_definitiva',
                'archivar_notificacion',
                'restaurar_notificacion'
              )
              AND pg_get_function_identity_arguments(p.oid) = 'p_id bigint'
         ) = 5
           THEN 'OK: las 5 funciones reciben p_id BIGINT'
         ELSE 'FALTA: hay ' || (
           SELECT count(*)::TEXT FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'mover_notificacion_a_papelera',
                'restaurar_notificacion_de_papelera',
                'eliminar_notificacion_definitiva',
                'archivar_notificacion',
                'restaurar_notificacion'
              )
              AND pg_get_function_identity_arguments(p.oid) = 'p_id bigint'
         ) || ' de 5 con la firma correcta'
       END
UNION ALL
SELECT 5,
       'todo es personal (nadie le saca un aviso a otro)',
       CASE
         WHEN (
           SELECT count(*) FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'archivar_notificacion',
                'restaurar_notificacion',
                'mover_notificacion_a_papelera',
                'restaurar_notificacion_de_papelera'
              )
              AND position('destinatario_usuario_id = auth.uid()'
                IN pg_get_functiondef(p.oid)) > 0
         ) = 4
           THEN 'OK: archivar, restaurar y la papelera solo tocan los avisos del usuario'
         ELSE 'FALTA: alguna de esas funciones no filtra por destinatario'
       END
UNION ALL
SELECT 6,
       'que hacer ahora',
       CASE
         WHEN (
           SELECT count(*) FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'notificaciones'
              AND column_name IN ('eliminado', 'eliminado_en')
         ) = 2
           THEN 'OK: recarga la app (Ctrl+F5). El boton "Mandar a la papelera" ya funciona y el aviso aparece en la pestana Papelera.'
         ELSE 'FALTA: no se pudieron agregar las columnas. Copia el error de este script y mandamelo.'
       END
ORDER BY 1;

-- El helper ya no se necesita.
DROP FUNCTION public._borrar_funciones_papelera();
