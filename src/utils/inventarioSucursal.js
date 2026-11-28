export const stockCrudoActualSucursal = (inventario) => {
  if (!inventario) return null;
  const registrado = Number(inventario.pollos_crudos) || 0;
  if (inventario.cerrado_en) return registrado;

  const inicial = Number(inventario.pollos_crudos_iniciales) || 0;
  const recibidos = Number(inventario.pollos_recibidos) || 0;
  const ingresoManual = Number(inventario.pollos_ingreso_manual) || 0;
  const automaticos = Math.max(recibidos - ingresoManual, 0);
  return inicial + automaticos + ingresoManual;
};
