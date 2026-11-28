-- ============================================================
--  ARREGLAR RECIBOS Y EVIDENCIAS DE LAS NOTIFICACIONES
-- ------------------------------------------------------------
--  QUE PROBLEMAS RESUELVE
--
--  1) "LOS QUE RECIBEN EL RECIBO NO LO VEN"
--     a) Los avisos de recepcion (RECEPCION_PEDIDO /
--        RECEPCION_FALTANTES) se guardaban escribiendo solo la
--        columna "tipo": la columna "tipo_notificacion" se
--        quedaba en 'INFO'. Ademas el CHECK de esa columna no
--        aceptaba RECEPCION_PLANTA.
--        Este script deja los dos campos iguales y amplia el CHECK.
--
--     b) LA CAUSA DE FONDO: en la base hay dos nombres posibles
--        para el rol principal ('superadmin' y
--        'superadministrador') y los helpers de seguridad solo
--        conocian el primero. Una cuenta con rol
--        'superadministrador' NO podia leer:
--          - public.pedidos,
--          - public.pedido_recepciones (el recibo),
--          - public.despacho_pollo,
--          - los ingresos de planta,
--        y el trigger que le impide APROBAR pedidos tampoco lo
--        frenaba (porque get_user_es_superadmin() era FALSE).
--        Aqui se arregla el helper y se agregan politicas de
--        LECTURA para el superadmin (las de escritura siguen
--        siendo solo del administrador: consulta, pero no aprueba).
--
--  2) "NO SE VE LA FOTO DE EVIDENCIA NI LA FIRMA"
--     Las politicas del bucket "evidencias" dejaban afuera a:
--       - el dueno (no podia ver el recibo de SUS sucursales),
--       - el superadministrador,
--       - el ayudante (no podia ver ni SUBIR la evidencia de la
--         revision que tiene asignada).
--     Ademas la politica de administracion del bucket (FOR ALL)
--     le daba permisos a mas roles que la de lectura: como las
--     policies se unen, terminaba mandando.
--
--  3) "VER PEDIDO / VER MULTA NO LLEVAN AL LUGAR CORRECTO"
--     Eso es de la app (src/modules/notificaciones/rutaAviso.js).
--     Este script solo deja los datos bien clasificados para que
--     la app pueda decidir.
--
--  REQUISITOS
--    - public.notificaciones (REPORTE_ENTREGA_ADMIN.sql)
--    - public.pedidos, public.pedido_recepciones (instalar.sql)
--    - Los scripts de papelera (AVISOS_PAPELERA.sql) son
--      complementarios: este no los necesita.
--
--  IMPORTANTE
--    Si despues corres ACCESO_IMPRESION_RECEPCIONES_ADMIN.sql,
--    PROTEGER_REPORTE_ENTREGA.sql o BUCKET_EVIDENCIAS.sql, esas
--    policies reemplazan las de este archivo: corre este de nuevo.
--
--  Es idempotente: se puede correr las veces que haga falta.
--  No borra avisos, pedidos ni archivos.
--
--  Ejecutar en Supabase > SQL Editor.
--  Devuelve UNA sola grilla con el resultado (13 filas).
-- ============================================================

-- ------------------------------------------------------------
-- 1) El rol exacto del usuario
--    get_user_rol() devuelve 'administrador' tambien para el
--    superadmin: para separarlos hace falta el nombre del rol
--    tal cual esta en la tabla public.roles.
-- ------------------------------------------------------------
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

-- ------------------------------------------------------------
-- 2) Helpers que deben reconocer LOS DOS nombres del rol
--    principal: 'superadmin' y 'superadministrador'.
--
--    get_user_es_superadmin() es el que frena al superadmin de
--    aprobar pedidos (trigger pedidos_impedir_aprobacion_superadmin),
--    asi que con el nombre correcto vuelve a frenarlo.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_user_es_superadmin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.perfiles_usuario p
      JOIN public.roles r ON r.id = p.rol_id
     WHERE p.usuario_id = auth.uid()
       AND r.nombre IN ('superadmin', 'superadministrador')
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_user_es_superadmin() TO authenticated;

CREATE OR REPLACE FUNCTION public.perfil_es_superadministrador(p_usuario_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.perfiles_usuario p
      JOIN public.roles r ON r.id = p.rol_id
     WHERE p.usuario_id = p_usuario_id
       AND r.nombre IN ('superadmin', 'superadministrador')
  );
$$;

CREATE OR REPLACE FUNCTION public.perfil_es_administrador_privilegiado(p_usuario_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.perfiles_usuario p
      JOIN public.roles r ON r.id = p.rol_id
     WHERE p.usuario_id = p_usuario_id
       AND r.nombre IN ('administrador', 'superadmin', 'superadministrador')
  );
$$;

-- ------------------------------------------------------------
-- 3) CHECK de tipo_notificacion + tipos de los avisos de
--    recepcion (todo en una funcion, para que si la columna no
--    existe no se caiga el script entero).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._arreglar_tipos_notificacion()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_columna INT;
  v_nombre TEXT;
