-- ============================================================
--  DIAGNOSTICO DE LA BANDEJA UNIFICADA (UNA SOLA CONSULTA)
-- ------------------------------------------------------------
--  El diagnostico anterior (DIAGNOSTICO_BANDEJA_AVISOS.sql) tiene
--  15 consultas y cada una sale en una pestania distinta de
--  Supabase. Este devuelve TODO en una sola tabla de dos columnas:
--  seccion = que se revisa, detalle = el resultado.
--
--  Es UN solo SELECT: no usa DO $$ ni tablas temporales, asi que no
--  hay forma de que se corte por la mitad. NO modifica nada.
--
--  Ejecutalo en Supabase > SQL Editor y copiame las 22 filas.
-- ============================================================

SELECT 1 AS orden,
       'columnas que faltan' AS seccion,
       (
         SELECT COALESCE(
                  string_agg(falta, ', '),
                  'NINGUNA: la app tiene todas las columnas que necesita'
                )
           FROM (
             SELECT unnest(ARRAY[
               'id','tipo','tipo_notificacion','titulo','mensaje','pedido_id','sucursal_id',
               'sucursal_nombre','estado_producto','observaciones_entrega','fotos_observaciones',
               'unidades_pedidas','unidades_recibidas','faltantes','recibido_por',
               'observaciones_recepcion','foto_url','firma_url','fotos_extra','videos',
               'documento_url','monto_multa','area_atencion_cliente','area_personal',
               'area_comida','area_limpieza','area_infraestructura','origen_nombre',
               'leido','leido_en','archivado','archivado_en','creado_en',
               'eliminado','eliminado_en','referencia_numero'
             ]) AS falta
           ) s
          WHERE NOT EXISTS (
            SELECT 1
              FROM information_schema.columns c
             WHERE c.table_schema = 'public'
               AND c.table_name = 'notificaciones'
               AND c.column_name = s.falta
          )
       ) AS detalle
UNION ALL
SELECT 2, 'columnas de la tabla',
       (
         SELECT COALESCE(
                  string_agg(column_name, ', ' ORDER BY ordinal_position),
                  'la tabla public.notificaciones no existe'
                )
           FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'notificaciones'
       )
UNION ALL
SELECT 3, 'politicas',
       (
         SELECT COALESCE(
                  string_agg(policyname || ' -> ' || cmd, ' | ' ORDER BY policyname),
                  'sin politicas: nadie podria leer los avisos'
                )
           FROM pg_policies
          WHERE schemaname = 'public'
            AND tablename = 'notificaciones'
       )
UNION ALL
SELECT 4, 'rpc',
       (
         SELECT COALESCE(
                  string_agg(
                    p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
                    ' | ' ORDER BY p.proname
                  ),
                  'ninguna'
                )
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public'
            AND p.proname IN (
              'marcar_notificacion_leida','marcar_todas_notificaciones_leidas',
              'archivar_notificacion','restaurar_notificacion',
              'mover_notificacion_a_papelera','restaurar_notificacion_de_papelera',
              'eliminar_notificacion_definitiva','puede_gestionar_avisos',
              'confirmar_recepcion_pedido','enviar_observaciones_entrega_pedido',
              'enviar_reporte_entrega_administrador','crear_reporte_rosticero',
              'crear_revision_dueno','crear_notificacion_enriquecida',
              'avisar_despachadores_recepcion_pedido',
              'despachador_recibe_aviso_recepcion'
            )
       )
UNION ALL
SELECT 5, 'overload peligroso',
       (
         SELECT COALESCE(
                  string_agg(
                    p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
                    ' | '
                  ),
                  'NINGUNO: no hay versiones duplicadas'
                )
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public'
            AND p.prokind = 'f'
            AND p.proname IN ('confirmar_recepcion_pedido','enviar_observaciones_entrega_pedido')
            AND pg_get_function_identity_arguments(p.oid) NOT IN (
              'p_pedido_id integer, p_unidades_recibidas integer, p_foto_url text, p_firma_url text, p_recibido_por text, p_observaciones text, p_latitude numeric, p_longitud numeric, p_fotos_extra text[]',
              'p_pedido_id integer, p_observaciones text, p_estado_producto text, p_fotos text[]'
            )
       )
UNION ALL
SELECT 6, 'rpc de recepcion',
       (
         SELECT COALESCE(
                  string_agg(
                    'confirmar_recepcion_pedido: ' || CASE
                      WHEN position('RECEPCION_FALTANTES' IN pg_get_functiondef(p.oid)) > 0
                        THEN 'CON avisos (AVISOS_CALIDAD_SUCURSAL.sql aplicado)'
                      ELSE 'SIN avisos: falta correr AVISOS_CALIDAD_SUCURSAL.sql'
                    END,
                    ' | '
                  ),
                  'no existe la rpc: falta correr AVISOS_CALIDAD_SUCURSAL.sql'
                )
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public'
            AND p.prokind = 'f'
            AND p.proname = 'confirmar_recepcion_pedido'
       )
