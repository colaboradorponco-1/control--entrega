import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Boxes, CalendarDays, DollarSign, Moon, PackageCheck, RefreshCw, Sun, TrendingUp } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { authRepository } from '../../repositories/AuthRepository';
import { pedidosRepository } from '../../repositories/pedidosRepository';
import { supabase } from '../../config/supabaseClient';
import { useAutoDismiss } from '../../hooks/useAutoDismiss';
import { stockCrudoActualSucursal } from '../../utils/inventarioSucursal';

const fechaHoyBolivia = () => {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const parte = (tipo) => partes.find((item) => item.type === tipo)?.value;
  return `${parte('year')}-${parte('month')}-${parte('day')}`;
};

const formatoFecha = (fecha) => {
  if (!fecha) return '—';
  const [año, mes, dia] = fecha.split('-');
  return `${dia}/${mes}/${año}`;
};

const numero = (valor) => Number(valor) || 0;
const sumarDias = (fecha, dias) => {
  const resultado = new Date(`${fecha}T00:00:00Z`);
  resultado.setUTCDate(resultado.getUTCDate() + dias);
  return resultado.toISOString().slice(0, 10);
};

export default function DashboardDueno() {
  const { darkMode, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [hoy] = useState(fechaHoyBolivia);
  const [tipoPeriodo, setTipoPeriodo] = useState('mes');
  const [dia, setDia] = useState(hoy);
  const [rangoDesde, setRangoDesde] = useState(hoy);
  const [rangoHasta, setRangoHasta] = useState(hoy);
  const [mes, setMes] = useState(hoy.slice(0, 7));
  const [año, setAño] = useState(hoy.slice(0, 4));
  const [sucursalFiltro, setSucursalFiltro] = useState('TODAS');
  const [sucursales, setSucursales] = useState([]);
  const [pedidos, setPedidos] = useState([]);
  const [ventas, setVentas] = useState([]);
  const [ventasPeriodoAnterior, setVentasPeriodoAnterior] = useState([]);
  const [inventarios, setInventarios] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  useAutoDismiss(error, setError, '');

  const periodo = useMemo(() => {
    if (tipoPeriodo === 'dia') return { desde: dia, hasta: dia };
    if (tipoPeriodo === 'rango') return { desde: rangoDesde, hasta: rangoHasta };
    if (tipoPeriodo === 'año') return { desde: `${año}-01-01`, hasta: `${año}-12-31` };

    const [añoMes, mesNumero] = mes.split('-').map(Number);
    if (!añoMes || !mesNumero) return { desde: '', hasta: '' };
    const ultimoDia = new Date(añoMes, mesNumero, 0).getDate();
    return {
      desde: `${mes}-01`,
      hasta: `${mes}-${String(ultimoDia).padStart(2, '0')}`,
    };
  }, [tipoPeriodo, dia, rangoDesde, rangoHasta, mes, año]);

  const periodoAnterior = useMemo(() => {
    if (tipoPeriodo === 'mes' && /^\d{4}-\d{2}$/.test(mes)) {
      const [añoMes, mesNumero] = mes.split('-').map(Number);
      const ultimoDia = new Date(añoMes, mesNumero - 1, 0).getDate();
      const anterior = new Date(añoMes, mesNumero - 2, 1);
      const añoAnterior = anterior.getFullYear();
      const mesAnterior = String(anterior.getMonth() + 1).padStart(2, '0');
      return {
        desde: `${añoAnterior}-${mesAnterior}-01`,
        hasta: `${añoAnterior}-${mesAnterior}-${String(ultimoDia).padStart(2, '0')}`,
      };
    }
    if (tipoPeriodo === 'año' && /^\d{4}$/.test(año)) {
      const añoAnterior = Number(año) - 1;
      return { desde: `${añoAnterior}-01-01`, hasta: `${añoAnterior}-12-31` };
    }
    if (!periodo.desde || !periodo.hasta) return { desde: '', hasta: '' };
    const duracionDias = Math.round(
      (Date.parse(`${periodo.hasta}T00:00:00Z`) - Date.parse(`${periodo.desde}T00:00:00Z`)) / 86400000
    );
    const hasta = sumarDias(periodo.desde, -1);
    return { desde: sumarDias(hasta, -duracionDias), hasta };
  }, [tipoPeriodo, mes, año, periodo.desde, periodo.hasta]);

  const rangoValido = /^\d{4}-\d{2}-\d{2}$/.test(periodo.desde)
    && /^\d{4}-\d{2}-\d{2}$/.test(periodo.hasta)
    && periodo.desde <= periodo.hasta;

  useEffect(() => {
    let vigente = true;

    const cargar = async () => {
      setCargando(true);
      setError('');
      if (!rangoValido) {
        setCargando(false);
        return;
      }

      try {
        const [asignadas, pedidosLista] = await Promise.all([
          pedidosRepository.listarSucursalesParaPedidoDueno(),
          pedidosRepository.listar(),
        ]);
        if (!vigente) return;

        const sucursalIds = asignadas.map((sucursal) => sucursal.id);
        setSucursales(asignadas);
        setPedidos(pedidosLista);

        if (!sucursalIds.length) {
          setVentas([]);
          setVentasPeriodoAnterior([]);
          setInventarios([]);
          return;
        }

        const [resultadoVentas, resultadoVentasAnteriores, resultadosInventario] = await Promise.all([
          supabase
            .from('planilla_ventas')
            .select('fecha, sucursal_id, unidades, transacciones, importe_bs')
            .gte('fecha', periodo.desde)
            .lte('fecha', periodo.hasta)
            .in('sucursal_id', sucursalIds)
            .order('fecha', { ascending: false }),
          supabase
            .from('planilla_ventas')
            .select('fecha, sucursal_id, unidades, transacciones, importe_bs')
            .gte('fecha', periodoAnterior.desde)
            .lte('fecha', periodoAnterior.hasta)
            .in('sucursal_id', sucursalIds),
          Promise.all(sucursalIds.map((sucursalId) => supabase
            .from('inventario_sucursal')
            .select('sucursal_id, fecha, pollos_crudos, pollos_crudos_iniciales, pollos_recibidos, pollos_ingreso_manual, cerrado_en')
            .eq('sucursal_id', sucursalId)
            .lte('fecha', periodo.hasta)
            .order('fecha', { ascending: false })
            .limit(1)
            .maybeSingle())),
        ]);

        if (resultadoVentas.error) throw resultadoVentas.error;
        if (resultadoVentasAnteriores.error) throw resultadoVentasAnteriores.error;
        const errorInventario = resultadosInventario.find((resultado) => resultado.error);
        if (errorInventario) throw errorInventario.error;
        if (!vigente) return;

        setVentas(resultadoVentas.data || []);
        setVentasPeriodoAnterior(resultadoVentasAnteriores.data || []);
        setInventarios(resultadosInventario.map((resultado) => resultado.data).filter(Boolean));
      } catch (err) {
        if (vigente) setError(err.message || 'No se pudo cargar el dashboard de sucursales.');
      } finally {
        if (vigente) setCargando(false);
      }
    };

    cargar();
    return () => {
      vigente = false;
    };
  }, [periodo.desde, periodo.hasta, periodoAnterior.desde, periodoAnterior.hasta, rangoValido]);

  const sucursalesVisibles = useMemo(
    () => sucursalFiltro === 'TODAS'
      ? sucursales
      : sucursales.filter((sucursal) => String(sucursal.id) === sucursalFiltro),
    [sucursales, sucursalFiltro],
  );
  const idsVisibles = useMemo(
    () => new Set(sucursalesVisibles.map((sucursal) => String(sucursal.id))),
    [sucursalesVisibles],
  );

  const pedidosPeriodo = useMemo(() => pedidos.filter((pedido) => {
    const fechaPedido = pedido.fecha || pedido.creado_en?.slice(0, 10) || '';
    return idsVisibles.has(String(pedido.sucursal_id))
      && fechaPedido >= periodo.desde
      && fechaPedido <= periodo.hasta;
  }), [pedidos, idsVisibles, periodo.desde, periodo.hasta]);
  const pedidosPeriodoAnterior = useMemo(() => pedidos.filter((pedido) => {
    const fechaPedido = pedido.fecha || pedido.creado_en?.slice(0, 10) || '';
    return idsVisibles.has(String(pedido.sucursal_id))
      && fechaPedido >= periodoAnterior.desde
      && fechaPedido <= periodoAnterior.hasta;
  }), [pedidos, idsVisibles, periodoAnterior.desde, periodoAnterior.hasta]);

  const ventasVisibles = useMemo(
    () => ventas.filter((venta) => idsVisibles.has(String(venta.sucursal_id))),
    [ventas, idsVisibles],
  );
  const ventasAnterioresVisibles = useMemo(
    () => ventasPeriodoAnterior.filter((venta) => idsVisibles.has(String(venta.sucursal_id))),
    [ventasPeriodoAnterior, idsVisibles],
  );
  const inventariosVisibles = useMemo(
    () => inventarios.filter((inventario) => idsVisibles.has(String(inventario.sucursal_id))),
    [inventarios, idsVisibles],
  );

  const resumen = useMemo(() => ({
    ventasBs: ventasVisibles.reduce((total, venta) => total + numero(venta.importe_bs), 0),
    pollosVendidos: ventasVisibles.reduce((total, venta) => total + numero(venta.unidades), 0),
    transacciones: ventasVisibles.reduce((total, venta) => total + numero(venta.transacciones), 0),
    pedidos: pedidosPeriodo.length,
    entregados: pedidosPeriodo.filter((pedido) => pedido.estado === 'ENTREGADO').length,
    unidadesPedidos: pedidosPeriodo.reduce((total, pedido) => total + numero(pedido.unidades), 0),
    kilosDespachados: pedidosPeriodo.reduce((total, pedido) => total + numero(pedido.kilos_despachados), 0),
    porRecibir: pedidosPeriodo.filter(
      (pedido) => pedido.estado === 'RECOGIDO' && !pedido.pedido_recepciones?.length
    ).length,
    unidadesRecibidas: pedidosPeriodo.reduce((total, pedido) => total + (pedido.pedido_recepciones || [])
      .reduce((subtotal, recepcion) => subtotal + numero(recepcion.unidades_recibidas), 0), 0),
    unidadesFaltantes: pedidosPeriodo.reduce((total, pedido) => total + (pedido.pedido_recepciones || [])
      .reduce((subtotal, recepcion) => subtotal + numero(recepcion.faltantes), 0), 0),
    stock: inventariosVisibles.reduce((total, inventario) => total + stockCrudoActualSucursal(inventario), 0),
  }), [ventasVisibles, pedidosPeriodo, inventariosVisibles]);

  const comparativo = useMemo(() => {
    const ventasAnterior = ventasAnterioresVisibles.reduce((total, venta) => total + numero(venta.importe_bs), 0);
    const pedidosAnteriores = pedidosPeriodoAnterior.length;
    const variacion = (actual, anterior) => anterior > 0
      ? Math.round(((actual - anterior) / anterior) * 100)
      : actual > 0 ? 100 : 0;
    return {
      ventasAnterior,
      pedidosAnteriores,
      variacionVentas: variacion(resumen.ventasBs, ventasAnterior),
      variacionPedidos: variacion(resumen.pedidos, pedidosAnteriores),
    };
  }, [ventasAnterioresVisibles, pedidosPeriodoAnterior, resumen.ventasBs, resumen.pedidos]);

  const resumenPorSucursal = useMemo(() => sucursalesVisibles.map((sucursal) => {
    const ventasSucursal = ventasVisibles.filter((venta) => String(venta.sucursal_id) === String(sucursal.id));
    const pedidosSucursal = pedidosPeriodo.filter((pedido) => String(pedido.sucursal_id) === String(sucursal.id));
    const inventario = inventariosVisibles.find((item) => String(item.sucursal_id) === String(sucursal.id));
    return {
      ...sucursal,
      ventasBs: ventasSucursal.reduce((total, venta) => total + numero(venta.importe_bs), 0),
      pollosVendidos: ventasSucursal.reduce((total, venta) => total + numero(venta.unidades), 0),
      pedidos: pedidosSucursal.length,
      entregados: pedidosSucursal.filter((pedido) => pedido.estado === 'ENTREGADO').length,
      porRecibir: pedidosSucursal.filter(
        (pedido) => pedido.estado === 'RECOGIDO' && !pedido.pedido_recepciones?.length
      ).length,
      recibidos: pedidosSucursal.reduce((total, pedido) => total + (pedido.pedido_recepciones || [])
        .reduce((subtotal, recepcion) => subtotal + numero(recepcion.unidades_recibidas), 0), 0),
      faltantes: pedidosSucursal.reduce((total, pedido) => total + (pedido.pedido_recepciones || [])
        .reduce((subtotal, recepcion) => subtotal + numero(recepcion.faltantes), 0), 0),
      stock: inventario ? stockCrudoActualSucursal(inventario) : null,
    };
  }), [sucursalesVisibles, ventasVisibles, pedidosPeriodo, inventariosVisibles]);

  const resumenDiario = useMemo(() => {
    const dias = new Map();
    const obtenerDia = (fecha) => {
      const actual = dias.get(fecha) || { fecha, ventasBs: 0, pollosVendidos: 0, pedidos: 0 };
      dias.set(fecha, actual);
      return actual;
    };
    for (const venta of ventasVisibles) {
      const diaResumen = obtenerDia(venta.fecha);
      diaResumen.ventasBs += numero(venta.importe_bs);
      diaResumen.pollosVendidos += numero(venta.unidades);
    }
    for (const pedido of pedidosPeriodo) {
      obtenerDia(pedido.fecha || pedido.creado_en?.slice(0, 10)).pedidos += 1;
    }
    return [...dias.values()].sort((a, b) => b.fecha.localeCompare(a.fecha));
  }, [ventasVisibles, pedidosPeriodo]);

  const tendencia = useMemo(() => {
    const porSemana = (Date.parse(`${periodo.hasta}T00:00:00Z`) - Date.parse(`${periodo.desde}T00:00:00Z`)) > 31 * 86400000;
    const grupos = new Map();
    for (const diaResumen of resumenDiario) {
      let clave = diaResumen.fecha;
      if (porSemana) {
        const fecha = new Date(`${clave}T00:00:00Z`);
        fecha.setUTCDate(fecha.getUTCDate() - fecha.getUTCDay());
        clave = fecha.toISOString().slice(0, 10);
      }
      const grupo = grupos.get(clave) || { fecha: clave, ventasBs: 0, pollosVendidos: 0, pedidos: 0 };
      grupo.ventasBs += diaResumen.ventasBs;
      grupo.pollosVendidos += diaResumen.pollosVendidos;
      grupo.pedidos += diaResumen.pedidos;
      grupos.set(clave, grupo);
    }
    return [...grupos.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
  }, [resumenDiario, periodo.desde, periodo.hasta]);

  const card = darkMode ? 'border-slate-800 bg-slate-900' : 'border-gray-200 bg-white';
  const strong = darkMode ? 'text-white' : 'text-gray-900';
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';
  const input = darkMode
    ? 'border-slate-700 bg-slate-950 text-white'
    : 'border-gray-300 bg-white text-gray-900';
  const periodoTexto = `${formatoFecha(periodo.desde)} al ${formatoFecha(periodo.hasta)}`;
  const periodoAnteriorTexto = `${formatoFecha(periodoAnterior.desde)} al ${formatoFecha(periodoAnterior.hasta)}`;

  return (
    <main className={`min-h-screen px-4 py-6 md:px-8 md:py-10 ${darkMode ? 'bg-slate-950 text-slate-100' : 'bg-gray-100 text-gray-900'}`}>
      <div className="mx-auto max-w-7xl">
        <header className={`mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5 shadow ${card}`}>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/panel')}
              className={`rounded-xl border p-2.5 ${darkMode ? 'border-slate-700 text-slate-300' : 'border-gray-300 text-gray-600'}`}
              aria-label="Volver al panel"
            >
              <ArrowLeft size={18} />
            </button>
            <div>
              <p className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-500">
                <TrendingUp size={15} /> Panel de dueño
              </p>
              <h1 className={`text-2xl font-black md:text-3xl ${strong}`}>Dashboard de mis sucursales</h1>
              <p className={`mt-1 text-sm ${muted}`}>Indicadores del período seleccionado, separados de la gestión de pedidos.</p>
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
              className="rounded-xl border border-red-800/50 bg-red-950/50 px-4 py-2.5 text-sm font-semibold text-red-300"
            >
              Salir
            </button>
          </div>
        </header>

        <section className={`mb-6 rounded-2xl border p-5 ${card}`}>
          <div className="mb-4 flex items-center gap-2">
            <CalendarDays size={18} className="text-amber-500" />
            <h2 className={`font-bold ${strong}`}>Filtros del dashboard</h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className={`flex flex-col gap-1.5 text-xs font-semibold ${muted}`}>
              Período
              <select value={tipoPeriodo} onChange={(event) => setTipoPeriodo(event.target.value)} className={`h-11 rounded-xl border px-3 text-sm ${input}`}>
                <option value="dia">Día</option>
                <option value="rango">Rango de fechas</option>
                <option value="mes">Mes</option>
                <option value="año">Año</option>
              </select>
            </label>
            {tipoPeriodo === 'dia' && (
              <label className={`flex flex-col gap-1.5 text-xs font-semibold ${muted}`}>
                Fecha
                <input type="date" value={dia} onChange={(event) => setDia(event.target.value)} className={`h-11 rounded-xl border px-3 text-sm ${input}`} />
              </label>
            )}
            {tipoPeriodo === 'rango' && (
              <>
                <label className={`flex flex-col gap-1.5 text-xs font-semibold ${muted}`}>
                  Desde
                  <input type="date" value={rangoDesde} onChange={(event) => setRangoDesde(event.target.value)} className={`h-11 rounded-xl border px-3 text-sm ${input}`} />
                </label>
                <label className={`flex flex-col gap-1.5 text-xs font-semibold ${muted}`}>
                  Hasta
                  <input type="date" value={rangoHasta} onChange={(event) => setRangoHasta(event.target.value)} className={`h-11 rounded-xl border px-3 text-sm ${input}`} />
                </label>
              </>
            )}
            {tipoPeriodo === 'mes' && (
              <label className={`flex flex-col gap-1.5 text-xs font-semibold ${muted}`}>
                Mes
                <input type="month" value={mes} onChange={(event) => setMes(event.target.value)} className={`h-11 rounded-xl border px-3 text-sm ${input}`} />
              </label>
            )}
            {tipoPeriodo === 'año' && (
              <label className={`flex flex-col gap-1.5 text-xs font-semibold ${muted}`}>
                Año
                <input type="number" min="2000" max={hoy.slice(0, 4)} value={año} onChange={(event) => setAño(event.target.value)} className={`h-11 rounded-xl border px-3 text-sm ${input}`} />
              </label>
            )}
            <label className={`flex flex-col gap-1.5 text-xs font-semibold ${muted}`}>
              Sucursal
              <select value={sucursalFiltro} onChange={(event) => setSucursalFiltro(event.target.value)} className={`h-11 rounded-xl border px-3 text-sm ${input}`}>
                <option value="TODAS">Todas mis sucursales</option>
                {sucursales.map((sucursal) => (
                  <option key={sucursal.id} value={String(sucursal.id)}>{sucursal.nombre}</option>
                ))}
              </select>
            </label>
          </div>
          <p className={`mt-3 text-xs ${muted}`}>Período consultado: <strong className={strong}>{periodoTexto}</strong></p>
        </section>

        {!rangoValido && (
          <p role="alert" className="mb-5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-600">
            Revisa el rango: la fecha inicial no puede ser posterior a la fecha final.
          </p>
        )}
        {error && (
          <p role="alert" className="mb-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-500">
            No se pudo cargar el dashboard: {error}
          </p>
        )}
        {cargando ? (
          <div className={`rounded-2xl border p-10 text-center ${card}`}>
            <RefreshCw size={22} className="mx-auto mb-2 animate-spin text-amber-500" />
            <p className={`text-sm ${muted}`}>Cargando indicadores...</p>
          </div>
        ) : !error && rangoValido && (
          <>
            <section className={`mb-6 rounded-2xl border p-5 ${card}`}>
              <div className="mb-4">
                <h2 className={`text-lg font-black ${strong}`}>Comparativo con el período anterior</h2>
                <p className={`mt-1 text-xs ${muted}`}>{periodoAnteriorTexto}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  { titulo: 'Pedidos', actual: resumen.pedidos, anterior: comparativo.pedidosAnteriores, variacion: comparativo.variacionPedidos },
                  {
                    titulo: 'Ventas',
                    actual: `Bs ${resumen.ventasBs.toLocaleString('es-BO', { maximumFractionDigits: 2 })}`,
                    anterior: `Bs ${comparativo.ventasAnterior.toLocaleString('es-BO', { maximumFractionDigits: 2 })}`,
                    variacion: comparativo.variacionVentas,
                  },
                ].map(({ titulo, actual, anterior, variacion }) => (
                  <article key={titulo} className={`rounded-xl p-4 ${darkMode ? 'bg-slate-800/50' : 'bg-gray-50'}`}>
                    <p className={`text-xs font-bold uppercase ${muted}`}>{titulo}</p>
                    <p className={`mt-1 text-lg font-black ${strong}`}>{actual}</p>
                    <p className={`mt-1 text-xs ${muted}`}>
                      Anterior: {anterior} · Variación:{' '}
                      <span className={variacion > 0 ? 'text-emerald-500' : variacion < 0 ? 'text-red-500' : muted}>
                        {variacion > 0 ? '+' : ''}{variacion}%
                      </span>
                    </p>
                  </article>
                ))}
              </div>
            </section>

            <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {[
                { titulo: 'Ventas del período', valor: `Bs ${resumen.ventasBs.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, detalle: 'Importe registrado', icono: DollarSign, color: 'text-emerald-500' },
                { titulo: 'Pollos vendidos', valor: resumen.pollosVendidos.toLocaleString('es-BO'), detalle: 'Según planilla de ventas', icono: TrendingUp, color: 'text-amber-500' },
                { titulo: 'Transacciones', valor: resumen.transacciones.toLocaleString('es-BO'), detalle: 'Ventas registradas', icono: PackageCheck, color: 'text-blue-500' },
                { titulo: 'Pedidos', valor: resumen.pedidos.toLocaleString('es-BO'), detalle: `${resumen.unidadesPedidos} unidades solicitadas`, icono: Boxes, color: 'text-cyan-500' },
                { titulo: 'Entregas y faltantes', valor: `${resumen.unidadesRecibidas} recibidos`, detalle: `${resumen.unidadesFaltantes} faltantes · ${resumen.porRecibir} pedidos por recibir`, icono: PackageCheck, color: 'text-blue-500' },
                { titulo: 'Kilos despachados', valor: `${resumen.kilosDespachados.toLocaleString('es-BO', { maximumFractionDigits: 1 })} kg`, detalle: `${resumen.entregados} pedidos entregados`, icono: TrendingUp, color: 'text-orange-500' },
                { titulo: 'Pollo crudo', valor: resumen.stock.toLocaleString('es-BO'), detalle: 'Último saldo hasta el fin del período', icono: Boxes, color: 'text-purple-500' },
              ].map(({ titulo, valor, detalle, icono: Icono, color }) => (
                <article key={titulo} className={`rounded-2xl border p-5 shadow-sm ${card}`}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h2 className={`text-xs font-bold uppercase tracking-wide ${muted}`}>{titulo}</h2>
                    <Icono size={19} className={color} />
                  </div>
                  <p className={`text-2xl font-black ${strong}`}>{valor}</p>
                  <p className={`mt-1 text-xs ${muted}`}>{detalle}</p>
                </article>
              ))}
            </section>

            <section className={`mb-6 overflow-hidden rounded-2xl border ${card}`}>
              <div className="border-b border-slate-700/20 p-5">
                <h2 className={`text-lg font-black ${strong}`}>Comparación por sucursal</h2>
                <p className={`mt-1 text-xs ${muted}`}>Ventas y pedidos corresponden al período. El inventario es el último saldo registrado hasta la fecha final.</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1050px] text-sm">
                  <thead className={darkMode ? 'bg-slate-950 text-slate-400' : 'bg-gray-50 text-gray-600'}>
                    <tr>
                      {['Sucursal', 'Ventas (Bs)', 'Pollos vendidos', 'Pedidos', 'Entregados', 'Recibidos', 'Faltantes', 'Por recibir', 'Stock crudo'].map((titulo) => (
                        <th key={titulo} className="px-4 py-3 text-left text-xs font-bold">{titulo}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {resumenPorSucursal.map((fila) => (
                      <tr key={fila.id} className={`border-t ${darkMode ? 'border-slate-800' : 'border-gray-200'}`}>
                        <td className={`px-4 py-3 font-bold ${strong}`}>{fila.nombre}</td>
                        <td className="px-4 py-3">{fila.ventasBs.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td className="px-4 py-3">{fila.pollosVendidos.toLocaleString('es-BO')}</td>
                        <td className="px-4 py-3">{fila.pedidos.toLocaleString('es-BO')}</td>
                        <td className="px-4 py-3">{fila.entregados.toLocaleString('es-BO')}</td>
                        <td className="px-4 py-3">{fila.recibidos.toLocaleString('es-BO')}</td>
                        <td className="px-4 py-3">{fila.faltantes.toLocaleString('es-BO')}</td>
                        <td className="px-4 py-3">{fila.porRecibir.toLocaleString('es-BO')}</td>
                        <td className="px-4 py-3">{fila.stock === null ? '—' : fila.stock.toLocaleString('es-BO')}</td>
                      </tr>
                    ))}
                    {!resumenPorSucursal.length && (
                      <tr>
                        <td colSpan="9" className={`px-4 py-8 text-center ${muted}`}>
                          No hay sucursales asociadas a esta cuenta.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className={`overflow-hidden rounded-2xl border ${card}`}>
              <div className="border-b border-slate-700/20 p-5">
                <h2 className={`text-lg font-black ${strong}`}>Tendencia del período</h2>
                <p className={`mt-1 text-xs ${muted}`}>Ventas, pedidos y unidades vendidas {tendencia.length > 1 ? 'por día o semana' : 'del día'}.</p>
              </div>
              <div className="flex h-44 items-end gap-1 overflow-x-auto px-5 pt-5">
                {tendencia.map((item) => {
                  const maximo = Math.max(...tendencia.map((fila) => fila.pollosVendidos), 1);
                  const altura = Math.max((item.pollosVendidos / maximo) * 100, item.pollosVendidos ? 5 : 0);
                  return (
                    <div key={item.fecha} className="flex h-full min-w-8 flex-1 flex-col items-center justify-end gap-1">
                      <span className={`text-[9px] ${muted}`}>{item.pollosVendidos}</span>
                      <div className="w-full rounded-t-md bg-amber-500" style={{ height: `${altura}%` }} title={`${formatoFecha(item.fecha)}: ${item.pollosVendidos} pollos vendidos`} />
                      <span className={`text-[8px] ${muted}`}>{formatoFecha(item.fecha).slice(0, 5)}</span>
                    </div>
                  );
                })}
                {!tendencia.length && <p className={`m-auto text-sm ${muted}`}>No hay datos para mostrar en este período.</p>}
              </div>
              <div className="border-t border-slate-700/20 p-5">
                <h3 className={`mb-3 text-sm font-bold ${strong}`}>Detalle por día</h3>
                <p className={`mb-3 text-xs ${muted}`}>Solo se muestran días con ventas o pedidos registrados.</p>
                <div className="max-h-[28rem] overflow-auto">
                  <table className="w-full min-w-[600px] text-sm">
                    <thead className={`sticky top-0 ${darkMode ? 'bg-slate-950 text-slate-400' : 'bg-gray-50 text-gray-600'}`}>
                      <tr>
                        {['Fecha', 'Ventas (Bs)', 'Pollos vendidos', 'Pedidos'].map((titulo) => (
                          <th key={titulo} className="px-4 py-3 text-left text-xs font-bold">{titulo}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {resumenDiario.map((fila) => (
                        <tr key={fila.fecha} className={`border-t ${darkMode ? 'border-slate-800' : 'border-gray-200'}`}>
                          <td className={`px-4 py-3 font-semibold ${strong}`}>{formatoFecha(fila.fecha)}</td>
                          <td className="px-4 py-3">{fila.ventasBs.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                          <td className="px-4 py-3">{fila.pollosVendidos.toLocaleString('es-BO')}</td>
                          <td className="px-4 py-3">{fila.pedidos.toLocaleString('es-BO')}</td>
                        </tr>
                      ))}
                      {!resumenDiario.length && (
                        <tr>
                          <td colSpan="4" className={`px-4 py-8 text-center ${muted}`}>
                            No hay ventas ni pedidos en este período.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