BEGIN
  SELECT attnum INTO v_columna
    FROM pg_attribute
   WHERE attrelid = 'public.notificaciones'::regclass
     AND attname = 'tipo_notificacion'
     AND NOT attisdropped;

  IF v_columna IS NULL THEN
    RETURN;
  END IF;

  -- 3.1) Si el aviso tiene un tipo conocido, se copia a
  --      tipo_notificacion (asi los dos campos siempre coinciden
  --      y las consultas que filtran por cualquiera de los dos
  --      encuentran el aviso).
  UPDATE public.notificaciones
     SET tipo_notificacion = tipo
   WHERE tipo IS NOT NULL
     AND tipo IN (
       'INFO', 'REVISION', 'MULTA', 'ALERTA', 'OBSERVACION',
       'REPORTE_ENTREGA', 'REPORTE_ENTREGA_PENDIENTE_DUENO', 'REPORTE_ROSTICERO',
       'PEDIDO', 'PEDIDO_PENDIENTE', 'PEDIDO_APROBADO', 'PEDIDO_EN_PREPARACION',
       'PEDIDO_LISTO', 'PEDIDO_EN_CAMINO', 'PEDIDO_CANCELADO', 'PEDIDO_RECHAZADO',
       'PEDIDO_ENTREGADO',
       'RECEPCION_PEDIDO', 'RECEPCION_FALTANTES', 'RECEPCION_PLANTA'
     )
     AND tipo_notificacion IS DISTINCT FROM tipo;

  -- 3.2) Los tipos que no existen en la lista pasan a INFO.
  UPDATE public.notificaciones
     SET tipo_notificacion = 'INFO'
   WHERE tipo_notificacion IS NULL
      OR tipo_notificacion NOT IN (
        'INFO', 'REVISION', 'MULTA', 'ALERTA', 'OBSERVACION',
        'REPORTE_ENTREGA', 'REPORTE_ENTREGA_PENDIENTE_DUENO', 'REPORTE_ROSTICERO',
        'PEDIDO', 'PEDIDO_PENDIENTE', 'PEDIDO_APROBADO', 'PEDIDO_EN_PREPARACION',
        'PEDIDO_LISTO', 'PEDIDO_EN_CAMINO', 'PEDIDO_CANCELADO', 'PEDIDO_RECHAZADO',
        'PEDIDO_ENTREGADO',
        'RECEPCION_PEDIDO', 'RECEPCION_FALTANTES', 'RECEPCION_PLANTA'
      );

  -- 3.3) Se borran TODOS los CHECK de esa columna (puede haber mas
  --      de uno y con nombres distintos).
  FOR v_nombre IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'public.notificaciones'::regclass
       AND c.contype = 'c'
       AND (
            c.conname = 'notificaciones_tipo_notificacion_check'
         OR c.conkey = ARRAY[v_columna]::smallint[]
         OR pg_get_constraintdef(c.oid) ILIKE '%tipo_notificacion%'
       )
  LOOP
    EXECUTE format('ALTER TABLE public.notificaciones DROP CONSTRAINT %I', v_nombre);
  END LOOP;

  -- 3.4) Se recrea el CHECK con la lista completa (incluye
  --      RECEPCION_PLANTA, que antes no entraba).
  ALTER TABLE public.notificaciones
    ADD CONSTRAINT notificaciones_tipo_notificacion_check
    CHECK (tipo_notificacion IN (
      'INFO', 'REVISION', 'MULTA', 'ALERTA', 'OBSERVACION',
      'REPORTE_ENTREGA', 'REPORTE_ENTREGA_PENDIENTE_DUENO', 'REPORTE_ROSTICERO',
      'PEDIDO', 'PEDIDO_PENDIENTE', 'PEDIDO_APROBADO', 'PEDIDO_EN_PREPARACION',
      'PEDIDO_LISTO', 'PEDIDO_EN_CAMINO', 'PEDIDO_CANCELADO', 'PEDIDO_RECHAZADO',
      'PEDIDO_ENTREGADO',
      'RECEPCION_PEDIDO', 'RECEPCION_FALTANTES', 'RECEPCION_PLANTA'
    ));
END;
$$;

-- ------------------------------------------------------------
-- 4) Avisos de recepcion: se vuelven a crear las funciones que
--    los generan para que escriban "tipo" Y "tipo_notificacion".
--
--    Se borran por OID (no por firma): si queda una version con
--    otro tipo de retorno, el CREATE falla y se revierte todo.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._borrar_funciones_por_nombre(p_nombres TEXT[])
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
       AND p.proname = ANY(p_nombres)
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s CASCADE', v_oid::regprocedure);
    v_total := v_total + 1;
  END LOOP;
  RETURN v_total;
END;
$$;

SELECT public._borrar_funciones_por_nombre(ARRAY['confirmar_recepcion_pedido']);