UNION ALL
SELECT 7, 'rpc del reporte',
       (
         SELECT COALESCE(
                  string_agg(
                    p.proname || ': ' || CASE
                      WHEN position('notificaciones' IN pg_get_functiondef(p.oid)) > 0
                        THEN 'inserta el aviso en notificaciones: OK'
                      ELSE 'NO inserta el aviso'
                    END,
                    ' | ' ORDER BY p.proname
                  ),
                  'no existe la rpc: falta correr PROTEGER_REPORTE_ENTREGA.sql'
                )
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public'
            AND p.prokind = 'f'
            AND p.proname IN ('enviar_observaciones_entrega_pedido','enviar_reporte_entrega_administrador')
       )
UNION ALL
SELECT 8, 'rpc de rosticero',
       (
         SELECT COALESCE(
                  string_agg(
                    'crear_reporte_rosticero: ' || CASE
                      WHEN position('notificaciones' IN pg_get_functiondef(p.oid)) > 0
                        THEN 'YA avisa al dueno (no hace falta correr AVISO_REPORTE_ROSTICERO.sql)'
                      ELSE 'NO avisa: hay que correr AVISO_REPORTE_ROSTICERO.sql'
                    END,
                    ' | ' ORDER BY pg_get_function_identity_arguments(p.oid)
                  ),
                  'no existe la rpc: falta correr ROSTICERO_REPORTES.sql'
                )
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public'
            AND p.prokind = 'f'
            AND p.proname = 'crear_reporte_rosticero'
       )
UNION ALL
SELECT 9, 'trigger de despacho',
       (
         SELECT COALESCE(
                  string_agg(
                    CASE
                      WHEN position('despachador_recibe_aviso_recepcion' IN pg_get_functiondef(p.oid)) > 0
                        THEN 'YA filtra por sucursal/ruta (no hace falta correr AVISOS_DESPACHADOR_POR_SUCURSAL.sql)'
                      ELSE 'NO filtra: todos los despachadores reciben todo (hay que correr AVISOS_DESPACHADOR_POR_SUCURSAL.sql)'
                    END,
                    ' | ' ORDER BY pg_get_function_identity_arguments(p.oid)
                  ),
                  'no existe la funcion: hay que correr AVISOS_DESPACHADOR_POR_SUCURSAL.sql'
                )
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public'
            AND p.prokind = 'f'
            AND p.proname = 'avisar_despachadores_recepcion_pedido'
       )
UNION ALL
SELECT 10, 'triggers de pedidos',
       (
         SELECT COALESCE(
                  string_agg(tg.tgname || ' -> ' || c.relname, ' | ' ORDER BY tg.tgname),
                  'ninguno'
                )
           FROM pg_trigger tg
           JOIN pg_class c ON c.oid = tg.tgrelid
          WHERE NOT tg.tgisinternal
            AND c.relname IN ('pedidos','pedido_recepciones')
       )
UNION ALL
SELECT 11, 'avisos',
       (
         SELECT (count(*))::TEXT || ' en total, '
              || (count(*) FILTER (WHERE NOT leido))::TEXT || ' sin leer'
           FROM public.notificaciones
       )
UNION ALL
SELECT 12, 'avisos por tipo',
       (
         SELECT COALESCE(
                  string_agg(tipo || ': ' || total::TEXT, ' | ' ORDER BY tipo),
                  'sin avisos'
                )
           FROM (
             SELECT tipo, count(*) AS total
               FROM public.notificaciones
              GROUP BY tipo
           ) t
       )
UNION ALL
SELECT 13, 'avisos por rol',
       (
         SELECT COALESCE(
                  string_agg(r.nombre || ': ' || t.total::TEXT, ' | ' ORDER BY r.nombre),
                  'sin avisos'
                )
           FROM (
             SELECT pu.rol_id, count(*) AS total
               FROM public.notificaciones n
               JOIN public.perfiles_usuario pu ON pu.usuario_id = n.destinatario_usuario_id
              GROUP BY pu.rol_id
           ) t
           JOIN public.roles r ON r.id = t.rol_id
       )
UNION ALL
SELECT 14, 'destinatarios por rol',
       (
         SELECT COALESCE(
                  string_agg(r.nombre || ': ' || t.cant::TEXT, ' | ' ORDER BY r.nombre),
                  'sin usuarios'
                )
           FROM (
             SELECT pu.rol_id, count(*) AS cant
               FROM public.perfiles_usuario pu
              WHERE COALESCE(to_jsonb(pu)->>'activo', 'true') <> 'false'
                AND pu.usuario_id IS NOT NULL
              GROUP BY pu.rol_id
           ) t
           JOIN public.roles r ON r.id = t.rol_id
       )
