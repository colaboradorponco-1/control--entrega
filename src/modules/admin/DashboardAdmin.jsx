import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { adminRepository } from '../../repositories/AdminRepository';
import { authRepository } from '../../repositories/AuthRepository';
import { evidenciasRepository } from '../../repositories/evidenciasRepository';
import { pedidosRepository } from '../../repositories/pedidosRepository';
import { sucursalesRepository } from '../../repositories/sucursalesRepository';
import { exportarAExcel, exportarAPDF } from '../../utils/exportUtils';
import { stockCrudoActualSucursal } from '../../utils/inventarioSucursal';
import { useAutoDismiss } from '../../hooks/useAutoDismiss';
import { ArrowLeft, ChevronDown, ChevronUp, LogOut, ShieldCheck, TrendingUp, Package, Truck, DollarSign, RefreshCw, FileSpreadsheet, FileText, Sun, Moon, Users, MapPin, Crown, Route, ShoppingCart, AlertCircle, Search, Clock, Table, Boxes, Download, Eye, Loader2, Printer, X } from 'lucide-react';
import PanelNotificaciones from '../../components/PanelNotificaciones';
import GraficoTorta from '../../components/GraficoTorta';

const ETAPAS_TIEMPO = [
  { desde: 'PENDIENTE', hasta: 'APROBADO', label: 'Aprobación' },
  { desde: 'APROBADO', hasta: 'EN_PREPARACION', label: 'Inicio de preparación' },
  { desde: 'EN_PREPARACION', hasta: 'LISTO', label: 'Preparación' },
  { desde: 'LISTO', hasta: 'RECOGIDO', label: 'Despacho' },
  { desde: 'RECOGIDO', hasta: 'ENTREGADO', label: 'Entrega' },
];
const LIMITE_APROBACION_MS = 24 * 60 * 60 * 1000;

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

const sumarDias = (fecha, dias) => {
  const resultado = new Date(`${fecha}T00:00:00Z`);
  resultado.setUTCDate(resultado.getUTCDate() + dias);
  return resultado.toISOString().slice(0, 10);
};

const formatoFecha = (fecha) => {
  if (!fecha) return '—';
  const [año, mes, dia] = fecha.split('-');
  return `${dia}/${mes}/${año}`;
};

