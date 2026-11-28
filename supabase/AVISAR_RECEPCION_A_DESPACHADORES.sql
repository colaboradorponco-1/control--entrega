-- Ejecutar manualmente en Supabase SQL Editor.
-- Los avisos que ya reciben administracion, superadministracion y los
-- duenos se conservan. Se crean avisos para recepciones nuevas y se
-- recuperan las existentes que aun no aparecian en despacho.

ALTER TABLE public.notificaciones
  ADD COLUMN IF NOT EXISTS unidades_pedidas INT,
  ADD COLUMN IF NOT EXISTS unidades_recibidas INT,
  ADD COLUMN IF NOT EXISTS faltantes INT,
  ADD COLUMN IF NOT EXISTS recibido_por TEXT,
  ADD COLUMN IF NOT EXISTS observaciones_recepcion TEXT,
  ADD COLUMN IF NOT EXISTS foto_url TEXT,
  ADD COLUMN IF NOT EXISTS firma_url TEXT,
  ADD COLUMN IF NOT EXISTS fotos_extra TEXT[] NOT NULL DEFAULT '{}';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'notificaciones'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notificaciones;
  END IF;
END $$;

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
  ) AS destinatario;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS avisar_despachadores_recepcion ON public.pedido_recepciones;
CREATE TRIGGER avisar_despachadores_recepcion
  AFTER INSERT ON public.pedido_recepciones
  FOR EACH ROW
  EXECUTE FUNCTION public.avisar_despachadores_recepcion_pedido();

-- Completar tambien los recibos creados antes de instalar el trigger.
-- Se omite cualquier recibo que ya tenga aviso para ese despachador.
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
despachadores AS (
  SELECT pu.usuario_id
  FROM public.perfiles_usuario pu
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
CROSS JOIN despachadores d
WHERE NOT EXISTS (
  SELECT 1
  FROM public.notificaciones n
  WHERE n.pedido_id = r.pedido_id
    AND n.destinatario_usuario_id = d.usuario_id
    AND n.tipo IN ('RECEPCION_PEDIDO', 'RECEPCION_FALTANTES')
);

-- Verificar los avisos recuperados por despachador.
SELECT
  pu.nombre_completo AS despachador,
  pu.usuario_id,
  COUNT(n.id) AS recibos_disponibles
FROM public.perfiles_usuario pu
JOIN public.roles rol ON rol.id = pu.rol_id
LEFT JOIN public.notificaciones n
  ON n.destinatario_usuario_id = pu.usuario_id
 AND n.tipo IN ('RECEPCION_PEDIDO', 'RECEPCION_FALTANTES')
WHERE rol.nombre = 'despachador'
  AND pu.activo IS NOT FALSE
GROUP BY pu.nombre_completo, pu.usuario_id
ORDER BY pu.nombre_completo;
