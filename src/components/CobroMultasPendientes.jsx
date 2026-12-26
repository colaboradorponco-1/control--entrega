import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckSquare, Loader2, RefreshCw, Wallet, XSquare } from 'lucide-react';
import ModalConfirmar from './ModalConfirmar';
import { useTheme } from '../context/ThemeContext';
import { useAutoDismiss } from '../hooks/useAutoDismiss';

const formatearMonto = (monto) => `Bs. ${Number(monto || 0).toFixed(2)}`;
const SIN_DUENOS = [];

const formatearFecha = (fecha) => {
  if (!fecha) return '—';
  return new Intl.DateTimeFormat('es-BO', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/La_Paz',
  }).format(new Date(fecha));
};

const formatearHora = (fecha) => {
  if (!fecha || Number.isNaN(new Date(fecha).getTime())) return '—';
  return new Intl.DateTimeFormat('es-BO', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/La_Paz',
  }).format(new Date(fecha));
};

export default function CobroMultasPendientes({
  tipo,
  titulo,
  descripcion,
  cargarMultas,
  registrarPago,
  quitarDeuda,
  duenos = SIN_DUENOS,
  cargandoDuenos = false,
  errorDuenos = '',
  className = '',
}) {
  const { darkMode } = useTheme();
  const [multas, setMultas] = useState([]);
  const [seleccionadas, setSeleccionadas] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');
  useAutoDismiss(error, setError, '');
  useAutoDismiss(mensaje, setMensaje, '');
  const [duenoSeleccionado, setDuenoSeleccionado] = useState(tipo === 'pedidos' ? '' : 'todos');
  const [confirmacion, setConfirmacion] = useState(null);

  const tarjeta = darkMode ? 'border-slate-800 bg-slate-900' : 'border-gray-200 bg-white';
  const secundaria = darkMode ? 'text-slate-400' : 'text-gray-500';
  const principal = darkMode ? 'text-white' : 'text-gray-900';
  const borde = darkMode ? 'border-slate-800' : 'border-gray-200';
  const campo = darkMode
    ? 'border-slate-700 bg-slate-950 text-slate-200'
    : 'border-gray-300 bg-white text-gray-700';

  const cargar = useCallback(async () => {
    setCargando(true);
    setError('');
    try {
      const resultado = await cargarMultas();
      setMultas(resultado);
      setSeleccionadas([]);
    } catch (err) {
      setError(err.message || 'No se pudieron cargar las multas pendientes.');
    } finally {
      setCargando(false);
    }
  }, [cargarMultas]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const multasVisibles = useMemo(() => {
    if (tipo === 'pedidos') {
      if (!duenoSeleccionado) return [];
      const duenoId = Number(duenoSeleccionado);
      return multas.filter((multa) => multa.duenoIds.includes(duenoId));
    }
    if (tipo === 'revisiones' && duenoSeleccionado !== 'todos') {
      return multas.filter((multa) => String(multa.duenoId) === duenoSeleccionado);
    }
    return multas;
  }, [duenoSeleccionado, multas, tipo]);
  const multasPagables = useMemo(
    () => multasVisibles.filter((multa) => !multa.cancelada),
    [multasVisibles],
  );
  const montoPendiente = useMemo(
    () => multasVisibles.reduce((total, multa) => total + multa.monto, 0),
    [multasVisibles],
  );
  const montoSeleccionado = useMemo(
    () => multasVisibles
      .filter((multa) => seleccionadas.includes(multa.id))
      .reduce((total, multa) => total + multa.monto, 0),
    [multasVisibles, seleccionadas],
  );
  const resumenPorGrupo = useMemo(() => {
    const grupos = new Map();
    for (const multa of multasVisibles) {
      const nombre = multa.grupo || 'Sin grupo asignado';
      const grupo = grupos.get(nombre) || { nombre, cantidad: 0, monto: 0 };
      grupo.cantidad += 1;
      grupo.monto += multa.monto;
      grupos.set(nombre, grupo);
    }
    return [...grupos.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }, [multasVisibles]);
  const multasPorDueno = useMemo(() => {
    if (tipo !== 'pedidos' || !duenoSeleccionado) return [];
    const dueno = duenos.find((item) => String(item.id) === duenoSeleccionado);
    if (!dueno) return [];

    const sucursales = new Map((dueno.sucursales || []).map((sucursal) => [
      String(sucursal.id),
      { id: sucursal.id, nombre: sucursal.nombre, monto: 0, multas: [] },
    ]));
    for (const multa of multasVisibles) {
      const sucursalId = String(multa.sucursalId);
      let sucursal = sucursales.get(sucursalId);
      if (!sucursal) {
        sucursal = {
          id: sucursalId,
          nombre: multa.sucursal || 'Sin sucursal asignada',
          monto: 0,
          multas: [],
        };
        sucursales.set(sucursalId, sucursal);
      }
      sucursal.monto += multa.monto;
      sucursal.multas.push(multa);
    }

    return [{
      id: dueno.id,
      nombre: dueno.nombre,
      monto: multasVisibles.reduce((total, multa) => total + multa.monto, 0),
      multas: multasVisibles.length,
      sucursales: [...sucursales.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
    }];
  }, [duenoSeleccionado, duenos, multasVisibles, tipo]);
  const todasSeleccionadas = multasPagables.length > 0
    && multasPagables.every((multa) => seleccionadas.includes(multa.id));

  const alternarSeleccion = (id) => {
    setSeleccionadas((actuales) => actuales.includes(id)
      ? actuales.filter((seleccionado) => seleccionado !== id)
      : [...actuales, id]);
  };

  const alternarSeleccionGrupo = (ids, seleccionar) => {
    setSeleccionadas((actuales) => seleccionar
      ? [...new Set([...actuales, ...ids])]
      : actuales.filter((id) => !ids.includes(id)));
  };

  const alternarTodas = () => {
    setSeleccionadas(todasSeleccionadas ? [] : multasPagables.map((multa) => multa.id));
  };

  const ejecutarPago = async () => {
    if (!seleccionadas.length || guardando) return;
    setGuardando(true);
    setError('');
    setMensaje('');
    try {
      const pago = await registrarPago(seleccionadas);
      setMensaje(
        `Pago registrado: ${Number(pago.monto_total).toFixed(2)} Bs. por ${pago.cantidad_items} multa(s).`,
      );
      setConfirmacion(null);
      await cargar();
    } catch (err) {
      setConfirmacion((actual) => actual
        ? { ...actual, error: err.message || 'No se pudo registrar el pago.' }
        : actual);
    } finally {
      setGuardando(false);
    }
  };

  const ejecutarQuitarMulta = async (multa) => {
    if (guardando || multa.cancelada !== true || !quitarDeuda) return;
    setGuardando(true);
    setError('');
    setMensaje('');
    try {
      await quitarDeuda(multa.id);
      setMensaje(`Se quitó la deuda del ${multa.referencia} del saldo pendiente.`);
      setConfirmacion(null);
      await cargar();
    } catch (err) {
      setConfirmacion((actual) => actual
        ? { ...actual, error: err.message || 'No se pudo quitar la deuda.' }
        : actual);
    } finally {
      setGuardando(false);
    }
  };

  const pagarSeleccionadas = () => {
    if (!seleccionadas.length || guardando) return;
    setConfirmacion({
      titulo: 'Confirmar pago de multas',
      mensaje: `¿Registrar el pago completo de ${seleccionadas.length} multa(s) por ${formatearMonto(montoSeleccionado)}?`,
      labelConfirmar: 'Registrar pago',
      variante: 'success',
      onConfirmar: ejecutarPago,
    });
  };

  const quitarMulta = (multa) => {
    if (guardando || multa.cancelada !== true || !quitarDeuda) return;
    setConfirmacion({
      titulo: `Quitar deuda del ${multa.referencia}`,
      mensaje: `Motivo de cancelación: ${multa.motivo || 'Sin motivo registrado'}. La acción quedará registrada en auditoría.`,
      labelConfirmar: 'Quitar deuda',
      variante: 'danger',
      onConfirmar: () => ejecutarQuitarMulta(multa),
    });
  };

  return (
    <section className={`@container mt-6 rounded-2xl border p-4 sm:p-5 ${tarjeta} ${className}`}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className={`text-lg font-black ${principal}`}>{titulo}</h2>
          <p className={`mt-1 text-xs ${secundaria}`}>{descripcion}</p>
        </div>
        <button
          type="button"
          onClick={cargar}
          disabled={cargando || guardando}
          className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold disabled:opacity-50 ${campo}`}
        >
          <RefreshCw size={14} className={cargando ? 'animate-spin' : ''} />
          Actualizar
        </button>
      </header>

      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">
          {error}
        </p>
      )}
      {mensaje && (
        <p role="status" className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-500">
          {mensaje}
        </p>
      )}

      {(tipo === 'pedidos' || tipo === 'revisiones') && (
        <div className={`mt-4 rounded-xl border p-3 ${borde}`}>
          <label className={`block text-xs font-semibold ${secundaria}`}>
            {tipo === 'pedidos' ? 'Filtrar por dueño' : 'Filtrar multas por dueño'}
            <select
              value={duenoSeleccionado}
              onChange={(evento) => {
                setDuenoSeleccionado(evento.target.value);
                setSeleccionadas([]);
              }}
              disabled={cargandoDuenos || guardando}
              className={`mt-2 w-full rounded-xl border px-3 py-2.5 text-sm disabled:opacity-60 ${campo}`}
            >
              <option value={tipo === 'pedidos' ? '' : 'todos'}>
                {cargandoDuenos
                  ? 'Cargando dueños...'
                  : tipo === 'pedidos' ? 'Selecciona un dueño' : 'Todos los dueños'}
              </option>
              {duenos.map((dueno) => (
                <option key={dueno.id} value={dueno.id}>
                  {dueno.nombre} · {(dueno.sucursales || []).length} sucursal(es)
                </option>
              ))}
            </select>
          </label>
          {errorDuenos && (
            <p role="alert" className="mt-2 text-xs text-red-500">{errorDuenos}</p>
          )}
        </div>
      )}

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <div className={`rounded-xl border p-3 ${borde}`}>
          <p className={`text-xs ${secundaria}`}>
            {((tipo === 'pedidos' && duenoSeleccionado)
              || (tipo === 'revisiones' && duenoSeleccionado !== 'todos'))
              ? 'Saldo pendiente del dueño'
              : 'Saldo pendiente actual'}
          </p>
          <p className={`mt-1 text-lg font-black ${principal}`}>{formatearMonto(montoPendiente)}</p>
        </div>
        <div className={`rounded-xl border p-3 ${borde}`}>
          <p className={`text-xs ${secundaria}`}>Total seleccionado para pagar</p>
          <p className="mt-1 text-lg font-black text-amber-500">{formatearMonto(montoSeleccionado)}</p>
        </div>
      </div>

      {tipo !== 'pedidos' && resumenPorGrupo.length > 0 && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {resumenPorGrupo.map((grupo) => (
            <div key={grupo.nombre} className={`rounded-xl border px-3 py-2 ${borde}`}>
              <p className={`truncate text-xs font-bold ${principal}`}>{grupo.nombre}</p>
              <p className={`mt-1 text-[11px] ${secundaria}`}>
                {grupo.cantidad} multa(s) · {formatearMonto(grupo.monto)}
              </p>
            </div>
          ))}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={alternarTodas}
          disabled={!multasPagables.length || cargando || guardando}
          className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold disabled:opacity-50 ${campo}`}
        >
          {todasSeleccionadas ? <XSquare size={14} /> : <CheckSquare size={14} />}
          {todasSeleccionadas ? 'Quitar selección' : 'Seleccionar todas las pagables'}
        </button>
        <button
          type="button"
          onClick={pagarSeleccionadas}
          disabled={!seleccionadas.length || cargando || guardando}
          className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {guardando ? <Loader2 size={14} className="animate-spin" /> : <Wallet size={14} />}
          Registrar pago completo
        </button>
      </div>

      {cargando ? (
        <p className={`flex items-center justify-center gap-2 py-8 text-sm ${secundaria}`}>
          <Loader2 size={16} className="animate-spin" /> Cargando multas pendientes...
        </p>
      ) : tipo === 'pedidos' && !duenoSeleccionado ? (
        <p className={`py-8 text-center text-sm ${secundaria}`}>Selecciona un dueño para consultar sus sucursales y deudas.</p>
      ) : tipo === 'pedidos' ? (
        multasPorDueno.length === 0 ? (
          <p className={`py-8 text-center text-sm ${secundaria}`}>No se encontró el dueño seleccionado.</p>
        ) : (
          <div className="mt-4 space-y-4">
          {multasPorDueno.map((dueno) => (
            <article key={dueno.id} className={`overflow-hidden rounded-2xl border ${borde}`}>
              <header className={`flex flex-wrap items-center justify-between gap-3 p-4 ${
                darkMode ? 'bg-slate-950/70' : 'bg-amber-50/70'
              }`}>
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-amber-600">Dueño responsable</p>
                  <h3 className={`mt-1 truncate text-base font-black ${principal}`}>{dueno.nombre}</h3>
                  <p className={`mt-1 text-xs ${secundaria}`}>
                    {dueno.sucursales.length} sucursal(es) · {dueno.multas} pedido(s) con recargo
                  </p>
                </div>
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-2">
                  <p className="text-[10px] font-semibold text-amber-600">Total pendiente</p>
                  <p className="text-lg font-black text-amber-600">{formatearMonto(dueno.monto)}</p>
                </div>
              </header>

              <div className="space-y-3 p-3 sm:p-4">
                {dueno.sucursales.map((sucursal) => {
                  const idsPagables = sucursal.multas
                    .filter((multa) => !multa.cancelada)
                    .map((multa) => multa.id);
                  const sucursalSeleccionada = idsPagables.length > 0
                    && idsPagables.every((id) => seleccionadas.includes(id));

                  return (
                    <section key={sucursal.id} className={`rounded-xl border p-3 sm:p-4 ${borde}`}>
                      <header className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className={`truncate text-sm font-bold ${principal}`}>{sucursal.nombre}</h4>
                          <p className={`mt-1 text-[11px] ${secundaria}`}>
                            {sucursal.multas.length} pedido(s) · Pendiente: {formatearMonto(sucursal.monto)}
                          </p>
                        </div>
                        <label className={`flex items-center gap-2 text-xs font-semibold ${secundaria}`}>
                          <input
                            type="checkbox"
                            checked={sucursalSeleccionada}
                            disabled={!idsPagables.length || cargando || guardando}
                            onChange={(evento) => alternarSeleccionGrupo(idsPagables, evento.target.checked)}
                            aria-label={`Seleccionar multas pagables de ${sucursal.nombre}`}
                          />
                          Seleccionar sucursal
                        </label>
                      </header>

                      <div className="mt-3 space-y-2">
                        {sucursal.multas.length === 0 && (
                          <p className={`rounded-lg px-3 py-2 text-xs ${secundaria}`}>
                            Sin deudas pendientes en esta sucursal.
                          </p>
                        )}
                        {sucursal.multas.map((multa) => (
                          <div
                            key={multa.id}
                            className={`grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 rounded-xl border p-3 ${
                              multa.cancelada
                                ? (darkMode
                                  ? 'border-red-900/70 bg-red-950/30'
                                  : 'border-red-300 bg-red-50')
                                : (darkMode ? 'border-slate-800 bg-slate-950/40' : 'border-gray-100 bg-white')
                            }`}
                          >
                            <div className="flex min-w-0 flex-1 items-start gap-3">
                              <input
                                type="checkbox"
                                checked={seleccionadas.includes(multa.id)}
                                disabled={guardando || multa.cancelada}
                                onChange={() => alternarSeleccion(multa.id)}
                                aria-label={`Seleccionar ${multa.referencia}`}
                                className="mt-1"
                              />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                  <span className={`text-xs font-bold ${multa.cancelada ? '' : principal}`}>
                                    {multa.referencia}
                                  </span>
                                  <span className={`text-[10px] ${secundaria}`}>{formatearFecha(multa.fecha)}</span>
                                </div>
                                <span className={`mt-1 inline-flex rounded-full px-2 py-1 text-[10px] font-bold ${
                                  multa.emergencia
                                    ? 'bg-orange-500/10 text-orange-500'
                                    : 'bg-blue-500/10 text-blue-500'
                                }`}>
                                  {multa.emergencia ? 'Emergencia de sucursal' : 'Pedido normal del dueño'}
                                </span>
                                {tipo === 'pedidos' && !multa.cancelada && (
                                  <p className="mt-1 text-[11px] font-bold text-red-500">
                                    {multa.minutosRetraso == null
                                      ? 'Retraso no disponible; actualiza la migración de multas.'
                                      : `${multa.minutosRetraso} min de retraso · pedido realizado a las ${formatearHora(multa.fecha)}`}
                                  </p>
                                )}
                                {multa.cancelada && (
                                  <>
                                    <span className="mt-2 inline-flex rounded-md bg-red-600 px-2 py-1 text-[10px] font-black tracking-wide text-white">
                                      CANCELADO · NO PAGABLE
                                    </span>
                                    <p className={`mt-1 break-words text-[10px] font-semibold ${darkMode ? 'text-red-300' : 'text-red-700'}`}>
                                      Motivo: {multa.motivo || 'Sin motivo registrado'}
                                    </p>
                                  </>
                                )}
                              </div>
                            </div>
                            <div className="flex flex-col items-end gap-2">
                              <span className={`whitespace-nowrap text-sm font-black ${multa.cancelada ? (darkMode ? 'text-red-300' : 'text-red-700') : principal}`}>
                                {formatearMonto(multa.monto)}
                              </span>
                              {multa.cancelada && quitarDeuda && (
                                <button
                                  type="button"
                                  onClick={() => quitarMulta(multa)}
                                  disabled={guardando}
                                  className="text-[10px] font-bold text-red-500 hover:underline disabled:opacity-50"
                                >
                                  Quitar deuda
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            </article>
          ))}
          </div>
        )
      ) : multasVisibles.length === 0 ? (
        <p className={`py-8 text-center text-sm ${secundaria}`}>No hay multas pendientes.</p>
      ) : (
        <>
          <div className="mt-4 space-y-3 @5xl:hidden">
            {multasVisibles.map((multa) => (
              <article
                key={multa.id}
                className={`rounded-xl border p-3 sm:p-4 ${borde} ${
                  multa.cancelada
                    ? (darkMode ? 'bg-slate-950/70 text-slate-500' : 'bg-gray-100 text-gray-500')
                    : ''
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={seleccionadas.includes(multa.id)}
                    disabled={guardando || multa.cancelada}
                    onChange={() => alternarSeleccion(multa.id)}
                    aria-label={`Seleccionar ${multa.referencia}`}
                    className="mt-1 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className={`break-words text-xs font-bold ${multa.cancelada ? '' : principal}`}>
                          {multa.referencia}
                        </p>
                        <p className={`mt-1 text-[10px] ${secundaria}`}>{formatearFecha(multa.fecha)}</p>
                      </div>
                      <span className={`whitespace-nowrap text-sm font-black ${multa.cancelada ? 'text-slate-500' : principal}`}>
                        {formatearMonto(multa.monto)}
                      </span>
                    </div>
                    {multa.detalle && (
                      <p className={`mt-2 break-words text-xs ${secundaria}`}>{multa.detalle}</p>
                    )}
                    <dl className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                      <div className="min-w-0">
                        <dt className={secundaria}>Dueño</dt>
                        <dd className="break-words font-semibold">{multa.responsable || '—'}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className={secundaria}>Sucursal</dt>
                        <dd className="break-words font-semibold">{multa.sucursal || '—'}</dd>
                      </div>
                    </dl>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {multa.areasAfectadas == null ? (
                        <span className="text-[10px] text-red-500">
                          Áreas no disponibles; aplica la migración de revisiones.
                        </span>
                      ) : multa.areasAfectadas.length > 0 ? multa.areasAfectadas.map((area) => (
                        <span key={area} className="rounded-full bg-amber-500/10 px-2 py-1 text-[9px] font-bold text-amber-600">
                          {area}
                        </span>
                      )) : (
                        <span className={`text-[10px] ${secundaria}`}>Sin áreas afectadas registradas</span>
                      )}
                    </div>
                    {multa.cancelada && (
                      <p className="mt-2 text-[10px] font-semibold text-slate-500">
                        Motivo: {multa.motivo || 'Sin motivo registrado'}
                      </p>
                    )}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      {multa.cancelada ? (
                        <>
                          <span className="rounded-full bg-slate-500/10 px-2 py-1 text-[10px] font-bold text-slate-500">
                            CANCELADO · NO PAGABLE
                          </span>
                          {quitarDeuda && (
                            <button
                              type="button"
                              onClick={() => quitarMulta(multa)}
                              disabled={guardando}
                              className="text-[10px] font-bold text-red-500 hover:underline disabled:opacity-50"
                            >
                              Quitar deuda del saldo
                            </button>
                          )}
                        </>
                      ) : (
                        <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${
                          multa.estado === 'PENDIENTE'
                            ? 'bg-amber-500/10 text-amber-500'
                            : 'bg-blue-500/10 text-blue-500'
                        }`}>
                          {multa.estado || 'PENDIENTE'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <div className={`mt-4 hidden overflow-x-auto rounded-xl border ${borde} @5xl:block`}>
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className={darkMode ? 'bg-slate-950 text-slate-400' : 'bg-gray-50 text-gray-500'}>
              <tr>
                <th className="px-3 py-2.5">
                  <span className="sr-only">Seleccionar</span>
                </th>
                <th className="px-3 py-2.5">Registro</th>
                <th className="px-3 py-2.5">{tipo === 'pedidos' ? 'Sucursal' : 'Dueño'}</th>
                <th className="px-3 py-2.5">{tipo === 'pedidos' ? 'Dueño responsable' : 'Sucursal'}</th>
                <th className="px-3 py-2.5">Fecha y hora</th>
                <th className="px-3 py-2.5 text-right">Monto</th>
                <th className="px-3 py-2.5">Estado / acción</th>
              </tr>
            </thead>
            <tbody>
              {multasVisibles.map((multa) => (
                <tr
                  key={multa.id}
                  className={`border-t ${borde} ${multa.cancelada
                    ? (darkMode ? 'bg-slate-950/70 text-slate-500' : 'bg-gray-100 text-gray-500')
                    : ''}`}
                >
                  <td className="px-3 py-3">
                    <input
                      type="checkbox"
                      checked={seleccionadas.includes(multa.id)}
                      disabled={guardando || multa.cancelada}
                      onChange={() => alternarSeleccion(multa.id)}
                      aria-label={`Seleccionar ${multa.referencia}`}
                    />
                  </td>
                  <td className={`px-3 py-3 font-semibold ${multa.cancelada ? '' : principal}`}>
                    <span>{multa.referencia}</span>
                    <span className={`mt-1 block max-w-56 truncate text-[10px] font-normal ${secundaria}`} title={multa.detalle}>
                      {multa.detalle}
                    </span>
                    {tipo === 'revisiones' && (
                      <div className="mt-2 flex max-w-72 flex-wrap gap-1">
                        {multa.areasAfectadas == null ? (
                          <span className="text-[10px] font-normal text-red-500">
                            Áreas no disponibles; aplica la migración de revisiones.
                          </span>
                        ) : multa.areasAfectadas.length > 0 ? multa.areasAfectadas.map((area) => (
                          <span key={area} className="rounded-full bg-amber-500/10 px-2 py-1 text-[9px] font-bold text-amber-600">
                            {area}
                          </span>
                        )) : (
                          <span className={`text-[10px] font-normal ${secundaria}`}>Sin áreas afectadas registradas</span>
                        )}
                      </div>
                    )}
                    {multa.cancelada && (
                      <span className="mt-1 block text-[10px] font-bold uppercase text-slate-500">
                        Motivo: {multa.motivo || 'Sin motivo registrado'}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    {(tipo === 'pedidos' ? multa.sucursal : multa.responsable) || '—'}
                  </td>
                  <td className="px-3 py-3">
                    {(tipo === 'pedidos' ? multa.responsable : multa.sucursal) || '—'}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">{formatearFecha(multa.fecha)}</td>
                  <td className="px-3 py-3 text-right font-bold whitespace-nowrap">{formatearMonto(multa.monto)}</td>
                  <td className="px-3 py-3">
                    {multa.cancelada ? (
                      <div className="flex flex-col items-start gap-1">
                        <span className="rounded-full bg-slate-500/10 px-2 py-1 text-[10px] font-bold text-slate-500">
                          CANCELADO · NO PAGABLE
                        </span>
                        {quitarDeuda && (
                          <button
                            type="button"
                            onClick={() => quitarMulta(multa)}
                            disabled={guardando}
                            className="text-[10px] font-bold text-red-500 hover:underline disabled:opacity-50"
                          >
                            Quitar deuda del saldo
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${
                        multa.estado === 'PENDIENTE'
                          ? 'bg-amber-500/10 text-amber-500'
                          : 'bg-blue-500/10 text-blue-500'
                      }`}>
                        {multa.estado || 'PENDIENTE'}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </>
      )}
      <ModalConfirmar
        config={confirmacion}
        onCerrar={() => { if (!guardando) setConfirmacion(null); }}
        cargando={guardando}
      />
    </section>
  );
}
