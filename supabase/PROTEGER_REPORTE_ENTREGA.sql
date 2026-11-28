
CREATE OR REPLACE FUNCTION public.get_user_rol_exacto()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT r.nombre
    FROM public.perfiles_usuario pu
    JOIN public.roles r ON r.id = pu.rol_id
   WHERE pu.usuario_id = auth.uid()
   LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.get_user_rol_exacto() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_user_es_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.perfiles_usuario pu
      JOIN public.roles r ON r.id = pu.rol_id
     WHERE pu.usuario_id = auth.uid()
       AND r.nombre = 'administrador'
       AND pu.activo IS NOT FALSE
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_user_es_admin() TO authenticated;

CREATE TABLE IF NOT EXISTS public.pedido_reportes_entrega (
  id BIGSERIAL PRIMARY KEY,
  pedido_id INT NOT NULL UNIQUE REFERENCES public.pedidos(id) ON DELETE CASCADE,
  sucursal_id INT REFERENCES public.sucursales(id) ON DELETE SET NULL,
  observaciones TEXT,
  estado_producto TEXT,
  fotos TEXT[] NOT NULL DEFAULT '{}',
  enviado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  enviado_por UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  enviado_por_nombre TEXT,
  enviado_admin_en TIMESTAMPTZ,
  enviado_admin_por UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

DO $$
DECLARE
  v_columna_nueva BOOLEAN;
BEGIN
  SELECT NOT EXISTS (
    SELECT 1
      FROM pg_attribute
     WHERE attrelid = 'public.pedido_reportes_entrega'::regclass
       AND attname = 'enviado_admin_en'
       AND NOT attisdropped
  ) INTO v_columna_nueva;

  ALTER TABLE public.pedido_reportes_entrega
    ADD COLUMN IF NOT EXISTS enviado_admin_en TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS enviado_admin_por UUID REFERENCES auth.users(id) ON DELETE SET NULL;

  IF v_columna_nueva THEN
    UPDATE public.pedido_reportes_entrega
       SET enviado_admin_en = enviado_en
     WHERE enviado_admin_en IS NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_pedido_reportes_entrega_sucursal
  ON public.pedido_reportes_entrega (sucursal_id);

ALTER TABLE public.pedido_reportes_entrega ENABLE ROW LEVEL SECURITY;

-- Lectura: el administrador solo despues del reenvio del dueno; la
-- sucursal y el dueno asignados pueden revisar el informe antes de
-- reenviarlo. El superadmin queda excluido.
DROP POLICY IF EXISTS reportes_entrega_leer ON public.pedido_reportes_entrega;
CREATE POLICY reportes_entrega_leer ON public.pedido_reportes_entrega
  FOR SELECT TO authenticated
  USING (
    (public.get_user_es_admin() AND enviado_admin_en IS NOT NULL)
    OR (
      public.get_user_rol_exacto() = 'sucursal'
      AND sucursal_id = public.get_user_sucursal()
    )
    OR (
      public.get_user_es_dueno()
      AND sucursal_id = ANY(public.get_user_sucursales_dueno())
    )
  );

-- No hay politica de INSERT, UPDATE ni DELETE: el reporte lo
-- escribe la RPC de abajo (SECURITY DEFINER) y nadie mas.
GRANT SELECT ON public.pedido_reportes_entrega TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.pedido_reportes_entrega_id_seq TO authenticated;

COMMENT ON TABLE public.pedido_reportes_entrega IS
  'La sucursal y su dueño leen el informe de entrega; el administrador solo después del reenvío del dueño. El superadmin no tiene acceso.';

-- ------------------------------------------------------------
-- 3) Lo que ya habia en pedido_recepciones pasa a la tabla nueva
--    Va dentro de un bloque porque, si el script ya se corrio una
--    vez, estas columnas ya no existen (se borran en el paso 5) y
--    la sentencia no se puede preparar.
-- ------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'pedido_recepciones'
       AND column_name = 'observaciones_entrega'
  ) THEN
    INSERT INTO public.pedido_reportes_entrega (
      pedido_id, sucursal_id, observaciones, estado_producto, fotos, enviado_en
    )
    SELECT DISTINCT ON (r.pedido_id)
           r.pedido_id,
           p.sucursal_id,
           r.observaciones_entrega,
           r.estado_producto,
           COALESCE(r.fotos_observaciones, '{}'::text[]),
           COALESCE(r.observaciones_entrega_en, now())
      FROM public.pedido_recepciones r
      JOIN public.pedidos p ON p.id = r.pedido_id
     WHERE r.observaciones_entrega IS NOT NULL
        OR r.estado_producto IS NOT NULL
        OR COALESCE(cardinality(r.fotos_observaciones), 0) > 0
     ORDER BY r.pedido_id, r.id DESC
    ON CONFLICT (pedido_id) DO UPDATE
       SET observaciones   = EXCLUDED.observaciones,
           estado_producto = EXCLUDED.estado_producto,
           fotos           = EXCLUDED.fotos,
           enviado_en      = EXCLUDED.enviado_en;
  END IF;
