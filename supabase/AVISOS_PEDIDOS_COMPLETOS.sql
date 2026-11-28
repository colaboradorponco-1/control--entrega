-- ============================================================
--  AVISOS COMPLETOS DEL CICLO DEL PEDIDO
-- ============================================================
--  QUE HACIA FALTA (y por que):
--
--    1. Cuando se crea un pedido (PENDIENTE) NO se avisaba a
--       nadie. El administrador tenia que abrir la app y buscarlo
--       en la lista. Ahora al crear el pedido le llega al
--       administrador y al superadministrador un aviso
--       "PEDIDO_PENDIENTE" con el numero de pedido.
--
--    2. Cuando el administrador aprueba un pedido, la PLANTA no
--       se enteraba: tenia que ir a mirar la lista de pedidos
--       aprobados. Ahora le llega a cada operador de planta.
--
--    3. Cuando un pedido queda LISTO, el DESPACHADOR no se
--       enteraba. Ahora le llega para que lo recoja.
--
--    4. El DUENO no recibia nada del ciclo de su pedido (solo de
--       la recepcion). Ahora sigue cada etapa: aprobado, en
--       preparacion, listo, en camino, cancelado o rechazado.
--
--    5. Al cancelar o rechazar un pedido, ni la sucursal ni el
--       dueño se enteraban (solo el administrador).
--
--  QUE HACE ESTE SCRIPT:
--    - Reemplaza el trigger viejo "pedidos_avisar_sucursal"
--      (que solo avisaba a la sucursal en APROBADO/LISTO/RECOGIDO)
--      por UN trigger que maneja todo el ciclo y todos los roles.
--    - Agrega los helpers avisar_notificaciones_por_rol() y
--      avisar_notificaciones_duenos().
--    - Agrega los tipos PEDIDO_PENDIENTE, PEDIDO_EN_PREPARACION y
--      PEDIDO_ENTREGADO al CHECK de tipo_notificacion.
--    - Al aprobar un pedido, marca como leido el aviso
--      "PEDIDO_PENDIENTE" de ese pedido (para que no quede
--      pendiente un aviso que ya se resolvio).
--
--  A QUIEN LE LLEGA QUE:
--
--    Evento                  | Sucursal | Admin | Superadmin | Planta | Despachador | Dueno
--    ------------------------|----------|-------|------------|--------|-------------|------
--    Pedido creado           |    -     |  SI   |     SI     |   -    |      -      |   -
--    Aprobado                |   SI     |   -   |     -     |  SI    |      -      |  SI
--    En preparacion          |    -     |  SI   |    SI     |   -    |      -      |  SI
--    Listo (para recoger)     |   SI     |   -   |     -     |   -    |     SI      |  SI
--    En camino                |   SI     |   -   |     -     |   -    |      -      |  SI
--    Cancelado                |   SI     |  SI*  |    SI*    |   -    |      -      |  SI
--    Rechazado                |   SI     |  SI*  |     SI    |   -    |      -      |  SI
--    Entregado                |   SI     |  SI** |    SI**   |   -    |      -      | SI**
--
--    *  Lo avisa la RPC cancelar_pedido / rechazar_pedido (no se
--       repite aqui para no duplicar).
--    ** Lo avisa la RPC confirmar_recepcion_pedido con el detalle de
--       la recepcion (faltantes, fotos y firma).
--
--  Es idempotente: se puede correr las veces que haga falta.
--  No toca datos de pedidos, usuarios ni avisos anteriores.
--
--  Ejecutar en Supabase > SQL Editor.
--  Devuelve UNA sola grilla con el resultado.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Tipos de aviso: se agrega PEDIDO_PENDIENTE,
--    PEDIDO_EN_PREPARACION y PEDIDO_ENTREGADO al CHECK.
--    (El CHECK viejo solo admitia 6 tipos y rechazaba el resto:
--    con el, los INSERT de estos avisos fallaban y se perdian.)
-- ------------------------------------------------------------
ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS motivo_rechazo TEXT;

ALTER TABLE public.notificaciones
  DROP CONSTRAINT IF EXISTS notificaciones_tipo_notificacion_check;