CREATE OR REPLACE FUNCTION public.confirmar_recepcion_pedido(
  p_pedido_id INT,
  p_unidades_recibidas INT,
  p_foto_url TEXT,
  p_firma_url TEXT,
  p_recibido_por TEXT DEFAULT NULL,
  p_observaciones TEXT DEFAULT NULL,
  p_latitude NUMERIC DEFAULT NULL,
  p_longitud NUMERIC DEFAULT NULL,
  p_fotos_extra TEXT[] DEFAULT NULL
)
RETURNS public.pedido_recepciones
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pedido_sucursal  INT;
  v_pedido_unidades  INT;
  v_pedido_estado    TEXT;
  v_perfil_id        INT;
  v_perfil_sucursal  INT;
  v_faltantes        BOOLEAN;
  v_id_recepcion     INT;
  v_fotos            TEXT[];
  v_sucursal_nombre  TEXT;
  v_origen_nombre    TEXT;
  v_faltantes_n      INT;
  v_sobran_n         INT;
  v_tipo             TEXT;
BEGIN
  SELECT p.sucursal_id, p.unidades, p.estado
    INTO v_pedido_sucursal, v_pedido_unidades, v_pedido_estado
    FROM public.pedidos p
   WHERE p.id = p_pedido_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pedido no existe';
  END IF;

  v_pedido_unidades := COALESCE(v_pedido_unidades, 0);

  SELECT pr.id, pr.sucursal_id
    INTO v_perfil_id, v_perfil_sucursal
    FROM public.perfiles_usuario pr
   WHERE pr.usuario_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Perfil no encontrado';
  END IF;

  -- IS DISTINCT FROM y no <>: con rol NULL (usuario sin perfil o
  -- llamada sin sesion) la comparacion da NULL y el IF no se
  -- dispara, dejando pasar a cualquiera.
  IF public.get_user_rol() IS DISTINCT FROM 'administrador'
     AND v_pedido_sucursal IS DISTINCT FROM v_perfil_sucursal THEN
    RAISE EXCEPTION 'No tenes permiso para recibir este pedido';
  END IF;

  IF v_pedido_estado <> 'RECOGIDO' THEN
    RAISE EXCEPTION 'El pedido aun no fue recogido (estado actual: %)', v_pedido_estado;
  END IF;

  IF p_unidades_recibidas IS NULL OR p_unidades_recibidas < 0 THEN
    RAISE EXCEPTION 'Las unidades recibidas no pueden ser negativas';
  END IF;

  IF p_foto_url IS NULL OR btrim(p_foto_url) = '' THEN
    RAISE EXCEPTION 'Adjunta la foto de la entrega, es la evidencia de que llego el pedido';
  END IF;
  IF p_firma_url IS NULL OR btrim(p_firma_url) = '' THEN
    RAISE EXCEPTION 'Falta la firma de quien recibio el pedido';
  END IF;
  IF p_recibido_por IS NULL OR btrim(p_recibido_por) = '' THEN
    RAISE EXCEPTION 'Escribe el nombre de quien recibio el pedido';
  END IF;

  PERFORM public.verificar_archivo('evidencias', p_foto_url, 'la foto de la entrega');
  PERFORM public.verificar_archivo('evidencias', p_firma_url, 'la firma de quien recibio');

  v_fotos := public.validar_fotos_extra(p_fotos_extra, 'pedido-' || p_pedido_id || '/');

  v_faltantes := p_unidades_recibidas < v_pedido_unidades;

  -- La carga que ya existe queda como recibida. No se inserta otra
  -- fila, porque el inventario sumaria los kilos dos veces.
  UPDATE public.despacho_pollo
     SET estado_recepcion = 'RECIBIDO'
   WHERE pedido_id = p_pedido_id;

  INSERT INTO public.pedido_recepciones (
    pedido_id, unidades_recibidas, faltantes, observaciones,
    recibido_por, recibido_por_nombre, foto_url, firma_url,
    latitude, longitud, fotos_extra
  )
  VALUES (
    p_pedido_id,
    p_unidades_recibidas,
    v_faltantes,
    p_observaciones,
    auth.uid(),
    btrim(p_recibido_por),
    p_foto_url,
    p_firma_url,
    p_latitude,
    p_longitud,
    v_fotos
  )
  RETURNING id INTO v_id_recepcion;

  UPDATE public.pedidos SET estado = 'ENTREGADO' WHERE id = p_pedido_id;

  -- ------------------------------------------------------------
  -- Enviar el comprobante de cada recepción, completa o con
  -- faltantes, a administración, superadministración y dueños.
  -- Se escribe "tipo" y "tipo_notificacion" con el mismo valor:
  -- antes solo se llenaba "tipo" y el otro se quedaba en 'INFO'.
  -- ------------------------------------------------------------
  v_faltantes_n := GREATEST(v_pedido_unidades - p_unidades_recibidas, 0);
  v_sobran_n := GREATEST(p_unidades_recibidas - v_pedido_unidades, 0);
  v_tipo := CASE WHEN v_faltantes_n > 0 THEN 'RECEPCION_FALTANTES' ELSE 'RECEPCION_PEDIDO' END;

  SELECT s.nombre INTO v_sucursal_nombre
    FROM public.sucursales s
   WHERE s.id = v_pedido_sucursal;

  SELECT pu.nombre_completo INTO v_origen_nombre
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = auth.uid();

  INSERT INTO public.notificaciones (
    tipo, tipo_notificacion, titulo, mensaje, pedido_id, sucursal_id, sucursal_nombre,
    unidades_pedidas, unidades_recibidas, faltantes,
    recibido_por, observaciones_recepcion,
    foto_url, firma_url, fotos_extra,
    origen_usuario_id, origen_nombre, destinatario_usuario_id
  )
  SELECT
    v_tipo,
    v_tipo,
    CASE
      WHEN v_faltantes_n > 0 THEN 'Faltantes en el pedido #' || p_pedido_id
      ELSE 'Pedido #' || p_pedido_id || ' recibido'
    END,
    CASE
      WHEN v_faltantes_n > 0
        THEN 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
             || ' recibió ' || p_unidades_recibidas || ' de ' || v_pedido_unidades
             || ' unidades: faltan ' || v_faltantes_n || '.'
      WHEN v_sobran_n > 0
        THEN 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
             || ' recibió ' || p_unidades_recibidas || ' unidades de las '
             || v_pedido_unidades || ' pedidas: sobran ' || v_sobran_n || '.'
      ELSE 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
           || ' recibió correctamente las ' || p_unidades_recibidas
           || ' unidades del pedido.'
    END,
    p_pedido_id,
    v_pedido_sucursal,
    v_sucursal_nombre,
    v_pedido_unidades,
    p_unidades_recibidas,
    v_faltantes_n,
    NULLIF(btrim(COALESCE(p_recibido_por, '')), ''),
    NULLIF(btrim(COALESCE(p_observaciones, '')), ''),
    p_foto_url,
    p_firma_url,
    v_fotos,
    auth.uid(),
    v_origen_nombre,
    destinatario.usuario_id
  FROM (
    SELECT pu.usuario_id
      FROM public.perfiles_usuario pu
      JOIN public.roles r ON r.id = pu.rol_id
     WHERE r.nombre IN ('administrador', 'superadmin', 'superadministrador')
       AND pu.activo IS NOT FALSE
       AND pu.usuario_id IS NOT NULL
    UNION
    SELECT pu.usuario_id
      FROM public.sucursal_duenos sd
      JOIN public.perfiles_usuario pu ON pu.dueno_id = sd.dueno_id
      JOIN public.roles r ON r.id = pu.rol_id
     WHERE sd.sucursal_id = v_pedido_sucursal
       AND r.nombre = 'dueno'
       AND pu.activo IS NOT FALSE
       AND pu.usuario_id IS NOT NULL
  ) AS destinatario;

  RETURN (SELECT r FROM public.pedido_recepciones r WHERE r.id = v_id_recepcion);
