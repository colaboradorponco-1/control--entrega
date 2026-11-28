export const puedeCrearPedidoHastaLas16 = (instante = Date.now()) => {
  const partes = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/La_Paz',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instante));
  const valor = (tipo) => Number(partes.find((parte) => parte.type === tipo)?.value);
  return valor('hour') * 60 + valor('minute') < 16 * 60;
};
