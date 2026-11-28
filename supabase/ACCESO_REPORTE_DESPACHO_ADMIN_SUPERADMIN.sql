-- Lectura del reporte y evidencias operativas de despacho.
-- El superadministrador no obtiene acceso a fotos de observaciones
-- de entrega; solo a foto, firma y fotos extra de la carga.

BEGIN;

GRANT SELECT ON public.despacho_pollo TO authenticated;

DROP POLICY IF EXISTS despacho_reporte_admin_superadmin
  ON public.despacho_pollo;
CREATE POLICY despacho_reporte_admin_superadmin
  ON public.despacho_pollo
  FOR SELECT TO authenticated
  USING (
    public.get_user_rol_exacto()
      IN ('administrador', 'superadministrador', 'superadmin')
  );

DROP POLICY IF EXISTS evidencias_reporte_despacho_admin_superadmin
  ON storage.objects;
CREATE POLICY evidencias_reporte_despacho_admin_superadmin
  ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'evidencias'
    AND name ~ '^pedido-[0-9]+/(foto|firma|extra)-[^/]+$'
    AND public.get_user_rol_exacto()
      IN ('administrador', 'superadministrador', 'superadmin')
  );

COMMIT;
