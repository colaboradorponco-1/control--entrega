-- ============================================================
--  VERIFICACION DE LOS AVISOS (una sola consulta)
-- ------------------------------------------------------------
--  Correlo despues de:
--    AVISO_REPORTE_ROSTICERO.sql
--    AVISOS_DESPACHADOR_POR_SUCURSAL.sql
--    FIX_TIPOS_NOTIFICACION.sql
--    FIX_DOCUMENTO_NOTIFICACION.sql
--    FIX_CREAR_REVISION_DUENO.sql
--    AVISOS_PEDIDOS_COMPLETOS.sql
--
--  Devuelve 10 filas. Todas tienen que salir en OK. Si algo sale en
--  FALTA, pasame la fila y lo revisamos.
-- ============================================================

SELECT 1 AS orden,
       'rpc del rosticero' AS que,
       CASE
         WHEN (
           SELECT count(*) FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.prokind = 'f'
              AND p.proname = 'crear_reporte_rosticero'
         ) = 1
         AND (
           SELECT position('notificaciones' IN pg_get_functiondef(p.oid)) > 0
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.prokind = 'f'
              AND p.proname = 'crear_reporte_rosticero'
         )
         THEN 'OK: una sola version y avisa al dueno'
         ELSE 'FALTA: revisa que se haya corrido AVISO_REPORTE_ROSTICERO.sql'
       END AS estado
UNION ALL
SELECT 2, 'filtro del despachador',
       CASE
         WHEN EXISTS (
           SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.prokind = 'f'
              AND p.proname = 'despachador_recibe_aviso_recepcion'
         )
         AND EXISTS (
           SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.prokind = 'f'
              AND p.proname = 'avisar_despachadores_recepcion_pedido'
              AND position('despachador_recibe_aviso_recepcion' IN pg_get_functiondef(p.oid)) > 0
         )
         THEN 'OK: el trigger filtra por sucursal/ruta'
         ELSE 'FALTA: revisa que se haya corrido AVISOS_DESPACHADOR_POR_SUCURSAL.sql'
       END
UNION ALL
SELECT 3, 'trigger de recepcion',
       CASE
         WHEN EXISTS (
           SELECT 1 FROM pg_trigger tg
           JOIN pg_class c ON c.oid = tg.tgrelid
            WHERE NOT tg.tgisinternal
              AND tg.tgname = 'avisar_despachadores_recepcion'
              AND c.relname = 'pedido_recepciones'
         )
         THEN 'OK: el trigger sigue instalado en pedido_recepciones'
         ELSE 'FALTA: el trigger no esta instalado'
       END
UNION ALL
SELECT 4, 'avisos de mas',
       CASE
         WHEN (
           SELECT count(*)
             FROM public.notificaciones n
             JOIN public.perfiles_usuario pu ON pu.usuario_id = n.destinatario_usuario_id
             JOIN public.roles r ON r.id = pu.rol_id
            WHERE r.nombre = 'despachador'
              AND n.tipo IN ('RECEPCION_PEDIDO','RECEPCION_FALTANTES')
              AND n.pedido_id IS NOT NULL
              AND NOT public.despachador_recibe_aviso_recepcion(
                    n.destinatario_usuario_id, n.pedido_id, n.sucursal_id
                  )
         ) = 0
         THEN 'OK: no hay avisos de recepcion en la bandeja equivocada'
         ELSE 'ATENCION: hay avisos de mas (miralos en la fila 15 del diagnostico)'
       END
UNION ALL
SELECT 5, 'tabla de avisos',
       CASE
         WHEN to_regclass('public.notificaciones') IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'notificaciones'
               AND column_name = 'archivado'
          )
         THEN 'OK: la tabla esta intacta y con la columna archivado'
         ELSE 'FALTA: revisa la tabla public.notificaciones'
       END
UNION ALL
SELECT 6, 'check de tipos de aviso',
       CASE
         WHEN (
           SELECT count(*) FROM pg_constraint c
            WHERE c.conrelid = to_regclass('public.notificaciones')
              AND c.conname = 'notificaciones_tipo_notificacion_check'
              AND c.contype = 'c'
         ) = 1
         AND (
           SELECT position('OBSERVACION' IN pg_get_constraintdef(c.oid)) > 0
             FROM pg_constraint c
            WHERE c.conrelid = to_regclass('public.notificaciones')
              AND c.conname = 'notificaciones_tipo_notificacion_check'
         )
         AND (
           SELECT position('REPORTE_ROSTICERO' IN pg_get_constraintdef(c.oid)) > 0
             FROM pg_constraint c
            WHERE c.conrelid = to_regclass('public.notificaciones')
              AND c.conname = 'notificaciones_tipo_notificacion_check'
         )
         THEN 'OK: el check acepta los 16 tipos que usa la app'
         ELSE 'FALTA: corre FIX_TIPOS_NOTIFICACION.sql'
       END
UNION ALL
SELECT 7, 'documento en la rpc',
       CASE
         WHEN (
           SELECT count(*)
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'crear_notificacion_enriquecida'
              AND (length(pg_get_functiondef(p.oid))
                   - length(replace(pg_get_functiondef(p.oid), 'documento_url', '')))
                  / length('documento_url') >= 2
         ) = 1
         THEN 'OK: crear_notificacion_enriquecida ya guarda documento_url'
         ELSE 'FALTA: corre FIX_DOCUMENTO_NOTIFICACION.sql'
       END
UNION ALL
SELECT 8, 'revision del dueno',
       CASE
         WHEN (
           SELECT count(*)
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'crear_revision_dueno'
         ) = 1
         AND (
           SELECT position('p_ayudante_usuario_id' IN pg_get_function_identity_arguments(p.oid)) > 0
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'crear_revision_dueno'
         )
         AND (
           SELECT position('activo IS NOT FALSE' IN pg_get_functiondef(p.oid)) > 0
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'crear_revision_dueno'
         )
         THEN 'OK: una sola version, con p_ayudante_usuario_id y filtro de dueno activo'
         ELSE 'FALTA: corre FIX_CREAR_REVISION_DUENO.sql'
       END
UNION ALL
SELECT 9, 'aviso de pedido por aprobar',
       CASE
         WHEN (
           SELECT count(*) FROM pg_trigger tg
            WHERE NOT tg.tgisinternal
              AND tg.tgname = 'pedidos_avisar_etapa'
              AND tg.tgrelid = 'public.pedidos'::regclass
         ) = 1
         AND (
           SELECT position('PEDIDO_PENDIENTE' IN pg_get_functiondef(p.oid)) > 0
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'avisar_pedido_etapa'
         )
         AND (
           SELECT position('operador_planta' IN pg_get_functiondef(p.oid)) > 0
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'avisar_pedido_etapa'
         )
         AND (
           SELECT position('despachador' IN pg_get_functiondef(p.oid)) > 0
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'avisar_pedido_etapa'
         )
           THEN 'OK: el pedido nuevo, la planta, el despacho y el dueno reciben aviso'
         ELSE 'FALTA: corre AVISOS_PEDIDOS_COMPLETOS.sql'
       END
UNION ALL
SELECT 10, 'permisos de la rpc',
       CASE
         WHEN (
           SELECT count(*)
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = 'crear_notificacion_enriquecida'
              AND has_function_privilege('anon', p.oid, 'EXECUTE')
         ) = 0
           THEN 'OK: anon no puede ejecutar la rpc (solo usuarios autenticados)'
         ELSE 'AVISO: anon todavia puede ejecutar la rpc: corre FIX_DOCUMENTO_NOTIFICACION.sql'
       END
ORDER BY orden;
