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

export const obtenerHoraBolivia = (instante = Date.now()) => {
  const partes = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/La_Paz',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instante));
  const valor = (tipo) => Number(partes.find((parte) => parte.type === tipo)?.value);
  return {
    hora: valor('hour'),
    minuto: valor('minute'),
    segundo: valor('second'),
  };
};

export const evaluarHorarioPedido = (instante, horaCierre = '22:30') => {
  const { hora, minuto, segundo } = obtenerHoraBolivia(instante);
  const segundosActuales = (hora * 60 * 60) + (minuto * 60) + segundo;
  const segundosInicioMulta = (16 * 60 * 60) + (1 * 60);
  const [horaCierreNumero, minutoCierreNumero] = horaCierre.split(':').map(Number);
  const segundosCierre = (horaCierreNumero * 60 * 60) + (minutoCierreNumero * 60);

  return {
    abierto: segundosActuales <= segundosCierre,
    tardio: segundosActuales >= segundosInicioMulta && segundosActuales <= segundosCierre,
    cerrado: segundosActuales > segundosCierre,
  };
};

export const calcularMultaPedido = (
  instante,
  montoPorMinuto = 1,
  topeMaximo = 150,
) => {
  const { hora, minuto, segundo } = obtenerHoraBolivia(instante);
  const segundosActuales = (hora * 60 * 60) + (minuto * 60) + segundo;
  const segundosInicioMulta = (16 * 60 * 60) + (1 * 60);
  if (segundosActuales < segundosInicioMulta) return 0;

  const segundosDesdeLasCuatro = segundosActuales - (16 * 60 * 60);
  const minutosRetraso = Math.ceil(segundosDesdeLasCuatro / 60);
  const monto = Math.min(minutosRetraso * Number(montoPorMinuto), Number(topeMaximo));
  return Math.round((monto + Number.EPSILON) * 100) / 100;
};

export const pedidoAplicaReglaMañana = (fechaRequerida, instante = Date.now()) =>
  Boolean(fechaRequerida && fechaRequerida === fechaMananaBolivia(instante));

export const pedidoEsFechaFuturaPosterior = (fechaRequerida, instante = Date.now()) =>
  Boolean(fechaRequerida && fechaRequerida > fechaMananaBolivia(instante));

export const puedeCrearPedidoHastaLas16 = (instante = Date.now()) => {
  const { hora, minuto } = obtenerHoraBolivia(instante);
  return hora * 60 + minuto < 16 * 60;
};
