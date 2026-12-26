import { useEffect, useState } from 'react';
import { AlertCircle, ClipboardList, MapPin, PackageCheck, Route } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAutoDismiss } from '../../hooks/useAutoDismiss';
import { rutasRepository } from '../../repositories/rutasRepository';
import PedidosOperacion from '../../components/PedidosOperacion';
import PanelNotificaciones from '../../components/PanelNotificaciones';

const formatearFechaPedido = (fecha) => {
  const [anio, mes, dia] = fecha.split('-').map(Number);
  return new Intl.DateTimeFormat('es-BO', { day: 'numeric', month: 'short' })
    .format(new Date(anio, mes - 1, dia));
};

export default function PedidosDespachador() {
  const { perfil } = useAuth();
  const [rutas, setRutas] = useState([]);
  const [errorRutas, setErrorRutas] = useState(null);
  useAutoDismiss(errorRutas, setErrorRutas);
  const [sucursalSeleccionada, setSucursalSeleccionada] = useState(null);
  const [fechaLoteSeleccionada, setFechaLoteSeleccionada] = useState(null);
  const [resumenPedidosPorSucursal, setResumenPedidosPorSucursal] = useState(() => new Map());
  const perfilId = perfil?.id;
  // Solo el despachador recoge pedidos. El admin entra a mirar.
  const esDespachador = perfil?.roles?.nombre === 'despachador';
  const sucursalesEnRutas = new Set(
    rutas.flatMap((ruta) => ruta.sucursales.map((sucursal) => String(sucursal.id)))
  );
  const resumenesPorFecha = new Map();
  sucursalesEnRutas.forEach((sucursalId) => {
    const resumenSucursal = resumenPedidosPorSucursal.get(sucursalId);
    resumenSucursal?.porFecha.forEach((resumen, fecha) => {
      const actual = resumenesPorFecha.get(fecha) || { pedidos: 0, unidades: 0 };
      resumenesPorFecha.set(fecha, {
        pedidos: actual.pedidos + (resumen.cantidadPedidos || 0) + (resumen.cantidadEnCamino || 0),
        unidades: actual.unidades + resumen.unidades,
      });
    });
  });
  const resumenGlobalPedidosRuta = Array.from(resumenesPorFecha.entries())
    .sort(([fechaA], [fechaB]) => fechaA.localeCompare(fechaB))
    .map(([fecha, resumen]) => ({ fecha, ...resumen }));
  const rutasVisibles = fechaLoteSeleccionada
    ? rutas
      .map((ruta) => ({
        ...ruta,
        sucursales: ruta.sucursales.filter((sucursal) => (
          resumenPedidosPorSucursal.get(String(sucursal.id))?.porFecha.has(fechaLoteSeleccionada)
        )),
      }))
      .filter((ruta) => ruta.sucursales.length > 0)
    : rutas;

  useEffect(() => {
    if (!perfilId || !esDespachador) return undefined;

    let vigente = true;
    rutasRepository.listarAsignadasA(perfilId)
      .then((datos) => {
        if (vigente) setRutas(datos);
      })
      .catch((error) => {
        if (vigente) setErrorRutas(error.message || 'No se pudieron cargar las rutas asignadas');
      });

    return () => {
      vigente = false;
    };
  }, [perfilId, esDespachador]);

  const panelRutas = (rutas.length > 0 || errorRutas) ? (
    <div className="space-y-4">
      {!errorRutas && rutas.length > 0 && (
        <div
          aria-live="polite"
          className="rounded-xl border border-emerald-400/30 bg-slate-900 px-4 py-3 text-slate-100"
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Resumen global de pedidos por entregar</p>
            <p className="text-[11px] font-semibold text-slate-400">Totales agrupados por fecha</p>
          </div>
          {resumenGlobalPedidosRuta.length > 0 ? (
            <>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setFechaLoteSeleccionada(null);
                    setSucursalSeleccionada(null);
                  }}
                  aria-pressed={fechaLoteSeleccionada === null}
                  className={`rounded-lg border px-3 py-2 text-xs font-bold transition ${
                    fechaLoteSeleccionada === null
                      ? 'border-cyan-300 bg-cyan-400 text-cyan-950'
                      : 'border-slate-600 bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  Todas las fechas
                </button>
                {resumenGlobalPedidosRuta.map((resumen) => (
                  <button
                    type="button"
                    key={resumen.fecha}
                    onClick={() => {
                      setSucursalSeleccionada(null);
                      setFechaLoteSeleccionada((actual) => actual === resumen.fecha ? null : resumen.fecha);
                    }}
                    aria-pressed={fechaLoteSeleccionada === resumen.fecha}
                    className={`flex items-center gap-3 rounded-lg border px-3 py-2 text-left transition ${
                      fechaLoteSeleccionada === resumen.fecha
                        ? 'border-emerald-300 bg-emerald-400 text-emerald-950'
                        : 'border-slate-700 bg-slate-800 text-white hover:border-emerald-400/60'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block text-xs font-bold">{formatearFechaPedido(resumen.fecha)}</span>
                      <span className="block text-[11px] opacity-80">
                        {resumen.pedidos} {resumen.pedidos === 1 ? 'pedido' : 'pedidos'} · {resumen.unidades} {resumen.unidades === 1 ? 'unidad' : 'unidades'}
                      </span>
                    </span>
                    <span className="shrink-0 text-[10px] font-black">1 lote</span>
                  </button>
                ))}
              </div>
              {fechaLoteSeleccionada && (
                <p className="mt-2 text-[11px] font-semibold text-emerald-300">
                  Mostrando rutas del lote {formatearFechaPedido(fechaLoteSeleccionada)}.
                </p>
              )}
            </>
          ) : (
            <p className="text-xs text-slate-300">No hay pedidos listos para recoger.</p>
          )}
        </div>
      )}
      {errorRutas ? (
        <p className="flex items-center gap-2 text-sm text-amber-300">
          <AlertCircle size={16} /> No se pudieron cargar las rutas asignadas: {errorRutas}
        </p>
      ) : (
        <div className="grid items-stretch gap-4 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {rutasVisibles.map((ruta) => (
            <div key={ruta.id} className="rounded-xl border border-cyan-500/20 bg-slate-900 p-4 text-slate-100">
              <h2 className="flex items-center gap-2 font-bold text-cyan-300">
                <Route size={17} /> Tu ruta: {ruta.nombre}
              </h2>
              {ruta.sucursales.length > 0 ? (
                <ol className="mt-3 flex flex-wrap gap-2">
                  {ruta.sucursales.map((sucursal, index) => {
                    const resumenSucursal = resumenPedidosPorSucursal.get(String(sucursal.id));
                    const resumenFecha = fechaLoteSeleccionada
                      ? resumenSucursal?.porFecha.get(fechaLoteSeleccionada)
                      : null;
                    const cantidadPedidos = fechaLoteSeleccionada
                      ? resumenFecha?.cantidadPedidos || 0
                      : resumenSucursal?.cantidadPedidos || 0;
                    const cantidadEnCamino = fechaLoteSeleccionada
                      ? resumenSucursal?.porFecha.get(fechaLoteSeleccionada)?.cantidadEnCamino || 0
                      : resumenSucursal?.cantidadEnCamino || 0;
                    const tienePedidosListos = cantidadPedidos > 0;
                    const tienePedidos = tienePedidosListos || cantidadEnCamino > 0;
                    const estaSeleccionada = String(sucursalSeleccionada?.id) === String(sucursal.id);
                    return (
                      <li
                        key={sucursal.id}
                        className={`flex flex-wrap items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs text-slate-100 transition ${
                          tienePedidosListos
                            ? 'border-emerald-400/60 bg-emerald-500/15 ring-1 ring-emerald-400/30'
                            : cantidadEnCamino > 0
                              ? 'border-cyan-400/60 bg-cyan-500/15 ring-1 ring-cyan-400/30'
                              : 'border-transparent bg-slate-800'
                        }`}
                      >
                        <span className={`font-bold ${tienePedidosListos ? 'text-emerald-300' : 'text-cyan-300'}`}>{index + 1}.</span>
                        <MapPin size={13} className={tienePedidosListos ? 'text-emerald-300' : 'text-cyan-400'} />
                        <span>{sucursal.nombre}</span>
                        {tienePedidosListos && (
                          <span className="rounded-full bg-emerald-300 px-1.5 py-0.5 text-[10px] font-black text-emerald-950">
                            {cantidadPedidos} {cantidadPedidos === 1 ? 'listo' : 'listos'}
                          </span>
                        )}
                        {cantidadEnCamino > 0 && (
                          <span className="rounded-full bg-cyan-300 px-1.5 py-0.5 text-[10px] font-black text-cyan-950">
                            {cantidadEnCamino} {cantidadEnCamino === 1 ? 'pedido en camino' : 'pedidos en camino'}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setSucursalSeleccionada(sucursal)}
                          aria-label={`Ver ${cantidadPedidos} pedidos listos y ${cantidadEnCamino} en camino de ${sucursal.nombre}`}
                          aria-pressed={estaSeleccionada}
                          className={`ml-1 inline-flex items-center gap-1 rounded-md border px-2 py-1 font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
                            estaSeleccionada
                              ? 'border-cyan-300 bg-cyan-400/20 text-cyan-100'
                              : tienePedidosListos
                                ? 'border-emerald-300 bg-emerald-400 text-emerald-950 hover:bg-emerald-300'
                                : tienePedidos
                                  ? 'border-cyan-300 bg-cyan-400 text-cyan-950 hover:bg-cyan-300'
                                : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20'
                          }`}
                        >
                          <ClipboardList size={12} />
                          Ver pedidos
                        </button>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="mt-2 text-xs text-slate-400">Todavía no tiene sucursales asignadas.</p>
              )}
            </div>
          ))}
          {rutasVisibles.length === 0 && fechaLoteSeleccionada && (
            <p className="text-xs text-slate-400">No hay rutas con pedidos listos para esta fecha.</p>
          )}
        </div>
      )}
    </div>
  ) : null;

  return (
    <>
      {esDespachador && (
        <div className="flex items-center justify-between border-b border-cyan-500/20 bg-slate-950 px-4 py-3 text-slate-100 md:px-8">
          <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3">
            <p className="text-sm font-bold text-cyan-200">Avisos y recibos de recepción</p>
            <PanelNotificaciones
              titulo="Recibos de recepción"
              textoVacio="Todavía no hay recibos de recepción."
              rutaBandeja="/notificaciones"
              rutaPedido="/despacho"
            />
          </div>
        </div>
      )}
      <PedidosOperacion
        titulo="Pedidos de tu ruta"
        subtitulo="Consulta los pedidos en camino y registra su entrega en la sucursal"
        color="bg-cyan-500/15 border-cyan-500/25 text-cyan-500"
        panelLateral={esDespachador ? panelRutas : null}
        ocultarTransporteExterno
        onResumenPedidosSucursalChange={setResumenPedidosPorSucursal}
        filtroSucursal={sucursalSeleccionada}
        onLimpiarFiltroSucursal={() => setSucursalSeleccionada(null)}
        acciones={esDespachador ? [
          {
            estado: 'RECOGIDO',
            texto: 'Registrar entrega',
            siguiente: 'ENTREGADO',
            icono: PackageCheck,
            clase: 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-lg shadow-emerald-500/20',
          },
        ] : []}
      />
    </>
  );
}