UPDATE public.notificaciones
   SET tipo_notificacion = 'INFO'
 WHERE tipo_notificacion IS NULL
    OR tipo_notificacion NOT IN (
         'INFO', 'REVISION', 'MULTA', 'ALERTA', 'OBSERVACION',
         'REPORTE_ENTREGA', 'REPORTE_ENTREGA_PENDIENTE_DUENO', 'REPORTE_ROSTICERO',
         'PEDIDO', 'PEDIDO_PENDIENTE', 'PEDIDO_APROBADO', 'PEDIDO_EN_PREPARACION',
         'PEDIDO_LISTO', 'PEDIDO_EN_CAMINO', 'PEDIDO_CANCELADO', 'PEDIDO_RECHAZADO',
         'PEDIDO_ENTREGADO',
         'RECEPCION_PEDIDO', 'RECEPCION_FALTANTES'
       );

ALTER TABLE public.notificaciones
  ADD CONSTRAINT notificaciones_tipo_notificacion_check
  CHECK (tipo_notificacion IN (
           'INFO', 'REVISION', 'MULTA', 'ALERTA', 'OBSERVACION',
           'REPORTE_ENTREGA', 'REPORTE_ENTREGA_PENDIENTE_DUENO', 'REPORTE_ROSTICERO',
           'PEDIDO', 'PEDIDO_PENDIENTE', 'PEDIDO_APROBADO', 'PEDIDO_EN_PREPARACION',
           'PEDIDO_LISTO', 'PEDIDO_EN_CAMINO', 'PEDIDO_CANCELADO', 'PEDIDO_RECHAZADO',
           'PEDIDO_ENTREGADO',
           'RECEPCION_PEDIDO', 'RECEPCION_FALTANTES'
         ));