END;
$$;

GRANT EXECUTE ON FUNCTION public.confirmar_recepcion_pedido(
  INT, INT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT[]
) TO authenticated;

-- El aviso que va al despachador: mismo cambio (tipo y
-- tipo_notificacion iguales).
SELECT public._borrar_funciones_por_nombre(ARRAY['avisar_despachadores_recepcion_pedido']);

CREATE OR REPLACE FUNCTION public.avisar_despachadores_recepcion_pedido()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_unidades_pedidas INT;
  v_sucursal_id INT;
  v_sucursal_nombre TEXT;
  v_origen_nombre TEXT;
  v_faltantes INT;
  v_tipo TEXT;
BEGIN
  SELECT p.unidades, p.sucursal_id, s.nombre
    INTO v_unidades_pedidas, v_sucursal_id, v_sucursal_nombre
    FROM public.pedidos p
    JOIN public.sucursales s ON s.id = p.sucursal_id
   WHERE p.id = NEW.pedido_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontró el pedido % de la recepción', NEW.pedido_id;
  END IF;

  v_faltantes := GREATEST(COALESCE(v_unidades_pedidas, 0) - COALESCE(NEW.unidades_recibidas, 0), 0);
  v_tipo := CASE WHEN v_faltantes > 0 THEN 'RECEPCION_FALTANTES' ELSE 'RECEPCION_PEDIDO' END;

  SELECT pu.nombre_completo
    INTO v_origen_nombre
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = NEW.recibido_por;

  INSERT INTO public.notificaciones (
    tipo, tipo_notificacion, titulo, mensaje, pedido_id, sucursal_id, sucursal_nombre,
    unidades_pedidas, unidades_recibidas, faltantes,
    recibido_por, observaciones_recepcion, foto_url, firma_url, fotos_extra,
    origen_usuario_id, origen_nombre, destinatario_usuario_id
  )
  SELECT
    v_tipo,
    v_tipo,
    CASE
      WHEN v_faltantes > 0 THEN 'Faltantes en el pedido #' || NEW.pedido_id
      ELSE 'Pedido #' || NEW.pedido_id || ' recibido'
    END,
    CASE
      WHEN v_faltantes > 0
        THEN 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
             || ' recibió ' || COALESCE(NEW.unidades_recibidas, 0) || ' de '
             || COALESCE(v_unidades_pedidas, 0) || ' unidades: faltan ' || v_faltantes || '.'
      WHEN NEW.unidades_recibidas > COALESCE(v_unidades_pedidas, 0)
        THEN 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
             || ' recibió ' || NEW.unidades_recibidas || ' unidades de las '
             || COALESCE(v_unidades_pedidas, 0) || ' pedidas: sobran '
             || (NEW.unidades_recibidas - COALESCE(v_unidades_pedidas, 0)) || '.'
      ELSE 'La sucursal ' || COALESCE(v_sucursal_nombre, 'sin nombre')
           || ' recibió correctamente las ' || COALESCE(NEW.unidades_recibidas, 0)
           || ' unidades del pedido.'
    END,
    NEW.pedido_id,
    v_sucursal_id,
    v_sucursal_nombre,
    v_unidades_pedidas,
    NEW.unidades_recibidas,
    v_faltantes,
    NULLIF(btrim(COALESCE(NEW.recibido_por_nombre, '')), ''),
    NULLIF(btrim(COALESCE(NEW.observaciones, '')), ''),
    NEW.foto_url,
    NEW.firma_url,
    COALESCE(NEW.fotos_extra, '{}'),
    NEW.recibido_por,
    v_origen_nombre,
    destinatario.usuario_id
  FROM (
    SELECT pu.usuario_id
      FROM public.perfiles_usuario pu
      JOIN public.roles r ON r.id = pu.rol_id
     WHERE r.nombre = 'despachador'
       AND pu.activo IS NOT FALSE
       AND pu.usuario_id IS NOT NULL
  ) AS destinatario;

  RETURN NEW;
