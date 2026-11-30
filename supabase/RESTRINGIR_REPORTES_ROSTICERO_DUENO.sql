-- Mantiene el acceso de administracion y limita a cada rosticero y dueño
-- a las sucursales que tiene asignadas.
DROP POLICY IF EXISTS reportes_rosticero_read ON public.reportes_rosticero;
CREATE POLICY reportes_rosticero_read ON public.reportes_rosticero
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1
        FROM public.perfiles_usuario pu
        JOIN public.roles r ON r.id = pu.rol_id
       WHERE pu.usuario_id = auth.uid()
         AND pu.activo IS TRUE
         AND (
           r.nombre IN ('administrador', 'superadmin', 'superadministrador', 'ayudante')
           OR (
             r.nombre = 'rosticero'
             AND pu.sucursal_id IS NOT NULL
             AND reportes_rosticero.sucursal_id = pu.sucursal_id
           )
           OR (
             r.nombre = 'dueno'
             AND EXISTS (
               SELECT 1
                 FROM public.sucursal_duenos sd
                 JOIN public.duenos d ON d.id = sd.dueno_id
                WHERE sd.sucursal_id = reportes_rosticero.sucursal_id
                  AND sd.dueno_id = pu.dueno_id
                  AND d.activo IS TRUE
             )
           )
         )
    )
  );