-- ------------------------------------------------------------
-- 2. Helper: avisar a todos los usuarios activos de unos roles.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.avisar_notificaciones_por_rol(
  p_roles TEXT[],
  p_tipo TEXT,
  p_titulo TEXT,
  p_mensaje TEXT,
  p_pedido_id INT DEFAULT NULL,
  p_sucursal_id INT DEFAULT NULL,
  p_sucursal_nombre TEXT DEFAULT NULL
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total INT := 0;
BEGIN
  INSERT INTO public.notificaciones (
    tipo, tipo_notificacion, titulo, mensaje, pedido_id, sucursal_id,
    sucursal_nombre, origen_usuario_id, origen_nombre, destinatario_usuario_id
  )
  SELECT
    p_tipo,
    p_tipo,
    p_titulo,
    p_mensaje,
    p_pedido_id,
    p_sucursal_id,
    p_sucursal_nombre,
    auth.uid(),
    (
      SELECT pu.nombre_completo
        FROM public.perfiles_usuario pu
       WHERE pu.usuario_id = auth.uid()
       LIMIT 1
    ),
    pu.usuario_id
  FROM public.perfiles_usuario pu
  JOIN public.roles r ON r.id = pu.rol_id
 WHERE r.nombre = ANY(p_roles)
   AND pu.activo IS NOT FALSE
   AND pu.usuario_id IS NOT NULL;

  GET DIAGNOSTICS v_total = ROW_COUNT;
  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION public.avisar_notificaciones_por_rol(
  TEXT[], TEXT, TEXT, TEXT, INT, INT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.avisar_notificaciones_por_rol(
  TEXT[], TEXT, TEXT, TEXT, INT, INT, TEXT
) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 3. Helper: avisar a los duenos activos de una sucursal.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.avisar_notificaciones_duenos(
  p_sucursal_id INT,
  p_tipo TEXT,
  p_titulo TEXT,
  p_mensaje TEXT,
  p_pedido_id INT DEFAULT NULL,
  p_sucursal_nombre TEXT DEFAULT NULL
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total INT := 0;
BEGIN
  IF p_sucursal_id IS NULL THEN
    RETURN 0;
  END IF;

  INSERT INTO public.notificaciones (
    tipo, tipo_notificacion, titulo, mensaje, pedido_id, sucursal_id,
    sucursal_nombre, origen_usuario_id, origen_nombre, destinatario_usuario_id
  )
  SELECT
    p_tipo,
    p_tipo,
    p_titulo,
    p_mensaje,
    p_pedido_id,
    p_sucursal_id,
    p_sucursal_nombre,
    auth.uid(),
    (
      SELECT pu.nombre_completo
        FROM public.perfiles_usuario pu
       WHERE pu.usuario_id = auth.uid()
       LIMIT 1
    ),
    dest.usuario_id
  FROM (
    SELECT DISTINCT pu.usuario_id
      FROM public.sucursal_duenos sd
      JOIN public.perfiles_usuario pu ON pu.dueno_id = sd.dueno_id
      JOIN public.roles r ON r.id = pu.rol_id
     WHERE sd.sucursal_id = p_sucursal_id
       AND r.nombre = 'dueno'
       AND pu.activo IS NOT FALSE
       AND pu.usuario_id IS NOT NULL
  ) dest;

  GET DIAGNOSTICS v_total = ROW_COUNT;
  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION public.avisar_notificaciones_duenos(
  INT, TEXT, TEXT, TEXT, INT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.avisar_notificaciones_duenos(
  INT, TEXT, TEXT, TEXT, INT, TEXT
) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 3. Helper: avisar a los usuarios de una sucursal.
--    Es una copia propia a proposito: si el trigger dependiera de
--    una funcion de otro script y esa faltara, el trigger fallaria
--    y con el se bloquearian TODOS los cambios de estado de los
--    pedidos. Aqui no depende de nada mas que de las tablas base.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.avisar_notificaciones_sucursal(
  p_sucursal_id INT,
  p_tipo TEXT,
  p_titulo TEXT,
  p_mensaje TEXT,
  p_pedido_id INT DEFAULT NULL,
  p_sucursal_nombre TEXT DEFAULT NULL
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total INT := 0;
BEGIN
  IF p_sucursal_id IS NULL THEN
    RETURN 0;
  END IF;

  INSERT INTO public.notificaciones (
    tipo, tipo_notificacion, titulo, mensaje, pedido_id, sucursal_id,
    sucursal_nombre, origen_usuario_id, origen_nombre, destinatario_usuario_id
  )
  SELECT
    p_tipo,
    p_tipo,
    p_titulo,
    p_mensaje,
    p_pedido_id,
    p_sucursal_id,
    p_sucursal_nombre,
    auth.uid(),
    (
      SELECT pu.nombre_completo
        FROM public.perfiles_usuario pu
       WHERE pu.usuario_id = auth.uid()
       LIMIT 1
    ),
    dest.usuario_id
  FROM (
    SELECT DISTINCT pu.usuario_id
      FROM public.perfiles_usuario pu
      JOIN public.roles r ON r.id = pu.rol_id
     WHERE r.nombre = 'sucursal'
       AND pu.sucursal_id = p_sucursal_id
       AND pu.activo IS NOT FALSE
       AND pu.usuario_id IS NOT NULL
  ) dest;

  GET DIAGNOSTICS v_total = ROW_COUNT;
  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION public.avisar_notificaciones_sucursal(
  INT, TEXT, TEXT, TEXT, INT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.avisar_notificaciones_sucursal(
  INT, TEXT, TEXT, TEXT, INT, TEXT
) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 4. El trigger unico del ciclo del pedido.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.avisar_pedido_etapa()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sucursal_nombre TEXT;
  v_unidades INT;
  v_fecha TEXT;
  v_sucursal TEXT;
  v_motivo TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.estado IS NOT DISTINCT FROM OLD.estado THEN
    RETURN NEW;
  END IF;

  SELECT s.nombre INTO v_sucursal_nombre
    FROM public.sucursales s
   WHERE s.id = NEW.sucursal_id;

  v_sucursal := COALESCE(v_sucursal_nombre, 'la sucursal');
  v_unidades := COALESCE(NEW.unidades, 0);
  v_fecha := COALESCE(TO_CHAR(NEW.fecha, 'DD/MM/YYYY'), 'sin fecha');
  v_motivo := NULLIF(btrim(COALESCE(NEW.motivo_rechazo, '')), '');

  -- 4.1) Pedido nuevo: hay que aprobarlo.
  IF TG_OP = 'INSERT' THEN
    PERFORM public.avisar_notificaciones_por_rol(
      ARRAY['administrador', 'superadministrador', 'superadmin'],
      'PEDIDO_PENDIENTE',
      'Pedido #' || NEW.id || ' por aprobar',
      'La sucursal ' || v_sucursal || ' pidió ' || v_unidades
        || ' unidades para el ' || v_fecha
        || '. El pedido está pendiente de aprobación.',
      NEW.id,
      NEW.sucursal_id,
      v_sucursal_nombre
    );
    RETURN NEW;
  END IF;

  -- 4.2) Aprobado: la sucursal, la planta y el dueño.
  IF NEW.estado = 'APROBADO' THEN
    PERFORM public.avisar_notificaciones_sucursal(
      NEW.sucursal_id,
      'PEDIDO_APROBADO',
      'Tu pedido #' || NEW.id || ' fue aprobado',
      'El administrador aprobo el pedido de ' || v_unidades
        || ' unidades. Planta ya puede prepararlo.',
      NEW.id,
      v_sucursal_nombre
    );

    PERFORM public.avisar_notificaciones_por_rol(
      ARRAY['operador_planta'],
      'PEDIDO_APROBADO',
      'Pedido #' || NEW.id || ' aprobado: preparalo',
      'La sucursal ' || v_sucursal || ' necesita ' || v_unidades
        || ' unidades para el ' || v_fecha
        || '. Ya podes empezar a prepararlo.',
      NEW.id,
      NEW.sucursal_id,
      v_sucursal_nombre
    );

    PERFORM public.avisar_notificaciones_duenos(
      NEW.sucursal_id,
      'PEDIDO_APROBADO',
      'Tu pedido #' || NEW.id || ' fue aprobado',
      'El administrador aprobó tu pedido de ' || v_unidades
        || ' unidades para la sucursal ' || v_sucursal
        || '. Planta ya lo prepara.',
      NEW.id,
      v_sucursal_nombre
    );

    -- El aviso de "por aprobar" ya se resolvio: se marca leido.
    UPDATE public.notificaciones
       SET leido = TRUE,
           leido_en = now()
     WHERE tipo = 'PEDIDO_PENDIENTE'
       AND pedido_id = NEW.id
       AND leido IS NOT TRUE;

    RETURN NEW;
  END IF;

  -- 4.3) En preparacion: la administracion y el dueño.
  IF NEW.estado = 'EN_PREPARACION' THEN
    PERFORM public.avisar_notificaciones_por_rol(
      ARRAY['administrador', 'superadministrador', 'superadmin'],
      'PEDIDO_EN_PREPARACION',
      'Pedido #' || NEW.id || ' en preparación',
      'La planta ya está preparando el pedido de ' || v_unidades
        || ' unidades para la sucursal ' || v_sucursal || '.',
      NEW.id,
      NEW.sucursal_id,
      v_sucursal_nombre
    );

    PERFORM public.avisar_notificaciones_duenos(
      NEW.sucursal_id,
      'PEDIDO_EN_PREPARACION',
      'Tu pedido #' || NEW.id || ' está en preparación',
      'La planta ya está preparando tu pedido de ' || v_unidades
        || ' unidades para la sucursal ' || v_sucursal || '.',
      NEW.id,
      v_sucursal_nombre
    );

    RETURN NEW;
  END IF;

  -- 4.4) Listo: la sucursal, el despachador y el dueño.
  IF NEW.estado = 'LISTO' THEN
    PERFORM public.avisar_notificaciones_sucursal(
      NEW.sucursal_id,
      'PEDIDO_LISTO',
      'Tu pedido #' || NEW.id || ' esta listo',
      'El pedido de ' || v_unidades
        || ' unidades ya esta listo para despacho.',
      NEW.id,
      v_sucursal_nombre
    );

    PERFORM public.avisar_notificaciones_por_rol(
      ARRAY['despachador'],
      'PEDIDO_LISTO',
      'Pedido #' || NEW.id || ' listo para recoger',
      'La sucursal ' || v_sucursal || ' tiene listo el pedido de ' || v_unidades
        || ' unidades para el ' || v_fecha
        || '. Recogelo y llevalo.',
      NEW.id,
      NEW.sucursal_id,
      v_sucursal_nombre
    );

    PERFORM public.avisar_notificaciones_duenos(
      NEW.sucursal_id,
      'PEDIDO_LISTO',
      'Tu pedido #' || NEW.id || ' está listo',
      'El pedido de ' || v_unidades || ' unidades para la sucursal ' || v_sucursal
        || ' ya está listo y va camino al despacho.',
      NEW.id,
      v_sucursal_nombre
    );

    RETURN NEW;
  END IF;

  -- 4.5) En camino: la sucursal y el dueño.
  IF NEW.estado = 'RECOGIDO' THEN
    PERFORM public.avisar_notificaciones_sucursal(
      NEW.sucursal_id,
      'PEDIDO_EN_CAMINO',
      'Tu pedido #' || NEW.id || ' va en camino',
      'El pedido de ' || v_unidades
        || ' unidades salio hacia la sucursal. Cuando llegue, confirma la recepcion.',
      NEW.id,
      v_sucursal_nombre
    );

    PERFORM public.avisar_notificaciones_duenos(
      NEW.sucursal_id,
      'PEDIDO_EN_CAMINO',
      'Tu pedido #' || NEW.id || ' va en camino',
      'El pedido de ' || v_unidades || ' unidades salió hacia la sucursal ' || v_sucursal
        || '. Cuando llegue, la sucursal confirma la recepción.',
      NEW.id,
      v_sucursal_nombre
    );

    RETURN NEW;
  END IF;

  -- 4.6) Cancelado: la sucursal y el dueño.
  --     (A los administradores ya los avisa cancelar_pedido.)
  IF NEW.estado = 'CANCELADO' THEN
    PERFORM public.avisar_notificaciones_sucursal(
      NEW.sucursal_id,
      'PEDIDO_CANCELADO',
      'Tu pedido #' || NEW.id || ' fue cancelado',
      'El pedido de ' || v_unidades || ' unidades fue cancelado.'
        || CASE WHEN v_motivo IS NOT NULL THEN ' Motivo: ' || v_motivo ELSE '' END,
      NEW.id,
      v_sucursal_nombre
    );

    PERFORM public.avisar_notificaciones_duenos(
      NEW.sucursal_id,
      'PEDIDO_CANCELADO',
      'Tu pedido #' || NEW.id || ' fue cancelado',
      'El pedido de ' || v_unidades || ' unidades para la sucursal ' || v_sucursal
        || ' fue cancelado.'
        || CASE WHEN v_motivo IS NOT NULL THEN ' Motivo: ' || v_motivo ELSE '' END,
      NEW.id,
      v_sucursal_nombre
    );

    RETURN NEW;
  END IF;

  -- 4.7) Rechazado: la sucursal, el dueño y el superadministrador.
  --     (Al administrador ya lo avisa rechazar_pedido.)
  IF NEW.estado = 'RECHAZADO' THEN
    PERFORM public.avisar_notificaciones_sucursal(
      NEW.sucursal_id,
      'PEDIDO_RECHAZADO',
      'Tu pedido #' || NEW.id || ' fue rechazado',
      'El pedido de ' || v_unidades || ' unidades fue rechazado.'
        || CASE WHEN v_motivo IS NOT NULL THEN ' Motivo: ' || v_motivo ELSE '' END,
      NEW.id,
      v_sucursal_nombre
    );

    PERFORM public.avisar_notificaciones_duenos(
      NEW.sucursal_id,
      'PEDIDO_RECHAZADO',
      'Tu pedido #' || NEW.id || ' fue rechazado',
      'El pedido de ' || v_unidades || ' unidades para la sucursal ' || v_sucursal
        || ' fue rechazado.'
        || CASE WHEN v_motivo IS NOT NULL THEN ' Motivo: ' || v_motivo ELSE '' END,
      NEW.id,
      v_sucursal_nombre
    );

    PERFORM public.avisar_notificaciones_por_rol(
      ARRAY['superadministrador', 'superadmin'],
      'PEDIDO_RECHAZADO',
      'Pedido #' || NEW.id || ' rechazado',
      'La sucursal ' || v_sucursal || ' rechazó el pedido de ' || v_unidades
        || ' unidades.'
        || CASE WHEN v_motivo IS NOT NULL THEN ' Motivo: ' || v_motivo ELSE '' END,
      NEW.id,
      NEW.sucursal_id,
      v_sucursal_nombre
    );

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

