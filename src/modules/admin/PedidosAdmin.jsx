import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, Check, Clock, Loader2, LogOut, RefreshCw, Search, X,
  ShieldCheck, ShoppingCart, Sun, Moon, CalendarDays,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { authRepository } from '../../repositories/AuthRepository';
import { pedidosRepository } from '../../repositories/pedidosRepository';
import { sucursalesRepository } from '../../repositories/sucursalesRepository';
import { useAutoDismiss } from '../../hooks/useAutoDismiss';
import { supabase } from '../../config/supabaseClient';
import { obtenerEstimacionPedido } from '../../utils/estimacionPedido';
import ModalConfirmar from '../../components/ModalConfirmar';

const ESTADOS = [
  'TODOS',
  'PENDIENTE',
  'APROBADO',
  'EN_PREPARACION',
  'LISTO',
  'RECOGIDO',
  'ENTREGADO',
  'CANCELADO',
  'RECHAZADO',
];

const ETIQUETAS = {
  PENDIENTE: 'Pendiente de aprobación',
  APROBADO: 'Aprobado',
  EN_PREPARACION: 'En preparación',
  LISTO: 'Listo',
  RECOGIDO: 'En camino',
  ENTREGADO: 'Entregado',
  CANCELADO: 'Cancelado',
  RECHAZADO: 'Rechazado',
};

const FECHA = (valor) => (
  valor ? new Date(`${valor}T12:00:00`).toLocaleDateString('es-BO') : '—'
);

