-- Pendiente de ejecutar en Supabase SQL Editor.
-- Plantas: APROBADO -> EN_PREPARACION -> LISTO -> RECOGIDO.
-- Despachadores: RECOGIDO -> ENTREGADO.

CREATE OR REPLACE FUNCTION public.guardar_pedido()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_rol TEXT := public.get_user_rol();
  v_cargado BOOLEAN;
BEGIN
  IF v_rol = 'administrador' THEN
    IF NEW.estado IS DISTINCT FROM OLD.estado
       AND NOT (OLD.estado = 'PENDIENTE' AND NEW.estado = 'APROBADO') THEN
      RAISE EXCEPTION 'El administrador solo puede aprobar pedidos pendientes';
    END IF;
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.despacho_pollo d
    WHERE d.pedido_id = OLD.id
      AND d.foto_url IS NOT NULL
      AND d.firma_url IS NOT NULL
  ) INTO v_cargado;

  IF NEW.sucursal_id IS DISTINCT FROM OLD.sucursal_id
     OR NEW.unidades IS DISTINCT FROM OLD.unidades
     OR NEW.fecha IS DISTINCT FROM OLD.fecha
     OR NEW.creado_por IS DISTINCT FROM OLD.creado_por
     OR (
       NEW.kilos_despachados IS DISTINCT FROM OLD.kilos_despachados
       AND NOT (
         v_rol = 'operador_planta'
         AND OLD.estado = 'LISTO'
         AND NEW.estado = 'RECOGIDO'
       )
     ) THEN
    RAISE EXCEPTION 'Solo el administrador puede modificar los datos de un pedido';
  END IF;

  IF NEW.estado IS NOT DISTINCT FROM OLD.estado THEN
    RETURN NEW;
  END IF;

  IF v_rol = 'dueno'
     AND NEW.estado = 'CANCELADO'
     AND OLD.estado = 'PENDIENTE' THEN
    IF OLD.sucursal_id IS NULL
       OR NOT public.get_user_es_dueno()
       OR NOT (OLD.sucursal_id = ANY(public.get_user_sucursales_dueno())) THEN
      RAISE EXCEPTION 'Solo puedes cancelar pedidos de tus sucursales asignadas.'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF v_rol = 'operador_planta'
     AND (
       (OLD.estado = 'APROBADO' AND NEW.estado = 'EN_PREPARACION')
       OR (OLD.estado = 'EN_PREPARACION' AND NEW.estado = 'LISTO')
       OR (OLD.estado = 'LISTO' AND NEW.estado = 'RECOGIDO')
     ) THEN
    RETURN NEW;
  END IF;

  IF v_rol = 'despachador'
     AND OLD.estado = 'RECOGIDO'
     AND NEW.estado = 'ENTREGADO' THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Cambio de estado no permitido para este rol o etapa del pedido';
END;
$$;

DROP TRIGGER IF EXISTS t_pedidos_guardar ON public.pedidos;
CREATE TRIGGER t_pedidos_guardar
  BEFORE UPDATE ON public.pedidos
  FOR EACH ROW EXECUTE FUNCTION public.guardar_pedido();

NOTIFY pgrst, 'reload schema';