END $$;

-- ------------------------------------------------------------
-- 4) La RPC del reporte: ahora escribe en la tabla nueva
-- ------------------------------------------------------------
--  Antes de reemplazar la RPC conviene ver cual estaba viva: se
--  deja el aviso de la version que habia (y si frenaba por rol).
--  NOTA: la version que estaba en la base NO frenaba por rol (el
--  guard usaba una comparacion que con NULL no se dispara), asi
--  que cualquier usuario autenticado podia enviar el reporte de
--  un pedido ajeno. La de abajo ya usa IS DISTINCT FROM.
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS argumentos,
       position('IS DISTINCT FROM' IN pg_get_functiondef(p.oid)) > 0 AS frena_por_rol
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN (
     'enviar_observaciones_entrega_pedido',
     'enviar_reporte_entrega_administrador'
   )
 ORDER BY p.proname, argumentos;

SELECT column_name
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND table_name = 'pedido_reportes_entrega'
   AND column_name IN ('enviado_admin_en', 'enviado_admin_por')
 ORDER BY column_name;

-- Se borran TODAS las versiones de la RPC (las de 2, 3 y 4
-- argumentos) sin importar si sus argumentos son TEXT o VARCHAR:
-- si queda una version con otra firma, el CREATE de abajo falla con
-- "cannot change return type of existing function".
DO $$
DECLARE
  v_oid OID;
BEGIN
  FOR v_oid IN
    SELECT p.oid
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'enviar_observaciones_entrega_pedido'
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s CASCADE', v_oid::regprocedure);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.enviar_observaciones_entrega_pedido(
  p_pedido_id INT,
  p_observaciones TEXT DEFAULT NULL,
  p_estado_producto TEXT DEFAULT NULL,
  p_fotos TEXT[] DEFAULT NULL
)
RETURNS public.pedido_reportes_entrega
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reporte public.pedido_reportes_entrega;
  v_estado TEXT;
  v_sucursal_id INT;
  v_sucursal_nombre TEXT;
  v_recibido_en TIMESTAMPTZ;
  v_limite TIMESTAMPTZ;
  v_fotos TEXT[];
  v_observaciones TEXT;
  v_origen_nombre TEXT;
  v_duenos_activos INT;
  v_reporte_existente BOOLEAN;