UNION ALL
SELECT 15, 'avisos de recepcion en despacho',
       (
         SELECT (
                  SELECT (count(*))::TEXT
                    FROM public.notificaciones n
                    JOIN public.perfiles_usuario pu ON pu.usuario_id = n.destinatario_usuario_id
                    JOIN public.roles r ON r.id = pu.rol_id
                   WHERE r.nombre = 'despachador'
                     AND n.tipo IN ('RECEPCION_PEDIDO','RECEPCION_FALTANTES')
                ) || ' avisos de recepcion tienen a un despachador como destinatario'
       )
UNION ALL
SELECT 16, 'realtime',
       (
         SELECT CASE
                  WHEN EXISTS (
                    SELECT 1 FROM pg_publication_tables
                     WHERE pubname = 'supabase_realtime'
                       AND schemaname = 'public'
                       AND tablename = 'notificaciones'
                  ) THEN 'la tabla esta en supabase_realtime: los avisos llegan solos'
                  ELSE 'la tabla NO esta en supabase_realtime: hay que recargar la pagina'
                END
       )
UNION ALL
SELECT 17, 'rutas',
       (
         SELECT CASE
                  WHEN to_regclass('public.rutas') IS NULL
                    THEN 'public.rutas NO existe: no se podria filtrar por sucursal'
                  ELSE 'public.rutas existe (filas aprox: ' || GREATEST(
                          (SELECT reltuples FROM pg_class WHERE oid = to_regclass('public.rutas')::oid), 0
                        )::TEXT || ') | public.ruta_sucursales: ' || CASE
                          WHEN to_regclass('public.ruta_sucursales') IS NULL THEN 'NO existe'
                          ELSE 'existe (filas aprox: ' || GREATEST(
                                 (SELECT reltuples FROM pg_class WHERE oid = to_regclass('public.ruta_sucursales')::oid), 0
                               )::TEXT || ')'
                        END
                END
       )
UNION ALL
SELECT 18, 'despachadores',
       (
         SELECT (
                  SELECT (count(*))::TEXT
                    FROM public.perfiles_usuario pu
                    JOIN public.roles r ON r.id = pu.rol_id
                   WHERE r.nombre = 'despachador'
                     AND COALESCE(to_jsonb(pu)->>'activo', 'true') <> 'false'
                ) || ' despachadores activos'
       )
UNION ALL
SELECT 19, 'versiones de crear_reporte_rosticero',
       (
         SELECT COALESCE(
                  string_agg(
                    pg_get_function_identity_arguments(p.oid),
                    ' | ' ORDER BY pg_get_function_identity_arguments(p.oid)
                  ),
                  'no existe la rpc'
                )
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public'
            AND p.prokind = 'f'
            AND p.proname = 'crear_reporte_rosticero'
       )
UNION ALL
SELECT 20, 'avisos sin destinatario activo',
       (
         SELECT (count(*))::TEXT || ' avisos apuntan a un usuario que no existe o esta inactivo'
           FROM public.notificaciones n
          WHERE NOT EXISTS (
            SELECT 1
              FROM public.perfiles_usuario pu
             WHERE pu.usuario_id = n.destinatario_usuario_id
               AND COALESCE(to_jsonb(pu)->>'activo', 'true') <> 'false'
          )
       )
UNION ALL
SELECT 21, 'aviso de ingreso de planta',
       (
         SELECT CASE
                  WHEN to_regclass('public.recepcion_pollo') IS NULL
                    THEN 'la tabla public.recepcion_pollo no existe: falta correr instalar.sql'
                  WHEN NOT EXISTS (
                    SELECT 1 FROM pg_trigger tg
                      JOIN pg_class c ON c.oid = tg.tgrelid
                     WHERE NOT tg.tgisinternal
                       AND c.relname = 'recepcion_pollo'
                       AND tg.tgname = 'notificar_ingreso_planta'
                  ) THEN 'falta el trigger notificar_ingreso_planta: corre ACCESO_IMPRESION_RECEPCIONES_ADMIN.sql'
                  ELSE (
                    SELECT (
                            SELECT (count(*))::TEXT
                              FROM public.notificaciones n
                             WHERE to_jsonb(n)->>'tipo' = 'RECEPCION_PLANTA'
                            ) || ' avisos de ingreso de planta ('
                            || (
                                 SELECT (count(*))::TEXT
                                   FROM public.notificaciones n
                                  WHERE to_jsonb(n)->>'tipo' = 'RECEPCION_PLANTA'
                                    AND to_jsonb(n)->>'referencia_numero' IS NOT NULL
                               ) || ' con el numero de recibo guardado)'
                      FROM public.notificaciones
                     LIMIT 1
                  )
                END
       )
UNION ALL
SELECT 22, 'columna referencia_numero',
       (
         SELECT CASE
                  WHEN (
                    SELECT count(*) FROM information_schema.columns
                     WHERE table_schema = 'public'
                       AND table_name = 'notificaciones'
                       AND column_name = 'referencia_numero'
                  ) = 1
                    THEN 'OK: la columna existe (el aviso abre el recibo exacto)'
                  ELSE 'FALTA: corre AVISO_INGRESO_PLANTA_ENLACE.sql para que el aviso abra el recibo exacto'
                END
       )
ORDER BY orden;
