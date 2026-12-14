import { tipoDeAviso } from '../../utils/tipoAviso';

/**
 * A donde lleva cada aviso cuando se aprieta el boton ("Ver el
 * pedido", "Ver la multa", "Ver el aviso"...).
 *
 * Antes el destino se elegia solo por ROL, asi que una multa del
 * dueño terminaba en la pantalla de pedidos y una revision del
 * superadministrador en su panel. Ahora primero se mira el TIPO
 * (que es lo que la persona quiere ver) y despues el ROL (que
 * decide en que pantalla de ese tipo vive).
 *
 * Devuelve { ruta, estado }: "estado" es el state de react-router
 * (lo usan las pantallas que no leen la URL).
 */

/** Roles que pueden consultar los ingresos de planta. */
export const ROLES_INGRESOS_PLANTA = [
  'operador_planta', 'administrador', 'superadministrador', 'superadmin',
];

const TIPOS_REVISION = new Set(['REVISION', 'MULTA', 'OBSERVACION', 'ALERTA']);

/** Tipo real del aviso: la base escribe en "tipo" y a veces tambien
 *  en "tipo_notificacion". Se reexporta desde aca para que todos los
 *  que clasifican un aviso usen la misma regla. */
export { tipoDeAviso };

const conPedido = (ruta, aviso) => {
  const id = aviso?.pedido_id;
  return id ? `${ruta}?pedido=${encodeURIComponent(id)}` : ruta;
};

/** Pantalla de pedidos segun el rol. */
export const rutaDePedidos = (aviso, rol) => {
  switch (rol) {
    case 'sucursal':
      return { ruta: conPedido('/sucursal', aviso) };
    case 'administrador':
      return { ruta: conPedido('/admin/pedidos', aviso) };
    case 'despachador':
      return { ruta: conPedido('/despacho', aviso) };
    case 'operador_planta':
      return { ruta: conPedido('/planta/pedidos', aviso) };
    case 'dueno':
      return {
        ruta: '/mis-sucursales',
        estado: { seccionInicial: 'pedidos', pedidoId: aviso?.pedido_id || null },
      };
    case 'superadministrador':
    case 'superadmin':
      // El superadministrador NO aprueba pedidos (esa pantalla se lo
      // deja solo al administrador), pero SÍ puede consultar el
      // pedido: entra a la lista en modo lectura.
      return { ruta: conPedido('/admin/pedidos', aviso) };
    default:
      return { ruta: RUTA_SEGURA[rol] || '/panel' };
  }
};

/** Pantalla de revisiones y multas segun el rol. */
export const rutaDeRevisiones = (aviso, rol) => {
  switch (rol) {
    case 'superadministrador':
    case 'superadmin':
      return { ruta: '/revisiones-dueno' };
    case 'dueno':
      return { ruta: '/mis-sucursales', estado: { seccionInicial: 'revisiones' } };
    case 'ayudante':
      return { ruta: '/ayudante/revisiones' };
    case 'administrador':
      return { ruta: '/admin' };
    default:
      return { ruta: '/panel' };
  }
};

/** Pantalla de ingresos de planta (recibo del proveedor). */
export const rutaDeIngresoPlanta = (aviso) => ({
  ruta: `/recepciones-planta${
    aviso?.referencia_numero
      ? `?buscar=${encodeURIComponent(aviso.referencia_numero)}`
      : ''
  }`,
});

// Que rutas puede ver cada rol (copia de AppRouter). Si el destino
// calculado no le sirve al rol, se usa la pantalla segura del rol:
// asi el boton NUNCA manda a /panel sin querer.
const RUTAS_POR_ROL = {
  '/sucursal': ['sucursal', 'administrador', 'superadministrador', 'superadmin'],
  '/admin': ['administrador', 'superadministrador', 'superadmin'],
  '/admin/pedidos': ['administrador', 'superadministrador', 'superadmin'],
  '/despacho': ['despachador', 'administrador'],
  '/planta': ['operador_planta'],
  '/planta/pedidos': ['operador_planta'],
  '/recepciones-planta': [
    'operador_planta', 'administrador', 'superadministrador', 'superadmin',
  ],
  '/mis-sucursales': ['dueno', 'administrador'],
  '/revisiones-dueno': ['superadministrador', 'superadmin'],
  '/ayudante/revisiones': ['ayudante'],
  '/rosticero': ['rosticero', 'administrador', 'superadministrador', 'superadmin'],
};