BEGIN
  -- IS DISTINCT FROM y no <>: con rol NULL (usuario sin perfil o
  -- llamada sin sesion) la comparacion da NULL y el IF no se
  -- dispara, dejando pasar a cualquiera.
  IF public.get_user_rol() IS DISTINCT FROM 'sucursal' THEN
    RAISE EXCEPTION 'Solo la sucursal receptora puede enviar este reporte';
  END IF;

  IF p_observaciones IS NOT NULL AND length(btrim(p_observaciones)) > 2000 THEN
    RAISE EXCEPTION 'Las observaciones no pueden superar 2000 caracteres';
  END IF;

  IF p_estado_producto IS NOT NULL
     AND p_estado_producto NOT IN ('CONFORME', 'FRESCO', 'TIBIO', 'EMBALAJE', 'DETERIORO', 'OTRO') THEN
    RAISE EXCEPTION 'El estado del producto no es valido';
  END IF;
  IF p_estado_producto IS NULL THEN
    RAISE EXCEPTION 'Indica si todo llego bien o reporta un problema';
  END IF;
  IF p_estado_producto <> 'CONFORME'
     AND NULLIF(btrim(COALESCE(p_observaciones, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Describe el problema antes de enviar el reporte';
  END IF;

  SELECT p.estado, p.sucursal_id, r.recibido_en
    INTO v_estado, v_sucursal_id, v_recibido_en
    FROM public.pedidos p
    JOIN public.pedido_recepciones r ON r.pedido_id = p.id
   WHERE p.id = p_pedido_id
   FOR UPDATE OF r;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontro la recepcion de este pedido';
  END IF;
  IF v_sucursal_id IS DISTINCT FROM public.get_user_sucursal() THEN
    RAISE EXCEPTION 'Solo la sucursal del pedido puede enviar este reporte';
  END IF;
  IF v_estado <> 'ENTREGADO' THEN
    RAISE EXCEPTION 'El pedido debe estar entregado antes de enviar el reporte';
  END IF;

  SELECT *
    INTO v_reporte
    FROM public.pedido_reportes_entrega
   WHERE pedido_id = p_pedido_id
   FOR UPDATE;
  v_reporte_existente := FOUND;
  IF v_reporte_existente AND v_reporte.enviado_admin_en IS NOT NULL THEN
    RAISE EXCEPTION 'El dueño ya envió este reporte al administrador; no se puede modificar';
  END IF;

  v_limite := v_recibido_en + INTERVAL '24 hours';
  IF now() > v_limite THEN
    RAISE EXCEPTION 'El plazo para responder vencio (24 horas despues de recibir el pedido)';
  END IF;

  v_fotos := public.validar_fotos_extra(
    p_fotos,
    'pedido-' || p_pedido_id || '/observaciones/'
  );

  v_observaciones := NULLIF(btrim(COALESCE(p_observaciones, '')), '');

  SELECT COUNT(DISTINCT pu.usuario_id)
    INTO v_duenos_activos
    FROM public.sucursal_duenos sd
    JOIN public.duenos d ON d.id = sd.dueno_id
    JOIN public.perfiles_usuario pu ON pu.dueno_id = sd.dueno_id
    JOIN public.roles rol ON rol.id = pu.rol_id
   WHERE sd.sucursal_id = v_sucursal_id
     AND d.activo IS TRUE
     AND rol.nombre = 'dueno'
     AND pu.activo IS NOT FALSE
     AND pu.usuario_id IS NOT NULL;

  IF v_duenos_activos = 0 THEN
    RAISE EXCEPTION 'No hay un dueño activo asignado a esta sucursal para recibir el informe.';
  END IF;

  SELECT pu.nombre_completo INTO v_origen_nombre
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid();

  IF v_reporte_existente THEN
    UPDATE public.pedido_reportes_entrega
       SET observaciones = v_observaciones,
           estado_producto = p_estado_producto,
           fotos = v_fotos,
           enviado_en = now(),
           enviado_por = auth.uid(),
           enviado_por_nombre = v_origen_nombre
     WHERE pedido_id = p_pedido_id
     RETURNING * INTO v_reporte;
  ELSE
    INSERT INTO public.pedido_reportes_entrega (
      pedido_id, sucursal_id, observaciones, estado_producto, fotos,
      enviado_en, enviado_por, enviado_por_nombre
    )
    VALUES (
      p_pedido_id, v_sucursal_id, v_observaciones, p_estado_producto, v_fotos,
      now(), auth.uid(), v_origen_nombre
    )
    RETURNING * INTO v_reporte;
  END IF;

  SELECT s.nombre INTO v_sucursal_nombre
    FROM public.sucursales s
   WHERE s.id = v_sucursal_id;

  UPDATE public.notificaciones n
     SET titulo = CASE
           WHEN p_estado_producto = 'CONFORME'
             THEN 'Recepción confirmada - Pedido #' || p_pedido_id
           ELSE 'Problema de entrega pendiente - Pedido #' || p_pedido_id
         END,
         mensaje = CASE
           WHEN p_estado_producto = 'CONFORME'
             THEN 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
               || ' confirmó que todo llegó bien. Revisa la respuesta y envíala al administrador.'
           ELSE 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
               || ' reportó un problema con el pedido. Revisa la respuesta y envíala al administrador.'
         END || CASE
           WHEN v_observaciones IS NOT NULL THEN ' ' || v_observaciones
           ELSE ''
         END,
         sucursal_nombre = v_sucursal_nombre,
         estado_producto = p_estado_producto,
         observaciones_entrega = v_observaciones,
         fotos_observaciones = v_fotos,
         origen_usuario_id = auth.uid(),
         origen_nombre = v_origen_nombre,
         leido = FALSE,
         leido_en = NULL,
         creado_en = now()
   WHERE n.tipo = 'REPORTE_ENTREGA_PENDIENTE_DUENO'
     AND n.pedido_id = p_pedido_id
     AND n.destinatario_usuario_id IN (
       SELECT pu.usuario_id
         FROM public.sucursal_duenos sd
         JOIN public.duenos d ON d.id = sd.dueno_id
         JOIN public.perfiles_usuario pu ON pu.dueno_id = sd.dueno_id
         JOIN public.roles r ON r.id = pu.rol_id
        WHERE sd.sucursal_id = v_sucursal_id
          AND d.activo IS TRUE
          AND r.nombre = 'dueno'
          AND pu.activo IS NOT FALSE
          AND pu.usuario_id IS NOT NULL
     );

  INSERT INTO public.notificaciones (
    tipo, titulo, mensaje, pedido_id, sucursal_id, sucursal_nombre,
    estado_producto, observaciones_entrega, fotos_observaciones,
    origen_usuario_id, origen_nombre, destinatario_usuario_id
  )
  SELECT
    'REPORTE_ENTREGA_PENDIENTE_DUENO',
    CASE
      WHEN p_estado_producto = 'CONFORME'
        THEN 'Recepción confirmada - Pedido #' || p_pedido_id
      ELSE 'Problema de entrega pendiente - Pedido #' || p_pedido_id
    END,
    CASE
      WHEN p_estado_producto = 'CONFORME'
        THEN 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
          || ' confirmó que todo llegó bien. Revisa la respuesta y envíala al administrador.'
      ELSE 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
          || ' reportó un problema con el pedido. Revisa la respuesta y envíala al administrador.'
    END || CASE
      WHEN v_observaciones IS NOT NULL THEN ' ' || v_observaciones
      ELSE ''
    END,
    p_pedido_id,
    v_sucursal_id,
    v_sucursal_nombre,
    p_estado_producto,
    v_observaciones,
    v_fotos,
    auth.uid(),
    v_origen_nombre,
    pu.usuario_id
  FROM public.sucursal_duenos sd
  JOIN public.duenos d ON d.id = sd.dueno_id
  JOIN public.perfiles_usuario pu ON pu.dueno_id = sd.dueno_id
  JOIN public.roles r ON r.id = pu.rol_id
 WHERE sd.sucursal_id = v_sucursal_id
   AND d.activo IS TRUE
   AND r.nombre = 'dueno'
   AND pu.activo IS NOT FALSE
   AND pu.usuario_id IS NOT NULL
   AND NOT EXISTS (
     SELECT 1
       FROM public.notificaciones n
      WHERE n.tipo = 'REPORTE_ENTREGA_PENDIENTE_DUENO'
        AND n.pedido_id = p_pedido_id
        AND n.destinatario_usuario_id = pu.usuario_id
   );

  RETURN v_reporte;
END;
$$;

REVOKE ALL ON FUNCTION public.enviar_observaciones_entrega_pedido(
  INT, TEXT, TEXT, TEXT[]
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enviar_observaciones_entrega_pedido(
  INT, TEXT, TEXT, TEXT[]
) TO authenticated;

CREATE OR REPLACE FUNCTION public.enviar_reporte_entrega_administrador(
  p_pedido_id INT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reporte public.pedido_reportes_entrega;
  v_sucursal_nombre TEXT;
  v_dueno_nombre TEXT;
  v_admins_activos INT;
  v_notificaciones INT;
BEGIN
  IF auth.uid() IS NULL OR public.get_user_es_dueno() IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Solo un dueño activo puede enviar el informe al administrador.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_reporte
    FROM public.pedido_reportes_entrega
   WHERE pedido_id = p_pedido_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontró el informe de entrega.';
  END IF;

  IF v_reporte.sucursal_id IS NULL
     OR NOT (v_reporte.sucursal_id = ANY(public.get_user_sucursales_dueno())) THEN
    RAISE EXCEPTION 'Solo puedes enviar informes de tus sucursales asignadas.'
      USING ERRCODE = '42501';
  END IF;

  IF v_reporte.enviado_admin_en IS NOT NULL THEN
    RAISE EXCEPTION 'Este informe ya fue enviado al administrador.';
  END IF;

  SELECT COUNT(DISTINCT pu.usuario_id)
    INTO v_admins_activos
    FROM public.perfiles_usuario pu
    JOIN public.roles r ON r.id = pu.rol_id
   WHERE r.nombre = 'administrador'
     AND pu.activo IS NOT FALSE
     AND pu.usuario_id IS NOT NULL;

  IF v_admins_activos = 0 THEN
    RAISE EXCEPTION 'No hay un administrador activo para recibir el informe.';
  END IF;

  SELECT nombre INTO v_sucursal_nombre
    FROM public.sucursales
   WHERE id = v_reporte.sucursal_id;

  SELECT nombre_completo INTO v_dueno_nombre
    FROM public.perfiles_usuario
   WHERE usuario_id = auth.uid();

  UPDATE public.pedido_reportes_entrega
     SET enviado_admin_en = now(),
         enviado_admin_por = auth.uid()
   WHERE id = v_reporte.id;

  INSERT INTO public.notificaciones (
    tipo, titulo, mensaje, pedido_id, sucursal_id, sucursal_nombre,
    estado_producto, observaciones_entrega, fotos_observaciones,
    origen_usuario_id, origen_nombre, destinatario_usuario_id
  )
  SELECT
    'REPORTE_ENTREGA',
    'Informe de entrega - Pedido #' || p_pedido_id,
    'El dueño de ' || COALESCE(v_sucursal_nombre, 'la sucursal')
      || ' envió a revisión del administrador el informe de calidad.'
      || CASE
           WHEN v_reporte.observaciones IS NOT NULL
             THEN ' Observación: ' || v_reporte.observaciones
           ELSE ''
         END,
    p_pedido_id,
    v_reporte.sucursal_id,
    v_sucursal_nombre,
    v_reporte.estado_producto,
    v_reporte.observaciones,
    v_reporte.fotos,
    auth.uid(),
    v_dueno_nombre,
    pu.usuario_id
  FROM public.perfiles_usuario pu
  JOIN public.roles r ON r.id = pu.rol_id
 WHERE r.nombre = 'administrador'
   AND pu.activo IS NOT FALSE
   AND pu.usuario_id IS NOT NULL;

  GET DIAGNOSTICS v_notificaciones = ROW_COUNT;
  IF v_notificaciones = 0 THEN
    RAISE EXCEPTION 'No se pudo notificar a ningún administrador.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.enviar_reporte_entrega_administrador(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enviar_reporte_entrega_administrador(INT) TO authenticated;

-- ------------------------------------------------------------
-- 5) Las columnas del reporte salen de pedido_recepciones
--    Ahora que el reporte esta en su propia tabla, estas columnas
--    ya no se requieren; sin ellas el superadmin deja de tener
--    acceso a este reporte desde esa tabla.
-- ------------------------------------------------------------
ALTER TABLE public.pedido_recepciones
  DROP COLUMN IF EXISTS observaciones_entrega,
  DROP COLUMN IF EXISTS observaciones_entrega_en,
  DROP COLUMN IF EXISTS estado_producto,
  DROP COLUMN IF EXISTS fotos_observaciones;

-- ------------------------------------------------------------
-- 6) Politicas del bucket 'evidencias'
--    Las fotos del reporte viven en 'pedido-<id>/observaciones/'.
--    Sucursal y dueno solo ven fotos de sus sucursales; el administrador
--    las ve despues del reenvio. Ningun otro rol puede leerlas.
-- ------------------------------------------------------------
DROP POLICY IF EXISTS evidencias_ver ON storage.objects;
CREATE POLICY evidencias_ver ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'evidencias'
    AND (
      (
        public.get_user_rol_exacto() IN ('administrador', 'operador_planta', 'despachador', 'sucursal')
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
               public.get_user_rol_exacto() = 'dueno'
               AND public.get_user_es_dueno()
               AND r.sucursal_id = ANY(public.get_user_sucursales_dueno())
             )
             OR (
               public.get_user_es_admin()
               AND r.enviado_admin_en IS NOT NULL
             )
           )
      )
    )
  );

