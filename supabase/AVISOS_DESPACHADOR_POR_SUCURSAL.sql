-- AVISOS DE DESPACHADOR SOLO POR SU SUCURSAL
--
-- Que hace: antes, cada vez que una sucursal registraba una
-- recepcion, el trigger avisaba a TODOS los despachadores activos del
-- sistema, sin importar de que sucursal era la recepcion. Con varias
-- sucursales eso multiplicaba los avisos sin relacion (ruido).
--
-- Ahora el aviso llega solo a:
--   - el despachador que entrego ese pedido, o
--   - el despachador cuya ruta activa pasa por esa sucursal.
--
-- Como esta hecho: se reemplaza la funcion del trigger
-- public.avisar_despachadores_recepcion_pedido y se agrega una
-- funcion auxiliar que decide a quien le toca. No se cambia la tabla
-- public.notificaciones ni los avisos de administracion, duenos ni
-- sucursales.
--
-- Ejecutar manualmente en Supabase SQL Editor.
-- Requiere: rutas.sql aplicado (si no esta, los despachadores dejan
-- de recibir avisos de recepcion hasta que se configure una ruta).

-- 1. Quien debe recibir el aviso de una recepcion.
--    Todo va con guards: si el sistema de rutas o la columna
--    pedido_id no existen, la funcion no revienta.
CREATE OR REPLACE FUNCTION public.despachador_recibe_aviso_recepcion(
  p_usuario_id UUID,
  p_pedido_id INT,
  p_sucursal_id INT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_perfil_id INT;
BEGIN
  IF p_usuario_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT pu.id INTO v_perfil_id
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = p_usuario_id;

  IF v_perfil_id IS NULL THEN
    RETURN FALSE;
  END IF;

  -- 1.a. Entrego ese pedido.
  IF p_pedido_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
        FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'despacho_pollo'
         AND column_name = 'pedido_id'
    ) THEN
      IF EXISTS (
        SELECT 1
          FROM public.despacho_pollo d
         WHERE d.pedido_id = p_pedido_id
           AND d.despachado_por = v_perfil_id
      ) THEN
        RETURN TRUE;
      END IF;
    END IF;
  END IF;

  -- 1.b. La sucursal esta en una ruta activa suya.
  IF p_sucursal_id IS NOT NULL THEN
    IF to_regclass('public.rutas') IS NOT NULL
       AND to_regclass('public.ruta_sucursales') IS NOT NULL THEN
      IF EXISTS (
        SELECT 1
          FROM public.rutas ru
          JOIN public.ruta_sucursales rs ON rs.ruta_id = ru.id
         WHERE ru.repartidor_id = v_perfil_id
           AND ru.activo IS TRUE
           AND rs.sucursal_id = p_sucursal_id
      ) THEN
        RETURN TRUE;
      END IF;
    END IF;
  END IF;

  RETURN FALSE;
END;
$$;

-- 2. Trigger de recepcion con el filtro.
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

  SELECT pu.nombre_completo
    INTO v_origen_nombre
    FROM public.perfiles_usuario pu
   WHERE pu.usuario_id = NEW.recibido_por;

  INSERT INTO public.notificaciones (
    tipo, titulo, mensaje, pedido_id, sucursal_id, sucursal_nombre,
    unidades_pedidas, unidades_recibidas, faltantes,
    recibido_por, observaciones_recepcion, foto_url, firma_url, fotos_extra,
    origen_usuario_id, origen_nombre, destinatario_usuario_id
  )
  SELECT
    CASE WHEN v_faltantes > 0 THEN 'RECEPCION_FALTANTES' ELSE 'RECEPCION_PEDIDO' END,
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
       AND public.despachador_recibe_aviso_recepcion(
             pu.usuario_id,
             NEW.pedido_id,
             v_sucursal_id
           )
  ) AS destinatario;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS avisar_despachadores_recepcion ON public.pedido_recepciones;
CREATE TRIGGER avisar_despachadores_recepcion
  AFTER INSERT ON public.pedido_recepciones
  FOR EACH ROW
  EXECUTE FUNCTION public.avisar_despachadores_recepcion_pedido();