function FiltroPeriodoCompacto({
  titulo,
  nota,
  tipo,
  setTipo,
  dia,
  setDia,
  rangoDesde,
  setRangoDesde,
  rangoHasta,
  setRangoHasta,
  mes,
  setMes,
  año,
  setAño,
  darkMode,
  valido,
  error,
  sucursales,
  sucursalFiltro,
  setSucursalFiltro,
  limitarRango = false,
}) {
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';
  const inputClass = `h-8 w-full rounded-md border px-2.5 text-sm ${
    darkMode ? 'border-slate-700 bg-slate-950 text-white' : 'border-gray-300 bg-white text-gray-900'
  }`;
  const labelClass = `w-full sm:w-36 text-xs font-semibold ${muted}`;
  const tieneSucursales = Boolean(sucursales);

  return (
    <section className="mb-3 min-w-0">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h2 className={`text-sm font-bold ${darkMode ? 'text-white' : 'text-gray-900'}`}>{titulo}</h2>
        <p className={`text-xs ${muted}`}>{nota}</p>
      </div>
      <div className="mt-1 flex flex-wrap items-end gap-2">
        <label className={labelClass}>
          Período
          <select value={tipo} onChange={(event) => setTipo(event.target.value)} className={`mt-1 ${inputClass}`}>
            <option value="dia">Día</option>
            <option value="rango">Rango de fechas</option>
            <option value="mes">Mes</option>
            <option value="año">Año</option>
          </select>
        </label>

        {tipo === 'dia' && (
          <label className={labelClass}>
            Día
            <input type="date" value={dia} onChange={(event) => setDia(event.target.value)} className={`mt-1 ${inputClass}`} />
          </label>
        )}
        {tipo === 'rango' && (
          <>
            <label className={labelClass}>
              Desde
              <input
                type="date"
                value={rangoDesde}
                max={limitarRango ? rangoHasta || undefined : undefined}
                onChange={(event) => setRangoDesde(event.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
            <label className={labelClass}>
              Hasta
              <input
                type="date"
                value={rangoHasta}
                min={limitarRango ? rangoDesde || undefined : undefined}
                onChange={(event) => setRangoHasta(event.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
          </>
        )}
        {tipo === 'mes' && (
          <label className={labelClass}>
            Mes
            <input type="month" value={mes} onChange={(event) => setMes(event.target.value)} className={`mt-1 ${inputClass}`} />
          </label>
        )}
        {tipo === 'año' && (
          <label className={labelClass}>
            Año
            <input
              type="number"
              min="2000"
              max="2100"
              value={año}
              onChange={(event) => setAño(event.target.value)}
              className={`mt-1 ${inputClass}`}
            />
          </label>
        )}
        {tieneSucursales && (
          <label className={`w-full sm:w-48 text-xs font-semibold ${muted}`}>
            Sucursal
            <select
              value={sucursalFiltro}
              onChange={(event) => setSucursalFiltro(event.target.value)}
              className={`mt-1 ${inputClass}`}
            >
              <option value="TODAS">Todas las sucursales</option>
              {sucursales.map((sucursal) => (
                <option key={sucursal.id} value={String(sucursal.id)}>{sucursal.nombre}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {!valido && (
        <p role="alert" className="mt-2 text-xs font-semibold text-rose-500">
          {error}
        </p>
      )}
    </section>
  );
}

export default function DashboardAdmin() {
  const { perfil } = useAuth();
  const { darkMode, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const pedidoAviso = searchParams.get('pedido');
  const [recepciones, setRecepciones] = useState([]);
  const [despachos, setDespachos] = useState([]);
  const [inventario, setInventario] = useState(null);
  const [inventariosSucursales, setInventariosSucursales] = useState([]);
  const [sucursales, setSucursales] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [cargandoInventariosSucursales, setCargandoInventariosSucursales] = useState(false);
  const [recargaInventarios, setRecargaInventarios] = useState(0);
  const [busquedaDespacho, setBusquedaDespacho] = useState('');
  const [pedidosTiempos, setPedidosTiempos] = useState([]);
  const [cargandoTiempos, setCargandoTiempos] = useState(true);
  const [ahora, setAhora] = useState(0);
  const [hoy] = useState(fechaHoyBolivia);
  const [tipoPeriodo, setTipoPeriodo] = useState('mes');
  const [dia, setDia] = useState(hoy);
  const [rangoDesde, setRangoDesde] = useState(() => sumarDias(hoy, -6));
  const [rangoHasta, setRangoHasta] = useState(hoy);
  const [mes, setMes] = useState(hoy.slice(0, 7));
  const [año, setAño] = useState(hoy.slice(0, 4));
  const [tipoPeriodoTarjetas, setTipoPeriodoTarjetas] = useState('mes');
  const [diaTarjetas, setDiaTarjetas] = useState(hoy);
  const [rangoDesdeTarjetas, setRangoDesdeTarjetas] = useState(() => sumarDias(hoy, -6));
  const [rangoHastaTarjetas, setRangoHastaTarjetas] = useState(hoy);
  const [mesTarjetas, setMesTarjetas] = useState(hoy.slice(0, 7));
  const [añoTarjetas, setAñoTarjetas] = useState(hoy.slice(0, 4));
  const [sucursalFiltro, setSucursalFiltro] = useState('TODAS');
  const [mostrarTodasSucursales, setMostrarTodasSucursales] = useState(false);

  useEffect(() => {
    const actualizarAhora = () => setAhora(Date.now());
    actualizarAhora();
    const intervalo = window.setInterval(actualizarAhora, 60_000);
    return () => window.clearInterval(intervalo);
  }, []);
  const [errorSucursales, setErrorSucursales] = useState('');
  const [errorInventariosSucursales, setErrorInventariosSucursales] = useState('');
  const [despachoAbierto, setDespachoAbierto] = useState(null);
  const [cargandoReporteDespacho, setCargandoReporteDespacho] = useState(null);
  const [errorReporteDespacho, setErrorReporteDespacho] = useState('');
  useAutoDismiss(errorSucursales, setErrorSucursales, '');
  useAutoDismiss(errorInventariosSucursales, setErrorInventariosSucursales, '');
  useAutoDismiss(errorReporteDespacho, setErrorReporteDespacho, '');
  const [descargandoEvidencia, setDescargandoEvidencia] = useState(null);
  const pedidoAvisoProcesado = useRef(null);

  const periodo = useMemo(() => {
    if (tipoPeriodo === 'dia') return { desde: dia, hasta: dia };
    if (tipoPeriodo === 'rango') return { desde: rangoDesde, hasta: rangoHasta };
    if (tipoPeriodo === 'año') return { desde: `${año}-01-01`, hasta: `${año}-12-31` };
    if (!/^\d{4}-\d{2}$/.test(mes)) return { desde: '', hasta: '' };
    const [añoMes, mesNumero] = mes.split('-').map(Number);
    const ultimoDia = new Date(añoMes, mesNumero, 0).getDate();
    return { desde: `${mes}-01`, hasta: `${mes}-${String(ultimoDia).padStart(2, '0')}` };
  }, [tipoPeriodo, dia, rangoDesde, rangoHasta, mes, año]);
  const rangoValido = /^\d{4}-\d{2}-\d{2}$/.test(periodo.desde)
    && /^\d{4}-\d{2}-\d{2}$/.test(periodo.hasta)
    && periodo.desde <= periodo.hasta;
  const periodoTarjetas = useMemo(() => {
    if (tipoPeriodoTarjetas === 'dia') {
      return { desde: diaTarjetas, hasta: diaTarjetas };
    }
    if (tipoPeriodoTarjetas === 'rango') {
      return { desde: rangoDesdeTarjetas, hasta: rangoHastaTarjetas };
    }
    if (tipoPeriodoTarjetas === 'año') {
      return { desde: `${añoTarjetas}-01-01`, hasta: `${añoTarjetas}-12-31` };
    }
    if (!/^\d{4}-\d{2}$/.test(mesTarjetas)) {
      return { desde: '', hasta: '' };
    }
    const [añoMes, mesNumero] = mesTarjetas.split('-').map(Number);
    const ultimoDia = new Date(añoMes, mesNumero, 0).getDate();
    return {
      desde: `${mesTarjetas}-01`,
      hasta: `${mesTarjetas}-${String(ultimoDia).padStart(2, '0')}`,
    };
  }, [
    tipoPeriodoTarjetas,
    diaTarjetas,
    rangoDesdeTarjetas,
    rangoHastaTarjetas,
    mesTarjetas,
    añoTarjetas,
  ]);
  const rangoTarjetasValido = /^\d{4}-\d{2}-\d{2}$/.test(periodoTarjetas.desde)
    && /^\d{4}-\d{2}-\d{2}$/.test(periodoTarjetas.hasta)
    && periodoTarjetas.desde <= periodoTarjetas.hasta;
  const periodoMovimientoTexto = rangoValido
    ? `${formatoFecha(periodo.desde)} al ${formatoFecha(periodo.hasta)}`
    : 'Período no válido';
  const periodoPlantaTexto = rangoTarjetasValido
    ? `${formatoFecha(periodoTarjetas.desde)} al ${formatoFecha(periodoTarjetas.hasta)}`
    : 'Período no válido';

  const cargarMétricas = useCallback(async () => {
    try {
      setCargando(true);
      const [resRecepciones, resDespachos, resInv] = await Promise.all([
        adminRepository.obtenerResumenRecepciones(),
        adminRepository.obtenerResumenDespachos(),
        adminRepository.obtenerInventarioPlanta(),
      ]);

      setRecepciones(resRecepciones || []);
      setDespachos(resDespachos || []);
      setInventario(resInv);
    } catch (err) {
      console.error('Error al cargar métricas de administración:', err);
    } finally {
      setCargando(false);
    }
  }, []);

  const abrirReporteDespacho = useCallback(async (despacho) => {
    setCargandoReporteDespacho(despacho.id);
    setErrorReporteDespacho('');
    try {
      const rutas = [
        { nombre: 'Foto de carga 1', ruta: despacho.foto_url },
        ...(Array.isArray(despacho.fotos_extra) ? despacho.fotos_extra : [])
          .map((ruta, indice) => ({ nombre: `Foto de carga ${indice + 2}`, ruta })),
        { nombre: 'Firma de autorización', ruta: despacho.firma_url },
      ].filter((evidencia) => evidencia.ruta);

      const evidencias = await Promise.all(rutas.map(async (evidencia) => ({
        ...evidencia,
        url: /^https?:\/\//i.test(evidencia.ruta)
          ? evidencia.ruta
          : await evidenciasRepository.url(evidencia.ruta),
      })));
      setDespachoAbierto({ ...despacho, evidencias });
    } catch (err) {
      setErrorReporteDespacho(err.message || 'No se pudieron cargar las fotos del despacho.');
      setDespachoAbierto({ ...despacho, evidencias: [] });
    } finally {
      setCargandoReporteDespacho(null);
    }
  }, []);

  const descargarEvidenciaDespacho = useCallback(async (evidencia) => {
    if (!despachoAbierto) return;
    setDescargandoEvidencia(evidencia.ruta);
    setErrorReporteDespacho('');
    try {
      const url = /^https?:\/\//i.test(evidencia.ruta)
        ? evidencia.ruta
        : await evidenciasRepository.url(evidencia.ruta);
      const respuesta = await fetch(url);
      if (!respuesta.ok) throw new Error('No se pudo descargar esta evidencia.');
      const archivo = URL.createObjectURL(await respuesta.blob());
      const enlace = document.createElement('a');
      const etiqueta = evidencia.nombre.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const extension = evidencia.ruta.match(/\.(png|jpe?g|webp)$/i)?.[1] || 'jpg';
      enlace.href = archivo;
      enlace.download = `despacho-pedido-${despachoAbierto.pedido_id || despachoAbierto.id}-${etiqueta}.${extension}`;
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      window.setTimeout(() => URL.revokeObjectURL(archivo), 1000);
    } catch (err) {
      setErrorReporteDespacho(err.message || 'No se pudo descargar esta evidencia.');
    } finally {
      setDescargandoEvidencia(null);
    }
  }, [despachoAbierto]);

  useEffect(() => {
    cargarMétricas();
  }, [cargarMétricas]);

  useEffect(() => {
    if (!pedidoAviso || !despachos.length || pedidoAvisoProcesado.current === pedidoAviso) return;
    const despacho = despachos.find((registro) => String(registro.pedido_id) === String(pedidoAviso));
    if (!despacho) return;
    pedidoAvisoProcesado.current = pedidoAviso;
    abrirReporteDespacho(despacho);
  }, [pedidoAviso, despachos, abrirReporteDespacho]);

  useEffect(() => {
    let vigente = true;
    const cargarSucursales = async () => {
      try {
        const lista = await sucursalesRepository.listar();
        if (vigente) {
          setSucursales(lista || []);
          setErrorSucursales('');
        }
      } catch (err) {
        console.error('Error al cargar sucursales para los filtros:', err);
        if (vigente) setErrorSucursales('No se pudieron cargar las sucursales. Puedes consultar todas sin ese filtro.');
      }
    };

    cargarSucursales();
    return () => {
      vigente = false;
    };
  }, []);

  useEffect(() => {
    let vigente = true;
    const cargarInventarios = async () => {
      if (!rangoValido || !sucursales.length) {
        setInventariosSucursales([]);
        setCargandoInventariosSucursales(false);
        setErrorInventariosSucursales('');
        return;
      }

      try {
        setCargandoInventariosSucursales(true);
        setInventariosSucursales([]);
        setErrorInventariosSucursales('');
        const lista = await adminRepository.obtenerInventariosSucursales(
          sucursales.map((sucursal) => sucursal.id),
          periodo.hasta,
        );
        if (vigente) {
          setInventariosSucursales(lista);
          setErrorInventariosSucursales('');
        }
      } catch (err) {
        console.error('Error al cargar los inventarios de sucursales:', err);
        if (vigente) setErrorInventariosSucursales('No se pudo cargar el último saldo de pollo crudo de las sucursales.');
      } finally {
        if (vigente) setCargandoInventariosSucursales(false);
      }
    };

    cargarInventarios();
    return () => {
      vigente = false;
    };
  }, [sucursales, periodo.hasta, rangoValido, recargaInventarios]);

  const cargarTiempos = useCallback(async ({ silencioso = false } = {}) => {
    try {
      if (!silencioso) setCargandoTiempos(true);
      const lista = await pedidosRepository.listar();
      setPedidosTiempos(lista);
    } catch (err) {
      console.error('No se pudieron cargar los tiempos por etapa:', err);
    } finally {
      if (!silencioso) setCargandoTiempos(false);
    }
  }, []);

  useEffect(() => {
    cargarTiempos();
  }, [cargarTiempos]);

  const recepcionesFiltradas = useMemo(
    () => rangoTarjetasValido
      ? recepciones.filter((recepcion) => (
        recepcion.fecha >= periodoTarjetas.desde
        && recepcion.fecha <= periodoTarjetas.hasta
      ))
      : [],
    [recepciones, rangoTarjetasValido, periodoTarjetas.desde, periodoTarjetas.hasta],
  );
  const recepcionesTarjetas = recepcionesFiltradas;

  const despachosPeriodo = useMemo(
    () => despachos.filter((despacho) => rangoValido
      && despacho.fecha >= periodo.desde
      && despacho.fecha <= periodo.hasta
      && (sucursalFiltro === 'TODAS' || String(despacho.sucursal_id) === sucursalFiltro)),
    [despachos, rangoValido, periodo.desde, periodo.hasta, sucursalFiltro],
  );

  const despachosFiltrados = useMemo(() => {
    const q = busquedaDespacho.trim().toLowerCase();
    return despachosPeriodo.filter((d) => {
      if (!q) return true;
      return (
        (d.sucursales?.nombre || '').toLowerCase().includes(q) ||
        (d.sucursales?.sector || '').toLowerCase().includes(q) ||
        String(d.fecha || '').includes(q)
      );
    });
  }, [despachosPeriodo, busquedaDespacho]);

  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';

  const sucursalesVisibles = useMemo(
    () => sucursalFiltro === 'TODAS'
      ? sucursales
      : sucursales.filter((sucursal) => String(sucursal.id) === sucursalFiltro),
    [sucursales, sucursalFiltro],
  );
  const resumenPorSucursal = useMemo(() => sucursalesVisibles.map((sucursal) => {
    const movimientos = despachosPeriodo.filter(
      (despacho) => String(despacho.sucursal_id) === String(sucursal.id),
    );
    const inventarioSucursal = inventariosSucursales.find(
      (inventarioDiario) => String(inventarioDiario.sucursal_id) === String(sucursal.id),
    );
    return {
      ...sucursal,
      kilosDespachados: movimientos.reduce((total, movimiento) => total + Number(movimiento.kilos || 0), 0),
      unidadesDespachadas: movimientos.reduce((total, movimiento) => total + Number(movimiento.unidades || 0), 0),
      stockCrudo: inventarioSucursal ? stockCrudoActualSucursal(inventarioSucursal) : null,
    };
  }), [sucursalesVisibles, despachosPeriodo, inventariosSucursales]);
  const sucursalesMostradas = mostrarTodasSucursales
    ? resumenPorSucursal
    : resumenPorSucursal.slice(0, 4);

  const pedidosTiemposFiltrados = useMemo(() => pedidosTiempos.filter((pedido) => {
    const fechaPedido = pedido.fecha || pedido.creado_en?.slice(0, 10) || '';
    return rangoValido
      && fechaPedido >= periodo.desde
      && fechaPedido <= periodo.hasta
      && (sucursalFiltro === 'TODAS' || String(pedido.sucursal_id) === sucursalFiltro);
  }), [pedidosTiempos, rangoValido, periodo.desde, periodo.hasta, sucursalFiltro]);

  const datosSucursales = useMemo(() => {
    const agrupar = despachosPeriodo.reduce((acc, d) => {
      const nombre = d.sucursales?.nombre || 'N/D';
      acc[nombre] = (acc[nombre] || 0) + Number(d.kilos || 0);
      return acc;
    }, {});
    return Object.keys(agrupar).map((nombre) => ({ nombre, kilos: agrupar[nombre] }))
      .filter((dato) => dato.kilos > 0)
      .sort((a, b) => b.kilos - a.kilos);
  }, [despachosPeriodo]);

  const datosProveedores = useMemo(() => {
    const agrupar = recepcionesFiltradas.reduce((acc, recepcion) => {
      const nombre = recepcion.proveedores?.nombre || 'N/D';
      acc[nombre] = (acc[nombre] || 0) + Number(recepcion.kilos || 0);
      return acc;
    }, {});
    return Object.keys(agrupar).map((nombre) => ({ nombre, kilos: agrupar[nombre] }))
      .filter((dato) => dato.kilos > 0)
      .sort((a, b) => b.kilos - a.kilos);
  }, [recepcionesFiltradas]);

  // Tiempos por etapa: se mide el tiempo entre estados y se promedia.
  // Aprobación, además, solo se marca atrasada cuando un pedido supera 24 h.
  const tiemposPorEtapa = useMemo(() => {
    const acumulado = ETAPAS_TIEMPO.map((etapa) => ({ ...etapa, muestras: [], promedio: 0 }));
    const porEtapa = Object.fromEntries(acumulado.map((e) => [e.label, e]));
    let aprobacionesFueraDePlazo = 0;

    for (const pedido of pedidosTiemposFiltrados) {
      const eventos = [...(pedido.historial_estado || [])].sort(
        (a, b) => new Date(a.cambiado_en) - new Date(b.cambiado_en)
      );
      const fechaDe = (estado) => {
        const ev = eventos.find((e) => e.estado === estado);
        return ev ? new Date(ev.cambiado_en).getTime() : null;
      };
      const inicioAprobacion = fechaDe('PENDIENTE');
      const finAprobacion = fechaDe('APROBADO');
      const duracionAprobacion = inicioAprobacion == null
        ? null
        : finAprobacion != null
          ? finAprobacion - inicioAprobacion
          : pedido.estado === 'PENDIENTE'
            ? ahora - inicioAprobacion
            : null;
      if (duracionAprobacion > LIMITE_APROBACION_MS) aprobacionesFueraDePlazo += 1;

      for (const etapa of ETAPAS_TIEMPO) {
        const inicio = fechaDe(etapa.desde);
        const fin = fechaDe(etapa.hasta);
        if (inicio != null && fin != null && fin >= inicio) {
          porEtapa[etapa.label].muestras.push(fin - inicio);
        }
      }
    }

    const resultado = acumulado.map((etapa) => {
      const { muestras } = etapa;
      const promedioMs = muestras.length
        ? muestras.reduce((a, b) => a + b, 0) / muestras.length
        : 0;
      return {
        label: etapa.label,
        muestras: muestras.length,
        promedioMs,
        horas: promedioMs / (1000 * 60 * 60),
      };
    });

    const maxHoras = Math.max(0, ...resultado.map((r) => r.horas));
    return {
      etapas: resultado,
      maxHoras,
      cuelloBotella: resultado.find((r) => r.muestras > 0 && r.horas === maxHoras) || null,
      aprobacionesFueraDePlazo,
    };
  }, [pedidosTiemposFiltrados, ahora]);

  const formatearHoras = (horas) => {
    if (!horas) return '—';
    if (horas < 1) return `${Math.round(horas * 60)} min`;
    if (horas < 24) return `${horas.toFixed(1)} h`;
    return `${(horas / 24).toFixed(1)} d`;
  };

  const totalKilosComprados = recepcionesTarjetas.reduce((acc, r) => acc + Number(r.kilos || 0), 0);
  const totalUnidadesCompradas = recepcionesTarjetas.reduce((acc, r) => acc + Number(r.unidades || 0), 0);
  const totalMontoGasto = recepcionesTarjetas.reduce((acc, r) => acc + Number(r.total_monto || 0), 0);

  const totalKilosDespachados = despachosPeriodo.reduce((acc, d) => acc + Number(d.kilos || 0), 0);
  const despachosSinKilos = despachosPeriodo.filter((d) => d.kilos == null).length;
  const totalUnidadesDespachadas = despachosPeriodo.reduce((acc, d) => acc + Number(d.unidades || 0), 0);
  const fechaUltimoInventario = inventario?.fecha
    ? String(inventario.fecha).split('-').reverse().join('/')
    : null;

  const exportarRecepcionesExcel = () => {
    const datos = recepcionesFiltradas.map(r => ({
      Fecha: r.fecha,
      Proveedor: r.proveedores?.nombre || 'N/D',
      Unidades: r.unidades,
      Kilos: r.kilos,
      'Total (Bs)': r.total_monto
    }));
    exportarAExcel(datos, 'Reporte_Recepciones');
  };

  const exportarRecepcionesPDF = () => {
    const columnas = ['Fecha', 'Proveedor', 'Unidades', 'Kilos', 'Total (Bs)'];
    const filas = recepcionesFiltradas.map(r => [
      r.fecha,
      r.proveedores?.nombre || 'N/D',
      r.unidades,
      `${r.kilos} kg`,
      `Bs ${r.total_monto}`
    ]);
    exportarAPDF(columnas, filas, 'Reporte General de Recepciones', 'Reporte_Recepciones');
  };

  const exportarDespachosExcel = () => {
    const datos = despachosFiltrados.map(d => ({
      Fecha: d.fecha,
      Sucursal: d.sucursales?.nombre || 'N/D',
      Sector: d.sucursales?.sector || 'N/D',
      Unidades: d.unidades,
      'Kilos registrados': d.kilos == null ? 'Sin registro histórico' : d.kilos
    }));
    exportarAExcel(datos, 'Reporte_Despachos');
  };

  const exportarDespachosPDF = () => {
    const columnas = ['Fecha', 'Sucursal', 'Sector', 'Unidades', 'Kilos registrados'];
    const filas = despachosFiltrados.map(d => [
      d.fecha,
      d.sucursales?.nombre || 'N/D',
      d.sucursales?.sector || 'N/D',
      `${d.unidades} u`,
      d.kilos == null ? 'Sin registro histórico' : `${d.kilos} kg`
    ]);
    exportarAPDF(columnas, filas, 'Reporte General de Despachos', 'Reporte_Despachos');
  };

  return (
    <div className={`min-h-screen p-4 md:p-8 transition-colors duration-300 ${darkMode ? 'bg-slate-950 text-slate-100' : 'bg-gray-100 text-gray-900'}`}>
      {/* Encabezado */}
      <div className={`relative z-50 flex flex-col md:flex-row justify-between items-start md:items-center p-6 rounded-2xl shadow-xl mb-8 gap-4 border transition-colors duration-300 ${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200'}`}>
        <div>
          <div className="flex items-center gap-2 text-amber-500 font-semibold text-xs uppercase tracking-wider mb-1">
            {['superadministrador', 'superadmin'].includes(perfil?.roles?.nombre) ? <Crown size={16} /> : <ShieldCheck size={16} />}
            {['superadministrador', 'superadmin'].includes(perfil?.roles?.nombre)
              ? 'Panel exclusivo de Superadmin'
              : 'Panel de Control Administrativo'}
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight">Sistema de Control Avícola</h1>
          <p className={`text-sm mt-1 ${darkMode ? 'text-slate-400' : 'text-gray-500'}`}>
            Bienvenido, <span className={`font-medium ${darkMode ? 'text-slate-200' : 'text-gray-700'}`}>{perfil?.nombre_completo || 'Administrador'}</span>
          </p>
        </div>
        <div className="flex items-center gap-3 w-full md:w-auto flex-wrap">
          <button
            onClick={() => navigate('/panel')}
            className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm font-semibold text-amber-500 transition hover:bg-amber-500/20"
          >
            <ArrowLeft size={16} /> <span className="hidden sm:inline">Panel principal</span>
          </button>
          {/* Botón Tema */}
          <button
            onClick={toggleTheme}
            className={`p-2.5 rounded-xl border transition flex items-center justify-center ${darkMode ? 'bg-slate-800 border-slate-700 text-amber-400 hover:bg-slate-700' : 'bg-gray-100 border-gray-300 text-amber-600 hover:bg-gray-200'}`}
            title="Cambiar Modo Oscuro / Claro"
          >
            {darkMode ? <Sun size={18} /> : <Moon size={18} />}
          </button>

          {['administrador', 'superadministrador', 'superadmin'].includes(perfil?.roles?.nombre) && (
            <PanelNotificaciones
              titulo="Avisos de pedidos recibidos"
              rutaBandeja="/notificaciones"
              rutaPedido="/admin"
            />
          )}

          <button
            onClick={() => navigate('/sucursales')}
            className="flex items-center gap-2 bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 text-purple-500 px-3 md:px-4 py-2.5 rounded-xl text-sm font-semibold transition"
          >
            <MapPin size={16} /> <span className="hidden lg:inline">Sucursales</span>
          </button>
          <button
            onClick={() => navigate('/inventarios-sucursales')}
            className="flex items-center gap-2 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-600 px-3 md:px-4 py-2.5 rounded-xl text-sm font-semibold transition"
          >
            <Boxes size={16} /> <span className="hidden lg:inline">Inventario diario</span>
          </button>
          {['administrador', 'superadministrador', 'superadmin'].includes(perfil?.roles?.nombre) && (
            <button
              onClick={() => navigate('/admin/pedidos')}
              className="flex items-center gap-2 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-600 px-3 md:px-4 py-2.5 rounded-xl text-sm font-semibold transition"
            >
              <ShoppingCart size={16} /> <span className="hidden lg:inline">Pedidos</span>
            </button>
          )}
          <button
            onClick={() => navigate('/duenos')}
            className="flex items-center gap-2 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-500 px-3 md:px-4 py-2.5 rounded-xl text-sm font-semibold transition"
          >
            <Crown size={16} /> <span className="hidden lg:inline">Dueños</span>
          </button>
          <button
            onClick={() => navigate('/proveedores')}
            className="flex items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/15 px-3 py-2.5 text-sm font-semibold text-cyan-600 transition hover:bg-cyan-500/25"
          >
            <Truck size={16} /> <span className="hidden lg:inline">Proveedores</span>
          </button>
          {['superadministrador', 'superadmin'].includes(perfil?.roles?.nombre) && (
            <button
              onClick={() => navigate('/rutas')}
              className="flex items-center gap-2 bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 text-blue-500 px-3 md:px-4 py-2.5 rounded-xl text-sm font-semibold transition"
            >
              <Route size={16} /> <span className="hidden lg:inline">Rutas</span>
            </button>
          )}
          <button
            onClick={() => navigate('/usuarios')}
            className="flex items-center gap-2 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-500 px-3 md:px-4 py-2.5 rounded-xl text-sm font-semibold transition"
          >
            <Users size={16} /> <span className="hidden sm:inline">Usuarios</span>
          </button>
          <button
            onClick={() => navigate('/auditoria')}
            className="flex items-center gap-2 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-500 px-3 md:px-4 py-2.5 rounded-xl text-sm font-semibold transition"
          >
            <Table size={16} /> <span className="hidden lg:inline">Auditoría</span>
          </button>
          <button
            onClick={() => {
              cargarMétricas();
              setRecargaInventarios((valor) => valor + 1);
            }}
            disabled={cargando || cargandoInventariosSucursales}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border transition ${darkMode ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-gray-200 border-gray-300 text-gray-800 hover:bg-gray-300'}`}
          >
            <RefreshCw size={16} className={cargando || cargandoInventariosSucursales ? 'animate-spin' : ''} /> Actualizar
          </button>
          <button
            onClick={() => authRepository.logout()}
            className="flex items-center gap-2 bg-red-950/50 hover:bg-red-900/60 border border-red-800/50 text-red-300 px-4 py-2.5 rounded-xl text-sm font-semibold transition"
          >
            <LogOut size={16} /> Salir
          </button>
        </div>
      </div>

      <FiltroPeriodoCompacto
        titulo="Recepciones de planta"
        nota="Afecta recepciones, inversión y gráfico de proveedores."
        tipo={tipoPeriodoTarjetas}
        setTipo={setTipoPeriodoTarjetas}
        dia={diaTarjetas}
        setDia={setDiaTarjetas}
        rangoDesde={rangoDesdeTarjetas}
        setRangoDesde={setRangoDesdeTarjetas}
        rangoHasta={rangoHastaTarjetas}
        setRangoHasta={setRangoHastaTarjetas}
        mes={mesTarjetas}
        setMes={setMesTarjetas}
        año={añoTarjetas}
        setAño={setAñoTarjetas}
        darkMode={darkMode}
        valido={rangoTarjetasValido}
        error="La fecha inicial no puede ser posterior a la fecha final."
        limitarRango
      />

      {/* Tarjetas KPI */}
        <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <div className={`min-w-0 rounded-2xl border p-4 shadow-xl transition-colors duration-300 sm:p-5 xl:p-6 ${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200'}`}>
          <div className="flex justify-between items-center mb-3">
            <span className={`text-xs uppercase tracking-wider font-bold ${darkMode ? 'text-slate-400' : 'text-gray-500'}`}>Ingresado en período</span>
            <div className="p-2.5 bg-amber-500/10 text-amber-500 rounded-xl"><Package size={22} /></div>
          </div>
          <div className={`text-2xl font-black tracking-tight sm:text-3xl ${darkMode ? 'text-white' : 'text-gray-900'}`}>{totalKilosComprados.toLocaleString()} <span className="text-lg font-bold text-amber-500">kg</span></div>
          <div className={`text-xs mt-1 font-medium ${darkMode ? 'text-slate-400' : 'text-gray-500'}`}>{totalUnidadesCompradas.toLocaleString()} unidades</div>
          <div className={`text-[11px] mt-2 ${muted}`}>Período de recepciones: {periodoPlantaTexto}</div>
        </div>

        <div className={`min-w-0 rounded-2xl border p-4 shadow-xl transition-colors duration-300 sm:p-5 xl:p-6 ${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200'}`}>
          <div className="flex justify-between items-center mb-3">
            <span className={`text-xs uppercase tracking-wider font-bold ${darkMode ? 'text-slate-400' : 'text-gray-500'}`}>Inversión en período</span>
            <div className="p-2.5 bg-emerald-500/10 text-emerald-500 rounded-xl"><DollarSign size={22} /></div>
          </div>
          <div className="text-2xl font-black text-emerald-500 tracking-tight sm:text-3xl">Bs {totalMontoGasto.toLocaleString()}</div>
          <div className={`text-[11px] mt-2 ${muted}`}>Período de planta: {periodoPlantaTexto}</div>
        </div>

        <div className={`min-w-0 rounded-2xl border p-4 shadow-xl transition-colors duration-300 sm:p-5 xl:p-6 ${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200'}`}>
          <div className="flex justify-between items-center mb-3">
            <span className={`text-xs uppercase tracking-wider font-bold ${darkMode ? 'text-slate-400' : 'text-gray-500'}`}>Stock de planta (kg estimados) · no depende del período</span>
            <div className="p-2.5 bg-purple-500/10 text-purple-500 rounded-xl"><TrendingUp size={22} /></div>
          </div>
          <div className={`text-2xl font-black tracking-tight sm:text-3xl ${darkMode ? 'text-white' : 'text-gray-900'}`}>
            {inventario ? `${Number(inventario.kilos_saldo || 0).toLocaleString()} ` : '0 '}
            <span className="text-lg font-bold text-purple-500">kg</span>
          </div>
          <div className={`text-xs mt-1 font-medium ${darkMode ? 'text-slate-400' : 'text-gray-500'}`}>
            {inventario ? `${inventario.unidades_saldo} unidades` : 'Sin stock'}
          </div>
          <div className={`text-[11px] mt-2 ${muted}`}>
            {fechaUltimoInventario ? `Último registro: ${fechaUltimoInventario}` : 'Saldo del último registro de inventario'}
          </div>
        </div>
      </div>

      <FiltroPeriodoCompacto
        titulo="Despachos por sucursal"
        nota="Afecta despachos, pedidos, gráfico y resumen por sucursal."
        tipo={tipoPeriodo}
        setTipo={setTipoPeriodo}
        dia={dia}
        setDia={setDia}
        rangoDesde={rangoDesde}
        setRangoDesde={setRangoDesde}
        rangoHasta={rangoHasta}
        setRangoHasta={setRangoHasta}
        mes={mes}
        setMes={setMes}
        año={año}
        setAño={setAño}
        darkMode={darkMode}
        valido={rangoValido}
        error="La fecha inicial no puede ser posterior a la fecha final."
        sucursales={sucursales}
        sucursalFiltro={sucursalFiltro}
        setSucursalFiltro={setSucursalFiltro}
      />
      <div className={`-mt-2 mb-3 flex flex-wrap items-baseline gap-x-2 text-sm ${muted}`}>
        <span>Kilos contabilizados en despachos del período:</span>
        <strong className={darkMode ? 'text-white' : 'text-gray-900'}>
          {totalKilosDespachados.toLocaleString('es-BO', { maximumFractionDigits: 2 })} kg
        </strong>
        <span>({totalUnidadesDespachadas.toLocaleString()} unidades)</span>
      </div>
      <p className={`-mt-2 mb-4 text-xs ${muted}`}>
        Los nuevos despachos usan una equivalencia promedio, no el peso real de cada ave.
        {despachosSinKilos > 0 && ` ${despachosSinKilos} despachos históricos sin kilos registrados no se incluyen en el total.`}
      </p>

      <section className="min-w-0 rounded-2xl border border-transparent bg-transparent p-0 shadow-none">
        <div className="mb-3">
          <h2 className={`text-base font-bold ${darkMode ? 'text-white' : 'text-gray-900'}`}>Resumen por sucursal</h2>
          <p className={`mt-1 text-[11px] ${muted}`}>
            Kilos registrados y unidades despachados en el período; stock estimado de pollo crudo según el último inventario hasta {formatoFecha(periodo.hasta)}.
          </p>
        </div>
        {errorInventariosSucursales && (
          <p role="alert" className="mb-3 rounded-lg bg-rose-500/10 p-2 text-xs text-rose-500">
            {errorInventariosSucursales}
          </p>
        )}
        {!rangoValido ? (
          <p className={`py-4 text-center text-sm ${muted}`}>Selecciona un período válido para consultar las sucursales.</p>
        ) : errorSucursales ? (
          <p role="alert" className="py-4 text-center text-sm text-rose-500">{errorSucursales}</p>
        ) : resumenPorSucursal.length > 0 ? (
          <>
            <div id="resumen-sucursales-grid" className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {sucursalesMostradas.map((sucursal) => (
              <article
                key={sucursal.id}
                className={`min-w-0 rounded-xl border p-3 shadow-sm transition duration-200 ease-out hover:-translate-y-1 hover:shadow-lg ${darkMode ? 'border-slate-700/70 bg-slate-900 shadow-black/10 hover:border-slate-600' : 'border-gray-200 bg-white shadow-gray-900/5 hover:border-amber-300'}`}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className={`truncate text-sm font-bold ${darkMode ? 'text-white' : 'text-gray-900'}`}>{sucursal.nombre}</h3>
                    <p className={`text-[11px] ${muted}`}>{sucursal.sector || 'Sin sector'}</p>
                  </div>
                  <MapPin size={15} className="shrink-0 text-amber-500" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className={`min-w-0 rounded-lg p-2 ${darkMode ? 'bg-slate-950/55' : 'bg-gray-50'}`}>
                    <p className={`text-[9px] font-bold uppercase leading-tight ${muted}`}>Kilos contabilizados</p>
                    <p className={`mt-1 text-base font-black ${darkMode ? 'text-white' : 'text-gray-900'}`}>
                      {sucursal.kilosDespachados.toLocaleString('es-BO', { maximumFractionDigits: 2 })} kg
                    </p>
                  </div>
                  <div className={`min-w-0 rounded-lg p-2 ${darkMode ? 'bg-slate-950/55' : 'bg-gray-50'}`}>
                    <p className={`text-[9px] font-bold uppercase leading-tight ${muted}`}>Unidades enviadas</p>
                    <p className={`mt-1 text-base font-black ${darkMode ? 'text-white' : 'text-gray-900'}`}>
                      {sucursal.unidadesDespachadas.toLocaleString('es-BO')}
                    </p>
                  </div>
                  <div className={`col-span-2 flex min-w-0 items-center justify-between rounded-lg p-2 ${darkMode ? 'bg-slate-950/55' : 'bg-gray-50'}`}>
                    <div>
                      <p className={`text-[9px] font-bold uppercase leading-tight ${muted}`}>Pollos crudos que quedan</p>
                      <p className="mt-1 text-base font-black text-purple-500">
                        {sucursal.stockCrudo === null
                          ? cargandoInventariosSucursales ? 'Consultando…' : 'Sin registro'
                          : sucursal.stockCrudo.toLocaleString('es-BO')}
                      </p>
                    </div>
                    <Boxes size={16} className="ml-1 shrink-0 text-purple-500" />
                  </div>
                </div>
              </article>
              ))}
            </div>
            {resumenPorSucursal.length > 4 && (
              <button
                type="button"
                aria-expanded={mostrarTodasSucursales}
                aria-controls="resumen-sucursales-grid"
                onClick={() => setMostrarTodasSucursales((mostrar) => !mostrar)}
                className={`mt-4 inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition ${
                  darkMode
                    ? 'border-slate-700 text-amber-300 hover:border-amber-500 hover:bg-slate-900'
                    : 'border-gray-300 text-amber-700 hover:border-amber-500 hover:bg-white'
                }`}
              >
                {mostrarTodasSucursales ? 'Ver menos' : 'Ver más sucursales'}
                {mostrarTodasSucursales ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
              </button>
            )}
          </>
        ) : cargandoInventariosSucursales ? (
          <p className={`py-4 text-center text-sm ${muted}`}>Cargando inventarios de sucursales...</p>
        ) : (
          <p className={`py-4 text-center text-sm ${muted}`}>No hay sucursales disponibles para mostrar.</p>
        )}
      </section>

      {/* Tiempos por etapa y cuellos de botella */}
      <div className={`mb-8 min-w-0 rounded-2xl border p-4 shadow-xl sm:p-6 ${darkMode ? 'border-slate-800 bg-slate-900' : 'border-gray-200 bg-white'}`}>
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-gray-700/20 pb-4">
          <div>
            <h2 className={`flex items-center gap-2 text-lg font-bold ${darkMode ? 'text-white' : 'text-gray-900'}`}>
              <Clock className="text-amber-500" size={20} /> Tiempos por etapa
            </h2>
            <p className={`mt-1 text-xs ${darkMode ? 'text-slate-400' : 'text-gray-500'}`}>
              Duración promedio según el historial; la aprobación solo se marca atrasada si un pedido supera 24 h.
            </p>
          </div>
          {tiemposPorEtapa.aprobacionesFueraDePlazo > 0 && (
            <span className="flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-500">
              <AlertCircle size={14} /> Aprobación fuera de plazo: {tiemposPorEtapa.aprobacionesFueraDePlazo} {tiemposPorEtapa.aprobacionesFueraDePlazo === 1 ? 'pedido' : 'pedidos'} (&gt;24 h)
            </span>
          )}
          {tiemposPorEtapa.cuelloBotella?.horas > 0
            && tiemposPorEtapa.cuelloBotella.label !== 'Aprobación' && (
              <span className="flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-500">
                <AlertCircle size={14} /> Cuello de botella: {tiemposPorEtapa.cuelloBotella.label} ({formatearHoras(tiemposPorEtapa.cuelloBotella.horas)})
              </span>
            )}
        </div>

        {cargandoTiempos && pedidosTiempos.length === 0 ? (
          <p className={`py-6 text-center text-sm ${darkMode ? 'text-slate-400' : 'text-gray-500'}`}>
            Calculando tiempos...
          </p>
        ) : (
          <div className="space-y-3">
            {tiemposPorEtapa.etapas.map((etapa) => {
              const pct = tiemposPorEtapa.maxHoras > 0 ? (etapa.horas / tiemposPorEtapa.maxHoras) * 100 : 0;
              const esAprobacion = etapa.label === 'Aprobación';
              const esCuello = esAprobacion
                ? tiemposPorEtapa.aprobacionesFueraDePlazo > 0
                : tiemposPorEtapa.cuelloBotella?.label === etapa.label && etapa.horas > 0;
              return (
                <div key={etapa.label}>
                  <div className="mb-1 flex items-center justify-between text-xs font-semibold">
                    <span className={darkMode ? 'text-slate-300' : 'text-gray-700'}>
                      {etapa.label}
                      <span className={`ml-2 font-normal ${darkMode ? 'text-slate-500' : 'text-gray-400'}`}>
                        {etapa.muestras} {etapa.muestras === 1 ? 'pedido' : 'pedidos'}
                      </span>
                    </span>
                    <span className={esCuello ? 'text-rose-500 font-bold' : darkMode ? 'text-slate-400' : 'text-gray-500'}>
                      {formatearHoras(etapa.horas)}
                    </span>
                  </div>
                  <div className={`h-2.5 w-full overflow-hidden rounded-full ${darkMode ? 'bg-slate-800' : 'bg-gray-100'}`}>
                    <div
                      className={`h-full rounded-full transition-all ${esCuello ? 'bg-rose-500' : 'bg-amber-500'}`}
                      style={{ width: `${Math.max(pct, etapa.muestras > 0 || esCuello ? 4 : 0)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Gráficos */}
      <div className="mb-8 grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2 xl:gap-6 2xl:gap-8">
        <div className={`min-w-0 rounded-2xl border p-4 shadow-lg sm:p-5 ${darkMode ? 'border-slate-800 bg-slate-900' : 'border-gray-200 bg-white'}`}>
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              <h3 className={`font-bold ${darkMode ? 'text-white' : 'text-gray-900'}`}>Ingresos por avícola/proveedor</h3>
              <p className={`mt-1 text-xs ${muted}`}>{periodoPlantaTexto} · Volumen recibido</p>
            </div>
            <span className="rounded-full bg-amber-500/10 px-2.5 py-1 text-xs font-bold text-amber-500">KG</span>
          </div>
          <GraficoTorta
            data={datosProveedores}
            darkMode={darkMode}
            emptyMessage="No hay ingresos registrados"
            emptyHint="Prueba con otro período."
          />
        </div>
        <div className={`min-w-0 rounded-2xl border p-4 shadow-lg sm:p-5 ${darkMode ? 'border-slate-800 bg-slate-900' : 'border-gray-200 bg-white'}`}>
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              <h3 className={`font-bold ${darkMode ? 'text-white' : 'text-gray-900'}`}>Despachos por sucursal</h3>
              <p className={`mt-1 text-xs ${muted}`}>{periodoMovimientoTexto} · La búsqueda de la tabla no altera este gráfico</p>
            </div>
            <span className="rounded-full bg-orange-500/10 px-2.5 py-1 text-xs font-bold text-orange-500">KG</span>
          </div>
          <GraficoTorta
            data={datosSucursales}
            darkMode={darkMode}
            emptyMessage="No hay despachos para esta selección"
            emptyHint="Amplía el período o cambia la sucursal."
          />
        </div>
      </div>

      {/* Tablas y Exportaciones */}
      <div className="grid min-w-0 grid-cols-1 gap-4 2xl:grid-cols-2 2xl:gap-8">
        {/* Recepciones */}
        <div className={`min-w-0 rounded-2xl shadow-xl p-4 sm:p-6 border flex flex-col transition-colors duration-300 ${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200'}`}>
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-6 pb-4 border-b border-gray-700/30 gap-3">
            <h2 className={`text-lg font-bold flex items-center gap-2 ${darkMode ? 'text-white' : 'text-gray-900'}`}>
              <Package className="text-amber-500" size={20} /> Recepciones ({recepcionesFiltradas.length})
            </h2>
            <div className="flex items-center gap-2">
              <button onClick={exportarRecepcionesExcel} className="flex items-center gap-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-400 border border-emerald-500/30 px-3 py-1.5 rounded-xl text-xs font-bold transition">
                <FileSpreadsheet size={14} /> Excel
              </button>
              <button onClick={exportarRecepcionesPDF} className="flex items-center gap-1.5 bg-rose-600/20 hover:bg-rose-600/30 text-rose-400 border border-rose-500/30 px-3 py-1.5 rounded-xl text-xs font-bold transition">
                <FileText size={14} /> PDF
              </button>
            </div>
          </div>
          <div className={`overflow-x-auto flex-1 max-h-96 rounded-xl border ${darkMode ? 'border-slate-800' : 'border-gray-200'}`}>
            <table className="w-full min-w-[560px] text-left border-collapse">
              <thead>
                <tr className={`text-xs font-bold uppercase tracking-wider sticky top-0 border-b ${darkMode ? 'bg-slate-950 text-slate-400 border-slate-800' : 'bg-gray-50 text-gray-600 border-gray-200'}`}>
                  <th className="p-3.5">Fecha</th>
                  <th className="p-3.5">Proveedor</th>
                  <th className="p-3.5">Unidades</th>
                  <th className="p-3.5">Kilos</th>
                  <th className="p-3.5">Total</th>
                </tr>
              </thead>
              <tbody className={`divide-y text-sm ${darkMode ? 'divide-slate-800 text-slate-300' : 'divide-gray-200 text-gray-700'}`}>
                {recepcionesFiltradas.length === 0 ? (
                  <tr><td colSpan="5" className="p-6 text-center text-gray-400">No hay registros</td></tr>
                ) : (
                  recepcionesFiltradas.map((r) => (
                    <tr key={r.id} className={`transition ${darkMode ? 'hover:bg-slate-800/50' : 'hover:bg-gray-50'}`}>
                      <td className={`p-3.5 font-medium ${darkMode ? 'text-slate-400' : 'text-gray-500'}`}>{r.fecha}</td>
                      <td className={`p-3.5 font-semibold ${darkMode ? 'text-white' : 'text-gray-900'}`}>{r.proveedores?.nombre || 'N/D'}</td>
                      <td className="p-3.5">{r.unidades} u</td>
                      <td className="p-3.5">{r.kilos} kg</td>
                      <td className="p-3.5 font-bold text-emerald-500">Bs {r.total_monto}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Despachos */}
        <div className={`min-w-0 rounded-2xl shadow-xl p-4 sm:p-6 border flex flex-col transition-colors duration-300 ${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200'}`}>
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-4 pb-4 border-b border-gray-700/30 gap-3">
            <h2 className={`text-lg font-bold flex items-center gap-2 ${darkMode ? 'text-white' : 'text-gray-900'}`}>
              <Truck className="text-blue-500" size={20} /> Despachos ({despachosFiltrados.length})
            </h2>
            <div className="flex items-center gap-2">
              <button onClick={exportarDespachosExcel} className="flex items-center gap-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-400 border border-emerald-500/30 px-3 py-1.5 rounded-xl text-xs font-bold transition">
                <FileSpreadsheet size={14} /> Excel
              </button>
              <button onClick={exportarDespachosPDF} className="flex items-center gap-1.5 bg-rose-600/20 hover:bg-rose-600/30 text-rose-400 border border-rose-500/30 px-3 py-1.5 rounded-xl text-xs font-bold transition">
                <FileText size={14} /> PDF
              </button>
            </div>
          </div>
          {/* Filtros de despachos */}
          <div className="mb-4 flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[160px]">
              <Search className={`absolute left-3 top-2.5 ${darkMode ? 'text-slate-500' : 'text-gray-400'}`} size={14} />
              <input
                type="text"
                value={busquedaDespacho}
                onChange={(e) => setBusquedaDespacho(e.target.value)}
                aria-label="Buscar solo en la tabla de despachos"
                placeholder="Buscar en la tabla..."
                className={`w-full pl-8 pr-3 py-2 text-xs rounded-xl border ${darkMode ? 'bg-slate-950/60 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-50 border-gray-300 text-gray-900 placeholder-gray-400'}`}
              />
            </div>
            {busquedaDespacho && (
              <button
                type="button"
                onClick={() => setBusquedaDespacho('')}
                className="rounded-xl border border-amber-500/30 px-3 py-2 text-xs font-bold text-amber-500 hover:bg-amber-500/10 transition"
              >
                Limpiar búsqueda
              </button>
            )}
          </div>
          <div className={`overflow-x-auto flex-1 max-h-96 rounded-xl border ${darkMode ? 'border-slate-800' : 'border-gray-200'}`}>
            <table className="w-full min-w-[840px] text-left border-collapse">
              <thead>
                <tr className={`text-xs font-bold uppercase tracking-wider sticky top-0 border-b ${darkMode ? 'bg-slate-950 text-slate-400 border-slate-800' : 'bg-gray-50 text-gray-600 border-gray-200'}`}>
                  <th className="p-3.5">Fecha</th>
                  <th className="p-3.5">Sucursal</th>
                  <th className="p-3.5">Sector</th>
                  <th className="p-3.5">Unidades</th>
                  <th className="p-3.5">Kilos registrados</th>
                  <th className="p-3.5 text-right">Reporte</th>
                </tr>
              </thead>
              <tbody className={`divide-y text-sm ${darkMode ? 'divide-slate-800 text-slate-300' : 'divide-gray-200 text-gray-700'}`}>
                {despachosFiltrados.length === 0 ? (
                  <tr><td colSpan="6" className="p-6 text-center text-gray-400">No hay registros</td></tr>
                ) : (
                  despachosFiltrados.map((d) => (
                    <tr key={d.id} className={`transition ${darkMode ? 'hover:bg-slate-800/50' : 'hover:bg-gray-50'}`}>
                      <td className={`p-3.5 font-medium ${darkMode ? 'text-slate-400' : 'text-gray-500'}`}>{d.fecha}</td>
                      <td className={`p-3.5 font-semibold ${darkMode ? 'text-white' : 'text-gray-900'}`}>{d.sucursales?.nombre || 'N/D'}</td>
                      <td className="p-3.5">
                        <span className={`px-2.5 py-1 text-xs font-semibold rounded-lg border ${darkMode ? 'bg-slate-800 text-slate-300 border-slate-700' : 'bg-gray-100 text-gray-700 border-gray-200'}`}>
                          {d.sucursales?.sector || 'N/D'}
                        </span>
                      </td>
                      <td className="p-3.5">{d.unidades} u</td>
                      <td className="p-3.5 font-bold text-blue-500">
                        {d.kilos == null ? 'Sin registro histórico' : `${d.kilos} kg`}
                      </td>
                      <td className="p-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => abrirReporteDespacho(d)}
                          disabled={cargandoReporteDespacho === d.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 px-3 py-2 text-xs font-bold text-cyan-500 transition hover:bg-cyan-500/10 disabled:opacity-60"
                        >
                          {cargandoReporteDespacho === d.id
                            ? <Loader2 size={14} className="animate-spin" />
                            : <Eye size={14} />}
                          Ver reporte
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {despachoAbierto && (
        <>
          <style>{`
            @media print {
              @page { margin: 12mm; }
              body * { visibility: hidden !important; }
              #reporte-despacho-imprimir,
              #reporte-despacho-imprimir * { visibility: visible !important; }
              #reporte-despacho-imprimir {
                position: fixed !important;
                inset: 0 !important;
                width: 100% !important;
                max-width: none !important;
                max-height: none !important;
                overflow: visible !important;
                border: 0 !important;
                box-shadow: none !important;
                background: white !important;
                color: #111827 !important;
              }
              #reporte-despacho-imprimir * {
                color: #111827 !important;
                background-color: transparent !important;
                border-color: #d1d5db !important;
              }
              .reporte-despacho-no-imprimir { display: none !important; }
              #reporte-despacho-imprimir img {
                background-color: white !important;
                max-height: 320px;
                object-fit: contain;
                break-inside: avoid;
              }
            }
          `}</style>
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm"
            onClick={() => { setDespachoAbierto(null); setErrorReporteDespacho(''); }}
          >
            <section
              id="reporte-despacho-imprimir"
              role="dialog"
              aria-modal="true"
              aria-labelledby="titulo-reporte-despacho"
              className={`max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl border p-5 shadow-2xl ${darkMode ? 'border-slate-700 bg-slate-900 text-slate-100' : 'border-gray-200 bg-white text-gray-900'}`}
              onClick={(event) => event.stopPropagation()}
            >
              <header className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-gray-500/20 pb-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-cyan-500">Reporte de despacho</p>
                  <h2 id="titulo-reporte-despacho" className="mt-1 text-xl font-black">
                    Pedido #{despachoAbierto.pedido_id || '—'}
                  </h2>
                  <p className={`mt-1 text-sm ${muted}`}>
                    {despachoAbierto.sucursales?.nombre || 'Sucursal sin nombre'}
                    {despachoAbierto.sucursales?.sector ? ` · ${despachoAbierto.sucursales.sector}` : ''}
                  </p>
                </div>
                <div className="reporte-despacho-no-imprimir flex gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-3 py-2 text-sm font-bold text-white"
                  >
                    <Printer size={16} /> Imprimir
                  </button>
                  <button
                    type="button"
                    onClick={() => { setDespachoAbierto(null); setErrorReporteDespacho(''); }}
                    className={`rounded-lg border p-2 ${darkMode ? 'border-slate-700 text-slate-300' : 'border-gray-300 text-gray-600'}`}
                    aria-label="Cerrar reporte"
                  >
                    <X size={18} />
                  </button>
                </div>
              </header>

              {errorReporteDespacho && (
                <p role="alert" className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">
                  {errorReporteDespacho}
                </p>
              )}

              <dl className="grid gap-3 sm:grid-cols-2">
                <div>
                  <dt className={`text-xs font-bold uppercase ${muted}`}>Fecha del despacho</dt>
                  <dd className="mt-1 text-sm">
                    {despachoAbierto.creado_en
                      ? new Date(despachoAbierto.creado_en).toLocaleString('es-BO')
                      : formatoFecha(despachoAbierto.fecha)}
                  </dd>
                </div>
                <div>
                  <dt className={`text-xs font-bold uppercase ${muted}`}>Despacho registrado</dt>
                  <dd className="mt-1 text-sm">#{despachoAbierto.id}</dd>
                </div>
                <div>
                  <dt className={`text-xs font-bold uppercase ${muted}`}>Unidades y kilos registrados</dt>
                  <dd className="mt-1 text-sm font-semibold">{despachoAbierto.unidades} pollos · {despachoAbierto.kilos} kg</dd>
                </div>
                <div>
                  <dt className={`text-xs font-bold uppercase ${muted}`}>Con quién va el pollo</dt>
                  <dd className="mt-1 text-sm">{despachoAbierto.transportista || '—'}</dd>
                </div>
                <div>
                  <dt className={`text-xs font-bold uppercase ${muted}`}>Autoriza la salida</dt>
                  <dd className="mt-1 text-sm">{despachoAbierto.entregado_por_nombre || '—'}</dd>
                </div>
              </dl>

              <section className="mt-5">
                <h3 className="text-sm font-bold">Observaciones</h3>
                <p className={`mt-2 whitespace-pre-wrap rounded-xl border p-3 text-sm ${darkMode ? 'border-slate-700 bg-slate-950/60' : 'border-gray-200 bg-gray-50'}`}>
                  {despachoAbierto.observaciones || 'Sin observaciones.'}
                </p>
              </section>

              <section className="mt-5">
                <h3 className="mb-3 text-sm font-bold">Fotos y firma</h3>
                {despachoAbierto.evidencias?.length > 0 ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {despachoAbierto.evidencias.map((evidencia) => (
                      <figure key={evidencia.ruta} className="break-inside-avoid rounded-xl border border-gray-500/20 p-3">
                        <figcaption className="mb-2 text-xs font-bold">{evidencia.nombre}</figcaption>
                        <img
                          src={evidencia.url}
                          alt={evidencia.nombre}
                          className="max-h-72 w-full rounded-lg bg-white object-contain"
                        />
                        <button
                          type="button"
                          onClick={() => descargarEvidenciaDespacho(evidencia)}
                          disabled={descargandoEvidencia === evidencia.ruta}
                          className="reporte-despacho-no-imprimir mt-2 inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 px-3 py-2 text-xs font-bold text-cyan-500 disabled:opacity-60"
                        >
                          {descargandoEvidencia === evidencia.ruta
                            ? <Loader2 size={13} className="animate-spin" />
                            : <Download size={13} />}
                          Descargar
                        </button>
                      </figure>
                    ))}
                  </div>
                ) : (
                  <p className={`rounded-xl border border-dashed p-4 text-sm ${muted}`}>Este despacho no tiene fotos ni firma disponibles.</p>
                )}
              </section>
            </section>
          </div>
        </>
      )}

    </div>
  );
}