END;
$$;

-- El trigger sigue igual (solo cambia el cuerpo de la funcion).
DROP TRIGGER IF EXISTS avisar_despachadores_recepcion ON public.pedido_recepciones;
CREATE TRIGGER avisar_despachadores_recepcion
  AFTER INSERT ON public.pedido_recepciones
  FOR EACH ROW
  EXECUTE FUNCTION public.avisar_despachadores_recepcion_pedido();

-- ------------------------------------------------------------
-- 5) Politicas del bucket "evidencias"
--
--    Quien puede VER (foto de entrega, firma, fotos de apoyo):
--      - administrador: todo.
--      - superadministrador: todo menos las fotos del reporte de
--        entrega ("pedido-<id>/observaciones/"), que son del
--        administrador.
--      - planta, despacho y sucursal: la evidencia operativa.
--      - dueno: la evidencia de los pedidos de SUS sucursales y la
--        de las revisiones que le llegan.
--      - ayudante: la evidencia de las revisiones que tiene
--        asignadas.
--      - cualquiera: los reportes de entrega ya enviados al
--        administrador (si esa tabla existe).
--
--    Quien puede SUBIR: se agrega el ayudante (antes no podia
--    subir la evidencia de la revision: por eso no se veian las
--    fotos).
--
--    La politica de ADMINISTRAR el bucket queda solo para el
--    administrador: antes era "FOR ALL" para varios roles y, como
--    las policies se unen, terminaba dejando leer archivos que la
--    politica de lectura negaba.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._arreglar_politicas_evidencia()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
DECLARE
  v_clausulas TEXT := '';
  v_uso TEXT;
  v_tiene_reportes BOOLEAN;
  v_tiene_revisiones BOOLEAN;
  v_tiene_videos BOOLEAN;
  v_tiene_ayudante BOOLEAN;
