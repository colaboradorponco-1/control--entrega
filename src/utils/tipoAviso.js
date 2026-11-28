/**
 * Tipo real de un aviso.
 *
 * La tabla public.notificaciones tiene DOS columnas de tipo:
 * "tipo" y "tipo_notificacion". Depende del script SQL que creo
 * el aviso, una quedo con el tipo de verdad y la otra con el valor
 * por defecto ('INFO').
 *
 * Por eso NO alcanza con "aviso.tipo || aviso.tipo_notificacion":
 * si el aviso tiene tipo='INFO' y tipo_notificacion='MULTA', ese
 * "||" se queda con 'INFO', la multa se pierde y el boton "Ver la
 * multa" lleva al lugar equivocado (o al panel principal).
 *
 * Aqui se toman los DOS y se gana el mas especifico: el que no sea
 * INFO. Si los dos son INFO (o vacios), se devuelve INFO.
 */
export const tipoDeAviso = (aviso) => {
  const candidatos = [aviso?.tipo, aviso?.tipo_notificacion]
    .map((valor) => String(valor ?? '').trim().toUpperCase())
    .filter(Boolean);
  const especifico = candidatos.find((tipo) => tipo !== 'INFO');
  return especifico || candidatos[0] || '';
};

export default tipoDeAviso;
