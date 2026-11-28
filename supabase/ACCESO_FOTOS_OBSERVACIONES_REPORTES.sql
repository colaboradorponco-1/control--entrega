-- Permite abrir las fotos de observaciones solo a quienes tienen acceso
-- al reporte correspondiente.

BEGIN;

GRANT SELECT ON public.pedido_reportes_entrega TO authenticated;

DROP POLICY IF EXISTS evidencias_ver ON storage.objects;
CREATE POLICY evidencias_ver ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'evidencias'
    AND (
      (
        public.get_user_rol_exacto() IN (
          'administrador', 'operador_planta', 'despachador', 'sucursal',
          'superadministrador', 'superadmin'
        )
        AND storage.objects.name NOT LIKE '%/observaciones/%'
      )
      OR EXISTS (
        SELECT 1
        FROM public.pedido_reportes_entrega r
        WHERE r.pedido_id = NULLIF(
          substring(storage.objects.name FROM '^pedido-([0-9]+)/observaciones/'),
          ''
        )::INT
        AND (
          (
            public.get_user_rol_exacto() = 'sucursal'
            AND r.sucursal_id = public.get_user_sucursal()
          )
          OR (
            public.get_user_es_dueno()
            AND r.sucursal_id = ANY(public.get_user_sucursales_dueno())
          )
          OR (
            public.get_user_es_admin()
            AND r.enviado_admin_en IS NOT NULL
          )
          OR (
            public.get_user_rol_exacto() IN ('superadministrador', 'superadmin')
            AND r.enviado_admin_en IS NOT NULL
          )
        )
      )
    )
  );

COMMIT;