BEGIN
  v_tiene_reportes := to_regclass('public.pedido_reportes_entrega') IS NOT NULL;
  v_tiene_revisiones := to_regclass('public.revisiones_dueno') IS NOT NULL;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'revisiones_dueno'
       AND column_name = 'videos'
  ) INTO v_tiene_videos;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'revisiones_dueno'
       AND column_name = 'ayudante_usuario_id'
  ) INTO v_tiene_ayudante;

  -- El administrador ve toda la evidencia.
  v_clausulas := '      public.get_user_rol_exacto() = ''administrador''';

  -- El superadministrador ve la evidencia operativa, menos las fotos
  -- del reporte de entrega (esas son del administrador).
  v_clausulas := v_clausulas || ' OR ('
    || 'public.get_user_rol_exacto() IN (''superadmin'', ''superadministrador'')'
    || ' AND storage.objects.name NOT LIKE ''%/observaciones/%'')';

  -- Planta, despacho y sucursal ven la evidencia operativa.
  v_clausulas := v_clausulas || ' OR ('
    || 'public.get_user_rol_exacto() IN (''operador_planta'', ''despachador'', ''sucursal'')'
    || ' AND storage.objects.name NOT LIKE ''%/observaciones/%'')';

  -- El dueno ve la foto y la firma de los pedidos de SUS sucursales.
  IF to_regclass('public.pedidos') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'pedidos'
          AND column_name = 'sucursal_id'
     ) THEN
    v_clausulas := v_clausulas || ' OR ('
      || 'public.get_user_rol_exacto() = ''dueno'''
      || ' AND storage.objects.name NOT LIKE ''%/observaciones/%'''
      || ' AND EXISTS ('
      || 'SELECT 1 FROM public.pedidos p'
      || ' WHERE p.id::TEXT = substring(storage.objects.name FROM ''^pedido-([0-9]+)/'')'
      || ' AND p.sucursal_id = ANY(public.get_user_sucursales_dueno())'
      || '))';
  END IF;

  -- El dueno ve la evidencia de las revisiones que le llegan.
  IF v_tiene_revisiones THEN
    v_clausulas := v_clausulas || ' OR ('
      || 'public.get_user_rol_exacto() = ''dueno'''
      || ' AND EXISTS ('
      || 'SELECT 1 FROM public.revisiones_dueno rev'
      || ' WHERE rev.dueno_id IN ('
      || 'SELECT pu.dueno_id FROM public.perfiles_usuario pu'
      || ' WHERE pu.usuario_id = auth.uid())'
      || ' AND rev.documento_url = storage.objects.name))';
  END IF;

  -- El ayudante ve la evidencia de SUS revisiones.
  IF v_tiene_revisiones AND v_tiene_ayudante THEN
    v_clausulas := v_clausulas || ' OR ('
      || 'public.get_user_rol_exacto() = ''ayudante'''
      || ' AND EXISTS ('
      || 'SELECT 1 FROM public.revisiones_dueno rev'
      || ' WHERE rev.ayudante_usuario_id = auth.uid()'
      || ' AND rev.documento_url = storage.objects.name))';
  END IF;

  -- Los videos de las revisiones (carpeta <revision_id>/...).
  IF v_tiene_revisiones AND v_tiene_videos THEN
    v_clausulas := v_clausulas || ' OR EXISTS ('
      || 'SELECT 1 FROM public.revisiones_dueno rev'
      || ' WHERE rev.videos @> ARRAY[storage.objects.name]'
      || ' AND ('
      || '  rev.dueno_id IN ('
      || '    SELECT pu.dueno_id FROM public.perfiles_usuario pu'
      || '     WHERE pu.usuario_id = auth.uid())';
    IF v_tiene_ayudante THEN
      v_clausulas := v_clausulas
        || ' OR rev.ayudante_usuario_id = auth.uid()';
    END IF;
    v_clausulas := v_clausulas || ' ))';
  END IF;

  -- Los reportes de entrega ya enviados al administrador los puede
  -- ver cualquiera del sistema.
  IF v_tiene_reportes THEN
    v_clausulas := v_clausulas || ' OR EXISTS ('
      || 'SELECT 1 FROM public.pedido_reportes_entrega r'
      || ' WHERE r.pedido_id::TEXT = substring(storage.objects.name FROM ''^pedido-([0-9]+)/'')'
      || ' AND r.enviado_admin_en IS NOT NULL)';
  END IF;

  v_uso := 'bucket_id = ''evidencias'' AND (' || v_clausulas || ')';

  EXECUTE 'DROP POLICY IF EXISTS evidencias_ver ON storage.objects';
  EXECUTE 'CREATE POLICY evidencias_ver ON storage.objects
    FOR SELECT TO authenticated
    USING (' || v_uso || ')';

  EXECUTE 'DROP POLICY IF EXISTS evidencias_administrar ON storage.objects';
  EXECUTE 'CREATE POLICY evidencias_administrar ON storage.objects
    FOR ALL TO authenticated
    USING (bucket_id = ''evidencias'' AND public.get_user_rol_exacto() = ''administrador'')
    WITH CHECK (bucket_id = ''evidencias'' AND public.get_user_rol_exacto() = ''administrador'')';

  EXECUTE 'DROP POLICY IF EXISTS evidencias_subir ON storage.objects';
  EXECUTE 'CREATE POLICY evidencias_subir ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
      bucket_id = ''evidencias''
      AND (
        public.get_user_rol_exacto() IN (''sucursal'', ''despachador'', ''operador_planta'', ''administrador'')
        OR (
          public.get_user_rol_exacto() = ''ayudante''
          AND storage.objects.name ~ ''^[0-9]+/''
        )
      )
    )';
END;
$$;

-- ------------------------------------------------------------
-- 6) Avisos de recepcion que YA estaban guardados: se les
--    corrige el tipo para que la app los muestre como recibos
--    (no como avisos sueltos).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._normalizar_recibos_existentes()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.notificaciones
     SET tipo_notificacion = tipo
   WHERE tipo IN ('RECEPCION_PEDIDO', 'RECEPCION_FALTANTES', 'RECEPCION_PLANTA')
     AND tipo_notificacion IS DISTINCT FROM tipo;
END;
$$;

