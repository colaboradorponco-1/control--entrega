import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle, ArrowLeft, CheckCircle, LogOut, Moon, PackageCheck, RefreshCw, ShoppingCart, Sun, Truck,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { authRepository } from '../../repositories/AuthRepository';
import { pedidosRepository } from '../../repositories/pedidosRepository';
import { supabase } from '../../config/supabaseClient';
import { stockCrudoActualSucursal } from '../../utils/inventarioSucursal';
import { useAutoDismiss } from '../../hooks/useAutoDismiss';
import {
  calcularResumenPedidosSucursal,
  HORAS_REPORTE_ENTREGA,
  fechaBoliviaISO,
} from '../../utils/resumenPedidosSucursal';

const ESTADOS = {
  PENDIENTE: { label: 'Pendiente', badge: 'bg-amber-500/10 text-amber-500 border-amber-500/20', icon: ShoppingCart },
  APROBADO: { label: 'Aprobado', badge: 'bg-violet-500/10 text-violet-500 border-violet-500/20', icon: CheckCircle },
  EN_PREPARACION: { label: 'En preparación', badge: 'bg-blue-500/10 text-blue-500 border-blue-500/20', icon: PackageCheck },
  LISTO: { label: 'Listo', badge: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20', icon: PackageCheck },
  RECOGIDO: { label: 'En camino', badge: 'bg-cyan-500/10 text-cyan-500 border-cyan-500/20', icon: Truck },
};

export default function DashboardSucursal() {
  const { perfil } = useAuth();
  const { darkMode, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const sucursalId = perfil?.sucursal_id;
  const [pedidos, setPedidos] = useState([]);
  const [inventarioSucursal, setInventarioSucursal] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [pedidosCargados, setPedidosCargados] = useState(false);
  const [actualizacionEnVivo, setActualizacionEnVivo] = useState(false);
  const [errorPedidos, setErrorPedidos] = useState('');
  const [errorInventario, setErrorInventario] = useState('');
  useAutoDismiss(errorPedidos, setErrorPedidos, '');
  useAutoDismiss(errorInventario, setErrorInventario, '');
  const [ahora, setAhora] = useState(() => Date.now());
  const cargaEnCurso = useRef(false);

  const cargarPedidos = useCallback(async ({ silencioso = false } = {}) => {
    if (cargaEnCurso.current) return;
    cargaEnCurso.current = true;
    try {
      if (!silencioso) setCargando(true);
      setPedidos(await pedidosRepository.listar());
      setPedidosCargados(true);
      setErrorPedidos('');
    } catch (error) {
      setErrorPedidos(error.message || 'No se pudieron cargar los datos del dashboard.');
    } finally {
      if (!silencioso) setCargando(false);
      cargaEnCurso.current = false;
    }
  }, []);

  useEffect(() => {
    if (!sucursalId) {
      setErrorPedidos('Esta cuenta no tiene una sucursal asociada.');
      setCargando(false);
      return undefined;
    }

    cargarPedidos();
    const actualizarSiVisible = () => {
      if (document.visibilityState === 'visible') cargarPedidos({ silencioso: true });
    };
    document.addEventListener('visibilitychange', actualizarSiVisible);

    const canal = supabase
      .channel(`dashboard-sucursal-pedidos-${sucursalId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pedidos', filter: `sucursal_id=eq.${sucursalId}` },
        () => cargarPedidos({ silencioso: true }),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pedido_estado_historial' },
        () => cargarPedidos({ silencioso: true }),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pedido_reportes_entrega' },
        () => cargarPedidos({ silencioso: true }),
      )
      .subscribe((status) => setActualizacionEnVivo(status === 'SUBSCRIBED'));

    return () => {
      supabase.removeChannel(canal);
      document.removeEventListener('visibilitychange', actualizarSiVisible);
    };
  }, [cargarPedidos, sucursalId]);

  useEffect(() => {
    if (!sucursalId) return undefined;

    const cargarInventario = async () => {
      try {
        const { data, error } = await supabase
          .from('inventario_sucursal')
          .select('*')
          .eq('sucursal_id', sucursalId)
          .eq('fecha', fechaBoliviaISO())
          .maybeSingle();
        if (error) throw error;
        setInventarioSucursal(data);
        setErrorInventario('');
      } catch (error) {
        setErrorInventario(error.message || 'No se pudo cargar el inventario de hoy.');
      }
    };

    cargarInventario();
    const canal = supabase
      .channel(`dashboard-sucursal-inventario-${sucursalId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'inventario_sucursal',
          filter: `sucursal_id=eq.${sucursalId}`,
        },
        cargarInventario,
      )
      .subscribe();

    return () => { supabase.removeChannel(canal); };
  }, [sucursalId]);

  useEffect(() => {
    const intervalo = window.setInterval(() => setAhora(Date.now()), 30000);
    return () => window.clearInterval(intervalo);
  }, []);

  useEffect(() => {
    if (actualizacionEnVivo) return undefined;
    const intervalo = window.setInterval(() => {
      if (document.visibilityState === 'visible') cargarPedidos({ silencioso: true });
    }, 20000);
    return () => window.clearInterval(intervalo);
  }, [actualizacionEnVivo, cargarPedidos]);

  const { resumen, resumenSemana, pedidoSeguimiento, pedidoReportePendiente } = useMemo(
    () => calcularResumenPedidosSucursal(pedidos, ahora),
    [pedidos, ahora],
  );
  const card = darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200';
  const strong = darkMode ? 'text-white' : 'text-gray-900';
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';

  return (
    <main className={`min-h-screen px-4 py-6 md:px-8 md:py-10 ${darkMode ? 'bg-slate-950 text-slate-100' : 'bg-gray-100 text-gray-900'}`}>
      <div className="mx-auto max-w-6xl">
        <header className={`${card} mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4`}>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/panel')}
              className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-bold ${darkMode ? 'border-slate-700 text-slate-200' : 'border-gray-300 text-gray-700'}`}
            >
              <ArrowLeft size={16} /> Panel principal
            </button>
            <div>
              <h1 className={`text-xl font-black ${strong}`}>Dashboard de sucursal</h1>
              <p className={`text-xs ${muted}`}>{perfil?.sucursales?.nombre || 'Resumen de operación'}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className={`rounded-xl border p-2.5 ${darkMode ? 'border-slate-700 text-amber-400' : 'border-gray-300 text-amber-600'}`}
              aria-label="Cambiar tema"
            >
              {darkMode ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button
              type="button"
              onClick={() => authRepository.logout()}
              className="flex items-center gap-2 rounded-xl border border-red-800/50 bg-red-950/50 px-3 py-2.5 text-sm font-semibold text-red-300"
            >
              <LogOut size={16} /> Salir
            </button>
          </div>
        </header>

        <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={`text-lg font-black ${strong}`}>Resumen de la sucursal</h2>
          <p className={`text-sm ${muted}`}>
            {perfil?.sucursales?.nombre || 'Pedidos, entregas e inventario de hoy'}
            {' · '}
            {actualizacionEnVivo ? 'Actualizado en vivo' : 'Actualización automática'}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => cargarPedidos()}
            disabled={cargando}
            className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-bold transition disabled:opacity-60 ${card}`}
          >
            <RefreshCw size={15} className={cargando ? 'animate-spin' : ''} />
            Actualizar
          </button>
          <button
            type="button"
            onClick={() => navigate('/sucursal')}
            className="flex items-center gap-2 rounded-xl bg-amber-500 px-3 py-2 text-sm font-bold text-black transition hover:bg-amber-400"
          >
            <ShoppingCart size={15} /> Ver pedidos
          </button>
        </div>
      </header>

      {errorPedidos && (
        <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-300">
          {errorPedidos}
        </div>
      )}

      {cargando ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Cargando resumen">
          {[1, 2, 3, 4].map((item) => (
            <div key={item} className={`${card} h-24 animate-pulse rounded-2xl border`} />
          ))}
        </div>
      ) : pedidosCargados ? (
        <>
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
            {[
              { label: 'Pendientes', valor: resumen.pendientes, Icono: ShoppingCart, clases: 'text-amber-500 border-amber-500/25 bg-amber-500/10' },
              { label: 'Por recibir', valor: resumen.porRecibir, Icono: PackageCheck, clases: 'text-violet-500 border-violet-500/25 bg-violet-500/10' },
              { label: 'En camino', valor: resumen.enCamino, Icono: Truck, clases: 'text-cyan-500 border-cyan-500/25 bg-cyan-500/10' },
              { label: 'Reportes por vencer', valor: resumen.reportesPendientes, Icono: AlertCircle, clases: 'text-rose-500 border-rose-500/25 bg-rose-500/10' },
            ].map(({ label, valor, Icono, clases }) => (
              <div key={label} className={`${card} rounded-2xl border p-3 md:p-4`}>
                <span className={`inline-flex rounded-xl border p-2 ${clases}`}>
                  <Icono size={16} />
                </span>
                <p className={`mt-2 text-2xl font-black tabular-nums md:text-3xl ${strong}`}>{valor}</p>
                <p className={`text-[10px] font-bold uppercase tracking-wider md:text-[11px] ${muted}`}>{label}</p>
              </div>
            ))}
          </div>

          <div className={`${card} rounded-2xl border p-4`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>Esta semana</p>
                <p className={`mt-0.5 text-sm font-black ${strong}`}>{resumenSemana.rango}</p>
                <p className={`text-[11px] ${muted}`}>
                  {resumenSemana.total === 1 ? '1 pedido' : `${resumenSemana.total} pedidos`} con fecha de entrega en la semana
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`rounded-full border px-2 py-1 text-[10px] font-bold ${darkMode ? 'border-slate-700 text-slate-400' : 'border-gray-300 text-gray-500'}`}>
                  Entregados: {resumen.entregados}
                </span>
                <span className={`rounded-full border px-2 py-1 text-[10px] font-bold ${darkMode ? 'border-slate-700 text-slate-400' : 'border-gray-300 text-gray-500'}`}>
                  Rechazados: {resumen.rechazados}
                </span>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              {[
                { label: 'Pedidas', valor: resumenSemana.pedidas, clases: 'text-violet-500 bg-violet-500/10 border-violet-500/20' },
                { label: 'Recibidas', valor: resumenSemana.recibidas, clases: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20' },
                { label: 'Faltantes', valor: resumenSemana.faltantes, clases: 'text-amber-500 bg-amber-500/10 border-amber-500/20' },
              ].map(({ label, valor, clases }) => (
                <div key={label} className={`rounded-xl border p-2.5 ${clases}`}>
                  <p className="text-lg font-black tabular-nums">{valor}</p>
                  <p className="text-[10px] font-bold uppercase tracking-wider opacity-80">{label}</p>
                </div>
              ))}
            </div>

            <div className={`mt-3 h-1.5 overflow-hidden rounded-full ${darkMode ? 'bg-slate-800' : 'bg-gray-200'}`}>
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${resumenSemana.porcentajeRecibido}%` }}
              />
            </div>
            <p className={`mt-1 text-[10px] ${muted}`}>
              {resumenSemana.porcentajeRecibido}% de las unidades pedidas ya se recibió
              {resumenSemana.conFaltantes > 0
                ? ` · ${resumenSemana.conFaltantes} ${resumenSemana.conFaltantes === 1 ? 'pedido' : 'pedidos'} con faltantes`
                : ''}
            </p>
          </div>

          {pedidoReportePendiente && (
            <button
              type="button"
              onClick={() => navigate(`/sucursal?pedido=${pedidoReportePendiente.id}`)}
              className="flex w-full items-center gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-left text-amber-600 transition hover:bg-amber-500/15 dark:text-amber-400"
            >
              <AlertCircle size={16} className="shrink-0" />
              <span className="flex-1 text-xs font-bold">
                Hay {resumen.reportesPendientes} {resumen.reportesPendientes === 1 ? 'reporte de entrega pendiente' : 'reportes de entrega pendientes'} antes de que venza el plazo de {HORAS_REPORTE_ENTREGA} horas.
              </span>
              <span className="text-[11px] font-bold underline">Revisar</span>
            </button>
          )}

          {pedidoSeguimiento && (
            <button
              type="button"
              onClick={() => navigate(`/sucursal?pedido=${pedidoSeguimiento.id}`)}
              className={`${card} block w-full rounded-2xl border p-4 text-left transition hover:border-amber-500/40`}
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Truck size={18} className="text-cyan-600" />
                  <h3 className={`text-sm font-black ${strong}`}>Pedido en curso #{pedidoSeguimiento.id}</h3>
                </div>
                <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${(ESTADOS[pedidoSeguimiento.estado] || ESTADOS.PENDIENTE).badge}`}>
                  {(ESTADOS[pedidoSeguimiento.estado] || ESTADOS.PENDIENTE).label}
                </span>
              </div>
              <p className={`text-sm ${muted}`}>
                {pedidoSeguimiento.estado === 'RECOGIDO'
                  ? 'El pedido está en camino a la sucursal.'
                  : 'El pedido todavía no está en camino.'}
                {' · '}
                Ver pedido
              </p>
            </button>
          )}

          {errorInventario && (
            <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-300">
              {errorInventario}
            </div>
          )}
          {inventarioSucursal && (
            <div className={`${card} rounded-2xl border p-3`}>
              <p className={`mb-2 text-[10px] font-bold uppercase tracking-wider ${muted}`}>Pollo crudo disponible hoy</p>
              <div className={`rounded-lg p-2 ${darkMode ? 'bg-slate-800' : 'bg-gray-100'}`}>
                <p className={`text-[9px] ${muted}`}>Crudo</p>
                <p className={`text-sm font-bold ${strong}`}>{stockCrudoActualSucursal(inventarioSucursal)}</p>
              </div>
            </div>
          )}
        </>
      ) : null}
        </section>
      </div>
    </main>
  );
}