-- 3. Recuperar los recibos anteriores, pero solo para los despachadores
--    que les tocaba. Los avisos que ya tiene un despachador no se
--    duplican.
WITH recepciones AS (
  SELECT
    r.pedido_id,
    p.sucursal_id,
    s.nombre AS sucursal_nombre,
    p.unidades AS unidades_pedidas,
    r.unidades_recibidas,
    GREATEST(COALESCE(p.unidades, 0) - COALESCE(r.unidades_recibidas, 0), 0) AS faltantes,
    NULLIF(btrim(COALESCE(r.recibido_por_nombre, '')), '') AS recibido_por,
    NULLIF(btrim(COALESCE(r.observaciones, '')), '') AS observaciones_recepcion,
    r.foto_url,
    r.firma_url,
    COALESCE(r.fotos_extra, '{}') AS fotos_extra,
    r.recibido_por AS origen_usuario_id,
    recibido.nombre_completo AS origen_nombre,
    COALESCE(r.recibido_en, p.actualizado_en, p.creado_en, now()) AS creado_en
  FROM public.pedido_recepciones r
  JOIN public.pedidos p ON p.id = r.pedido_id
  JOIN public.sucursales s ON s.id = p.sucursal_id
  LEFT JOIN public.perfiles_usuario recibido ON recibido.usuario_id = r.recibido_por
),
destinatarios AS (
  SELECT
    r.pedido_id,
    r.sucursal_id,
    pu.usuario_id
  FROM recepciones r
  JOIN public.perfiles_usuario pu
    ON public.despachador_recibe_aviso_recepcion(pu.usuario_id, r.pedido_id, r.sucursal_id)
  JOIN public.roles rol ON rol.id = pu.rol_id
  WHERE rol.nombre = 'despachador'
    AND pu.activo IS NOT FALSE
    AND pu.usuario_id IS NOT NULL
)
INSERT INTO public.notificaciones (
  tipo, titulo, mensaje, pedido_id, sucursal_id, sucursal_nombre,
  unidades_pedidas, unidades_recibidas, faltantes,
  recibido_por, observaciones_recepcion, foto_url, firma_url, fotos_extra,
  origen_usuario_id, origen_nombre, destinatario_usuario_id, creado_en
)
SELECT
  CASE WHEN r.faltantes > 0 THEN 'RECEPCION_FALTANTES' ELSE 'RECEPCION_PEDIDO' END,
  CASE
    WHEN r.faltantes > 0 THEN 'Faltantes en el pedido #' || r.pedido_id
    ELSE 'Pedido #' || r.pedido_id || ' recibido'
  END,
  CASE
    WHEN r.faltantes > 0
      THEN 'La sucursal ' || COALESCE(r.sucursal_nombre, 'sin nombre')
           || ' recibió ' || COALESCE(r.unidades_recibidas, 0) || ' de '
           || COALESCE(r.unidades_pedidas, 0) || ' unidades: faltan ' || r.faltantes || '.'
    WHEN r.unidades_recibidas > COALESCE(r.unidades_pedidas, 0)
      THEN 'La sucursal ' || COALESCE(r.sucursal_nombre, 'sin nombre')
           || ' recibió ' || r.unidades_recibidas || ' unidades de las '
           || COALESCE(r.unidades_pedidas, 0) || ' pedidas: sobran '
           || (r.unidades_recibidas - COALESCE(r.unidades_pedidas, 0)) || '.'
    ELSE 'La sucursal ' || COALESCE(r.sucursal_nombre, 'sin nombre')
         || ' recibió correctamente las ' || COALESCE(r.unidades_recibidas, 0)
         || ' unidades del pedido.'
  END,
  r.pedido_id,
  r.sucursal_id,
  r.sucursal_nombre,
  r.unidades_pedidas,
  r.unidades_recibidas,
  r.faltantes,
  r.recibido_por,
  r.observaciones_recepcion,
  r.foto_url,
  r.firma_url,
  r.fotos_extra,
  r.origen_usuario_id,
  r.origen_nombre,
  d.usuario_id,
  r.creado_en
FROM recepciones r
JOIN destinatarios d
  ON d.pedido_id = r.pedido_id
WHERE NOT EXISTS (
  SELECT 1
    FROM public.notificaciones n
   WHERE n.pedido_id = r.pedido_id
     AND n.destinatario_usuario_id = d.usuario_id
     AND n.tipo IN ('RECEPCION_PEDIDO', 'RECEPCION_FALTANTES')
);

-- 4. Vista previa de los avisos que YA quedaron de mas (los que se
--    mandaron a despachadores que no tenian esa sucursal).
--    Sirve para ver cuantos sobran antes de borrarlos.
SELECT
  pu.nombre_completo AS despachador,
  COUNT(*) AS avisos_de_mas
FROM public.notificaciones n
JOIN public.perfiles_usuario pu ON pu.usuario_id = n.destinatario_usuario_id
JOIN public.roles rol ON rol.id = pu.rol_id
WHERE rol.nombre = 'despachador'
  AND n.tipo IN ('RECEPCION_PEDIDO', 'RECEPCION_FALTANTES')
  AND n.pedido_id IS NOT NULL
  AND NOT public.despachador_recibe_aviso_recepcion(
        n.destinatario_usuario_id,
        n.pedido_id,
        n.sucursal_id
      )
GROUP BY pu.nombre_completo
ORDER BY avisos_de_mas DESC;

-- 5. Opcional: borrar los avisos de mas que ya quedaron guardados.
--    Revisa el resultado del SELECT de arriba. Si queres limpiarlo,
--    descomenta el DELETE y vuelve a correr solo este bloque.
--
-- DELETE FROM public.notificaciones n
-- USING public.perfiles_usuario pu
-- JOIN public.roles rol ON rol.id = pu.rol_id
-- WHERE n.destinatario_usuario_id = pu.usuario_id
--   AND rol.nombre = 'despachador'
--   AND n.tipo IN ('RECEPCION_PEDIDO', 'RECEPCION_FALTANTES')
--   AND n.pedido_id IS NOT NULL
--   AND NOT public.despachador_recibe_aviso_recepcion(
--         n.destinatario_usuario_id,
--         n.pedido_id,
--         n.sucursal_id
--       );
