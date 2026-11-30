-- Refuerza el bloqueo de cuentas desactivadas sin cambiar los permisos
-- funcionales de los usuarios activos.
-- Ejecutar manualmente en Supabase SQL Editor despues de USUARIOS_ACTIVO.sql.
-- No revoca JWT de Supabase Auth; RLS impide nuevas operaciones protegidas.
-- El acceso anonimo a buckets configurados como publicos no cambia.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'perfiles_usuario'
       AND column_name = 'activo'
  ) THEN
    RAISE EXCEPTION 'Falta public.perfiles_usuario.activo. Ejecuta primero USUARIOS_ACTIVO.sql.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relname = 'perfiles_usuario'
       AND t.tgname = 'perfiles_proteger_campos'
       AND t.tgenabled IN ('O', 'A')
       AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'No se encontro el trigger perfiles_proteger_campos en public.perfiles_usuario.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'storage'
       AND c.relname = 'objects'
       AND c.relrowsecurity IS TRUE
  ) THEN
    RAISE EXCEPTION 'No se encontro RLS habilitado en storage.objects.';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind IN ('r', 'p')
       AND c.relrowsecurity IS FALSE
       AND (
         has_table_privilege('authenticated', c.oid, 'SELECT')
         OR has_table_privilege('authenticated', c.oid, 'INSERT')
         OR has_table_privilege('authenticated', c.oid, 'UPDATE')
         OR has_table_privilege('authenticated', c.oid, 'DELETE')
       )
  ) THEN
    RAISE EXCEPTION 'Hay tablas public con permisos para authenticated y RLS deshabilitado. No se aplicaron cambios; revisa esas tablas antes.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_user_activo()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET row_security TO 'off'
AS $function$
  SELECT COALESCE((
    SELECT p.activo
      FROM public.perfiles_usuario p
     WHERE p.usuario_id = auth.uid()
     LIMIT 1
  ), FALSE);
$function$;

REVOKE ALL ON FUNCTION public.get_user_activo() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_activo() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_user_rol()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
           WHEN r.nombre = 'superadministrador' THEN 'administrador'
           ELSE r.nombre
         END
    FROM public.perfiles_usuario p
    JOIN public.roles r ON r.id = p.rol_id
   WHERE p.usuario_id = auth.uid()
     AND p.activo IS TRUE
   LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.get_user_rol_exacto()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT r.nombre
    FROM public.perfiles_usuario p
    JOIN public.roles r ON r.id = p.rol_id
   WHERE p.usuario_id = auth.uid()
     AND p.activo IS TRUE
   LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.get_user_es_superadmin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.perfiles_usuario p
      JOIN public.roles r ON r.id = p.rol_id
     WHERE p.usuario_id = auth.uid()
       AND p.activo IS TRUE
       AND r.nombre IN ('superadmin', 'superadministrador')
  );
$function$;

CREATE OR REPLACE FUNCTION public.es_superadmin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.perfiles_usuario p
      JOIN public.roles r ON r.id = p.rol_id
     WHERE p.usuario_id = auth.uid()
       AND p.activo IS TRUE
       AND r.nombre = 'superadmin'
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_user_es_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.perfiles_usuario p
      JOIN public.roles r ON r.id = p.rol_id
     WHERE p.usuario_id = auth.uid()
       AND p.activo IS TRUE
       AND r.nombre = 'administrador'
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_user_es_dueno()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.get_user_activo() IS TRUE
     AND public.get_user_rol() = 'dueno'
     AND EXISTS (
       SELECT 1
         FROM public.perfiles_usuario p
         JOIN public.duenos d ON d.id = p.dueno_id
        WHERE p.usuario_id = auth.uid()
          AND p.activo IS TRUE
          AND d.activo IS TRUE
     );
$function$;

CREATE OR REPLACE FUNCTION public.get_user_dueno_id()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
           WHEN public.get_user_rol() = 'dueno' THEN p.dueno_id
           ELSE NULL
         END
    FROM public.perfiles_usuario p
   WHERE p.usuario_id = auth.uid()
     AND p.activo IS TRUE
   LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.get_user_sucursal()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p.sucursal_id
    FROM public.perfiles_usuario p
   WHERE p.usuario_id = auth.uid()
     AND p.activo IS TRUE
   LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.get_user_sucursales_dueno()
RETURNS INTEGER[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(
    ARRAY(
      SELECT sd.sucursal_id
        FROM public.sucursal_duenos sd
        JOIN public.duenos d ON d.id = sd.dueno_id
       WHERE public.get_user_activo() IS TRUE
         AND sd.dueno_id = (
           SELECT p.dueno_id
             FROM public.perfiles_usuario p
            WHERE p.usuario_id = auth.uid()
              AND p.activo IS TRUE
         )
         AND d.activo IS TRUE
    ),
    '{}'
  );
$function$;

DO $policies$
DECLARE
  tabla RECORD;
BEGIN
  FOR tabla IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind IN ('r', 'p')
       AND c.relrowsecurity IS TRUE
  LOOP
    IF tabla.relname <> 'perfiles_usuario' THEN
      EXECUTE format(
        'DROP POLICY IF EXISTS cuentas_activas_restrictiva ON public.%I',
        tabla.relname
      );
      EXECUTE format(
        'CREATE POLICY cuentas_activas_restrictiva ON public.%I ' ||
        'AS RESTRICTIVE FOR ALL TO authenticated ' ||
        'USING (public.get_user_activo()) ' ||
        'WITH CHECK (public.get_user_activo())',
        tabla.relname
      );
    END IF;
  END LOOP;
END;
$policies$;

DROP POLICY IF EXISTS cuentas_activas_restrictiva ON storage.objects;
CREATE POLICY cuentas_activas_restrictiva ON storage.objects
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.get_user_activo())
  WITH CHECK (public.get_user_activo());

DROP POLICY IF EXISTS cuentas_activas_perfil_select ON public.perfiles_usuario;
CREATE POLICY cuentas_activas_perfil_select ON public.perfiles_usuario
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.get_user_activo() OR usuario_id = auth.uid());

DROP POLICY IF EXISTS cuentas_activas_perfil_insert ON public.perfiles_usuario;
CREATE POLICY cuentas_activas_perfil_insert ON public.perfiles_usuario
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.get_user_activo());

DROP POLICY IF EXISTS cuentas_activas_perfil_update ON public.perfiles_usuario;
CREATE POLICY cuentas_activas_perfil_update ON public.perfiles_usuario
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.get_user_activo())
  WITH CHECK (public.get_user_activo());

DROP POLICY IF EXISTS cuentas_activas_perfil_delete ON public.perfiles_usuario;
CREATE POLICY cuentas_activas_perfil_delete ON public.perfiles_usuario
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.get_user_activo());

CREATE OR REPLACE FUNCTION public.perfiles_proteger_campos_sensibles()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.usuario_id = OLD.usuario_id
     AND auth.uid() = OLD.usuario_id THEN
    IF NEW.activo IS DISTINCT FROM OLD.activo THEN
      RAISE EXCEPTION 'No puedes cambiar el estado de tu propia cuenta.'
        USING ERRCODE = '42501';
    END IF;

    IF COALESCE(public.get_user_rol_exacto(), '') <> 'administrador' THEN
      IF NEW.rol_id IS DISTINCT FROM OLD.rol_id THEN
        RAISE EXCEPTION 'El rol no se puede cambiar desde el perfil';
      END IF;

      IF NEW.sucursal_id IS DISTINCT FROM OLD.sucursal_id THEN
        RAISE EXCEPTION 'La sucursal no se puede cambiar desde el perfil';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