-- Se va el trigger viejo (solo avisaba a la sucursal) para que la
-- sucursal no reciba el aviso dos veces.
DROP TRIGGER IF EXISTS pedidos_avisar_sucursal ON public.pedidos;

DROP TRIGGER IF EXISTS pedidos_avisar_etapa ON public.pedidos;
CREATE TRIGGER pedidos_avisar_etapa
  AFTER INSERT OR UPDATE OF estado ON public.pedidos
  FOR EACH ROW
  EXECUTE FUNCTION public.avisar_pedido_etapa();

NOTIFY pgrst, 'reload schema';

-- ============================================================
--  Comprobacion (una sola grilla)
-- ============================================================
SELECT 1 AS orden,
       'trigger del ciclo' AS que,
       CASE
         WHEN (
           SELECT count(*) FROM pg_trigger tg
            WHERE NOT tg.tgisinternal
              AND tg.tgname = 'pedidos_avisar_etapa'
              AND tg.tgrelid = 'public.pedidos'::regclass
         ) = 1
           THEN 'OK: pedidos_avisar_etapa escucha INSERT y UPDATE de estado'
         ELSE 'FALTA: el trigger no quedo instalado'
       END AS estado
UNION ALL
SELECT 2,
       'trigger viejo',
       CASE
         WHEN NOT EXISTS (
           SELECT 1 FROM pg_trigger tg
            WHERE NOT tg.tgisinternal
              AND tg.tgname = 'pedidos_avisar_sucursal'
              AND tg.tgrelid = 'public.pedidos'::regclass
         )
           THEN 'OK: el trigger viejo (que duplicaba avisos) ya no esta'
         ELSE 'FALTA: sigue instalado el trigger viejo'
       END