-- ------------------------------------------------------------
-- 7) Lectura del superadministrador: politicas NUEVAS de solo
--    lectura (las que ya estan no se tocan). Las de escritura
--    siguen siendo solo del administrador.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._arreglar_lectura_superadmin()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF to_regclass('public.pedidos') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS pedidos_lectura_superadmin ON public.pedidos';
    EXECUTE 'CREATE POLICY pedidos_lectura_superadmin ON public.pedidos
      FOR SELECT TO authenticated
      USING (public.get_user_es_superadmin())';
  END IF;

  IF to_regclass('public.pedido_recepciones') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS recepciones_lectura_superadmin ON public.pedido_recepciones';
    EXECUTE 'CREATE POLICY recepciones_lectura_superadmin ON public.pedido_recepciones
      FOR SELECT TO authenticated
      USING (public.get_user_es_superadmin())';
  END IF;

  IF to_regclass('public.despacho_pollo') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS despacho_lectura_superadmin ON public.despacho_pollo';
    EXECUTE 'CREATE POLICY despacho_lectura_superadmin ON public.despacho_pollo
      FOR SELECT TO authenticated
      USING (public.get_user_es_superadmin())';
  END IF;

  IF to_regclass('public.recepcion_pollo') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS recepcion_lectura_superadmin ON public.recepcion_pollo';
    EXECUTE 'CREATE POLICY recepcion_lectura_superadmin ON public.recepcion_pollo
      FOR SELECT TO authenticated
      USING (public.get_user_es_superadmin())';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.impedir_aprobacion_pedido_superadmin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.get_user_es_superadmin()
     AND OLD.estado = 'PENDIENTE'
     AND NEW.estado = 'APROBADO' THEN
    RAISE EXCEPTION 'El Superadmin puede consultar pedidos, pero no aprobarlos.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.impedir_aprobacion_pedido_superadmin() FROM PUBLIC;
DROP TRIGGER IF EXISTS pedidos_impedir_aprobacion_superadmin ON public.pedidos;
DROP TRIGGER IF EXISTS pedidos_impedir_escritura_superadmin ON public.pedidos;
DROP FUNCTION IF EXISTS public.impedir_escritura_pedidos_superadmin();
CREATE TRIGGER pedidos_impedir_aprobacion_superadmin
  BEFORE UPDATE OF estado ON public.pedidos
  FOR EACH ROW
  EXECUTE FUNCTION public.impedir_aprobacion_pedido_superadmin();

