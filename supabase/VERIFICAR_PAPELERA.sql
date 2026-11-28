-- ============================================================
--  DIAGNOSTICO: LA BANDEJA Y LA PAPELERA
-- ------------------------------------------------------------
--  Este script NO modifica NADA. Solo mira que hay en la base
--  y te dice que falta. Se puede correr las veces que quieras.
--
--  Devuelve UNA sola grilla con 8 filas.
--
--  Ejecutar en Supabase > SQL Editor.
-- ============================================================

SELECT 1 AS orden,
       'tabla notificaciones' AS que,
       CASE
         WHEN to_regclass('public.notificaciones') IS NOT NULL
           THEN 'OK: la tabla notificaciones existe'
         ELSE 'FALTA: no existe public.notificaciones'
       END AS estado
UNION ALL
SELECT 2,
       'columnas base de la bandeja',
       CASE
         WHEN (
           SELECT count(*) FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'notificaciones'
              AND column_name IN (
                'id', 'tipo', 'titulo', 'mensaje', 'pedido_id',
                'destinatario_usuario_id', 'leido', 'leido_en', 'archivado', 'archivado_en'
              )
         ) = 10
           THEN 'OK: estan las 10 columnas base'
         ELSE 'FALTA: hay ' || (
           SELECT count(*)::TEXT FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'notificaciones'
              AND column_name IN (
                'id', 'tipo', 'titulo', 'mensaje', 'pedido_id',
                'destinatario_usuario_id', 'leido', 'leido_en', 'archivado', 'archivado_en'
              )
         ) || ' de 10 columnas base (faltan "archivado" o "archivado_en")'
       END
UNION ALL
SELECT 3,
       'columnas de la papelera',
       CASE
         WHEN (
           SELECT count(*) FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'notificaciones'
              AND column_name IN ('eliminado', 'eliminado_en')
         ) = 2
           THEN 'OK: las 2 columnas de la papelera estan'
         ELSE 'FALTA: hay ' || (
           SELECT count(*)::TEXT FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'notificaciones'
              AND column_name IN ('eliminado', 'eliminado_en')
         ) || ' de 2 columnas de la papelera'
       END
UNION ALL
SELECT 4,
       'las 6 funciones de la bandeja',
       CASE
         WHEN (
           SELECT count(DISTINCT p.proname) FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'archivar_notificacion', 'restaurar_notificacion',
                'mover_notificacion_a_papelera', 'restaurar_notificacion_de_papelera',
                'eliminar_notificacion_definitiva', 'puede_gestionar_avisos'
              )
         ) = 6
           THEN 'OK: las 6 funciones existen'
         ELSE 'FALTA: existen ' || (
           SELECT count(DISTINCT p.proname)::TEXT FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'archivar_notificacion', 'restaurar_notificacion',
                'mover_notificacion_a_papelera', 'restaurar_notificacion_de_papelera',
                'eliminar_notificacion_definitiva', 'puede_gestionar_avisos'
              )
         ) || ' de 6. FALTAN: ' || (
           SELECT string_agg(x.nombre, ', ')
             FROM unnest(ARRAY[
               'archivar_notificacion', 'restaurar_notificacion',
               'mover_notificacion_a_papelera', 'restaurar_notificacion_de_papelera',
               'eliminar_notificacion_definitiva', 'puede_gestionar_avisos'
             ]) AS x(nombre)
            WHERE NOT EXISTS (
              SELECT 1 FROM pg_proc p
               JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname = 'public' AND p.proname = x.nombre
            )
         )
       END
UNION ALL
SELECT 5,
       'firma de las funciones (para el error de PostgREST)',
       CASE
         WHEN (
           SELECT count(*) FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'archivar_notificacion', 'restaurar_notificacion',
                'mover_notificacion_a_papelera', 'restaurar_notificacion_de_papelera',
                'eliminar_notificacion_definitiva'
              )
              AND p.pronargs = 1
              AND (SELECT unnest(p.proargnames) = 'p_id')
         ) = 5
           THEN 'OK: las 5 funciones reciben p_id (la app las llama asi)'
         ELSE 'AVISO: revisa que las funciones sigan con (p_id BIGINT)'
       END
UNION ALL
SELECT 6,
       'anon bloqueado',
       CASE
         WHEN (
           SELECT count(*)
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname IN (
                'archivar_notificacion', 'restaurar_notificacion',
                'mover_notificacion_a_papelera', 'restaurar_notificacion_de_papelera',
                'eliminar_notificacion_definitiva', 'puede_gestionar_avisos'
              )
              AND has_function_privilege('anon', p.oid, 'EXECUTE')
         ) = 0
           THEN 'OK: anon no puede ejecutar ninguna'
         ELSE 'AVISO: anon todavia puede ejecutar alguna funcion'
       END
UNION ALL
SELECT 7,
       'la base tiene lo que el script necesita',
       CASE
         WHEN to_regclass('public.perfiles_usuario') IS NOT NULL
           AND to_regclass('public.roles') IS NOT NULL
           THEN 'OK: perfiles_usuario y roles existen'
         ELSE 'FALTA: falta perfiles_usuario o roles (el script no puede seguir)'
       END
UNION ALL
SELECT 8,
       'perfiles_usuario.activo',
       CASE
         WHEN (
           SELECT count(*) FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'perfiles_usuario'
              AND column_name = 'activo'
         ) = 1
           THEN 'OK: la columna activo existe'
         ELSE 'AVISO: no existe perfiles_usuario.activo (falta USUARIOS_ACTIVO.sql). La bandeja funciona igual.'
       END
ORDER BY orden;
