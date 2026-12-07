export const fechaHoyBolivia = (instante = Date.now()) => {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(instante));
  const parte = (tipo) => partes.find((item) => item.type === tipo)?.value;
  return `${parte('year')}-${parte('month')}-${parte('day')}`;
};

export const fechaMananaBolivia = (instante = Date.now()) => {
  const [year, month, day] = fechaHoyBolivia(instante).split('-').map(Number);
  const manana = new Date(Date.UTC(year, month - 1, day + 1));
  const mes = String(manana.getUTCMonth() + 1).padStart(2, '0');
  const dia = String(manana.getUTCDate()).padStart(2, '0');
  return `${manana.getUTCFullYear()}-${mes}-${dia}`;
};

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