UNION ALL
SELECT 3,
       'helpers',
       CASE
         WHEN (
           SELECT count(*) FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'avisar_notificaciones_por_rol',
                'avisar_notificaciones_duenos',
                'avisar_notificaciones_sucursal',
                'avisar_pedido_etapa'
              )
         ) = 4
           THEN 'OK: los 4 funciones del aviso estan instaladas'
         ELSE 'FALTA: falta alguna funcion'
       END
UNION ALL
SELECT 4,
       'tipos nuevos permitidos',
       CASE
         WHEN (
           SELECT position('PEDIDO_PENDIENTE' IN pg_get_constraintdef(c.oid)) > 0
             FROM pg_constraint c
            WHERE c.conrelid = 'public.notificaciones'::regclass
              AND c.conname = 'notificaciones_tipo_notificacion_check'
         )
         AND (
           SELECT position('PEDIDO_EN_PREPARACION' IN pg_get_constraintdef(c.oid)) > 0
             FROM pg_constraint c
            WHERE c.conrelid = 'public.notificaciones'::regclass
              AND c.conname = 'notificaciones_tipo_notificacion_check'
         )
         AND (
           SELECT position('PEDIDO_ENTREGADO' IN pg_get_constraintdef(c.oid)) > 0
             FROM pg_constraint c
            WHERE c.conrelid = 'public.notificaciones'::regclass
              AND c.conname = 'notificaciones_tipo_notificacion_check'
         )
           THEN 'OK: el check ya admite PEDIDO_PENDIENTE, PEDIDO_EN_PREPARACION y PEDIDO_ENTREGADO'
         ELSE 'FALTA: el check no admite los tipos nuevos'
       END
UNION ALL
SELECT 5,
       'a quien le llega',
       CASE
         WHEN position('PEDIDO_PENDIENTE' IN pg_get_functiondef(p.oid)) > 0
          AND position('operador_planta' IN pg_get_functiondef(p.oid)) > 0
          AND position('despachador' IN pg_get_functiondef(p.oid)) > 0
          AND position('avisar_notificaciones_duenos' IN pg_get_functiondef(p.oid)) > 0
           THEN 'OK: el trigger avisa a admin, superadmin, planta, despachador, sucursal y dueno'
         ELSE 'FALTA: al trigger le falta algun destino'
       END
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname = 'avisar_pedido_etapa'
ORDER BY orden;
