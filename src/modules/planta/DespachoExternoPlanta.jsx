import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle, Loader2, Truck, X } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { pedidosRepository } from '../../repositories/pedidosRepository';
import { DURACION_BANNER_MS, useAutoDismiss } from '../../hooks/useAutoDismiss';
import FirmaCanvas from '../../components/FirmaCanvas';
import FotosObservaciones from '../../components/FotosObservaciones';

const FORMULARIO_INICIAL = {
  nombre: '',
  documento: '',
  extension: '',
  placa: '',
};

const EXTENSIONES_CARNET = [
  { codigo: 'LP', departamento: 'La Paz' },
  { codigo: 'CB', departamento: 'Cochabamba' },
  { codigo: 'SC', departamento: 'Santa Cruz' },
  { codigo: 'OR', departamento: 'Oruro' },
  { codigo: 'PT', departamento: 'Potosí' },
  { codigo: 'TJ', departamento: 'Tarija' },
  { codigo: 'CH', departamento: 'Chuquisaca' },
  { codigo: 'BE', departamento: 'Beni' },
  { codigo: 'PD', departamento: 'Pando' },
];

export default function DespachoExternoPlanta() {
  const { darkMode } = useTheme();
  const [mostrarModal, setMostrarModal] = useState(false);
  const [pedidos, setPedidos] = useState([]);
  const [sucursalId, setSucursalId] = useState('');
  const [pedidosSeleccionados, setPedidosSeleccionados] = useState([]);
  const [tiempoHoras, setTiempoHoras] = useState('0');
  const [tiempoMinutos, setTiempoMinutos] = useState('15');
  const [conflictosHorario, setConflictosHorario] = useState([]);
  const [confirmacionChoque, setConfirmacionChoque] = useState(false);
  const [formulario, setFormulario] = useState(FORMULARIO_INICIAL);
  const [fotosCarga, setFotosCarga] = useState([]);
  const [firma, setFirma] = useState(null);
  const [mensaje, setMensaje] = useState(null);
  useAutoDismiss(mensaje, setMensaje);
  useEffect(() => {
    if (conflictosHorario.length === 0) return undefined;
    const temporizador = window.setTimeout(() => {
      setConflictosHorario([]);
      setConfirmacionChoque(false);
    }, DURACION_BANNER_MS);
    return () => window.clearTimeout(temporizador);
  }, [conflictosHorario]);
  const [cargando, setCargando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const card = darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200';
  const input = darkMode
    ? 'bg-slate-950/60 border-slate-800 text-white placeholder-slate-500 focus:border-amber-500 focus:ring-amber-500/20'
    : 'bg-gray-50 border-gray-300 text-gray-900 placeholder-gray-400 focus:border-amber-500 focus:ring-amber-500/20';
  const label = darkMode ? 'text-slate-300' : 'text-gray-600';
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';
  const strong = darkMode ? 'text-white' : 'text-gray-900';
  const surface = darkMode
    ? 'border-slate-800 bg-slate-950/40'
    : 'border-gray-200 bg-gray-50';

  const cargarPedidosListos = useCallback(async () => {
    setCargando(true);
    try {
      const datos = await pedidosRepository.listar({ estados: ['LISTO'] });
      setPedidos(datos.filter((pedido) => !pedido.despacho_externo));
      setMensaje(null);
    } catch (error) {
      setMensaje({
        tipo: 'error',
        texto: error.message || 'No se pudieron cargar los pedidos listos.',
      });
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargarPedidosListos();
  }, [cargarPedidosListos]);

  const sucursales = useMemo(() => {
    const disponibles = new Map();
    pedidos.forEach((pedido) => {
      if (pedido.sucursal_id && pedido.sucursales?.nombre) {
        disponibles.set(String(pedido.sucursal_id), {
          id: pedido.sucursal_id,
          nombre: pedido.sucursales.nombre,
        });
      }
    });
    return Array.from(disponibles.values()).sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [pedidos]);

  const pedidosDeSucursal = useMemo(
    () => pedidos.filter((pedido) => String(pedido.sucursal_id) === String(sucursalId)),
    [pedidos, sucursalId]
  );
  const unidadesSeleccionadas = pedidosDeSucursal
    .filter((pedido) => pedidosSeleccionados.includes(pedido.id))
    .reduce((total, pedido) => total + Number(pedido.unidades || 0), 0);
  const tiempoEstimadoMinutos = Number(tiempoHoras) * 60 + Number(tiempoMinutos);
  const duracionEstimacion = Number.isInteger(tiempoEstimadoMinutos)
    && tiempoEstimadoMinutos >= 1
    && tiempoEstimadoMinutos <= 1440
    ? [
      Math.floor(tiempoEstimadoMinutos / 60) > 0
        ? `${Math.floor(tiempoEstimadoMinutos / 60)} h`
        : '',
      tiempoEstimadoMinutos % 60 > 0 ? `${tiempoEstimadoMinutos % 60} min` : '',
    ].filter(Boolean).join(' ')
    : null;

  const abrirModal = () => {
    setSucursalId('');
    setPedidosSeleccionados([]);
    setTiempoHoras('0');
    setTiempoMinutos('15');
    setConflictosHorario([]);
    setConfirmacionChoque(false);
    setFormulario(FORMULARIO_INICIAL);
    setFotosCarga([]);
    setFirma(null);
    setMensaje(null);
    setMostrarModal(true);
    cargarPedidosListos();
  };

  const alternarPedido = (pedidoId) => {
    setPedidosSeleccionados((actuales) => (
      actuales.includes(pedidoId)
        ? actuales.filter((id) => id !== pedidoId)
        : [...actuales, pedidoId]
    ));
  };

  const registrarRetiro = async (evento) => {
    evento.preventDefault();
    if (!sucursalId || pedidosSeleccionados.length === 0) {
      setMensaje({ tipo: 'error', texto: 'Selecciona la sucursal y al menos un pedido.' });
      return;
    }
    if (!/^\d{1,9}$/.test(formulario.documento)) {
      setMensaje({ tipo: 'error', texto: 'El carnet debe tener entre 1 y 9 dígitos.' });
      return;
    }
    if (!EXTENSIONES_CARNET.some(({ codigo }) => codigo === formulario.extension)) {
      setMensaje({ tipo: 'error', texto: 'Selecciona la extensión departamental del carnet.' });
      return;
    }
    if (!/^(?:\d{3}|\d{4})[A-Z]{3}$/.test(formulario.placa)) {
      setMensaje({ tipo: 'error', texto: 'La placa debe tener 3 o 4 números seguidos de 3 letras.' });
      return;
    }
    if (fotosCarga.length === 0 || !firma) {
      setMensaje({ tipo: 'error', texto: 'Adjunta al menos una foto de la carga y la firma del transportista.' });
      return;
    }
    if (!Number.isInteger(tiempoEstimadoMinutos) || tiempoEstimadoMinutos < 1 || tiempoEstimadoMinutos > 1440) {
      setMensaje({ tipo: 'error', texto: 'El tiempo estimado debe estar entre 1 minuto y 24 horas.' });
      return;
    }

    setGuardando(true);
    setMensaje(null);
    try {
      const llegadaObjetivo = new Date(Date.now() + tiempoEstimadoMinutos * 60 * 1000).toISOString();
      const conflictos = await pedidosRepository.listarConflictosLlegadaDespacho(
        sucursalId,
        llegadaObjetivo
      );
      setConflictosHorario(conflictos);
      if (conflictos.length > 0 && !confirmacionChoque) {
        setConfirmacionChoque(true);
        return;
      }

      await pedidosRepository.despacharExterno(pedidosSeleccionados, {
        sucursalId,
        nombre: formulario.nombre,
        documento: `${formulario.documento}-${formulario.extension}`,
        placa: formulario.placa,
        tiempoEstimadoMinutos,
        fotosCarga,
        firma,
      });
      const idsRegistrados = new Set(pedidosSeleccionados);
      setPedidos((actuales) => actuales.filter((pedido) => !idsRegistrados.has(pedido.id)));
      setMostrarModal(false);
      setMensaje({
        tipo: 'exito',
        texto: `Retiro externo registrado para ${pedidosSeleccionados.length} ${pedidosSeleccionados.length === 1 ? 'pedido' : 'pedidos'}. El despacho interno ya no los mostrará.`,
      });
      setPedidosSeleccionados([]);
      setConflictosHorario([]);
      setConfirmacionChoque(false);
    } catch (error) {
      setMensaje({
        tipo: 'error',
        texto: error.message || 'No se pudo registrar el retiro externo.',
      });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <section className={`mb-5 rounded-2xl border p-4 ${
      darkMode
        ? 'border-orange-500/30 bg-slate-900 text-slate-100'
        : 'border-orange-200 bg-white text-gray-900'
    }`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={`flex items-center gap-2 text-base font-black ${darkMode ? 'text-orange-200' : 'text-orange-700'}`}>
            <Truck size={18} /> Despacho por proveedor externo
          </h2>
          <p className={`mt-1 text-xs ${muted}`}>
            Registra los pedidos que el dueño entrega a un transportista externo.
          </p>
        </div>
        <button
          type="button"
          onClick={abrirModal}
          className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-orange-600"
        >
          <Truck size={16} /> Registrar retiro externo
        </button>
      </div>

      {mensaje && (
        <div
          role={mensaje.tipo === 'error' ? 'alert' : 'status'}
          className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-sm ${
            mensaje.tipo === 'error'
              ? darkMode
                ? 'border-red-500/30 bg-red-500/10 text-red-200'
                : 'border-red-200 bg-red-50 text-red-700'
              : darkMode
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
          }`}
        >
          {mensaje.tipo === 'error' ? <AlertCircle size={16} /> : <CheckCircle size={16} />}
          <span>{mensaje.texto}</span>
        </div>
      )}

      {mostrarModal && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center overflow-y-auto bg-black/65 p-3 backdrop-blur-sm">
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="despacho-externo-titulo"
            onSubmit={registrarRetiro}
            className={`max-h-[94vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl border p-4 shadow-2xl sm:p-6 ${card} ${strong}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="despacho-externo-titulo" className={`text-lg font-black ${darkMode ? 'text-orange-200' : 'text-orange-700'}`}>
                  Registrar transporte externo
                </h3>
                <p className={`mt-1 text-xs ${muted}`}>
                  Elige la sucursal y los pedidos listos que se entregan a esta persona.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !guardando && setMostrarModal(false)}
                disabled={guardando}
                aria-label="Cerrar"
                className={`rounded-lg p-2 transition ${muted} hover:bg-slate-500/10`}
              >
                <X size={18} />
              </button>
            </div>

            {mensaje?.tipo === 'error' && (
              <p
                role="alert"
                className={`rounded-lg border p-3 text-sm ${
                  darkMode
                    ? 'border-red-500/30 bg-red-500/10 text-red-200'
                    : 'border-red-200 bg-red-50 text-red-700'
                }`}
              >
                {mensaje.texto}
              </p>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="sm:col-span-2">
                <span className={`mb-1 block text-xs font-bold uppercase ${label}`}>Nombre completo *</span>
                <input
                  required
                  maxLength={150}
                  value={formulario.nombre}
                  onChange={(evento) => setFormulario({ ...formulario, nombre: evento.target.value })}
                  className={`w-full rounded-xl border px-3 py-2.5 text-sm outline-none focus:ring-2 ${input}`}
                />
              </label>
              <label>
                <span className={`mb-1 block text-xs font-bold uppercase ${label}`}>Carnet *</span>
                <input
                  required
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{1,9}"
                  title="Ingresa solo números, hasta 9 dígitos."
                  maxLength={9}
                  value={formulario.documento}
                  onChange={(evento) => setFormulario({
                    ...formulario,
                    documento: evento.target.value.replace(/\D/g, '').slice(0, 9),
                  })}
                  className={`w-full rounded-xl border px-3 py-2.5 text-sm outline-none focus:ring-2 ${input}`}
                />
              </label>
              <label>
                <span className={`mb-1 block text-xs font-bold uppercase ${label}`}>Extensión del carnet *</span>
                <select
                  required
                  value={formulario.extension}
                  onChange={(evento) => setFormulario({ ...formulario, extension: evento.target.value })}
                  className={`w-full rounded-xl border px-3 py-2.5 text-sm outline-none focus:ring-2 ${input}`}
                >
                  <option value="">Selecciona el departamento</option>
                  {EXTENSIONES_CARNET.map(({ codigo, departamento }) => (
                    <option key={codigo} value={codigo}>{departamento} ({codigo})</option>
                  ))}
                </select>
              </label>
              <label>
                <span className={`mb-1 block text-xs font-bold uppercase ${label}`}>Placa del vehículo *</span>
                <input
                  required
                  type="text"
                  pattern="[0-9]{3,4}[A-Z]{3}"
                  title="Ingresa 3 o 4 números seguidos de 3 letras."
                  maxLength={7}
                  value={formulario.placa}
                  onChange={(evento) => setFormulario({
                    ...formulario,
                    placa: evento.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7),
                  })}
                  className={`w-full rounded-xl border px-3 py-2.5 text-sm uppercase outline-none focus:ring-2 ${input}`}
                />
              </label>
              <label>
                <span className={`mb-1 block text-xs font-bold uppercase ${label}`}>Sucursal de destino *</span>
                <select
                  required
                  value={sucursalId}
                  onChange={(evento) => {
                    setSucursalId(evento.target.value);
                    setPedidosSeleccionados([]);
                    setConflictosHorario([]);
                    setConfirmacionChoque(false);
                  }}
                  className={`w-full rounded-xl border px-3 py-2.5 text-sm outline-none focus:ring-2 ${input}`}
                >
                  <option value="">Selecciona una sucursal</option>
                  {sucursales.map((sucursal) => (
                    <option key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</option>
                  ))}
                </select>
              </label>
              <div className="sm:col-span-2">
                <span className={`mb-1 block text-xs font-bold uppercase ${label}`}>Tiempo estimado hasta la sucursal *</span>
                <div className="flex max-w-md gap-2">
                  <label className="min-w-0 flex-1">
                    <span className={`mb-1 block text-[10px] font-semibold ${muted}`}>Horas</span>
                    <input
                      required
                      type="number"
                      min="0"
                      max="24"
                      step="1"
                      value={tiempoHoras}
                      onChange={(evento) => {
                        setTiempoHoras(evento.target.value);
                        setConflictosHorario([]);
                        setConfirmacionChoque(false);
                      }}
                      className={`w-full rounded-xl border px-3 py-2.5 text-sm outline-none focus:ring-2 ${input}`}
                    />
                  </label>
                  <label className="min-w-0 flex-1">
                    <span className={`mb-1 block text-[10px] font-semibold ${muted}`}>Minutos</span>
                    <input
                      required
                      type="number"
                      min="0"
                      max="59"
                      step="1"
                      value={tiempoMinutos}
                      onChange={(evento) => {
                        setTiempoMinutos(evento.target.value);
                        setConflictosHorario([]);
                        setConfirmacionChoque(false);
                      }}
                      className={`w-full rounded-xl border px-3 py-2.5 text-sm outline-none focus:ring-2 ${input}`}
                    />
                  </label>
                </div>
                <span className={`mt-1 block text-[11px] ${muted}`}>
                  {duracionEstimacion
                    ? `Llegada aproximada en ${duracionEstimacion}.`
                    : 'Máximo 24 horas.'}
                </span>
              </div>
            </div>

            {conflictosHorario.length > 0 && (
              <div
                role="status"
                className={`rounded-xl border p-3 text-sm ${
                  darkMode
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-100'
                    : 'border-amber-300 bg-amber-50 text-amber-900'
                }`}
              >
                <p className="font-bold">
                  Hay pedidos en camino a esta sucursal con llegada estimada dentro de ±15 minutos:
                </p>
                <ul className="mt-1 list-inside list-disc text-xs">
                  {conflictosHorario.map((pedido) => (
                    <li key={pedido.id}>
                      Pedido #{pedido.id} · {new Date(pedido.llegada_estimada_en).toLocaleTimeString('es-BO', {
                        hour: '2-digit',
                        minute: '2-digit',
                        timeZone: 'America/La_Paz',
                      })}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs">
                  Puedes cambiar el tiempo o continuar y registrar el retiro igualmente.
                </p>
              </div>
            )}

            <section className={`rounded-xl border p-3 ${surface}`}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h4 className={`text-sm font-bold ${strong}`}>Pedidos listos para esta sucursal</h4>
                {sucursalId && (
                  <span className={`text-xs ${muted}`}>
                    {pedidosSeleccionados.length} seleccionados · {unidadesSeleccionadas} unidades
                  </span>
                )}
              </div>
              {!sucursalId ? (
                <p className={`text-xs ${muted}`}>Primero selecciona una sucursal.</p>
              ) : cargando ? (
                <p className={`flex items-center gap-2 text-xs ${muted}`}><Loader2 size={14} className="animate-spin" /> Cargando pedidos...</p>
              ) : pedidosDeSucursal.length === 0 ? (
                <p className={`text-xs ${muted}`}>Esta sucursal no tiene pedidos listos para retirar.</p>
              ) : (
                <div className="max-h-48 space-y-2 overflow-y-auto">
                  {pedidosDeSucursal.map((pedido) => (
                    <label key={pedido.id} className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 ${card} ${strong}`}>
                      <input
                        type="checkbox"
                        checked={pedidosSeleccionados.includes(pedido.id)}
                        onChange={() => alternarPedido(pedido.id)}
                        className="h-4 w-4 accent-orange-500"
                      />
                      <span className="flex-1 text-sm font-semibold">Pedido #{pedido.id}</span>
                      <span className={`text-xs ${muted}`}>{pedido.unidades} unidades</span>
                    </label>
                  ))}
                </div>
              )}
            </section>

            <div className="grid gap-4 sm:grid-cols-2">
              <FotosObservaciones
                etiqueta="Fotos de la carga *"
                fotos={fotosCarga}
                onCambio={setFotosCarga}
                onError={(texto) => setMensaje({ tipo: 'error', texto })}
                maximo={5}
                theme={{
                  borde: darkMode ? 'border-slate-700' : 'border-gray-300',
                  texto: label,
                  tenue: muted,
                  hoja: darkMode ? 'bg-slate-950 border-slate-800' : 'bg-gray-50 border-gray-200',
                  opciones: darkMode ? 'hover:bg-slate-800' : 'hover:bg-gray-100',
                }}
              />
              <FirmaCanvas
                titulo="Firma del transportista"
                onCambio={(dataUrl) => setFirma(dataUrl)}
                theme={{
                  card: 'bg-white',
                  borde: darkMode ? 'border-slate-600' : 'border-gray-400',
                  texto: label,
                  tenue: muted,
                  btn: darkMode
                    ? 'border border-slate-600 text-slate-300'
                    : 'border border-gray-300 text-gray-600',
                }}
              />
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setMostrarModal(false)}
                disabled={guardando}
                className={`rounded-xl border px-4 py-2.5 text-sm font-semibold transition hover:bg-slate-500/10 disabled:opacity-50 ${
                  darkMode ? 'border-slate-700 text-slate-300' : 'border-gray-300 text-gray-700'
                }`}
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardando || pedidosSeleccionados.length === 0}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-orange-600 disabled:opacity-50"
              >
                {guardando ? <Loader2 size={16} className="animate-spin" /> : <Truck size={16} />}
                {conflictosHorario.length > 0
                  ? 'Confirmar retiro igualmente'
                  : 'Confirmar retiro externo'}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}
    </section>
  );
}
