-- Ejecutar manualmente en Supabase SQL Editor.
-- Permite que administrador y superadministrador consulten e impriman
-- ingresos de planta y avisa cuando se registra un ingreso nuevo.

BEGIN;

ALTER TABLE public.notificaciones
  ADD COLUMN IF NOT EXISTS tipo_notificacion TEXT NOT NULL DEFAULT 'INFO';

GRANT SELECT ON public.recepcion_pollo TO authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1
         FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'notificaciones'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notificaciones;
  END IF;
END;
$$;

DROP POLICY IF EXISTS recepcion_planta_consulta_roles
  ON public.recepcion_pollo;
CREATE POLICY recepcion_planta_consulta_roles
  ON public.recepcion_pollo
  FOR SELECT TO authenticated
  USING (
    public.get_user_rol() IN ('operador_planta', 'administrador')
    OR COALESCE(public.get_user_es_superadmin(), FALSE)
  );

DROP POLICY IF EXISTS evidencias_ver_ingresos_planta
  ON storage.objects;
CREATE POLICY evidencias_ver_ingresos_planta
  ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'evidencias'
    AND name LIKE 'lote-%'
    AND (
      public.get_user_rol() IN ('operador_planta', 'administrador')
      OR COALESCE(public.get_user_es_superadmin(), FALSE)
    )
  );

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

  SELECT p.nombre
    INTO v_proveedor_nombre
    FROM public.proveedores p
   WHERE p.id = NEW.proveedor_id;

  INSERT INTO public.notificaciones (
    tipo, tipo_notificacion, titulo, mensaje,
    origen_usuario_id, origen_nombre, destinatario_usuario_id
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
    pu.usuario_id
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

NOTIFY pgrst, 'reload schema';
COMMIT;
