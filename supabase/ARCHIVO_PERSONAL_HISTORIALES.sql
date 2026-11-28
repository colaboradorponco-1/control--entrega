-- El archivo personal solo oculta historiales para la cuenta que lo solicita.
-- Los registros originales permanecen intactos y visibles para las demas cuentas.

BEGIN;

-- Desactiva los mecanismos compartidos de migraciones anteriores.
DROP TRIGGER IF EXISTS pedidos_proteger_archivado_global ON public.pedidos;
DROP FUNCTION IF EXISTS public.proteger_archivado_global_pedido();
DROP POLICY IF EXISTS pedidos_archivar ON public.pedidos;
DROP POLICY IF EXISTS pedidos_delete_archivado ON public.pedidos;

DROP TRIGGER IF EXISTS planilla_compras_archivada ON public.recepcion_pollo;
DROP FUNCTION IF EXISTS public.bloquear_cambios_planilla_compras_archivada();
DROP TRIGGER IF EXISTS planilla_ventas_archivada ON public.planilla_ventas;
DROP FUNCTION IF EXISTS public.bloquear_cambios_planilla_ventas_archivada();

DROP FUNCTION IF EXISTS public.archivar_recepcion_planta(INTEGER, BOOLEAN);
DROP FUNCTION IF EXISTS public.archivar_reporte_rosticero(BIGINT, BOOLEAN);
DROP FUNCTION IF EXISTS public.eliminar_reporte_rosticero(BIGINT);
DROP FUNCTION IF EXISTS public.archivar_inventario_sucursal(BIGINT, BOOLEAN);
DROP FUNCTION IF EXISTS public.archivar_planilla_ventas_sucursal(INTEGER, DATE);
DROP FUNCTION IF EXISTS public.restaurar_planilla_ventas_sucursal(INTEGER, DATE);
DROP FUNCTION IF EXISTS public.eliminar_planilla_ventas_sucursal(INTEGER, DATE);
DROP FUNCTION IF EXISTS public.archivar_planilla_compras(INTEGER, DATE, BOOLEAN);
DROP FUNCTION IF EXISTS public.eliminar_planilla_compras_archivada(INTEGER, DATE);
DROP FUNCTION IF EXISTS public.archivar_planilla_ventas(DATE, BOOLEAN);

DO $$
DECLARE
  v_tabla TEXT;
  v_bandera TEXT;
  v_fecha TEXT;
  v_usuario TEXT;
  v_columna TEXT;
  v_asignaciones TEXT;
  v_valor TEXT;
BEGIN
  FOR v_tabla, v_bandera, v_fecha, v_usuario IN
    SELECT *
      FROM (VALUES
        ('pedidos', 'archivado', 'archivado_en', 'archivado_por'),
        ('reportes_rosticero', 'archivado', 'archivado_en', NULL),
        ('inventario_sucursal', 'archivado', 'archivado_en', 'archivado_por'),
        ('planilla_ventas', NULL, 'archivada_en', 'archivada_por'),
        ('recepciones_planta_archivadas', 'archivado', 'archivado_en', 'archivado_por'),
        ('planillas_compras_archivadas', 'archivado', 'archivado_en', 'archivado_por'),
        ('planillas_ventas_archivadas', 'archivado', 'archivado_en', 'archivado_por')
      ) AS legados(tabla, bandera, fecha, usuario)
  LOOP
    IF to_regclass(format('public.%I', v_tabla)) IS NULL THEN
      CONTINUE;
    END IF;

    v_asignaciones := NULL;
    FOREACH v_columna IN ARRAY ARRAY[v_bandera, v_fecha, v_usuario]
    LOOP
      IF v_columna IS NULL OR NOT EXISTS (
        SELECT 1
          FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = v_tabla
           AND column_name = v_columna
      ) THEN
        CONTINUE;
      END IF;

      v_valor := CASE WHEN v_columna = v_bandera THEN 'FALSE' ELSE 'NULL' END;
      v_asignaciones := concat_ws(
        ', ',
        v_asignaciones,
        format('%I = %s', v_columna, v_valor)
      );
    END LOOP;

    IF v_asignaciones IS NOT NULL THEN
      EXECUTE format('UPDATE public.%I SET %s', v_tabla, v_asignaciones);
    END IF;
  END LOOP;
END;
$$;

CREATE TABLE IF NOT EXISTS public.archivos_personales (
  usuario_id UUID NOT NULL DEFAULT auth.uid()
    REFERENCES auth.users(id) ON DELETE CASCADE,
  tipo_registro TEXT NOT NULL CHECK (
    tipo_registro IN (
      'PEDIDO',
      'REPORTE_ROSTICERO',
      'PLANILLA_COMPRAS',
      'PLANILLA_VENTAS_SUCURSAL',
      'PLANILLA_VENTAS_SEMANAL',
      'INVENTARIO_SUCURSAL',
      'RECEPCION_PLANTA'
    )
  ),
  registro_id TEXT NOT NULL CHECK (length(trim(registro_id)) > 0),
  archivado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (usuario_id, tipo_registro, registro_id)
);

ALTER TABLE public.archivos_personales ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS archivos_personales_ver_propio
  ON public.archivos_personales;
CREATE POLICY archivos_personales_ver_propio
  ON public.archivos_personales
  FOR SELECT TO authenticated
  USING (usuario_id = auth.uid());

REVOKE ALL ON public.archivos_personales FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.archivos_personales TO authenticated;

CREATE OR REPLACE FUNCTION public.archivar_registro_personal(
  p_tipo_registro TEXT,
  p_registro_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Se requiere una sesion para archivar un registro.'
      USING ERRCODE = '42501';
  END IF;
  IF p_tipo_registro IS NULL OR p_tipo_registro NOT IN (
    'PEDIDO',
    'REPORTE_ROSTICERO',
    'PLANILLA_COMPRAS',
    'PLANILLA_VENTAS_SUCURSAL',
    'PLANILLA_VENTAS_SEMANAL',
    'INVENTARIO_SUCURSAL',
    'RECEPCION_PLANTA'
  ) OR NULLIF(TRIM(p_registro_id), '') IS NULL THEN
    RAISE EXCEPTION 'El tipo o identificador del registro no es valido.';
  END IF;

  INSERT INTO public.archivos_personales (usuario_id, tipo_registro, registro_id)
  VALUES (auth.uid(), p_tipo_registro, TRIM(p_registro_id))
  ON CONFLICT (usuario_id, tipo_registro, registro_id) DO NOTHING;

  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.restaurar_registro_personal(
  p_tipo_registro TEXT,
  p_registro_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Se requiere una sesion para restaurar un registro.'
      USING ERRCODE = '42501';
  END IF;
  IF p_tipo_registro IS NULL OR p_tipo_registro NOT IN (
    'PEDIDO',
    'REPORTE_ROSTICERO',
    'PLANILLA_COMPRAS',
    'PLANILLA_VENTAS_SUCURSAL',
    'PLANILLA_VENTAS_SEMANAL',
    'INVENTARIO_SUCURSAL',
    'RECEPCION_PLANTA'
  ) OR NULLIF(TRIM(p_registro_id), '') IS NULL THEN
    RAISE EXCEPTION 'El tipo o identificador del registro no es valido.';
  END IF;

  DELETE FROM public.archivos_personales
   WHERE usuario_id = auth.uid()
     AND tipo_registro = p_tipo_registro
     AND registro_id = TRIM(p_registro_id);

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.archivar_registro_personal(TEXT, TEXT)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.restaurar_registro_personal(TEXT, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archivar_registro_personal(TEXT, TEXT)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.restaurar_registro_personal(TEXT, TEXT)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