/** Pantalla principal de cada rol: el lugar donde SIEMPRE puede entrar. */
export const RUTA_SEGURA = {
  sucursal: '/sucursal',
  administrador: '/admin',
  superadministrador: '/admin',
  superadmin: '/admin',
  despachador: '/despacho',
  operador_planta: '/planta',
  dueno: '/mis-sucursales',
  ayudante: '/ayudante/revisiones',
  rosticero: '/rosticero',
};

/** El rol puede entrar a esa ruta? */
export const puedeVerRuta = (rol, ruta) => {
  const limpio = String(ruta || '').split('?')[0];
  const permitidos = RUTAS_POR_ROL[limpio];
  return Boolean(permitidos?.includes(rol));
};

/**
 * Destino final de un aviso.
 *
 * - Ingreso de planta  -> la pantalla de ingresos (con el numero de
 *   recibo, para que abra el comprobante exacto).
 * - Revision / multa   -> la bandeja de revisiones del rol.
 * - Recepcion de       -> el pedido donde esta el comprobante.
 *   sucursal
 * - Pedido             -> la pantalla de pedidos del rol.
 * - Reporte            -> el pedido (o el reporte del rosticero).
 */
export const rutaParaAviso = (aviso, rol) => {
  const tipo = tipoDeAviso(aviso);
  const protegerDestino = (destino) => (
    puedeVerRuta(rol, destino.ruta)
      ? destino
      : { ruta: RUTA_SEGURA[rol] || '/panel' }
  );

  // 1) Ingreso de planta: el recibo del proveedor.
  if (tipo === 'RECEPCION_PLANTA') {
    return protegerDestino(
      ROLES_INGRESOS_PLANTA.includes(rol)
        ? rutaDeIngresoPlanta(aviso)
        : { ruta: RUTA_SEGURA[rol] || '/panel' }
    );
  }

  // 2) Revisiones, multas, observaciones y alertas.
  if (TIPOS_REVISION.has(tipo)) {
    const destino = rutaDeRevisiones(aviso, rol);
    return protegerDestino(destino);
  }

  // 3) Recepcion de sucursal: solo se abre el pedido en roles con
  //    acceso a su bandeja; el recibo se consulta directamente en el aviso.
  if (tipo.startsWith('RECEPCION')) return protegerDestino(rutaDePedidos(aviso, rol));

  if (tipo === 'PEDIDO_TRANSPORTE_EXTERNO' && rol === 'despachador') {
    return { ruta: '/notificaciones' };
  }

  if (
    tipo === 'PEDIDO_EN_CAMINO'
    && ['administrador', 'superadministrador', 'superadmin'].includes(rol)
  ) {
    return protegerDestino({ ruta: conPedido('/admin', aviso) });
  }

  // 4) Pedidos.
  if (tipo === 'PEDIDO' || tipo.startsWith('PEDIDO_')) {
    return protegerDestino(rutaDePedidos(aviso, rol));
  }

  // 5) Reportes de entrega y de rosticero.
  if (tipo.startsWith('REPORTE')) {
    if (tipo === 'REPORTE_ROSTICERO') {
      return protegerDestino({ ruta: '/rosticero' });
    }
    return protegerDestino(rutaDePedidos(aviso, rol));
  }

  // 6) Avisos sueltos (INFO y otros): la pantalla del rol.
  return protegerDestino(rutaDePedidos(aviso, rol));
};
