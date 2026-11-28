-- ============================================================
--  DIAGNOSTICO: COMO SE CLASIFICAN TUS AVISOS EN LA BANDEJA
-- ------------------------------------------------------------
--  Para que ningun aviso quede perdido ni amontonado en la
--  seccion "Otros avisos".
--
--  Devuelve UNA sola grilla con:
--    seccion  -> donde va a caer el aviso en la bandeja unificada
--    tipo     -> el tipo con el que esta guardado en la base
--    total    -> cuantos avisos hay de ese tipo
--    ejemplo  -> un titulo de ejemplo, para saber de que se trata
--
--  No modifica nada. Es seguro correrlo las veces que quieras.
--
--  Ejecutar en Supabase > SQL Editor.
-- ============================================================

WITH avisos AS (
  SELECT
    COALESCE(
      NULLIF(btrim(to_jsonb(n)->>'tipo'), ''),
      NULLIF(btrim(to_jsonb(n)->>'tipo_notificacion'), ''),
      'SIN TIPO'
    ) AS tipo,
    to_jsonb(n)->>'titulo'                    AS titulo,
    to_jsonb(n)->>'creado_en'                 AS creado_en,
    to_jsonb(n)->>'pedido_id'                 AS pedido_id,
    to_jsonb(n)->>'unidades_recibidas'        AS unidades_recibidas,
    to_jsonb(n)->>'faltantes'                 AS faltantes,
    to_jsonb(n)->>'firma_url'                 AS firma_url,
    to_jsonb(n)->>'observaciones_recepcion'   AS observaciones_recepcion,
    to_jsonb(n)->>'estado_producto'           AS estado_producto,
    to_jsonb(n)->>'fotos_observaciones'       AS fotos_observaciones,
    to_jsonb(n)->>'monto_multa'               AS monto_multa
  FROM public.notificaciones n
),
clasificados AS (
  SELECT
    tipo,
    titulo,
    creado_en,
    CASE
      WHEN tipo IN ('PEDIDO', 'PEDIDOS')
        OR tipo LIKE 'PEDIDO\_%'              THEN 'pedidos'
      -- El ingreso de planta va en su propia seccion: no es una
      -- sucursal recibiendo, es la planta registrando la mercaderia.
      WHEN tipo = 'RECEPCION_PLANTA'          THEN 'ingresos-planta'
      WHEN tipo IN ('RECEPCION', 'RECEPCIONES')
        OR tipo LIKE 'RECEPCION\_%'           THEN 'recepciones'
      WHEN tipo IN ('REPORTE', 'REPORTES')
        OR tipo LIKE 'REPORTE\_%'             THEN 'reportes'
      WHEN tipo IN ('REVISION', 'MULTA', 'OBSERVACION', 'ALERTA')
                                              THEN 'revisiones'
      WHEN unidades_recibidas IS NOT NULL
        OR faltantes IS NOT NULL
        OR firma_url IS NOT NULL
        OR observaciones_recepcion IS NOT NULL THEN 'recepciones'
      WHEN estado_producto IS NOT NULL
        OR fotos_observaciones IS NOT NULL     THEN 'reportes'
      WHEN monto_multa IS NOT NULL             THEN 'revisiones'
      WHEN pedido_id IS NOT NULL               THEN 'pedidos'
      ELSE 'general (Otros avisos)'
    END AS seccion
  FROM avisos
)
SELECT
  seccion,
  tipo,
  count(*) AS total,
  (array_agg(titulo ORDER BY creado_en DESC NULLS LAST))[1] AS ejemplo
FROM clasificados
GROUP BY seccion, tipo
ORDER BY seccion, total DESC, tipo;
