-- ============================================================
--  RUTAS Y REPARTIDORES (para el filtro de avisos del despachador)
-- ------------------------------------------------------------
--  El filtro de AVISOS_DESPACHADOR_POR_SUCURSAL.sql avisa al
--  despachador cuando:
--    a) el entrego ese pedido, o
--    b) la sucursal esta en una ruta activa suya.
--
--  Si las rutas no tienen repartidor asignado, el despachador solo
--  recibiria los avisos de los pedidos que el mismo entrego.
--  Corre este archivo y pegame las dos tablas.
-- ============================================================

-- 1) Cada ruta con su repartidor y cuantas paradas tiene
SELECT
  r.id,
  r.nombre AS ruta,
  r.activo,
  r.repartidor_id,
  COALESCE(pu.nombre_completo, 'SIN REPARTIDOR ASIGNADO') AS repartidor,
  COALESCE(pu.usuario_id::TEXT, '-') AS repartidor_usuario_id,
  COALESCE(pu.activo::TEXT, '-') AS repartidor_activo,
  count(rs.sucursal_id) AS paradas
FROM public.rutas r
LEFT JOIN public.ruta_sucursales rs ON rs.ruta_id = r.id
LEFT JOIN public.perfiles_usuario pu ON pu.id = r.repartidor_id
GROUP BY r.id, r.nombre, r.activo, r.repartidor_id,
         pu.nombre_completo, pu.usuario_id, pu.activo
ORDER BY r.nombre;

-- 2) Que sucursales le tocan a cada despachador con el filtro
SELECT
  pu.nombre_completo AS despachador,
  pu.usuario_id,
  count(DISTINCT rs.sucursal_id) AS sucursales_en_su_ruta,
  COALESCE(
    string_agg(DISTINCT s.nombre, ', ' ORDER BY s.nombre),
    'NINGUNA: este despachador solo veria los pedidos que el mismo entrego'
  ) AS sucursales
FROM public.perfiles_usuario pu
JOIN public.roles ro ON ro.id = pu.rol_id
LEFT JOIN public.rutas r
  ON r.repartidor_id = pu.id
 AND r.activo IS TRUE
LEFT JOIN public.ruta_sucursales rs ON rs.ruta_id = r.id
LEFT JOIN public.sucursales s ON s.id = rs.sucursal_id
WHERE ro.nombre = 'despachador'
  AND pu.activo IS NOT FALSE
GROUP BY pu.nombre_completo, pu.usuario_id
ORDER BY pu.nombre_completo;

-- 3) A que sucursal pertenece cada pedido entregado por el despachador
--    (esto siempre lo va a cubrir el filtro, ruta o no)
SELECT
  pu.nombre_completo AS despachador,
  count(DISTINCT d.pedido_id) AS pedidos_entregados,
  count(DISTINCT d.sucursal_id) AS sucursales_atendidas
FROM public.despacho_pollo d
JOIN public.perfiles_usuario pu ON pu.id = d.despachado_por
JOIN public.roles ro ON ro.id = pu.rol_id
WHERE ro.nombre = 'despachador'
  AND d.pedido_id IS NOT NULL
GROUP BY pu.nombre_completo
ORDER BY pu.nombre_completo;