const aISO = (fecha) => {
  const anio = fecha.getFullYear();
  const mes = String(fecha.getMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
};

const inicioSemanaActual = () => {
  const hoy = new Date();
  hoy.setHours(12, 0, 0, 0);
  hoy.setDate(hoy.getDate() - ((hoy.getDay() + 6) % 7));
  return hoy;
};

const sumarDias = (fecha, dias) => {
  const resultado = new Date(fecha);
  resultado.setDate(resultado.getDate() + dias);
  return resultado;
};

export default function PedidosAdmin() {
  const { perfil } = useAuth();
  const { darkMode, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Cuando el administrador abre un aviso de la bandeja, llega con
  // ?pedido=N: se muestra ese pedido aunque no este pendiente.
  const pedidoObjetivo = searchParams.get('pedido');
  const [pedidos, setPedidos] = useState([]);
  const [ahoraEstimacion, setAhoraEstimacion] = useState(() => Date.now());
  const [estado, setEstado] = useState('PENDIENTE');
  const [busqueda, setBusqueda] = useState('');
  const [vista, setVista] = useState('lista');
  const [semanaInicio, setSemanaInicio] = useState(() => aISO(inicioSemanaActual()));
  const [mesSeleccionado, setMesSeleccionado] = useState(() => {
    const fecha = inicioSemanaActual();
    fecha.setDate(1);
    return aISO(fecha);
  });
  const [sucursalesGrid, setSucursalesGrid] = useState([]);
  const [celdaSeleccionada, setCeldaSeleccionada] = useState(null);
  const [pedidoDetalle, setPedidoDetalle] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [aprobando, setAprobando] = useState(null);
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');
  const [accionPedido, setAccionPedido] = useState(null);
  const [motivoAccion, setMotivoAccion] = useState('');
  const [procesandoAccion, setProcesandoAccion] = useState(false);
  const [errorAccion, setErrorAccion] = useState('');
  useAutoDismiss(error, setError, '');
  useAutoDismiss(mensaje, setMensaje, '');
  useAutoDismiss(errorAccion, setErrorAccion, '');

  const cargar = useCallback(async ({ silencioso = false } = {}) => {
    try {
      if (!silencioso) setCargando(true);
      setError('');
      setPedidos(await pedidosRepository.listarParaAdministrador({ estado }));
    } catch (err) {
      setError(err.message || 'No se pudieron cargar los pedidos de la base de datos.');
    } finally {
      if (!silencioso) setCargando(false);
    }
  }, [estado]);

  useEffect(() => {
    cargar();
    const canal = supabase
      .channel('admin-pedidos-bandeja')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos' },
        () => cargar({ silencioso: true }))
      .subscribe();
    return () => { supabase.removeChannel(canal); };
  }, [cargar]);

  useEffect(() => {
    sucursalesRepository.listar()
      .then((datos) => setSucursalesGrid((datos || []).filter((sucursal) => sucursal.activo !== false)))
      .catch((err) => setError(err.message || 'No se pudieron cargar las sucursales.'));
  }, []);

  useEffect(() => {
    const intervalo = window.setInterval(() => setAhoraEstimacion(Date.now()), 30000);
    return () => window.clearInterval(intervalo);
  }, []);

  // Aviso abierto desde la bandeja: se busca ese pedido y se muestran
  // todos los estados para que el administrador lo vea de una vez.
  useEffect(() => {
    if (!pedidoObjetivo) return;
    setEstado('TODOS');
    setBusqueda(pedidoObjetivo);
  }, [pedidoObjetivo]);

  const aprobar = async (pedido) => {
    if (perfil?.roles?.nombre !== 'administrador') {
      setError('Solo el rol administrador puede aprobar pedidos.');
      return;
    }
    try {
      setAprobando(pedido.id);
      setError('');
      setMensaje('');
      await pedidosRepository.aprobar(pedido.id);
      setMensaje(`Pedido #${pedido.id} de ${pedido.sucursales?.nombre || 'la sucursal'} aprobado.`);
      await cargar({ silencioso: true });
    } catch (err) {
      setError(err.message || `No se pudo aprobar el pedido #${pedido.id}.`);
    } finally {
      setAprobando(null);
    }
  };

  const solicitarAccion = (tipo, pedido) => {
    setAccionPedido({ tipo, pedido });
    setMotivoAccion('');
    setErrorAccion('');
    setError('');
    setMensaje('');
  };

  const cerrarAccion = () => {
    if (procesandoAccion) return;
    setAccionPedido(null);
    setMotivoAccion('');
    setErrorAccion('');
  };

  const confirmarAccion = async () => {
    if (!accionPedido) return;
    if (perfil?.roles?.nombre !== 'administrador') {
      setErrorAccion('Solo el rol administrador puede realizar esta acción.');
      return;
    }

    const { tipo, pedido } = accionPedido;
    try {
      setProcesandoAccion(true);
      setErrorAccion('');
      if (tipo === 'rechazar') {
        await pedidosRepository.rechazar(pedido.id, motivoAccion);
        setMensaje(`Pedido #${pedido.id} rechazado.`);
      } else {
        await pedidosRepository.retirarAprobacion(pedido.id, motivoAccion);
        setMensaje(`Se retiró la aprobación del pedido #${pedido.id}. Ahora está pendiente y planta no debe prepararlo.`);
      }
      setAccionPedido(null);
      setMotivoAccion('');
      await cargar({ silencioso: true });
    } catch (err) {
      setErrorAccion(err.message || `No se pudo actualizar el pedido #${pedido.id}.`);
    } finally {
      setProcesandoAccion(false);
    }
  };

  const termino = busqueda.trim().toLocaleLowerCase('es-BO');
  const visibles = pedidos.filter((pedido) => (
    !termino
    || String(pedido.id).includes(termino)
    || (pedido.sucursales?.nombre || '').toLocaleLowerCase('es-BO').includes(termino)
    || (pedido.sucursales?.sector || '').toLocaleLowerCase('es-BO').includes(termino)
  ));
  const fechaInicioGrid = new Date(`${semanaInicio}T12:00:00`);
  const diasGrid = Array.from({ length: 7 }, (_, index) => sumarDias(fechaInicioGrid, index));
  const fechaMes = new Date(`${mesSeleccionado.slice(0, 7)}-01T12:00:00`);
  const primerDiaMes = new Date(fechaMes.getFullYear(), fechaMes.getMonth(), 1);
  const diasEnMes = new Date(fechaMes.getFullYear(), fechaMes.getMonth() + 1, 0).getDate();
  const desplazamientoLunes = (primerDiaMes.getDay() + 6) % 7;
  const cantidadCeldasMes = Math.ceil((desplazamientoLunes + diasEnMes) / 7) * 7;
  const diasCalendario = Array.from({ length: cantidadCeldasMes }, (_, index) => {
    const dia = new Date(primerDiaMes);
    dia.setDate(1 - desplazamientoLunes + index);
    return dia;
  });
  const pedidosFecha = (fecha) => pedidos.filter((pedido) => String(pedido.fecha || '').slice(0, 10) === fecha);
  const moverMes = (cantidad) => setMesSeleccionado((actual) => {
    const fecha = new Date(`${actual.slice(0, 7)}-01T12:00:00`);
    fecha.setMonth(fecha.getMonth() + cantidad);
    return aISO(fecha);
  });
  const pedidosCelda = (sucursalId, fecha) => pedidos.filter((pedido) => (
    String(pedido.sucursal_id || pedido.sucursales?.id) === String(sucursalId)
    && String(pedido.fecha || '').slice(0, 10) === fecha
  ));
  const cambiarVista = (nuevaVista) => {
    setVista(nuevaVista);
    setCeldaSeleccionada(null);
    if (nuevaVista === 'lista') {
      setEstado('PENDIENTE');
      return;
    }
    setEstado('TODOS');
  };
  const abrirResumenDia = (fecha) => {
    setCeldaSeleccionada({ sucursalId: null, sucursalNombre: 'Todas las sucursales', fecha });
    setVista('resumen-dia');
  };
  const moverSemana = (dias) => setSemanaInicio((actual) => aISO(sumarDias(new Date(`${actual}T12:00:00`), dias)));
  const card = darkMode ? 'border-slate-800 bg-slate-900' : 'border-gray-200 bg-white';
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';
  const strong = darkMode ? 'text-white' : 'text-gray-900';
  const input = darkMode
    ? 'border-slate-700 bg-slate-950 text-slate-100'
    : 'border-gray-300 bg-white text-gray-900';

  return (
    <main className={`min-h-screen p-4 md:p-8 ${darkMode ? 'bg-slate-950 text-slate-100' : 'bg-gray-100 text-gray-900'}`}>
      <header className={`mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5 ${card}`}>
        <div className="flex items-center gap-3">
          <span className="rounded-xl bg-amber-500/10 p-2.5 text-amber-500"><ShoppingCart size={21} /></span>
          <div>
            <p className="flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-amber-500">
              <ShieldCheck size={14} /> Bandeja administrativa
            </p>
            <h1 className={`text-xl font-black ${strong}`}>Pedidos de sucursales</h1>
            <p className={`text-xs ${muted}`}>Solo el administrador aprueba pedidos pendientes.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => navigate('/admin')} className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${input}`}>
            <ArrowLeft size={15} /> Panel
          </button>
          <button
            type="button"
            onClick={() => cambiarVista('mensual')}
            title="Abrir calendario"
            aria-label="Abrir calendario"
            className={`rounded-lg border p-2 ${vista === 'mensual' ? 'border-cyan-500 text-cyan-600' : input}`}
          >
            <CalendarDays size={17} />
          </button>
          <button type="button" onClick={toggleTheme} className={`rounded-lg border p-2 ${input}`} aria-label="Cambiar tema">
            {darkMode ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <button type="button" onClick={() => authRepository.logout()} className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 px-3 py-2 text-sm font-semibold text-red-500">
            <LogOut size={15} /> Salir
          </button>
        </div>
      </header>

      <section className={
        vista === 'resumen-dia'
          ? 'w-full'
          : `rounded-2xl border p-3 md:p-4 ${card}`
      }>
        {vista !== 'resumen-dia' && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => cambiarVista('lista')} className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${vista === 'lista' ? 'border-amber-500 bg-amber-500 text-white' : input}`}>
              Lista de pedidos
            </button>
            <button type="button" onClick={() => cambiarVista('semanal')} className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold ${vista === 'semanal' ? 'border-cyan-500 bg-cyan-600 text-white' : input}`}>
              Semana
            </button>
          </div>
          {vista === 'lista' && (
            <>
              <label className={`flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border px-3 py-1.5 ${input}`}>
                <Search size={16} className={muted} />
                <input value={busqueda} onChange={(event) => setBusqueda(event.target.value)} placeholder="Buscar por número, sucursal o sector" className="w-full bg-transparent text-sm outline-none" />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <span className={muted}>Estado</span>
                <select value={estado} onChange={(event) => setEstado(event.target.value)} className={`rounded-lg border px-3 py-1.5 ${input}`}>
                  {ESTADOS.map((opcion) => (
                    <option key={opcion} value={opcion}>{opcion === 'TODOS' ? 'Todos' : ETIQUETAS[opcion]}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          <button type="button" onClick={() => cargar()} disabled={cargando} className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">
            <RefreshCw size={14} className={cargando ? 'animate-spin' : ''} /> Actualizar
          </button>
        </div>
        )}

        {error && <p role="alert" className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">{error}</p>}
        {mensaje && <p role="status" className="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-500">{mensaje}</p>}

        {vista === 'mensual' ? (
          <div className="fixed inset-0 z-[70] flex items-start justify-center bg-slate-950/20 p-3 pt-28 backdrop-blur-[1px]" onMouseDown={(event) => { if (event.target === event.currentTarget) cambiarVista('lista'); }}>
            <div className={`max-h-[82vh] w-full max-w-[1180px] overflow-y-auto rounded-2xl border p-3 shadow-xl ${card}`} onMouseDown={(event) => event.stopPropagation()}>
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className={`text-sm font-black ${strong}`}>Calendario de pedidos</p>
                <button type="button" onClick={() => cambiarVista('lista')} className={`rounded-lg border px-2 py-1 text-xs ${input}`}>Cerrar</button>
              </div>
              <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" onClick={() => moverMes(-1)} className={`rounded-lg border px-2.5 py-1.5 text-xs ${input}`}>← Mes anterior</button>
              <div className="flex items-center gap-2">
                <p className={`text-sm font-black ${strong}`}>
                  {fechaMes.toLocaleDateString('es-BO', { month: 'long', year: 'numeric' })}
                </p>
                <input type="month" value={mesSeleccionado.slice(0, 7)} onChange={(event) => setMesSeleccionado(`${event.target.value}-01`)} className={`rounded-lg border px-2 py-1 text-xs ${input}`} />
              </div>
              <button type="button" onClick={() => moverMes(1)} className={`rounded-lg border px-2.5 py-1.5 text-xs ${input}`}>Mes siguiente →</button>
            </div>
            <div className="overflow-hidden rounded-xl border border-inherit">
              <div className="min-w-0 space-y-2 p-2">
            <div className="hidden grid-cols-7 overflow-hidden rounded-xl border border-inherit md:grid">
              {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((dia) => (
                <div key={dia} className={`border-b border-r border-inherit px-1 py-1.5 text-center text-[10px] font-bold last:border-r-0 ${muted}`}>{dia}</div>
              ))}
              {diasCalendario.map((dia) => {
                const fecha = aISO(dia);
                const enMes = dia.getMonth() === fechaMes.getMonth();
                const pedidosDia = pedidosFecha(fecha);
                const unidades = pedidosDia.reduce((suma, pedido) => suma + Number(pedido.unidades || 0), 0);
                const sucursalesDia = [...new Map(pedidosDia.map((pedido) => [
                  String(pedido.sucursal_id || pedido.sucursales?.id),
                  pedido.sucursales?.nombre || 'Sucursal',
                ])).values()].filter(Boolean);
                return (
                  <button
                    type="button"
                    key={fecha}
                    onClick={() => pedidosDia.length && abrirResumenDia(fecha)}
                    disabled={!pedidosDia.length}
                    className={`min-h-24 border-b border-r border-inherit p-1.5 text-left align-top disabled:cursor-default ${
                      enMes ? (darkMode ? 'bg-slate-900' : 'bg-white') : (darkMode ? 'bg-slate-950/60 text-slate-600' : 'bg-gray-50 text-gray-300')
                    } ${pedidosDia.length ? 'hover:bg-cyan-500/10' : ''}`}
                  >
                    <span className={`text-[11px] font-bold ${enMes ? strong : muted}`}>{dia.getDate()}</span>
                    {pedidosDia.length > 0 && (
                      <span className="mt-1 block">
                        <span className="block text-[10px] font-black text-cyan-600">
                          {sucursalesDia.length} sucursal{sucursalesDia.length === 1 ? '' : 'es'}
                        </span>
                        <span className={`mt-0.5 block text-[9px] ${muted}`}>
                          {pedidosDia.length} pedido(s) · {unidades} unid.
                        </span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="space-y-2 md:hidden">
              {Array.from({ length: diasEnMes }, (_, index) => {
                const dia = new Date(fechaMes.getFullYear(), fechaMes.getMonth(), index + 1);
                const fecha = aISO(dia);
                const pedidosDia = pedidosFecha(fecha);
                const unidades = pedidosDia.reduce((suma, pedido) => suma + Number(pedido.unidades || 0), 0);
                const sucursalesDia = [...new Map(pedidosDia.map((pedido) => [
                  String(pedido.sucursal_id || pedido.sucursales?.id),
                  pedido.sucursales?.nombre || 'Sucursal',
                ])).values()].filter(Boolean);
                return (
                  <button
                    type="button"
                    key={fecha}
                    onClick={() => pedidosDia.length && abrirResumenDia(fecha)}
                    disabled={!pedidosDia.length}
                    className={`w-full rounded-lg border p-2.5 text-left ${
                      pedidosDia.length
                        ? 'border-cyan-500/40 bg-cyan-500/10'
                        : darkMode ? 'border-slate-800 bg-slate-950/40 opacity-60' : 'border-gray-200 bg-gray-50 opacity-60'
                    }`}
                  >
                    <span className={`block text-xs font-black ${strong}`}>
                      {dia.toLocaleDateString('es-BO', { weekday: 'short', day: 'numeric' })}
                    </span>
                    <span className={`mt-0.5 block text-[11px] ${pedidosDia.length ? 'font-bold text-cyan-600' : muted}`}>
                      {pedidosDia.length
                        ? `${sucursalesDia.length} sucursal${sucursalesDia.length === 1 ? '' : 'es'} · ${pedidosDia.length} pedido(s) · ${unidades} unidades`
                        : 'Sin pedidos'}
                    </span>
                  </button>
                );
              })}
            </div>
              </div>
            {celdaSeleccionada ? (
              <aside className="hidden">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div>
                    <p className={`text-[10px] font-bold uppercase tracking-wide ${muted}`}>Resumen del día</p>
                    <p className={`text-sm font-bold ${strong}`}>{FECHA(celdaSeleccionada.fecha)}</p>
                  </div>
                  <button type="button" onClick={() => setCeldaSeleccionada(null)} className={`rounded-lg border px-2 py-1 text-xs ${input}`}>Cerrar</button>
                </div>
                <p className={`mb-2 text-xs ${muted}`}>
                  {pedidosFecha(celdaSeleccionada.fecha).length} pedido(s) · {pedidosFecha(celdaSeleccionada.fecha).reduce((suma, pedido) => suma + Number(pedido.unidades || 0), 0)} unidades
                </p>
                <div className="space-y-2">
                  {Array.from(
                    pedidosFecha(celdaSeleccionada.fecha).reduce((grupos, pedido) => {
                      const sucursalId = String(pedido.sucursal_id || pedido.sucursales?.id || 'sin-id');
                      const actual = grupos.get(sucursalId) || {
                        nombre: pedido.sucursales?.nombre || 'Sucursal',
                        pedidos: [],
                      };
                      actual.pedidos.push(pedido);
                      grupos.set(sucursalId, actual);
                      return grupos;
                    }, new Map())
                  ).map(([sucursalId, grupo]) => {
                    const unidadesSucursal = grupo.pedidos.reduce((suma, pedido) => suma + Number(pedido.unidades || 0), 0);
                    return (
                      <article key={sucursalId} className={`rounded-xl border p-3 ${darkMode ? 'border-slate-800 bg-slate-950' : 'border-gray-200 bg-gray-50'}`}>
                        <p className={`text-sm font-black ${strong}`}>{grupo.nombre}</p>
                        <p className={`mt-0.5 text-[11px] ${muted}`}>
                          {grupo.pedidos.length} pedido(s) · {unidadesSucursal} unidades
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {grupo.pedidos.map((pedido) => (
                            <button
                              type="button"
                              key={pedido.id}
                              onClick={() => { setVista('lista'); setBusqueda(String(pedido.id)); setEstado('TODOS'); }}
                              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] font-bold"
                            >
                              #{pedido.id} · {pedido.unidades} unid.
                            </button>
                          ))}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </aside>
            ) : (
              <aside className="hidden">
                <p className={`text-[10px] font-bold uppercase tracking-wide ${muted}`}>Resumen del día</p>
                <p className={`mt-1 text-xs ${muted}`}>Selecciona una fecha con pedidos.</p>
              </aside>
            )}
            </div>
              </div>
            </div>
          </div>
        ) : vista === 'resumen-dia' ? (
          <div className="overflow-y-auto">
            <div className={`mx-auto max-w-5xl rounded-2xl border p-4 md:p-5 ${card}`}>
              <div className="mb-5 flex items-center justify-between gap-3">
                <div>
                  <p className={`text-[11px] font-bold uppercase tracking-wide ${muted}`}>Resumen del día</p>
                  <h2 className={`mt-0.5 text-2xl font-black ${strong}`}>
                    {celdaSeleccionada ? FECHA(celdaSeleccionada.fecha) : ''}
                  </h2>
                </div>
                <button type="button" onClick={() => { setVista('mensual'); setCeldaSeleccionada(null); }} className={`shrink-0 rounded-lg border px-3 py-2 text-xs ${input}`}>
                  Volver al calendario
                </button>
              </div>
              {celdaSeleccionada && (
                <>
                  <div className="mb-5 grid grid-cols-3 gap-2">
                    <div className={`rounded-xl border p-3 ${card}`}><p className={`text-[11px] ${muted}`}>Pedidos</p><p className={`text-xl font-black ${strong}`}>{pedidosFecha(celdaSeleccionada.fecha).length}</p></div>
                    <div className={`rounded-xl border p-3 ${card}`}><p className={`text-[11px] ${muted}`}>Unidades</p><p className={`text-xl font-black ${strong}`}>{pedidosFecha(celdaSeleccionada.fecha).reduce((suma, pedido) => suma + Number(pedido.unidades || 0), 0)}</p></div>
                    <div className={`rounded-xl border p-3 ${card}`}><p className={`text-[11px] ${muted}`}>Sucursales</p><p className={`text-xl font-black ${strong}`}>{new Set(pedidosFecha(celdaSeleccionada.fecha).map((pedido) => String(pedido.sucursal_id || pedido.sucursales?.id))).size}</p></div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {Array.from(
                      pedidosFecha(celdaSeleccionada.fecha).reduce((grupos, pedido) => {
                        const sucursalId = String(pedido.sucursal_id || pedido.sucursales?.id || 'sin-id');
                        const actual = grupos.get(sucursalId) || { nombre: pedido.sucursales?.nombre || 'Sucursal', pedidos: [] };
                        actual.pedidos.push(pedido);
                        grupos.set(sucursalId, actual);
                        return grupos;
                      }, new Map())
                    ).map(([sucursalId, grupo]) => (
                      <article key={sucursalId} className={`rounded-xl border p-4 ${darkMode ? 'border-slate-800 bg-slate-950' : 'border-gray-200 bg-white'}`}>
                        <p className={`text-base font-black ${strong}`}>{grupo.nombre}</p>
                        <p className={`mt-1 text-xs ${muted}`}>{grupo.pedidos.length} pedido(s) · {grupo.pedidos.reduce((suma, pedido) => suma + Number(pedido.unidades || 0), 0)} unidades</p>
                        <div className="mt-3 space-y-2">
                          {grupo.pedidos.map((pedido) => (
                            <button
                              type="button"
                              key={pedido.id}
                              onClick={() => setPedidoDetalle(pedido)}
                              className="flex w-full items-center justify-between rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-left text-xs font-bold"
                            >
                              <span>Pedido #{pedido.id}</span>
                              <span>{pedido.unidades} unid.</span>
                            </button>
                          ))}
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        ) : vista === 'semanal' ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => moverSemana(-7)} className={`rounded-lg border px-2.5 py-1.5 text-xs ${input}`}>
                ← Anterior
              </button>
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={semanaInicio}
                  onChange={(event) => setSemanaInicio(event.target.value)}
                  className={`rounded-lg border px-2 py-1.5 text-xs ${input}`}
                />
                <button type="button" onClick={() => setSemanaInicio(aISO(inicioSemanaActual()))} className="rounded-lg bg-cyan-600 px-2.5 py-1.5 text-xs font-bold text-white">
                  Actual
                </button>
              </div>
              <button type="button" onClick={() => moverSemana(7)} className={`rounded-lg border px-2.5 py-1.5 text-xs ${input}`}>
                Siguiente →
              </button>
            </div>
            <div className="hidden overflow-x-auto rounded-xl border border-inherit md:block">
              <table className="w-full table-fixed text-xs">
                <thead className={darkMode ? 'bg-slate-950 text-slate-400' : 'bg-gray-50 text-gray-600'}>
                  <tr>
                    <th className="w-52 px-3 py-2 text-left">Sucursal</th>
                    {diasGrid.map((dia) => (
                      <th key={aISO(dia)} className="px-1 py-2 text-center">
                        {dia.toLocaleDateString('es-BO', { weekday: 'short', day: 'numeric' })}
                      </th>
                    ))}
                    <th className="w-16 px-2 py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {sucursalesGrid.map((sucursal) => {
                    const total = diasGrid.reduce((suma, dia) => suma + pedidosCelda(sucursal.id, aISO(dia)).length, 0);
                    return (
                      <tr key={sucursal.id} className="border-t border-inherit">
                        <td className={`px-3 py-1.5 font-bold ${strong}`}>
                          {sucursal.nombre}
                          {sucursal.sector && <span className={`block text-[11px] font-normal ${muted}`}>{sucursal.sector}</span>}
                        </td>
                        {diasGrid.map((dia) => {
                          const fecha = aISO(dia);
                          const pedidosDia = pedidosCelda(sucursal.id, fecha);
                          const unidades = pedidosDia.reduce((suma, pedido) => suma + Number(pedido.unidades || 0), 0);
                          return (
                            <td key={fecha} className="px-1 py-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => setCeldaSeleccionada(pedidosDia.length ? { sucursalId: sucursal.id, sucursalNombre: sucursal.nombre, fecha } : null)}
                                disabled={pedidosDia.length === 0}
                                className={`w-full rounded-md border px-1 py-1.5 text-[11px] font-bold disabled:cursor-default disabled:opacity-50 ${
                                  pedidosDia.length ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-600 hover:bg-cyan-500/20' : 'border-transparent'
                                }`}
                              >
                                {pedidosDia.length ? `${pedidosDia.length} · ${unidades}` : '—'}
                              </button>
                            </td>
                          );
                        })}
                        <td className={`px-2 py-1.5 text-right font-black ${strong}`}>{total}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="space-y-2 md:hidden">
              {sucursalesGrid.map((sucursal) => (
                <article key={sucursal.id} className={`rounded-xl border p-3 ${darkMode ? 'border-slate-800 bg-slate-900' : 'border-gray-200 bg-white'}`}>
                  <div className="mb-2">
                    <p className={`text-sm font-black ${strong}`}>{sucursal.nombre}</p>
                    {sucursal.sector && <p className={`text-[11px] ${muted}`}>{sucursal.sector}</p>}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {diasGrid.map((dia) => {
                      const fecha = aISO(dia);
                      const pedidosDia = pedidosCelda(sucursal.id, fecha);
                      const unidades = pedidosDia.reduce((suma, pedido) => suma + Number(pedido.unidades || 0), 0);
                      return (
                        <button
                          type="button"
                          key={fecha}
                          onClick={() => setCeldaSeleccionada(pedidosDia.length ? { sucursalId: sucursal.id, sucursalNombre: sucursal.nombre, fecha } : null)}
                          disabled={pedidosDia.length === 0}
                          className={`rounded-lg border px-2 py-2 text-left text-xs disabled:cursor-default ${
                            pedidosDia.length
                              ? 'border-cyan-500/40 bg-cyan-500/10'
                              : darkMode ? 'border-slate-800 bg-slate-950/40 opacity-60' : 'border-gray-200 bg-gray-50 opacity-60'
                          }`}
                        >
                          <span className={`block font-bold ${strong}`}>
                            {dia.toLocaleDateString('es-BO', { weekday: 'short', day: 'numeric' })}
                          </span>
                          <span className={`block text-[11px] ${pedidosDia.length ? 'text-cyan-600 font-bold' : muted}`}>
                            {pedidosDia.length ? `${pedidosDia.length} pedido(s) · ${unidades} unid.` : 'Sin pedidos'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </article>
              ))}
            </div>
            {celdaSeleccionada && (
              <div className={`rounded-xl border p-3 ${card}`}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className={`text-sm font-bold ${strong}`}>
                    {celdaSeleccionada.sucursalNombre} · {FECHA(celdaSeleccionada.fecha)}
                  </p>
                  <button type="button" onClick={() => setCeldaSeleccionada(null)} className={`rounded-lg border px-2 py-1 text-xs ${input}`}>Cerrar</button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {pedidosCelda(celdaSeleccionada.sucursalId, celdaSeleccionada.fecha).map((pedido) => (
                    <button
                      type="button"
                      key={pedido.id}
                      onClick={() => setPedidoDetalle(pedido)}
                      className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-bold"
                    >
                      #{pedido.id} · {pedido.unidades} unidades · {ETIQUETAS[pedido.estado] || pedido.estado}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className={darkMode ? 'bg-slate-950 text-slate-400' : 'bg-gray-50 text-gray-600'}>
              <tr>
                <th className="px-3 py-3 text-left">Pedido</th>
                <th className="px-3 py-3 text-left">Sucursal</th>
                <th className="px-3 py-3 text-left">Fecha solicitada</th>
                <th className="px-3 py-3 text-right">Unidades</th>
                <th className="px-3 py-3 text-left">Estado</th>
                <th className="px-3 py-3 text-left">Estimación</th>
                <th className="px-3 py-3 text-left">Observaciones</th>
                <th className="px-3 py-3 text-right">Acción</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((pedido) => (
                <tr
                  key={pedido.id}
                  className={`border-t border-inherit ${String(pedido.id) === pedidoObjetivo
                    ? (darkMode ? 'bg-amber-500/10' : 'bg-amber-50')
                    : ''}`}
                >
                  <td className={`px-3 py-3 font-bold ${strong}`}>#{pedido.id}</td>
                  <td className={`px-3 py-3 ${strong}`}>
                    {pedido.sucursales?.nombre || 'Sucursal sin nombre'}
                    {pedido.sucursales?.sector && <span className={`block text-xs ${muted}`}>{pedido.sucursales.sector}</span>}
                  </td>
                  <td className={`px-3 py-3 ${muted}`}>{FECHA(pedido.fecha)}</td>
                  <td className={`px-3 py-3 text-right font-bold ${strong}`}>{pedido.unidades}</td>
                  <td className="px-3 py-3">
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-bold ${
                      pedido.estado === 'PENDIENTE'
                        ? 'bg-amber-500/10 text-amber-500'
                        : 'bg-slate-500/10 text-slate-500'
                    }`}>
                      {pedido.estado === 'PENDIENTE' ? <Clock size={12} /> : null}
                      {ETIQUETAS[pedido.estado] || pedido.estado}
                    </span>
                    {pedido.despacho_externo && (
                      <p className="mt-1 text-xs font-semibold text-orange-500">
                        Transporte externo: {pedido.despacho_externo.transportista_nombre}
                        {' · Carnet '}
                        {pedido.despacho_externo.transportista_documento}
                        {' · Placa '}
                        {pedido.despacho_externo.transportista_placa}
                      </p>
                    )}
                    {pedido.estado === 'RECHAZADO' && pedido.motivo_rechazo && (
                      <p className="mt-1 max-w-[220px] text-xs text-rose-500">
                        Motivo: {pedido.motivo_rechazo}
                      </p>
                    )}
                  </td>
                  <td className={`px-3 py-3 text-xs ${muted}`}>
                    {(() => {
                      const estimacion = obtenerEstimacionPedido(pedido, ahoraEstimacion);
                      if (!estimacion) return '—';
                      return estimacion.vencida
                        ? `Estimación cumplida · ${estimacion.hora}`
                        : `${estimacion.tipo === 'preparacion' ? 'Listo' : 'Llega'} en ${estimacion.minutosRestantes} min · ${estimacion.hora}`;
                    })()}
                  </td>
                  <td className={`max-w-[260px] px-3 py-3 ${muted}`}>{pedido.observaciones || '—'}</td>
                  <td className="px-3 py-3 text-right">
                    {pedido.estado === 'PENDIENTE' && perfil?.roles?.nombre === 'administrador' ? (
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => aprobar(pedido)}
                          disabled={aprobando !== null || procesandoAccion}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                        >
                          {aprobando === pedido.id ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                          Aprobar
                        </button>
                        <button
                          type="button"
                          onClick={() => solicitarAccion('rechazar', pedido)}
                          disabled={aprobando !== null || procesandoAccion}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-2 text-xs font-bold text-red-500 disabled:opacity-50"
                        >
                          <X size={14} /> Rechazar
                        </button>
                      </div>
                    ) : pedido.estado === 'PENDIENTE' ? (
                      <span className={`text-xs ${muted}`}>Solo administrador</span>
                    ) : pedido.estado === 'APROBADO' && perfil?.roles?.nombre === 'administrador' ? (
                      <button
                        type="button"
                        onClick={() => solicitarAccion('retirar', pedido)}
                        disabled={aprobando !== null || procesandoAccion}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 px-3 py-2 text-xs font-bold text-amber-600 disabled:opacity-50"
                      >
                        <RefreshCw size={14} /> Retirar aprobación
                      </button>
                    ) : <span className={`text-xs ${muted}`}>—</span>}
                  </td>
                </tr>
              ))}
              {!cargando && visibles.length === 0 && (
                <tr>
                  <td colSpan="8" className={`px-3 py-10 text-center ${muted}`}>
                    No hay pedidos reales para este filtro.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        )}
        {cargando && (
          <p className={`mt-3 flex items-center justify-center gap-2 text-sm ${muted}`}>
            <Loader2 size={16} className="animate-spin" /> Consultando pedidos...
          </p>
        )}
      </section>
      {pedidoDetalle && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/75 p-3" onMouseDown={(event) => { if (event.target === event.currentTarget) setPedidoDetalle(null); }}>
          <div className={`max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-2xl border p-5 shadow-2xl ${darkMode ? 'border-slate-700 bg-slate-900' : 'border-gray-200 bg-white'}`} onMouseDown={(event) => event.stopPropagation()}>
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <p className={`text-xs font-bold uppercase tracking-wide ${muted}`}>Historial del pedido</p>
                <h3 className={`text-xl font-black ${strong}`}>Pedido #{pedidoDetalle.id}</h3>
                <p className={`text-sm ${muted}`}>{pedidoDetalle.sucursales?.nombre || 'Sucursal sin nombre'}</p>
              </div>
              <button type="button" onClick={() => setPedidoDetalle(null)} className={`rounded-lg border px-2 py-1 text-xs ${input}`}>Cerrar</button>
            </div>
            <dl className="grid gap-3 sm:grid-cols-2">
              <div className={`rounded-lg border p-3 ${darkMode ? 'border-slate-800' : 'border-gray-200'}`}><dt className={`text-[11px] ${muted}`}>Fecha solicitada</dt><dd className={`font-bold ${strong}`}>{FECHA(pedidoDetalle.fecha)}</dd></div>
              <div className={`rounded-lg border p-3 ${darkMode ? 'border-slate-800' : 'border-gray-200'}`}><dt className={`text-[11px] ${muted}`}>Unidades</dt><dd className={`font-bold ${strong}`}>{pedidoDetalle.unidades}</dd></div>
            </dl>
            <div className="mt-4">
              <p className={`mb-2 text-xs font-bold ${strong}`}>Estado actual</p>
              <span className={`inline-flex rounded-full px-3 py-1.5 text-xs font-bold text-white ${
                ['CANCELADO', 'RECHAZADO'].includes(pedidoDetalle.estado)
                  ? 'bg-red-600'
                  : 'bg-cyan-600'
              }`}>
                {ETIQUETAS[pedidoDetalle.estado] || pedidoDetalle.estado}
              </span>
              {!['CANCELADO', 'RECHAZADO'].includes(pedidoDetalle.estado) && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {['PENDIENTE', 'APROBADO', 'EN_PREPARACION', 'LISTO', 'RECOGIDO', 'ENTREGADO'].map((estadoLinea, indiceLinea) => {
                    const estados = ['PENDIENTE', 'APROBADO', 'EN_PREPARACION', 'LISTO', 'RECOGIDO', 'ENTREGADO'];
                    const indiceActual = estados.indexOf(pedidoDetalle.estado);
                    const completado = indiceActual >= 0 && indiceLinea < indiceActual;
                    const actual = indiceLinea === indiceActual;
                    return (
                      <span
                        key={estadoLinea}
                        className={`rounded-md border px-2 py-1 text-[10px] font-semibold ${
                          actual
                            ? 'border-cyan-600 bg-cyan-50 text-cyan-700'
                            : completado
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                              : darkMode
                                ? 'border-slate-700 text-slate-500'
                                : 'border-gray-200 text-gray-400'
                        }`}
                      >
                        {completado ? '✓ ' : ''}{ETIQUETAS[estadoLinea]?.replace(' de aprobación', '') || estadoLinea}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
            <div className={`mt-4 rounded-lg border p-3 ${darkMode ? 'border-slate-800' : 'border-gray-200'}`}>
              <p className={`text-[11px] ${muted}`}>Observaciones</p>
              <p className={`mt-1 text-sm ${strong}`}>{pedidoDetalle.observaciones || 'Sin observaciones'}</p>
            </div>
            {pedidoDetalle.estado === 'PENDIENTE' && perfil?.roles?.nombre === 'administrador' && (
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={async () => { await aprobar(pedidoDetalle); setPedidoDetalle(null); }} disabled={aprobando !== null} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Aprobar</button>
                <button type="button" onClick={() => { solicitarAccion('rechazar', pedidoDetalle); setPedidoDetalle(null); }} className="rounded-lg border border-red-500/30 px-3 py-2 text-xs font-bold text-red-500">Rechazar</button>
              </div>
            )}
          </div>
        </div>
      )}
      <ModalConfirmar
        config={accionPedido ? {
          titulo: accionPedido.tipo === 'rechazar' ? 'Rechazar pedido' : 'Retirar aprobación',
          mensaje: accionPedido.tipo === 'rechazar'
            ? `El pedido #${accionPedido.pedido.id} quedará rechazado y no podrá pasar a planta.`
            : `El pedido #${accionPedido.pedido.id} volverá a pendiente. Solo puedes hacerlo antes de que planta inicie la preparación.`,
          labelConfirmar: accionPedido.tipo === 'rechazar' ? 'Rechazar pedido' : 'Retirar aprobación',
          variante: accionPedido.tipo === 'rechazar' ? 'danger' : 'warning',
          inputMotivo: {
            value: motivoAccion,
            onChange: (event) => setMotivoAccion(event.target.value),
            placeholder: 'Escribe el motivo (mínimo 5 caracteres)...',
            minLength: 5,
            maxLength: 500,
          },
          error: errorAccion,
          onConfirmar: confirmarAccion,
        } : null}
        onCerrar={cerrarAccion}
        cargando={procesandoAccion}
      />
    </main>
  );
}
