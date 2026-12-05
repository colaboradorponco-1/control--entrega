export class ErrorDevolucion extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'ErrorDevolucion';
    this.status = status;
  }
}

const redondearDosDecimales = (valor) => Math.round((valor + Number.EPSILON) * 100) / 100;

export function calcularDevolucion(recepcion, solicitud) {
  const unidadesOriginales = Number(recepcion.unidades);
  const kilosOriginales = Number(recepcion.kilos);
  const cajasOriginales = recepcion.total_cajas == null ? null : Number(recepcion.total_cajas);
  const pesoNetoOriginal = Number(recepcion.peso_neto_1);
  const precioPorKilo = Number(recepcion.precio_por_kilo);

  if (
    !Number.isInteger(unidadesOriginales)
    || unidadesOriginales < 1
    || !Number.isFinite(kilosOriginales)
    || kilosOriginales <= 0
    || !Number.isFinite(pesoNetoOriginal)
    || pesoNetoOriginal <= 0
    || !Number.isFinite(precioPorKilo)
    || precioPorKilo < 0
  ) {
    throw new ErrorDevolucion('Este recibo no tiene Peso Neto 1 o precio por kilo válido para confirmar.', 422);
  }

  if (solicitud.modo === 'SIN_DEVOLUCIONES') {
    return {
      estado_devolucion: 'SIN_DEVOLUCIONES',
      unidades_devueltas: 0,
      kilos_devueltos: 0,
      cajas_devueltas: 0,
      peso_neto_devolucion: 0,
      peso_neto_1: pesoNetoOriginal,
      peso_neto_2: 0,
      peso_neto_final: pesoNetoOriginal,
      monto_final: redondearDosDecimales(pesoNetoOriginal * precioPorKilo),
      unidades_finales: unidadesOriginales,
    };
  }

  if (solicitud.modo !== 'CON_DEVOLUCIONES') {
    throw new ErrorDevolucion('Selecciona si hubo devoluciones.');
  }

  const { unidades_devueltas, kilos_devueltos, cajas_devueltas } = solicitud;
  if (!Number.isInteger(unidades_devueltas) || unidades_devueltas < 1) {
    throw new ErrorDevolucion('Las unidades devueltas deben ser un entero mayor a cero.');
  }
  if (unidades_devueltas > unidadesOriginales) {
    throw new ErrorDevolucion('Las unidades devueltas no pueden superar las recibidas.');
  }
  if (!Number.isFinite(kilos_devueltos) || kilos_devueltos <= 0 || kilos_devueltos > kilosOriginales) {
    throw new ErrorDevolucion('Los kilos devueltos deben ser mayores a cero y no superar los kilos recibidos.');
  }
  if (!Number.isInteger(cajas_devueltas) || cajas_devueltas < 0) {
    throw new ErrorDevolucion('Las cajas devueltas deben ser un entero igual o mayor a cero.');
  }
  if (cajasOriginales == null || cajas_devueltas > cajasOriginales) {
    throw new ErrorDevolucion('Las cajas devueltas no pueden superar las cajas recibidas.');
  }

  const pesoNetoDevolucion = redondearDosDecimales(kilos_devueltos - (cajas_devueltas * 2));
  if (pesoNetoDevolucion <= 0) {
    throw new ErrorDevolucion('El Peso Neto de la Devolución debe ser mayor a cero.');
  }
  if (pesoNetoDevolucion > pesoNetoOriginal) {
    throw new ErrorDevolucion('El Peso Neto devuelto no puede superar el Peso Neto 1 del recibo.');
  }

  return {
    estado_devolucion: 'CON_DEVOLUCIONES',
    unidades_devueltas,
    kilos_devueltos: redondearDosDecimales(kilos_devueltos),
    cajas_devueltas,
    peso_neto_devolucion: pesoNetoDevolucion,
    peso_neto_1: pesoNetoOriginal,
    peso_neto_2: pesoNetoDevolucion,
    peso_neto_final: redondearDosDecimales(pesoNetoOriginal - pesoNetoDevolucion),
    monto_final: redondearDosDecimales(
      redondearDosDecimales(pesoNetoOriginal - pesoNetoDevolucion) * precioPorKilo
    ),
    unidades_finales: unidadesOriginales - unidades_devueltas,
  };
}