DROP POLICY IF EXISTS evidencias_administrar ON storage.objects;
CREATE POLICY evidencias_administrar ON storage.objects
  FOR ALL TO authenticated
  USING (
    bucket_id = 'evidencias'
    AND public.get_user_rol_exacto() IN ('administrador', 'operador_planta', 'despachador', 'sucursal', 'superadmin')
    AND storage.objects.name NOT LIKE '%/observaciones/%'
  )
  WITH CHECK (
    bucket_id = 'evidencias'
    AND public.get_user_rol_exacto() IN ('administrador', 'operador_planta', 'despachador', 'sucursal', 'superadmin')
    AND storage.objects.name NOT LIKE '%/observaciones/%'
  );

DROP POLICY IF EXISTS evidencias_subir ON storage.objects;
CREATE POLICY evidencias_subir ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'evidencias'
    AND public.get_user_rol_exacto() IN ('sucursal', 'despachador', 'operador_planta', 'administrador')
  );

NOTIFY pgrst, 'reload schema';

-- ------------------------------------------------------------
-- Verificacion
--   - debe quedar una RPC de reporte y una de reenvio del dueño
--   - las columnas del reporte ya no pueden existir en
--     pedido_recepciones (la consulta tiene que devolver 0 filas)
--   - deben quedar las dos columnas de seguimiento del reenvio
-- ------------------------------------------------------------
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS argumentos,
       position('IS DISTINCT FROM' IN pg_get_functiondef(p.oid)) > 0 AS frena_por_rol
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN (
     'enviar_observaciones_entrega_pedido',
     'enviar_reporte_entrega_administrador'
   )
 ORDER BY p.proname, argumentos;

SELECT count(*) AS columnas_de_reenvio
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND table_name = 'pedido_reportes_entrega'
   AND column_name IN ('enviado_admin_en', 'enviado_admin_por');

SELECT count(*) AS columnas_del_reporte_que_quedan
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND table_name = 'pedido_recepciones'
   AND column_name IN ('observaciones_entrega', 'observaciones_entrega_en', 'estado_producto', 'fotos_observaciones');

SELECT count(*) AS politicas_del_bucket
  FROM pg_policies
 WHERE schemaname = 'storage'
   AND tablename = 'objects'
   AND policyname IN ('evidencias_ver', 'evidencias_administrar', 'evidencias_subir');