-- ------------------------------------------------------------
-- 8) Se aplica todo y se devuelve UNA sola grilla
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._aplicar_arreglos()
RETURNS TABLE (orden INT, que TEXT, estado TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
BEGIN
  PERFORM public._arreglar_tipos_notificacion();
  PERFORM public._arreglar_politicas_evidencia();
  PERFORM public._normalizar_recibos_existentes();
  PERFORM public._arreglar_lectura_superadmin();

  RETURN QUERY
  SELECT 1,
         'check de tipo_notificacion',
         CASE
           WHEN (
             SELECT count(*) FROM pg_constraint c
              WHERE c.conrelid = 'public.notificaciones'::regclass
                AND c.conname = 'notificaciones_tipo_notificacion_check'
                AND pg_get_constraintdef(c.oid) ILIKE '%RECEPCION_PLANTA%'
           ) = 1
             THEN 'OK: el CHECK acepta RECEPCION_PLANTA y los demas tipos'
           ELSE 'FALTA: el CHECK no quedo como corresponde'
         END
  UNION ALL
  SELECT 2,
         'recibos con el tipo bien puesto',
         CASE
           WHEN (
             SELECT count(*) FROM public.notificaciones
              WHERE tipo IN ('RECEPCION_PEDIDO', 'RECEPCION_FALTANTES', 'RECEPCION_PLANTA')
                AND tipo_notificacion IS DISTINCT FROM tipo
           ) = 0
             THEN 'OK: todos los avisos de recepcion tienen tipo y tipo_notificacion iguales'
           ELSE 'FALTA: hay avisos de recepcion con los dos campos distintos'
         END
  UNION ALL
  SELECT 3,
         'avisos de recepcion con foto y firma',
         CASE
           WHEN (
             SELECT count(*) FROM public.notificaciones
              WHERE tipo IN ('RECEPCION_PEDIDO', 'RECEPCION_FALTANTES')
                AND foto_url IS NOT NULL AND firma_url IS NOT NULL
           ) > 0
             THEN 'OK: hay ' || (
               SELECT count(*)::TEXT FROM public.notificaciones
                WHERE tipo IN ('RECEPCION_PEDIDO', 'RECEPCION_FALTANTES')
                  AND foto_url IS NOT NULL AND firma_url IS NOT NULL
             ) || ' aviso(s) con foto y firma'
           ELSE 'AVISO: no hay avisos de recepcion con foto y firma en la base'
         END
  UNION ALL
  SELECT 4,
         'funcion confirmar_recepcion_pedido',
         CASE
           WHEN (
             SELECT count(*) FROM pg_proc p
              WHERE p.proname = 'confirmar_recepcion_pedido'
                AND position('tipo_notificacion' IN pg_get_functiondef(p.oid)) > 0
           ) = 1
             THEN 'OK: la funcion escribe tipo y tipo_notificacion'
           ELSE 'FALTA: la funcion no escribe tipo_notificacion'
         END
  UNION ALL
  SELECT 5,
         'aviso al despachador',
         CASE
           WHEN (
             SELECT count(*) FROM pg_proc p
              WHERE p.proname = 'avisar_despachadores_recepcion_pedido'
                AND position('tipo_notificacion' IN pg_get_functiondef(p.oid)) > 0
           ) = 1
             THEN 'OK: el despachador recibe el aviso con el tipo correcto'
           ELSE 'FALTA: la funcion del despachador no escribe tipo_notificacion'
         END
  UNION ALL
  SELECT 6,
         'policy evidencias_ver',
         CASE
           WHEN (
             SELECT count(*) FROM pg_policies
              WHERE schemaname = 'storage' AND tablename = 'objects'
                AND policyname = 'evidencias_ver'
           ) = 1
             THEN 'OK: existe la politica de lectura de evidencias'
           ELSE 'FALTA: no existe la politica evidencias_ver'
         END
  UNION ALL
  SELECT 7,
         'el dueno puede ver el recibo',
         CASE
           WHEN (
             SELECT count(*) FROM pg_policies
              WHERE schemaname = 'storage' AND tablename = 'objects'
                AND policyname = 'evidencias_ver'
                AND qual ILIKE '%get_user_sucursales_dueno%'
           ) = 1
             THEN 'OK: la politica incluye al dueno para los pedidos de sus sucursales'
           ELSE 'FALTA: la politica no incluye al dueno'
         END
  UNION ALL
  SELECT 8,
         'el superadministrador puede ver el recibo',
         CASE
           WHEN (
             SELECT count(*) FROM pg_policies
              WHERE schemaname = 'storage' AND tablename = 'objects'
                AND policyname = 'evidencias_ver'
                AND qual ILIKE '%superadministrador%'
           ) = 1
             THEN 'OK: la politica incluye al superadministrador'
           ELSE 'FALTA: la politica no incluye al superadministrador'
         END
  UNION ALL
  SELECT 9,
         'el ayudante puede subir evidencia',
         CASE
           WHEN (
             SELECT count(*) FROM pg_policies
              WHERE schemaname = 'storage' AND tablename = 'objects'
                AND policyname = 'evidencias_subir'
                AND with_check ILIKE '%ayudante%'
           ) = 1
             THEN 'OK: el ayudante puede subir la evidencia de su revision'
           ELSE 'FALTA: el ayudante no puede subir evidencia'
         END
  UNION ALL
  SELECT 10,
         'el superadministrador puede leer el recibo',
         CASE
           WHEN (
             SELECT count(*) FROM pg_policies
              WHERE schemaname = 'public' AND tablename = 'pedido_recepciones'
                AND policyname = 'recepciones_lectura_superadmin'
           ) = 1
             THEN 'OK: el superadministrador puede consultar los recibos de los pedidos'
           ELSE 'AVISO: no se creo la politica de lectura de recibos para el superadministrador'
         END
  UNION ALL
  SELECT 11,
         'el superadmin sigue sin poder aprobar',
         CASE
           WHEN (
             SELECT count(*) FROM pg_trigger t
               JOIN pg_class c ON c.oid = t.tgrelid
               JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public'
                AND c.relname = 'pedidos'
                AND t.tgname = 'pedidos_impedir_aprobacion_superadmin'
                AND NOT t.tgisinternal
           ) = 1
             THEN 'OK: el trigger que bloquea la aprobacion del superadmin esta activo'
           ELSE 'AVISO: no se encontro el trigger que bloquea la aprobacion del superadmin'
         END
  UNION ALL
  SELECT 12,
         'get_user_es_superadmin reconoce los dos nombres',
         CASE
           WHEN (
             SELECT count(*) FROM pg_proc p
              WHERE p.proname = 'get_user_es_superadmin'
                AND position('superadministrador' IN pg_get_functiondef(p.oid)) > 0
           ) = 1
             THEN 'OK: el helper reconoce superadmin y superadministrador'
           ELSE 'FALTA: el helper no reconoce el rol superadministrador'
         END
  UNION ALL
  SELECT 13,
         'avisos de recepcion por rol',
         COALESCE(
           (
             SELECT string_agg(t.rol || ': ' || t.total::TEXT, ' | ' ORDER BY t.rol)
               FROM (
                 SELECT COALESCE(r.nombre, 'sin rol') AS rol, count(*) AS total
                   FROM public.notificaciones n
                   LEFT JOIN public.perfiles_usuario pu ON pu.usuario_id = n.destinatario_usuario_id
                   LEFT JOIN public.roles r ON r.id = pu.rol_id
                  WHERE n.tipo IN ('RECEPCION_PEDIDO', 'RECEPCION_FALTANTES')
                  GROUP BY COALESCE(r.nombre, 'sin rol')
               ) t
           ),
           'sin avisos de recepcion'
         )
  ORDER BY 1;
END;
$$;

SELECT * FROM public._aplicar_arreglos();

DROP FUNCTION public._aplicar_arreglos();
DROP FUNCTION public._arreglar_tipos_notificacion();
DROP FUNCTION public._arreglar_politicas_evidencia();
DROP FUNCTION public._normalizar_recibos_existentes();
DROP FUNCTION public._arreglar_lectura_superadmin();
DROP FUNCTION public._borrar_funciones_por_nombre(TEXT[]);

NOTIFY pgrst, 'reload schema';
