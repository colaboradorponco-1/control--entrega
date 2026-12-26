import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { pedidosRepository } from '../repositories/pedidosRepository';
import { authRepository } from '../repositories/AuthRepository';
import { TIPOS_ARCHIVO_PERSONAL } from '../repositories/archivoPersonalRepository';
import { evidenciasRepository } from '../repositories/evidenciasRepository';
import { supabase } from '../config/supabaseClient';
import { obtenerEstimacionPedido } from '../utils/estimacionPedido';
import { useArchivoPersonal } from '../hooks/useArchivoPersonal';
import { useAutoDismiss } from '../hooks/useAutoDismiss';
import FirmaCanvas from './FirmaCanvas';
import FotosObservaciones from './FotosObservaciones';
import FormularioRecepcion from './FormularioRecepcion';
import MapaUbicacion from './MapaUbicacion';
import {
  LogOut, Sun, Moon, ArrowLeft, CheckCircle, AlertCircle, Clock3,
  PackageCheck, Loader2, Store, CalendarDays, ShoppingCart, X, Truck,
  FileCheck2, Boxes, RefreshCw, Archive, ArchiveRestore, ChevronDown, ChevronUp
} from 'lucide-react';

const ESTADOS_ARCHIVABLES = ['ENTREGADO', 'CANCELADO', 'RECHAZADO'];
const LIMITE_PEDIDOS_POR_ESTADO = 3;

const ESTADOS = {
  PENDIENTE: 'Pendiente',
  APROBADO: 'Aprobado',
  EN_PREPARACION: 'En preparación',
  LISTO: 'Listo',
  RECOGIDO: 'En camino',
  ENTREGADO: 'Entregado',
  CANCELADO: 'Cancelado',
  RECHAZADO: 'Rechazado',
};

const ORDEN = ['PENDIENTE', 'APROBADO', 'EN_PREPARACION', 'LISTO', 'RECOGIDO', 'ENTREGADO', 'CANCELADO', 'RECHAZADO'];

const BADGE = {
  PENDIENTE: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
  APROBADO: 'bg-violet-500/10 text-violet-500 border-violet-500/20',
  EN_PREPARACION: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
  LISTO: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
  RECOGIDO: 'bg-cyan-500/10 text-cyan-500 border-cyan-500/20',
  ENTREGADO: 'bg-slate-500/10 text-slate-400 border-slate-500/20',
  CANCELADO: 'bg-red-500/10 text-red-500 border-red-500/20',
  RECHAZADO: 'bg-rose-500/10 text-rose-500 border-rose-500/20',
};

const formatearFechaPedido = (fecha) => {
  const [anio, mes, dia] = fecha.split('-').map(Number);
  return new Intl.DateTimeFormat('es-BO', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(anio, mes - 1, dia));
};

const obtenerPedidosEnPreparacion = (resumen) => (
  resumen?.sucursales?.flatMap((sucursal) => (
    sucursal.pedidos
      .filter((pedido) => pedido.estado === 'EN_PREPARACION')
      .map((pedido) => ({ ...pedido, nombreSucursal: sucursal.nombre }))
  )) || []
);

// Pantalla compartida por planta y despachador
// config.acciones: lista de { estado, texto, siguiente, color, icono }
export default function PedidosProduccion({
  titulo,
  subtitulo,
  color,
  acciones,
  mostrarResumenPedidosPorCompletar = false,
  filtroSucursal = null,
  onLimpiarFiltroSucursal,
  panelLateral = null,
  onResumenPedidosSucursalChange,
  ocultarTransporteExterno = false,
}) {
  const { darkMode, toggleTheme } = useTheme();
  const { perfil } = useAuth();
  const esDespachador = perfil?.roles?.nombre === 'despachador';
  const puedeArchivar = ['operador_planta', 'despachador'].includes(perfil?.roles?.nombre);
  const archivoPersonal = useArchivoPersonal(TIPOS_ARCHIVO_PERSONAL.PEDIDOS, puedeArchivar);
  const navigate = useNavigate();
  // Cuando se llega desde un aviso, la URL trae ?pedido=N: esa
  // pantalla tiene que abrir ese pedido exacto, no la lista entera.
  const [searchParams] = useSearchParams();
  const pedidoObjetivo = searchParams.get('pedido');
  const [destacadoId, setDestacadoId] = useState(null);
  const puedeVerKilosEquivalentes = [
    'operador_planta',
    'administrador',
    'superadmin',
    'superadministrador',
  ].includes(perfil?.roles?.nombre);

  const [pedidos, setPedidos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [resumenPorCompletar, setResumenPorCompletar] = useState([]);
  const [resumenSeleccionadoFecha, setResumenSeleccionadoFecha] = useState(null);
  const [cargandoResumen, setCargandoResumen] = useState(true);
  const [errorResumen, setErrorResumen] = useState('');
  const [mensaje, setMensaje] = useState(null);
  useAutoDismiss(errorResumen, setErrorResumen, '');
  useAutoDismiss(mensaje, setMensaje);
  const [procesando, setProcesando] = useState(null);
  const [fechaEstimacionSeleccionada, setFechaEstimacionSeleccionada] = useState(null);
  const [mostrarModalEstimacionFecha, setMostrarModalEstimacionFecha] = useState(false);
  const [tiempoPreparacionHoras, setTiempoPreparacionHoras] = useState('0');
  const [tiempoPreparacionMinutos, setTiempoPreparacionMinutos] = useState('30');
  const [errorEstimacionFecha, setErrorEstimacionFecha] = useState('');
  useAutoDismiss(errorEstimacionFecha, setErrorEstimacionFecha, '');
  const [procesandoEstimacionFecha, setProcesandoEstimacionFecha] = useState(false);
  const [ahora, setAhora] = useState(() => Date.now());
  const [pesando, setPesando] = useState(null);
  const [cargaInternaPlanta, setCargaInternaPlanta] = useState(false);
  const [mostrarLoteEnCamino, setMostrarLoteEnCamino] = useState(false);
  const [fechaLoteEnCamino, setFechaLoteEnCamino] = useState('');
  const [unidadesLoteEnCamino, setUnidadesLoteEnCamino] = useState({});
  const [autorizaLoteEnCamino, setAutorizaLoteEnCamino] = useState('');
  const [observacionesLoteEnCamino, setObservacionesLoteEnCamino] = useState('');
  const [fotosLoteEnCamino, setFotosLoteEnCamino] = useState([]);
  const [firmaLoteEnCamino, setFirmaLoteEnCamino] = useState(null);
  const [procesandoLoteEnCamino, setProcesandoLoteEnCamino] = useState(false);
  const [carga, setCarga] = useState({
    unidades: '',
    transportista: '', entregado_por: '', observaciones: '',
  });
  const [tiempoLlegadaHoras, setTiempoLlegadaHoras] = useState('0');
  const [tiempoLlegadaMinutos, setTiempoLlegadaMinutos] = useState('15');
  const [fotosCarga, setFotosCarga] = useState([]);
  const [firmaCarga, setFirmaCarga] = useState(null);
  const [recibiendo, setRecibiendo] = useState(null);
  const [formRecepcion, setFormRecepcion] = useState({
    unidades_recibidas: '',
    recibido_por: '',
    observaciones: '',
  });
  const [fotosEntregaRecepcion, setFotosEntregaRecepcion] = useState([]);
  const [firmaRecepcion, setFirmaRecepcion] = useState(null);
  const [enviandoRecepcion, setEnviandoRecepcion] = useState(false);
  const [ubicacion, setUbicacion] = useState(null);
  const [estadoGps, setEstadoGps] = useState('');
  const [disponibilidad, setDisponibilidad] = useState(null);
  const [errorDisponibilidad, setErrorDisponibilidad] = useState('');
  useAutoDismiss(errorDisponibilidad, setErrorDisponibilidad, '');
  const [mostrarInventario, setMostrarInventario] = useState(false);
  const [actualizandoInventario, setActualizandoInventario] = useState(false);
  const ultimaActualizacionGps = useRef(0);
  const listaPedidosRef = useRef(null);
  const pedidoObjetivoDesplazadoRef = useRef(null);
  const [verArchivadosPersonales, setVerArchivadosPersonales] = useState(false);
  const [estadosExpandidos, setEstadosExpandidos] = useState({});
  const [archivandoPedidoId, setArchivandoPedidoId] = useState(null);

  useEffect(() => {
    if (!recibiendo) return undefined;
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const cerrarConEscape = (evento) => {
      if (evento.key === 'Escape' && !enviandoRecepcion) setRecibiendo(null);
    };
    document.addEventListener('keydown', cerrarConEscape);
    return () => {
      document.body.style.overflow = overflowAnterior;
      document.removeEventListener('keydown', cerrarConEscape);
    };
  }, [recibiendo, enviandoRecepcion]);

  const pedidosEnCaminoKey = useMemo(
    () => pedidos.filter((pedido) => pedido.estado === 'RECOGIDO').map((pedido) => pedido.id).join(','),
    [pedidos]
  );
  const resumenPedidosPorSucursal = useMemo(() => {
    const cantidades = new Map();
    pedidos.forEach((pedido) => {
      if (!['LISTO', 'RECOGIDO'].includes(pedido.estado) || pedido.sucursal_id == null || !pedido.fecha) return;
      const sucursalId = String(pedido.sucursal_id);
      const actual = cantidades.get(sucursalId) || {
        cantidadPedidos: 0,
        unidades: 0,
        cantidadEnCamino: 0,
        unidadesEnCamino: 0,
        porFecha: new Map(),
      };
      const enCamino = pedido.estado === 'RECOGIDO';
      const unidadesPedido = Number(pedido.unidades || 0);
      const resumenFecha = actual.porFecha.get(pedido.fecha) || {
        cantidadPedidos: 0,
        unidades: 0,
        cantidadEnCamino: 0,
        unidadesEnCamino: 0,
      };
      const porFecha = new Map(actual.porFecha);
      porFecha.set(pedido.fecha, {
        cantidadPedidos: resumenFecha.cantidadPedidos + (enCamino ? 0 : 1),
        unidades: resumenFecha.unidades + unidadesPedido,
        cantidadEnCamino: (resumenFecha.cantidadEnCamino || 0) + (enCamino ? 1 : 0),
        unidadesEnCamino: (resumenFecha.unidadesEnCamino || 0) + (enCamino ? unidadesPedido : 0),
      });
      cantidades.set(sucursalId, {
        ...actual,
        cantidadPedidos: actual.cantidadPedidos + (enCamino ? 0 : 1),
        unidades: actual.unidades + (enCamino ? 0 : unidadesPedido),
        cantidadEnCamino: actual.cantidadEnCamino + (enCamino ? 1 : 0),
        unidadesEnCamino: actual.unidadesEnCamino + (enCamino ? unidadesPedido : 0),
        porFecha,
      });
    });
    return cantidades;
  }, [pedidos]);

  const card = darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200';
  const input = darkMode
    ? 'bg-slate-950/60 border-slate-800 text-white placeholder-slate-500 focus:border-amber-500 focus:ring-amber-500/20'
    : 'bg-gray-50 border-gray-300 text-gray-900 placeholder-gray-400 focus:border-amber-500 focus:ring-amber-500/20';
  const bordeInput = darkMode
    ? 'border-slate-700 hover:border-slate-600'
    : 'border-gray-300 hover:border-gray-400';
  const label = darkMode ? 'text-slate-300' : 'text-gray-600';
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';
  const strong = darkMode ? 'text-white' : 'text-gray-900';
  const normal = darkMode ? 'text-slate-300' : 'text-gray-700';
  const compactoPlanta = mostrarResumenPedidosPorCompletar;
  const pedidosPorId = new Map(pedidos.map((pedido) => [String(pedido.id), pedido]));
  const fechasDisponiblesEstimacion = resumenPorCompletar
    .map((resumen) => {
      const pedidosFecha = obtenerPedidosEnPreparacion(resumen).map((pedido) => ({
        ...pedido,
        preparacion_estimada_hasta: pedidosPorId.get(String(pedido.id))?.preparacion_estimada_hasta || null,
      }));
      return {
        resumen,
        pedidos: pedidosFecha,
        cantidadConEstimacion: pedidosFecha.filter((pedido) => pedido.preparacion_estimada_hasta).length,
      };
    })
    .filter(({ pedidos: pedidosFecha }) => pedidosFecha.length > 0);
  const resumenSeleccionado = resumenPorCompletar.find(
    (resumen) => resumen.fecha === resumenSeleccionadoFecha
  ) || null;
  const unidadesRecibidas = Number(formRecepcion.unidades_recibidas) || 0;
  const hayFaltantesEnRecepcion = Boolean(recibiendo) && unidadesRecibidas < recibiendo.unidades;
  const excedeEnRecepcion = Boolean(recibiendo) && unidadesRecibidas > recibiendo.unidades;
  const faltaObservacionFaltante = hayFaltantesEnRecepcion && !formRecepcion.observaciones.trim();
  const datosEstimacionFechaSeleccionada = fechasDisponiblesEstimacion.find(
    ({ resumen }) => resumen.fecha === fechaEstimacionSeleccionada?.fecha
  );
  const fechasLoteEnCamino = useMemo(() => (
    [...new Set(pedidos
      .filter((pedido) => pedido.estado === 'LISTO' && pedido.fecha)
      .map((pedido) => pedido.fecha))]
      .sort()
  ), [pedidos]);
  const pedidosLoteEnCamino = useMemo(() => (
    fechaLoteEnCamino
      ? pedidos.filter((pedido) => pedido.estado === 'LISTO' && pedido.fecha === fechaLoteEnCamino)
      : []
  ), [fechaLoteEnCamino, pedidos]);
  const pedidosEstimacionFecha = datosEstimacionFechaSeleccionada?.pedidos || [];
  const unidadesEstimacionFecha = pedidosEstimacionFecha.reduce(
    (total, pedido) => total + Number(pedido.unidades || 0),
    0
  );
  const sucursalesEstimacionFecha = [...new Set(
    pedidosEstimacionFecha.map((pedido) => pedido.nombreSucursal)
  )];
  useEffect(() => {
    if (!resumenSeleccionadoFecha) return undefined;
    const cerrarConEscape = (evento) => {
      if (evento.key === 'Escape' && !mostrarModalEstimacionFecha) {
        setResumenSeleccionadoFecha(null);
      }
    };
    document.addEventListener('keydown', cerrarConEscape);
    return () => document.removeEventListener('keydown', cerrarConEscape);
  }, [resumenSeleccionadoFecha, mostrarModalEstimacionFecha]);

  useEffect(() => {
    if (!mostrarModalEstimacionFecha) return undefined;
    const cerrarConEscape = (evento) => {
      if (evento.key === 'Escape' && !procesandoEstimacionFecha) {
        setMostrarModalEstimacionFecha(false);
        setFechaEstimacionSeleccionada(null);
        setErrorEstimacionFecha('');
      }
    };
    document.addEventListener('keydown', cerrarConEscape);
    return () => document.removeEventListener('keydown', cerrarConEscape);
  }, [mostrarModalEstimacionFecha, procesandoEstimacionFecha]);

  useEffect(() => {
    if (filtroSucursal) {
      listaPedidosRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [filtroSucursal]);

  useEffect(() => {
    onResumenPedidosSucursalChange?.(resumenPedidosPorSucursal);
  }, [onResumenPedidosSucursalChange, resumenPedidosPorSucursal]);

  const cargar = useCallback(async ({ silencioso = false } = {}) => {
    try {
      if (!silencioso) setCargando(true);
      let pedidosCargados = await pedidosRepository.listar({
        incluirKilosEquivalentes: puedeVerKilosEquivalentes,
        incluirDatosTransporteExterno: !(ocultarTransporteExterno && esDespachador),
      });
      if (perfil?.roles?.nombre === 'operador_planta') {
        const idsExternos = new Set(await pedidosRepository.listarIdsDespachosExternos());
        pedidosCargados = pedidosCargados.filter((pedido) => !idsExternos.has(Number(pedido.id)));
      }
      if (ocultarTransporteExterno && esDespachador) {
        const idsExternos = new Set(await pedidosRepository.listarIdsDespachosExternos());
        pedidosCargados = pedidosCargados.filter((pedido) => !idsExternos.has(Number(pedido.id)));
      }
      setPedidos(pedidosCargados);
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudieron cargar los pedidos' });
    } finally {
      if (!silencioso) setCargando(false);
    }
  }, [esDespachador, ocultarTransporteExterno, perfil, puedeVerKilosEquivalentes]);

  const cargarResumenPedidosPorCompletar = useCallback(async ({ silencioso = false } = {}) => {
    if (!mostrarResumenPedidosPorCompletar) return;
    if (!silencioso) setCargandoResumen(true);
    try {
      setResumenPorCompletar(await pedidosRepository.listarResumenPedidosPorCompletar());
      setErrorResumen('');
    } catch (err) {
      setErrorResumen(err.message || 'No se pudo cargar el resumen de pedidos por completar');
    } finally {
      if (!silencioso) setCargandoResumen(false);
    }
  }, [mostrarResumenPedidosPorCompletar]);

  useEffect(() => {
    cargar();
    cargarResumenPedidosPorCompletar();

    let realtimeConectado = false;
    const cargarDatos = ({ silencioso = false } = {}) => {
      cargar({ silencioso });
      cargarResumenPedidosPorCompletar({ silencioso });
    };
    const actualizarSiVisible = () => {
      if (document.visibilityState === 'visible') cargarDatos({ silencioso: true });
    };
    document.addEventListener('visibilitychange', actualizarSiVisible);

    const canal = supabase
      .channel('operacion-pedidos-rt')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos' },
        () => cargarDatos({ silencioso: true }))
      .subscribe((estado) => {
        realtimeConectado = estado === 'SUBSCRIBED';
      });

    const intervalo = window.setInterval(() => {
      if (!realtimeConectado && document.visibilityState === 'visible') {
        cargarDatos({ silencioso: true });
      }
    }, 20000);

    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', actualizarSiVisible);
      supabase.removeChannel(canal);
    };
  }, [cargar, cargarResumenPedidosPorCompletar]);

  useEffect(() => {
    if (!['operador_planta', 'administrador', 'superadmin'].includes(perfil?.roles?.nombre)) return undefined;

    let vigente = true;
    const actualizarDisponibilidad = async () => {
      try {
        const stock = await pedidosRepository.obtenerDisponibilidadPedidosPlanta();
        if (!vigente) return;
        setDisponibilidad(stock);
        setErrorDisponibilidad('');
      } catch (err) {
        if (!vigente) return;
        setErrorDisponibilidad(err.message || 'No se pudo consultar el inventario de planta');
      }
    };

    actualizarDisponibilidad();
    const intervalo = window.setInterval(actualizarDisponibilidad, 30000);
    return () => {
      vigente = false;
      window.clearInterval(intervalo);
    };
  }, [perfil?.roles?.nombre]);

  useEffect(() => {
    const rol = perfil?.roles?.nombre;
    if (rol !== 'despachador' || !pedidosEnCaminoKey) {
      setEstadoGps('');
      return undefined;
    }
    if (!window.isSecureContext) {
      setEstadoGps('El GPS requiere abrir la aplicación desde HTTPS.');
      return undefined;
    }
    if (!navigator.geolocation) {
      setEstadoGps('Este dispositivo o navegador no ofrece geolocalización.');
      return undefined;
    }

    setEstadoGps('Esperando señal GPS...');
    const pedidoIds = pedidosEnCaminoKey.split(',').map(Number);
    let activo = true;
    const watchId = navigator.geolocation.watchPosition(
      async (posicion) => {
        if (!activo) return;
        setEstadoGps('Ubicación GPS recibida; compartiendo con las sucursales de los pedidos en camino.');
        const tiempoActual = Date.now();
        if (tiempoActual - ultimaActualizacionGps.current < 5000) return;
        ultimaActualizacionGps.current = tiempoActual;

        const resultados = await Promise.allSettled(
          pedidoIds.map((pedidoId) => pedidosRepository.guardarUbicacionRepartidor({
            pedidoId,
            despachadorId: perfil.id,
            latitude: posicion.coords.latitude,
            longitude: posicion.coords.longitude,
            precisionM: posicion.coords.accuracy,
          }))
        );
        if (!activo) return;
        const fallo = resultados.find((resultado) => resultado.status === 'rejected');
        if (fallo) {
          setEstadoGps(`No se pudo guardar el GPS: ${fallo.reason?.message || 'error desconocido'}`);
        }
      },
      (error) => {
        if (!activo) return;
        const detalle = error.code === error.PERMISSION_DENIED
          ? 'Permiso de ubicación denegado. Activa el GPS para compartir la ruta.'
          : error.code === error.POSITION_UNAVAILABLE
            ? 'El dispositivo no pudo obtener la ubicación GPS.'
            : 'Se agotó el tiempo de espera del GPS.';
        setEstadoGps(detalle);
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 }
    );

    return () => {
      activo = false;
      navigator.geolocation.clearWatch(watchId);
    };
  }, [perfil?.id, perfil?.roles?.nombre, pedidosEnCaminoKey]);

  useEffect(() => {
    const intervalo = window.setInterval(() => setAhora(Date.now()), 30000);
    return () => window.clearInterval(intervalo);
  }, []);

  const abrirCarga = async (p) => {
    setPesando(p);
    setCargaInternaPlanta(false);
    setCarga({
      unidades: String(p.unidades),
      transportista: '',
      entregado_por: perfil?.nombre_completo || '',
      observaciones: '',
    });
    setTiempoLlegadaHoras('0');
    setTiempoLlegadaMinutos('15');
    setFotosCarga([]);
    setFirmaCarga(null);
    setUbicacion(null);
  };

  const abrirCargaInternaPlanta = (p) => {
    setPesando(p);
    setCargaInternaPlanta(true);
    setCarga({
      unidades: String(p.unidades),
      transportista: 'Flota interna / planta',
      entregado_por: perfil?.nombre_completo || '',
      observaciones: '',
    });
    setFotosCarga([]);
    setFirmaCarga(null);
  };

  const abrirLoteEnCamino = (fecha = fechasLoteEnCamino[0] || '') => {
    setFechaLoteEnCamino(fecha);
    const pedidosFecha = pedidos.filter((pedido) => pedido.estado === 'LISTO' && pedido.fecha === fecha);
    setUnidadesLoteEnCamino(Object.fromEntries(pedidosFecha.map((pedido) => [pedido.id, String(pedido.unidades || '')])));
    setAutorizaLoteEnCamino(perfil?.nombre_completo || '');
    setObservacionesLoteEnCamino('');
    setFotosLoteEnCamino([]);
    setFirmaLoteEnCamino(null);
    setMostrarLoteEnCamino(true);
  };

  const abrirRecepcion = (p) => {
    setRecibiendo(p);
    setFormRecepcion({
      unidades_recibidas: String(p.unidades),
      recibido_por: '',
      observaciones: '',
    });
    setFotosEntregaRecepcion([]);
    setFirmaRecepcion(null);
  };

  const cambiarEstado = async (p, siguiente) => {
    try {
      setProcesando(p.id);
      await pedidosRepository.actualizarEstado(p.id, siguiente);
      setMensaje({ tipo: 'exito', texto: `Pedido #${p.id} de ${p.sucursales?.nombre} → ${ESTADOS[siguiente]}` });
      await Promise.all([
        cargar(),
        cargarResumenPedidosPorCompletar(),
      ]);
      if (siguiente === 'EN_PREPARACION') {
        try {
          setDisponibilidad(await pedidosRepository.obtenerDisponibilidadPedidosPlanta());
          setErrorDisponibilidad('');
        } catch (err) {
          setErrorDisponibilidad(err.message || 'No se pudo actualizar el inventario de planta');
        }
      }
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudo actualizar el pedido' });
    } finally {
      setProcesando(null);
    }
  };

  const abrirEstimacionPreparacionFecha = () => {
    setErrorEstimacionFecha('');
    setFechaEstimacionSeleccionada(null);
    setTiempoPreparacionHoras('0');
    setTiempoPreparacionMinutos('30');
    setMostrarModalEstimacionFecha(true);
  };

  const guardarEstimacionPreparacionFecha = async () => {
    if (!fechaEstimacionSeleccionada) return;
    const horas = Number(tiempoPreparacionHoras);
    const minutos = Number(tiempoPreparacionMinutos);
    if (!Number.isInteger(horas) || horas < 0 || horas > 24
      || !Number.isInteger(minutos) || minutos < 0 || minutos > 59) {
      setErrorEstimacionFecha('Ingresa horas entre 0 y 24 y minutos entre 0 y 59.');
      return;
    }
    const totalMinutos = horas * 60 + minutos;
    if (totalMinutos < 1 || totalMinutos > 1440) {
      setErrorEstimacionFecha('El tiempo total debe ser mayor a 0 y no superar 24 horas.');
      return;
    }

    try {
      setProcesandoEstimacionFecha(true);
      setErrorEstimacionFecha('');
      const actualizados = await pedidosRepository.actualizarTiempoPreparacionDeFecha(
        fechaEstimacionSeleccionada.fecha,
        totalMinutos,
      );
      await Promise.all([cargar(), cargarResumenPedidosPorCompletar()]);
      setFechaEstimacionSeleccionada(null);
      setMostrarModalEstimacionFecha(false);
      const duracion = [
        horas > 0 ? `${horas} h` : '',
        minutos > 0 ? `${minutos} min` : '',
      ].filter(Boolean).join(' ');
      setMensaje({
        tipo: actualizados > 0 ? 'exito' : 'error',
        texto: actualizados > 0
          ? `Tiempo de preparación de ${duracion} aplicado a ${actualizados} ${actualizados === 1 ? 'pedido' : 'pedidos'} del ${formatearFechaPedido(fechaEstimacionSeleccionada.fecha)}.`
          : `Ya no hay pedidos en preparación para el ${formatearFechaPedido(fechaEstimacionSeleccionada.fecha)}.`,
      });
    } catch (err) {
      setErrorEstimacionFecha(err.message || 'No se pudo guardar el tiempo de preparación para esta fecha.');
    } finally {
      setProcesandoEstimacionFecha(false);
    }
  };

  // El despacho es el unico cambio que pide evidencia
  const despachar = async () => {
    if (!carga.unidades || Number(carga.unidades) <= 0) {
      setMensaje({ tipo: 'error', texto: 'Ingresa cuántas unidades van' });
      return;
    }
    if (!cargaInternaPlanta && !carga.transportista.trim()) {
      setMensaje({ tipo: 'error', texto: 'Escribe el nombre de quien lleva el pedido' });
      return;
    }
    if (!cargaInternaPlanta) {
      const horas = Number(tiempoLlegadaHoras);
      const minutos = Number(tiempoLlegadaMinutos);
      if (!Number.isInteger(horas) || horas < 0 || horas > 24
        || !Number.isInteger(minutos) || minutos < 0 || minutos > 59) {
        setMensaje({ tipo: 'error', texto: 'Ingresa horas de 0 a 24 y minutos de 0 a 59.' });
        return;
      }
      const tiempoEstimado = horas * 60 + minutos;
      if (!Number.isInteger(tiempoEstimado) || tiempoEstimado < 1 || tiempoEstimado > 1440) {
        setMensaje({ tipo: 'error', texto: 'El tiempo estimado debe ser de 1 minuto a 24 horas.' });
        return;
      }
    }
    if (fotosCarga.length === 0) {
      setMensaje({ tipo: 'error', texto: 'Adjunta al menos una foto de la carga' });
      return;
    }
    if (!firmaCarga) {
      setMensaje({ tipo: 'error', texto: 'Falta la firma de quien lleva el pedido' });
      return;
    }

    try {
      setProcesando(pesando.id);
      if (cargaInternaPlanta) {
        await pedidosRepository.registrarEnCaminoPlanta(pesando.id, {
          unidades: carga.unidades,
          foto: fotosCarga[0],
          fotosExtra: fotosCarga.slice(1),
          firma: firmaCarga,
          entregado_por: carga.entregado_por,
          observaciones: carga.observaciones,
        });
        setMensaje({ tipo: 'exito', texto: `Pedido #${pesando.id} marcado en camino.` });
      } else {
        const tiempoEstimado = Number(tiempoLlegadaHoras) * 60 + Number(tiempoLlegadaMinutos);
        await pedidosRepository.despachar(pesando.id, {
          ...carga,
          tiempoEstimadoMinutos: tiempoEstimado,
          foto: fotosCarga[0],
          fotosExtra: fotosCarga.slice(1),
          firma: firmaCarga,
          ubicacion,
        });
        setMensaje({ tipo: 'exito', texto: `Carga registrada hacia ${pesando.sucursales?.nombre}` });
      }
      setPesando(null);
      await cargar();
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudo registrar la carga' });
    } finally {
      setProcesando(null);
    }
  };

  const registrarLoteEnCamino = async () => {
    if (!fechaLoteEnCamino || pedidosLoteEnCamino.length === 0) {
      setMensaje({ tipo: 'error', texto: 'Selecciona una fecha con pedidos LISTO.' });
      return;
    }
    if (!autorizaLoteEnCamino.trim()) {
      setMensaje({ tipo: 'error', texto: 'Escribe quién autoriza la salida.' });
      return;
    }
    if (fotosLoteEnCamino.length === 0 || !firmaLoteEnCamino) {
      setMensaje({ tipo: 'error', texto: 'Adjunta al menos una foto y la firma de autorización.' });
      return;
    }
    const pedidosGuardar = pedidosLoteEnCamino.map((pedido) => ({
      id: pedido.id,
      unidades: unidadesLoteEnCamino[pedido.id],
    }));
    if (pedidosGuardar.some((pedido) => !Number.isSafeInteger(Number(pedido.unidades)) || Number(pedido.unidades) <= 0)) {
      setMensaje({ tipo: 'error', texto: 'Todas las unidades deben ser números mayores a cero.' });
      return;
    }
    try {
      setProcesandoLoteEnCamino(true);
      await pedidosRepository.registrarLoteEnCaminoPlanta(pedidosGuardar, {
        foto: fotosLoteEnCamino[0],
        fotosExtra: fotosLoteEnCamino.slice(1),
        firma: firmaLoteEnCamino,
        entregado_por: autorizaLoteEnCamino,
        observaciones: observacionesLoteEnCamino,
      });
      setMostrarLoteEnCamino(false);
      setMensaje({ tipo: 'exito', texto: `${pedidosGuardar.length} pedidos marcados en camino.` });
      await cargar();
    } catch (error) {
      setMensaje({ tipo: 'error', texto: error.message || 'No se pudo registrar el lote en camino.' });
    } finally {
      setProcesandoLoteEnCamino(false);
    }
  };

  const confirmarRecepcion = async (evento) => {
    evento.preventDefault();
    if (!recibiendo || recibiendo.estado !== 'RECOGIDO') {
      setMensaje({ tipo: 'error', texto: 'Solo puedes entregar un pedido que está en camino.' });
      return;
    }

    const unidades = Number(formRecepcion.unidades_recibidas);
    if (!Number.isInteger(unidades) || unidades < 0) {
      setMensaje({ tipo: 'error', texto: 'Ingresa un número entero de unidades recibidas.' });
      return;
    }
    if (unidades > recibiendo.unidades) {
      setMensaje({
        tipo: 'error',
        texto: `No puedes recibir más de ${recibiendo.unidades} unidades.`,
      });
      return;
    }
    if (!formRecepcion.recibido_por.trim()) {
      setMensaje({ tipo: 'error', texto: 'Escribe quién recibió el pedido en la sucursal.' });
      return;
    }
    if (fotosEntregaRecepcion.length === 0) {
      setMensaje({ tipo: 'error', texto: 'Adjunta al menos una foto de la entrega.' });
      return;
    }
    if (!firmaRecepcion) {
      setMensaje({ tipo: 'error', texto: 'Falta la firma de quien recibió el pedido.' });
      return;
    }

    const faltantes = unidades < recibiendo.unidades;
    if (faltantes && !formRecepcion.observaciones.trim()) {
      setMensaje({ tipo: 'error', texto: 'Hay faltantes: describe en observaciones qué faltó.' });
      return;
    }

    try {
      setEnviandoRecepcion(true);
      await pedidosRepository.confirmarRecepcion(recibiendo.id, {
        unidades_recibidas: unidades,
        recibido_por: formRecepcion.recibido_por,
        observaciones: formRecepcion.observaciones,
        fotosEntrega: fotosEntregaRecepcion,
        firma: evidenciasRepository.dataUrlABlob(firmaRecepcion),
      });
      setMensaje({
        tipo: faltantes ? 'aviso' : 'exito',
        texto: faltantes
          ? `Entrega registrada con faltantes: pediste ${recibiendo.unidades} y recibió ${unidades}.`
          : 'Entrega registrada con foto y firma. El pedido quedó entregado.',
      });
      setRecibiendo(null);
      await cargar({ silencioso: true });
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudo registrar la entrega.' });
    } finally {
      setEnviandoRecepcion(false);
    }
  };

  const ejecutarAccion = (p, accion) => {
    if (accion.siguiente === 'RECOGIDO') {
      if (perfil?.roles?.nombre === 'operador_planta') {
        abrirCargaInternaPlanta(p);
        return;
      }
      abrirCarga(p);
      return;
    }
    if (accion.siguiente === 'ENTREGADO') {
      abrirRecepcion(p);
      return;
    }
    cambiarEstado(p, accion.siguiente);
  };

  const cambiarArchivoPedido = async (pedido) => {
    const archivado = archivoPersonal.ids.has(String(pedido.id));
    try {
      setArchivandoPedidoId(pedido.id);
      if (archivado) await archivoPersonal.restaurar(pedido.id);
      else await archivoPersonal.archivar(pedido.id);
      setMensaje({
        tipo: 'exito',
        texto: archivado
          ? `Pedido #${pedido.id} restaurado en tu vista.`
          : `Pedido #${pedido.id} archivado solo para tu cuenta.`,
      });
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudo actualizar el archivo personal.' });
    } finally {
      setArchivandoPedidoId(null);
    }
  };

  const pedidosMostrados = useMemo(
    () => {
      const porArchivo = puedeArchivar
        ? pedidos.filter((pedido) => (
          archivoPersonal.ids.has(String(pedido.id)) === verArchivadosPersonales
        ))
        : pedidos;
      if (!filtroSucursal) return porArchivo;
      return porArchivo.filter((pedido) => (
        String(pedido.sucursal_id) === String(filtroSucursal.id)
        && (verArchivadosPersonales || ['LISTO', 'RECOGIDO'].includes(pedido.estado))
      ));
    },
    [archivoPersonal.ids, filtroSucursal, pedidos, puedeArchivar, verArchivadosPersonales]
  );
  const porEstado = useMemo(
    () => ORDEN.map((e) => ({ estado: e, items: pedidosMostrados.filter((p) => p.estado === e) })).filter((g) => g.items.length > 0),
    [pedidosMostrados]
  );
  const cantidadArchivada = useMemo(
    () => pedidos.filter((pedido) => archivoPersonal.ids.has(String(pedido.id))).length,
    [archivoPersonal.ids, pedidos]
  );

  useEffect(() => {
    if (!pedidoObjetivo) {
      pedidoObjetivoDesplazadoRef.current = null;
      return;
    }
    if (!pedidos.length || pedidoObjetivoDesplazadoRef.current === pedidoObjetivo) return;
    const objetivo = pedidos.find((pedido) => String(pedido.id) === String(pedidoObjetivo));
    if (!objetivo) return;

    setDestacadoId(Number(pedidoObjetivo));
    if (puedeArchivar && archivoPersonal.cargando) return;
    const archivado = puedeArchivar && archivoPersonal.ids.has(String(objetivo.id));
    if (archivado !== verArchivadosPersonales) {
      setVerArchivadosPersonales(archivado);
      return;
    }

    const grupo = porEstado.find(({ estado }) => estado === objetivo.estado);
    if (grupo?.items.length > LIMITE_PEDIDOS_POR_ESTADO && !estadosExpandidos[objetivo.estado]) {
      setEstadosExpandidos((actuales) => ({ ...actuales, [objetivo.estado]: true }));
      return;
    }

    const destino = document.getElementById(`pedido-${pedidoObjetivo}`);
    if (destino) {
      destino.scrollIntoView({ behavior: 'smooth', block: 'center' });
      pedidoObjetivoDesplazadoRef.current = pedidoObjetivo;
    }
  }, [
    archivoPersonal.cargando,
    archivoPersonal.ids,
    estadosExpandidos,
    pedidoObjetivo,
    pedidos,
    puedeArchivar,
    porEstado,
    verArchivadosPersonales,
  ]);

  const pendientesAccion = pedidosMostrados.filter((p) => acciones.some((a) => a.estado === p.estado)).length;
  const puedeVerInventario = ['operador_planta', 'administrador', 'superadmin'].includes(perfil?.roles?.nombre);

  const actualizarInventario = async () => {
    if (!puedeVerInventario) return;
    setActualizandoInventario(true);
    setErrorDisponibilidad('');
    try {
      setDisponibilidad(await pedidosRepository.obtenerDisponibilidadPedidosPlanta());
    } catch (err) {
      setErrorDisponibilidad(err.message || 'No se pudo actualizar el inventario de planta');
    } finally {
      setActualizandoInventario(false);
    }
  };

  useEffect(() => {
    if (puedeVerInventario) return;
    setMostrarInventario(false);
    setDisponibilidad(null);
    setErrorDisponibilidad('');
  }, [puedeVerInventario]);

  return (
    <div className={`min-h-screen ${darkMode ? 'bg-slate-950 text-slate-100' : 'bg-gray-100 text-gray-900'}`}>
      <header className={`sticky top-0 z-20 border-b backdrop-blur-xl ${darkMode ? 'bg-slate-950/90 border-slate-800' : 'bg-white/90 border-gray-200'}`}>
        <div className="max-w-5xl mx-auto px-4 md:px-6 py-3 md:py-4">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <button
              onClick={() => navigate('/panel')}
              className={`p-2.5 rounded-xl border transition ${darkMode ? 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800' : 'bg-gray-50 border-gray-300 text-gray-600 hover:bg-gray-100'}`}
              aria-label="Volver al panel"
              title="Volver al panel"
            >
              <ArrowLeft size={18} />
            </button>
            <div className={`p-2 rounded-xl border ${color} shrink-0`}>
              <PackageCheck size={18} />
            </div>
            <div className="flex-1 min-w-0">
              <h1 className={`text-base md:text-xl font-black tracking-tight truncate ${strong}`}>{titulo}</h1>
              <p className={`text-[10px] md:text-xs font-medium ${muted}`}>
                {subtitulo}
                {pendientesAccion > 0 && <span className={`font-bold ${strong}`}> · {pendientesAccion} por atender</span>}
              </p>
            </div>
            {puedeVerInventario && (
              <button
                onClick={() => {
                  setMostrarInventario(true);
                  actualizarInventario();
                }}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                  darkMode
                    ? 'border-purple-800 bg-purple-950/50 text-purple-300 hover:bg-purple-900/50'
                    : 'border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100'
                }`}
                aria-label="Ver inventario de planta"
              >
                <Boxes size={17} />
                <span className="hidden sm:inline">Inventario</span>
              </button>
            )}
            {perfil?.roles?.nombre === 'operador_planta' && (
              <button
                type="button"
                onClick={() => abrirLoteEnCamino()}
                disabled={fechasLoteEnCamino.length === 0}
                title={fechasLoteEnCamino.length > 0 ? 'Registrar todos los pedidos LISTO de una fecha en camino' : 'No hay pedidos LISTO'}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  darkMode
                    ? 'border-cyan-800 bg-cyan-950/50 text-cyan-300 hover:bg-cyan-900/50'
                    : 'border-cyan-200 bg-cyan-50 text-cyan-700 hover:bg-cyan-100'
                }`}
              >
                <CalendarDays size={17} />
                <span className="hidden sm:inline">Registrar lote en camino</span>
              </button>
            )}
            {perfil?.roles?.nombre === 'operador_planta' && (
              <button
                type="button"
                onClick={abrirEstimacionPreparacionFecha}
                disabled={fechasDisponiblesEstimacion.length === 0 || cargandoResumen || procesandoEstimacionFecha}
                title={fechasDisponiblesEstimacion.length > 0
                  ? 'Asignar tiempo de preparación por fecha'
                  : 'No hay fechas con pedidos en preparación'}
                aria-label="Asignar tiempo de preparación por fecha"
                className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  darkMode
                    ? 'border-blue-800 bg-blue-950/50 text-blue-300 hover:bg-blue-900/50'
                    : 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                }`}
              >
                <Clock3 size={17} />
                <span className="hidden sm:inline">Tiempo preparación</span>
                {fechasDisponiblesEstimacion.length > 0 && (
                  <span className="rounded-full bg-blue-600/10 px-1.5 py-0.5 text-[10px]">
                    {fechasDisponiblesEstimacion.length}
                  </span>
                )}
              </button>
            )}
            <button
              onClick={toggleTheme}
              className={`p-2.5 rounded-xl border transition ${darkMode ? 'bg-slate-900 border-slate-800 text-amber-400' : 'bg-gray-50 border-gray-300 text-amber-500'}`}
              aria-label="Cambiar tema"
            >
              {darkMode ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button
              onClick={() => authRepository.logout()}
              className="p-2.5 rounded-xl bg-red-950/50 border border-red-800/50 text-red-300 transition"
              aria-label="Salir"
            >
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>

      <main className={`${compactoPlanta
        ? 'max-w-7xl py-4 space-y-4'
        : panelLateral
          ? 'w-full py-5 space-y-5'
          : 'max-w-5xl py-5 space-y-5'} mx-auto px-4 md:px-6`}
      >
        {pedidoObjetivo && (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 text-sm ${
              darkMode
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                : 'border-amber-300 bg-amber-50 text-amber-800'
            }`}
          >
            Mostrando el pedido <strong>#{pedidoObjetivo}</strong>, el del aviso que abriste.
          </div>
        )}
        {estadoGps && (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 text-sm ${
              estadoGps.startsWith('No se pudo') || estadoGps.includes('denegado') || estadoGps.includes('requiere')
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
            }`}
          >
            {estadoGps}
            <span className="mt-1 block text-xs opacity-80">
              Mantén abierta esta pantalla durante el trayecto; el navegador puede pausar el GPS si queda en segundo plano.
            </span>
          </div>
        )}
        {mensaje && (
          <div className={`flex items-start gap-3 p-4 rounded-2xl border ${
            mensaje.tipo === 'error'
              ? 'bg-red-950/40 border-red-800/50 text-red-300'
              : 'bg-emerald-950/40 border-emerald-800/50 text-emerald-300'
          }`}>
            {mensaje.tipo === 'error' ? <AlertCircle size={18} className="shrink-0 mt-0.5" /> : <CheckCircle size={18} className="shrink-0 mt-0.5" />}
            <p className="text-sm font-semibold">{mensaje.texto}</p>
          </div>
        )}

        <div className={compactoPlanta
          ? 'grid items-start gap-4 md:grid-cols-[minmax(13rem,0.7fr)_minmax(0,2fr)]'
          : panelLateral
            ? 'grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]'
            : 'space-y-5'}
        >
          {panelLateral && (
            <aside className="min-w-0 space-y-4 xl:sticky xl:top-24 xl:max-h-[calc(100vh-7rem)] xl:overflow-y-auto">
              {panelLateral}
            </aside>
          )}
          {mostrarResumenPedidosPorCompletar && (
            <section
              className={`${card} w-full max-w-full space-y-2 overflow-hidden rounded-xl border p-3 md:sticky md:top-4 md:max-h-[calc(100vh-2rem)] md:overflow-y-auto`}
              aria-label="Resumen de pedidos por completar por fecha"
            >
              <div>
                <h2 className={`text-base font-black ${strong}`}>Pedidos por completar por fecha</h2>
                <p className={`mt-1 text-xs ${muted}`}>
                  Incluye aprobados y en preparación. Al marcar un pedido como listo, se descuenta del total.
                </p>
              </div>
              {cargandoResumen ? (
                <p className={`text-sm ${muted}`}>Calculando pedidos por completar...</p>
              ) : errorResumen ? (
                <p role="alert" className="text-sm font-semibold text-red-500">
                  No se pudo cargar el resumen: {errorResumen}
                </p>
              ) : resumenPorCompletar.length === 0 ? (
                <p className={`text-sm ${muted}`}>No hay pedidos por completar.</p>
              ) : (
                <div className="flex gap-2 overflow-x-auto pb-1 md:grid md:gap-2">
                  {resumenPorCompletar.map((resumen) => {
                    const pedidosPreparacion = obtenerPedidosEnPreparacion(resumen);
                    return (
                      <button
                        type="button"
                        key={resumen.fecha}
                        onClick={() => {
                          setResumenSeleccionadoFecha(resumen.fecha);
                        }}
                        aria-label={`Ver detalle de ${resumen.totalUnidades} unidades por completar para ${formatearFechaPedido(resumen.fecha)}${pedidosPreparacion.length ? `; ${pedidosPreparacion.length} pedidos en preparación disponibles para estimar` : ''}`}
                        className={`w-full min-w-[240px] shrink-0 rounded-lg border border-l-4 p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 md:min-w-0 ${
                          darkMode
                            ? 'border-blue-500/40 border-l-blue-400 bg-blue-500/10 hover:bg-blue-500/20 focus-visible:ring-blue-400'
                            : 'border-blue-300 border-l-blue-600 bg-blue-100 hover:bg-blue-200 focus-visible:ring-blue-500'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                          <h3 className={`flex items-center gap-1.5 text-sm font-bold ${strong}`}>
                            <CalendarDays size={14} className={darkMode ? 'text-blue-300' : 'text-blue-700'} />
                            {formatearFechaPedido(resumen.fecha)}
                          </h3>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <p className={`text-xs ${normal}`}>
                              {resumen.cantidadPedidos} {resumen.cantidadPedidos === 1 ? 'pedido por completar' : 'pedidos por completar'}
                            </p>
                            {pedidosPreparacion.length > 0 && (
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                darkMode ? 'bg-blue-500/20 text-blue-200' : 'bg-blue-200 text-blue-900'
                              }`}>
                                {pedidosPreparacion.length} en preparación
                              </span>
                            )}
                          </div>
                        </div>
                        <p className={`mt-1 text-xl font-black ${darkMode ? 'text-blue-200' : 'text-blue-900'}`}>
                          {new Intl.NumberFormat('es-BO').format(resumen.totalUnidades)} unidades
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          <div
            ref={listaPedidosRef}
            id="pedidos-operacion-lista"
            className={compactoPlanta ? 'min-w-0 space-y-4' : 'min-w-0 space-y-5 scroll-mt-24'}
          >
            {filtroSucursal && (
              <div className={`${card} flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3`}>
                <div>
                  <p className={`text-xs font-semibold ${muted}`}>
                    {verArchivadosPersonales ? 'Pedidos archivados de' : 'Pedidos listos para recoger en'}
                  </p>
                  <p className={`text-sm font-bold ${strong}`}>{filtroSucursal.nombre}</p>
                </div>
                <button
                  type="button"
                  onClick={onLimpiarFiltroSucursal}
                  className={`rounded-lg border px-3 py-2 text-xs font-bold transition ${
                    darkMode
                      ? 'border-slate-700 text-slate-200 hover:bg-slate-800'
                      : 'border-gray-300 text-gray-700 hover:bg-gray-100'
                  }`}
                >
                  Mostrar todos los pedidos
                </button>
              </div>
            )}
            {puedeArchivar && (
              <div className={`${card} rounded-xl border p-3`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className={`text-sm font-bold ${strong}`}>
                      {verArchivadosPersonales ? 'Pedidos archivados' : 'Pedidos activos'}
                    </p>
                    <p className={`mt-1 text-xs ${muted}`}>
                      El archivado solo oculta pedidos entregados, cancelados o rechazados en tu cuenta.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setVerArchivadosPersonales((actual) => !actual)}
                    disabled={archivoPersonal.cargando || Boolean(archivoPersonal.error)}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      darkMode
                        ? 'border-slate-700 text-slate-200 hover:bg-slate-800'
                        : 'border-gray-300 text-gray-700 hover:bg-gray-100'
                    }`}
                  >
                    {verArchivadosPersonales ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                    {verArchivadosPersonales ? 'Ver pedidos activos' : `Ver archivados (${cantidadArchivada})`}
                  </button>
                </div>
                {archivoPersonal.error && (
                  <p role="alert" className="mt-2 text-xs font-semibold text-red-500">
                    No se pudo cargar tu archivo personal: {archivoPersonal.error}
                  </p>
                )}
              </div>
            )}
            {cargando || (puedeArchivar && archivoPersonal.cargando) ? (
              <div className={`flex items-center justify-center gap-2 py-20 ${muted}`}>
                <Loader2 size={20} className="animate-spin" /> Cargando pedidos...
              </div>
            ) : pedidosMostrados.length === 0 ? (
              <div className={`${card} border rounded-2xl py-16 text-center ${muted}`}>
                <ShoppingCart size={28} className="mx-auto mb-2 opacity-40" />
                <p className="text-sm font-semibold">
                  {verArchivadosPersonales
                    ? (filtroSucursal
                      ? `No hay pedidos archivados para ${filtroSucursal.nombre}`
                      : 'No tienes pedidos archivados')
                    : filtroSucursal
                    ? `No hay pedidos listos para recoger en ${filtroSucursal.nombre}`
                    : 'No hay pedidos registrados'}
                </p>
              </div>
            ) : (
              porEstado.map(({ estado, items }) => (
                <section key={estado}>
                  <div className={`flex flex-wrap items-center justify-between gap-2 ${compactoPlanta ? 'mb-2' : 'mb-2.5'}`}>
                    <div className="flex items-center gap-2">
                      <h2 className={`text-xs font-bold uppercase tracking-wider ${muted}`}>{ESTADOS[estado]}</h2>
                      <span className={`px-2 py-0.5 text-[10px] font-bold rounded-lg border ${BADGE[estado]}`}>{items.length}</span>
                    </div>
                    {items.length > LIMITE_PEDIDOS_POR_ESTADO && (
                      <button
                        type="button"
                        aria-expanded={Boolean(estadosExpandidos[estado])}
                        aria-controls={`pedidos-estado-${estado}`}
                        onClick={() => setEstadosExpandidos((actuales) => ({
                          ...actuales,
                          [estado]: !actuales[estado],
                        }))}
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition ${
                          darkMode ? 'text-cyan-300 hover:bg-cyan-500/10' : 'text-cyan-700 hover:bg-cyan-50'
                        }`}
                      >
                        {estadosExpandidos[estado] ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        {estadosExpandidos[estado] ? 'Ver menos' : 'Ver más'}
                      </button>
                    )}
                  </div>
                  <div
                    id={`pedidos-estado-${estado}`}
                    className={compactoPlanta ? 'grid w-full grid-cols-1 gap-2 sm:grid-cols-2' : 'space-y-2.5'}
                  >
                    {(estadosExpandidos[estado] ? items : items.slice(0, LIMITE_PEDIDOS_POR_ESTADO)).map((p) => {
                      const disponibles = acciones.filter((a) => a.estado === estado);
                      const accion = disponibles[0];
                      const requiereStock = accion?.siguiente === 'EN_PREPARACION';
                      const stockVerificado = Boolean(disponibilidad) && !errorDisponibilidad;
                      const stockInsuficiente = requiereStock
                        && stockVerificado
                        && Number(disponibilidad.unidades_disponibles) < Number(p.unidades);
                      const esperaStock = requiereStock && !stockVerificado;
                      const pedidoArchivado = archivoPersonal.ids.has(String(p.id));
                      return (
                        <div
                          key={p.id}
                          id={`pedido-${p.id}`}
                          className={`${card} w-full max-w-full overflow-hidden border ${compactoPlanta ? 'rounded-xl p-3' : 'rounded-2xl p-4'} ${
                            destacadoId === p.id
                              ? 'ring-2 ring-amber-500 border-amber-500/60'
                              : ''
                          }`}
                        >
                          <div className={`flex items-start ${compactoPlanta ? 'gap-2' : 'gap-3'} max-w-full`}>
                            <div className={`hidden sm:block ${compactoPlanta ? 'p-2' : 'p-2.5'} rounded-xl shrink-0 ${darkMode ? 'bg-slate-800' : 'bg-gray-100'}`}>
                              <Store size={compactoPlanta ? 15 : 17} className="text-amber-500" />
                            </div>
                            <div className="w-full min-w-0">
                              <div className="flex w-full min-w-0 flex-wrap items-start gap-1.5">
                                <span className={`${compactoPlanta ? 'text-[13px]' : 'text-sm'} w-full max-w-full whitespace-normal [overflow-wrap:anywhere] break-words font-bold leading-tight ${strong}`}>{p.sucursales?.nombre || 'Sucursal'}</span>
                                {p.sucursales?.sector && (
                                  <span className={`px-2 py-0.5 text-[10px] font-bold rounded-md border ${BADGE[estado]}`}>
                                    {p.sucursales.sector}
                                  </span>
                                )}
                                <span className={`text-[11px] ${muted}`}>#{p.id}</span>
                                {p.despacho_externo && (
                                  <span className="rounded-full border border-orange-400/40 bg-orange-500/10 px-2 py-0.5 text-[10px] font-bold text-orange-300">
                                    Transporte externo · {p.despacho_externo.transportista_nombre}
                                  </span>
                                )}
                                {p.emergencia && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-bold text-red-500">
                                    <AlertCircle size={11} /> Emergencia
                                  </span>
                                )}
                              </div>

                              <p className={`${compactoPlanta ? 'mt-1' : 'mt-1.5'} ${compactoPlanta ? 'text-[13px]' : 'text-sm'} ${normal}`}>
                                <span className="font-bold">{p.unidades} unidades</span>
                                {puedeVerKilosEquivalentes && Number(p.kilos_despachados) > 0 && (
                                  <span className={muted}> · {p.kilos_despachados} kg eq.</span>
                                )}
                              </p>
                              {['EN_PREPARACION', 'RECOGIDO'].includes(estado) && (() => {
                                const estimacion = obtenerEstimacionPedido(p, ahora);
                                const esPreparacion = estado === 'EN_PREPARACION';
                                return (
                                  <div className={`mt-2 rounded-lg px-3 py-2 text-xs ${
                                    esPreparacion
                                      ? darkMode ? 'bg-blue-500/10 text-blue-300' : 'bg-blue-50 text-blue-800'
                                      : darkMode ? 'bg-cyan-500/10 text-cyan-300' : 'bg-cyan-50 text-cyan-800'
                                  }`}>
                                    {estimacion ? (
                                      <p className="font-semibold">
                                        {estimacion.vencida
                                          ? `Se cumplió la hora estimada (${estimacion.hora})`
                                          : `${esPreparacion ? 'Listo' : 'Llega'} aproximadamente en ${estimacion.minutosRestantes} min · ${estimacion.hora}`}
                                      </p>
                                    ) : (
                                      <p className="font-semibold">
                                        {esPreparacion
                                          ? 'Planta aún no informó el tiempo estimado de preparación.'
                                          : 'Aún no se registró la hora estimada de llegada.'}
                                      </p>
                                    )}
                                  </div>
                                );
                              })()}
                              <p className={`mt-1 flex items-center gap-1.5 ${compactoPlanta ? 'text-[11px]' : 'text-xs'} ${muted}`}>
                                <CalendarDays size={12} /> Para el {new Date(`${p.fecha}T00:00:00`).toLocaleDateString('es-BO', { day: 'numeric', month: 'long' })}
                                <span className="ml-1">· pedido {new Date(p.creado_en).toLocaleDateString('es-BO')}</span>
                              </p>
                              {p.observaciones && <p className={`mt-2 text-xs italic ${muted}`}>“{p.observaciones}”</p>}
                              {p.estado === 'RECHAZADO' && p.motivo_rechazo && (
                                <p className={`mt-2 rounded-lg border border-rose-500/20 bg-rose-500/5 px-3 py-2 text-xs ${normal}`}>
                                  <span className="font-bold text-rose-400">Motivo del rechazo: </span>
                                  {p.motivo_rechazo}
                                </p>
                              )}

                              {accion && (
                                <button
                                  onClick={() => ejecutarAccion(p, accion)}
                                  disabled={procesando === p.id || stockInsuficiente || esperaStock}
                                  className={`${compactoPlanta ? 'mt-2 py-2 text-xs' : 'mt-3 py-2.5 text-sm'} w-full flex items-center justify-center gap-2 ${accion.clase} disabled:opacity-60 px-4 rounded-xl font-bold transition`}
                                >
                                  {procesando === p.id ? <Loader2 size={16} className="animate-spin" /> : <accion.icono size={16} />}
                                  {stockInsuficiente
                                    ? 'Stock insuficiente'
                                    : esperaStock
                                      ? 'Verificando inventario...'
                                      : accion.texto}
                                </button>
                              )}
                              {stockInsuficiente && (
                                <p className="mt-2 text-xs font-semibold text-amber-500">
                                  Este pedido necesita {p.unidades} unidades y quedan {disponibilidad.unidades_disponibles} disponibles. No se inicia hasta reponer inventario.
                                </p>
                              )}
                              {requiereStock && errorDisponibilidad && (
                                <p className="mt-2 text-xs font-semibold text-red-500">
                                  No se puede iniciar sin verificar el inventario.
                                </p>
                              )}

                              {!accion && estado === 'ENTREGADO' && p.pedido_recepciones?.[0] && (
                                <p className={`mt-2 text-xs font-semibold text-emerald-500`}>
                                  Recibió {p.pedido_recepciones[0].unidades_recibidas} unidades
                                </p>
                              )}
                              {puedeArchivar && ESTADOS_ARCHIVABLES.includes(estado) && (
                                <button
                                  type="button"
                                  onClick={() => cambiarArchivoPedido(p)}
                                  disabled={archivandoPedidoId === p.id || archivoPersonal.cargando || Boolean(archivoPersonal.error)}
                                  className={`mt-2 inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                                    darkMode
                                      ? 'border-slate-700 text-slate-200 hover:bg-slate-800'
                                      : 'border-gray-300 text-gray-700 hover:bg-gray-100'
                                  }`}
                                >
                                  {archivandoPedidoId === p.id
                                    ? <Loader2 size={14} className="animate-spin" />
                                    : pedidoArchivado ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                                  {pedidoArchivado ? 'Restaurar pedido' : 'Archivar para mí'}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))
            )}
          </div>
        </div>
      </main>

      {resumenSeleccionado && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={(evento) => {
            if (evento.target === evento.currentTarget) {
              setResumenSeleccionadoFecha(null);
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="resumen-completar-detalle-titulo"
            className={`${card} my-4 max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border p-5 shadow-2xl`}
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 id="resumen-completar-detalle-titulo" className={`text-lg font-black ${strong}`}>
                  Detalle del {formatearFechaPedido(resumenSeleccionado.fecha)}
                </h2>
                <p className={`mt-1 text-xs ${muted}`}>
                  Origen de los pedidos por completar, agrupados por sucursal.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResumenSeleccionadoFecha(null)}
                className={`rounded-xl p-2 ${muted} hover:bg-slate-500/10`}
                aria-label="Cerrar detalle"
              >
                <X size={18} />
              </button>
            </div>

            <div className={`mb-4 flex items-center justify-between gap-3 rounded-xl border p-3 ${
              darkMode ? 'border-slate-700 bg-slate-950/40' : 'border-gray-200 bg-gray-50'
            }`}>
              <span className={`text-sm ${normal}`}>
                {resumenSeleccionado.cantidadPedidos} {resumenSeleccionado.cantidadPedidos === 1 ? 'pedido por completar' : 'pedidos por completar'}
              </span>
              <div className="text-right">
                <p className={`text-[10px] ${muted}`}>Total de la fecha</p>
                <strong className={`text-base ${strong}`}>
                  {new Intl.NumberFormat('es-BO').format(resumenSeleccionado.totalUnidades)} unidades
                </strong>
              </div>
            </div>

            <div className="space-y-2">
              {resumenSeleccionado.sucursales.map((sucursal) => (
                <section
                  key={sucursal.sucursalId ?? sucursal.nombre}
                  className={`rounded-xl border p-3 ${
                    darkMode ? 'border-slate-800 bg-slate-950/40' : 'border-gray-200 bg-gray-50'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className={`text-sm font-bold ${strong}`}>{sucursal.nombre}</h3>
                      {sucursal.sector && <p className={`mt-0.5 text-xs ${muted}`}>{sucursal.sector}</p>}
                    </div>
                    <div className="text-right">
                      <p className={`text-[10px] ${muted}`}>Total de esta sucursal</p>
                      <p className={`text-sm font-black ${strong}`}>
                        {new Intl.NumberFormat('es-BO').format(sucursal.totalUnidades)} unidades
                      </p>
                      <p className={`text-[11px] ${muted}`}>
                        {sucursal.cantidadPedidos} {sucursal.cantidadPedidos === 1 ? 'pedido' : 'pedidos'}
                      </p>
                    </div>
                  </div>
                  <ul className={`mt-2 space-y-1 border-t pt-2 ${darkMode ? 'border-slate-800' : 'border-gray-200'}`}>
                    {sucursal.pedidos.map((pedido) => (
                      <li key={pedido.id} className={`flex items-center justify-between gap-3 text-xs ${normal}`}>
                        <span className="flex flex-wrap items-center gap-2">
                          <span>Pedido #{pedido.id}</span>
                          <span className={`rounded border px-1.5 py-0.5 text-[10px] ${BADGE[pedido.estado]}`}>
                            {ESTADOS[pedido.estado] || pedido.estado}
                          </span>
                        </span>
                        <span className="font-semibold">{pedido.unidades} unidades</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </section>
        </div>
      )}

      {mostrarModalEstimacionFecha && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="tiempo-preparacion-fecha-titulo"
            className={`${card} w-full max-w-md rounded-2xl border p-5 shadow-2xl`}
          >
            <h2 id="tiempo-preparacion-fecha-titulo" className={`text-lg font-black ${strong}`}>
              Asignar tiempo de preparación
            </h2>
            <p className={`mt-2 text-sm ${muted}`}>
              Elige una fecha con pedidos en preparación. El tiempo se aplicará a todos los pedidos que sigan en ese estado para esa fecha.
            </p>
            <label htmlFor="fecha-estimacion-preparacion" className={`mt-4 block text-xs font-semibold uppercase tracking-wider ${label}`}>
              Fecha del pedido
              <select
                id="fecha-estimacion-preparacion"
                autoFocus
                value={fechaEstimacionSeleccionada?.fecha || ''}
                onChange={(evento) => {
                  const seleccion = fechasDisponiblesEstimacion.find(
                    ({ resumen }) => resumen.fecha === evento.target.value
                  );
                  setFechaEstimacionSeleccionada(seleccion?.resumen || null);
                  setErrorEstimacionFecha('');
                }}
                className={`mt-2 w-full rounded-xl border px-4 py-3 text-sm font-bold outline-none focus:ring-2 ${input}`}
              >
                <option value="">Selecciona una fecha</option>
                {fechasDisponiblesEstimacion.map(({ resumen, pedidos: pedidosFecha, cantidadConEstimacion }) => {
                  const estadoEstimacion = cantidadConEstimacion === pedidosFecha.length
                    ? 'ya asignada · actualizable'
                    : cantidadConEstimacion > 0
                      ? `${cantidadConEstimacion}/${pedidosFecha.length} con hora`
                      : 'sin hora asignada';
                  return (
                    <option key={resumen.fecha} value={resumen.fecha}>
                      {formatearFechaPedido(resumen.fecha)} · {pedidosFecha.length} {pedidosFecha.length === 1 ? 'pedido' : 'pedidos'} · {estadoEstimacion}
                    </option>
                  );
                })}
              </select>
            </label>
            {fechaEstimacionSeleccionada && (
              <div className={`mt-3 rounded-xl border p-3 ${
                darkMode ? 'border-slate-800 bg-slate-950/40' : 'border-gray-200 bg-gray-50'
              }`}>
                <p className={`text-xs font-semibold ${normal}`}>
                  {pedidosEstimacionFecha.length} pedidos · {new Intl.NumberFormat('es-BO').format(unidadesEstimacionFecha)} unidades
                </p>
                <p className={`mt-1 text-[11px] ${muted}`}>
                  Sucursales: {sucursalesEstimacionFecha.join(', ')}
                </p>
                <p className={`mt-1 text-[11px] ${muted}`}>
                  {datosEstimacionFechaSeleccionada?.cantidadConEstimacion === pedidosEstimacionFecha.length
                    ? 'Ya tiene estimación; al guardar se actualizará para todos.'
                    : datosEstimacionFechaSeleccionada?.cantidadConEstimacion
                      ? `Hay ${datosEstimacionFechaSeleccionada.cantidadConEstimacion} pedido(s) con hora; al guardar se actualizará para todos.`
                      : 'Todavía no tiene hora; al guardar se asignará a todos.'}
                </p>
              </div>
            )}
            <div className="mt-5 grid grid-cols-2 gap-3">
              <label htmlFor="tiempo-preparacion-horas" className={`block text-xs font-semibold uppercase tracking-wider ${label}`}>
                Horas
                <input
                  id="tiempo-preparacion-horas"
                  type="number"
                  min="0"
                  max={Number(tiempoPreparacionMinutos) > 0 ? 23 : 24}
                  step="1"
                  value={tiempoPreparacionHoras}
                  onChange={(e) => {
                    setTiempoPreparacionHoras(e.target.value);
                    if (Number(e.target.value) === 24) setTiempoPreparacionMinutos('0');
                  }}
                  className={`mt-2 w-full rounded-xl border px-4 py-3 text-lg font-bold outline-none focus:ring-2 ${input}`}
                  placeholder="0"
                />
              </label>
              <label htmlFor="tiempo-preparacion-minutos" className={`block text-xs font-semibold uppercase tracking-wider ${label}`}>
                Minutos
                <input
                  id="tiempo-preparacion-minutos"
                  type="number"
                  min="0"
                  max={Number(tiempoPreparacionHoras) === 24 ? 0 : 59}
                  step="1"
                  value={tiempoPreparacionMinutos}
                  onChange={(e) => setTiempoPreparacionMinutos(e.target.value)}
                  className={`mt-2 w-full rounded-xl border px-4 py-3 text-lg font-bold outline-none focus:ring-2 ${input}`}
                  placeholder="30"
                />
              </label>
            </div>
            <p className={`mt-2 text-[11px] ${muted}`}>
              El tiempo se cuenta desde ahora. La sucursal verá la hora aproximada en que estará listo.
            </p>
            {errorEstimacionFecha && (
              <p role="alert" className="mt-3 text-sm font-semibold text-red-500">
                {errorEstimacionFecha}
              </p>
            )}
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => {
                  setMostrarModalEstimacionFecha(false);
                  setFechaEstimacionSeleccionada(null);
                  setErrorEstimacionFecha('');
                }}
                disabled={procesandoEstimacionFecha}
                className={`flex-1 rounded-xl border px-4 py-3 text-sm font-semibold ${input}`}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={guardarEstimacionPreparacionFecha}
                disabled={procesandoEstimacionFecha || !fechaEstimacionSeleccionada || pedidosEstimacionFecha.length === 0}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-blue-700 disabled:opacity-60"
              >
                {procesandoEstimacionFecha && <Loader2 size={16} className="animate-spin" />}
                Guardar para esta fecha
              </button>
            </div>
          </section>
        </div>
      )}

      {mostrarInventario && puedeVerInventario && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="inventario-pedidos-titulo"
            className={`${card} my-4 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border p-5 shadow-2xl`}
          >
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h2 id="inventario-pedidos-titulo" className={`text-lg font-black ${strong}`}>
                  Inventario de planta
                </h2>
                <p className={`mt-1 text-xs ${muted}`}>Disponible para iniciar pedidos aprobados</p>
              </div>
              <button
                onClick={() => setMostrarInventario(false)}
                className={`rounded-xl p-2 ${muted} hover:bg-slate-500/10`}
                aria-label="Cerrar inventario"
              >
                <X size={18} />
              </button>
            </div>

            {errorDisponibilidad ? (
              <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-500">
                No se pudo consultar el inventario: {errorDisponibilidad}
              </p>
            ) : disponibilidad ? (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className={`${card} rounded-xl border p-3`}>
                    <p className={`text-[10px] font-bold uppercase tracking-wide ${muted}`}>Stock total de planta</p>
                    <p className={`mt-1 text-xl font-black ${strong}`}>{disponibilidad.unidades_stock} <span className="text-xs font-semibold">unid.</span></p>
                    {puedeVerKilosEquivalentes && (
                      <p className={`text-xs ${muted}`}>{Number(disponibilidad.kilos_stock).toLocaleString()} kg</p>
                    )}
                  </div>
                  <div className={`${card} rounded-xl border p-3`}>
                    <p className={`text-[10px] font-bold uppercase tracking-wide ${muted}`}>Reservado</p>
                    <p className={`mt-1 text-xl font-black ${strong}`}>{disponibilidad.unidades_reservadas} <span className="text-xs font-semibold">unid.</span></p>
                  </div>
                  <div className={`${card} rounded-xl border p-3`}>
                    <p className={`text-[10px] font-bold uppercase tracking-wide ${muted}`}>Disponible</p>
                    <p className={`mt-1 text-xl font-black ${Number(disponibilidad.unidades_disponibles) > 0 ? 'text-emerald-500' : 'text-amber-500'}`}>
                      {disponibilidad.unidades_disponibles} <span className="text-xs font-semibold">unid.</span>
                    </p>
                  </div>
                </div>
                <p className={`mt-3 text-xs ${muted}`}>
                  El stock es el saldo actual; la reserva solo suma pedidos en preparación y listos. Los pedidos en camino dejan de figurar como reserva y su salida se registra en el despacho. Las salidas anteriores al cálculo nuevo pueden no tener kilos equivalentes.
                </p>
              </>
            ) : (
              <p className={`py-5 text-center text-sm ${muted}`}>Consultando inventario...</p>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={actualizarInventario}
                disabled={actualizandoInventario}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold disabled:opacity-50 ${input}`}
              >
                <RefreshCw size={15} className={actualizandoInventario ? 'animate-spin' : ''} />
                Actualizar
              </button>
              <button
                onClick={() => setMostrarInventario(false)}
                className="rounded-xl bg-purple-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-purple-700"
              >
                Cerrar
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Formulario 2: salida de la planta hacia el distribuidor */}
      {mostrarLoteEnCamino && (
        <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/70 p-3 backdrop-blur-sm md:p-5">
          <div className={`${card} my-4 w-full max-w-2xl rounded-2xl border p-5 shadow-2xl md:p-6`}>
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className={`text-lg font-black ${strong}`}>Registrar lote en camino</h2>
                <p className={`text-xs ${muted}`}>Los pedidos LISTO de una fecha se registrarán con una sola autorización y evidencia.</p>
              </div>
              <button type="button" onClick={() => setMostrarLoteEnCamino(false)} className={`rounded-xl p-2 ${muted} hover:bg-slate-500/10`} aria-label="Cerrar">
                <X size={18} />
              </button>
            </div>
            <div className="space-y-4">
              <div>
                <label className={`mb-2 block text-xs font-semibold uppercase ${label}`}>Fecha *</label>
                <select
                  value={fechaLoteEnCamino}
                  onChange={(event) => {
                    const fecha = event.target.value;
                    setFechaLoteEnCamino(fecha);
                    const pedidosFecha = pedidos.filter((pedido) => pedido.estado === 'LISTO' && pedido.fecha === fecha);
                    setUnidadesLoteEnCamino(Object.fromEntries(pedidosFecha.map((pedido) => [pedido.id, String(pedido.unidades || '')])));
                  }}
                  className={`w-full rounded-xl border px-4 py-3 text-sm ${input}`}
                >
                  {fechasLoteEnCamino.map((fecha) => <option key={fecha} value={fecha}>{fecha}</option>)}
                </select>
              </div>
              <div>
                <p className={`mb-2 text-xs font-semibold uppercase ${label}`}>Pedidos y unidades</p>
                <div className="space-y-2">
                  {pedidosLoteEnCamino.map((pedido) => (
                    <div key={pedido.id} className={`grid grid-cols-[1fr_110px] items-center gap-3 rounded-xl border p-3 ${bordeInput}`}>
                      <div>
                        <p className={`text-sm font-bold ${strong}`}>#{pedido.id} · {pedido.sucursales?.nombre || 'Sucursal'}</p>
                        <p className={`text-[11px] ${muted}`}>Solicitado: {pedido.unidades} unidades</p>
                      </div>
                      <input
                        type="number"
                        min="1"
                        value={unidadesLoteEnCamino[pedido.id] ?? pedido.unidades}
                        onChange={(event) => setUnidadesLoteEnCamino((actual) => ({ ...actual, [pedido.id]: event.target.value }))}
                        className={`w-full rounded-xl border px-3 py-2 text-sm font-bold ${input}`}
                        aria-label={`Unidades del pedido ${pedido.id}`}
                      />
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <label className={`mb-2 block text-xs font-semibold uppercase ${label}`}>Quién autoriza la salida *</label>
                <input value={autorizaLoteEnCamino} onChange={(event) => setAutorizaLoteEnCamino(event.target.value)} className={`w-full rounded-xl border px-4 py-3 text-sm ${input}`} />
              </div>
              <FotosObservaciones
                fotos={fotosLoteEnCamino}
                onCambio={setFotosLoteEnCamino}
                onError={(texto) => setMensaje({ tipo: 'error', texto })}
                theme={{ borde: input, texto: label, tenue: muted, hoja: card }}
                etiqueta="Fotos de carga"
                maximo={7}
              />
              <FirmaCanvas titulo="Firma de quien autoriza" theme={{ card: 'bg-white', borde: 'border-slate-300', texto: label, tenue: muted }} onCambio={setFirmaLoteEnCamino} />
              <div>
                <label className={`mb-2 block text-xs font-semibold uppercase ${label}`}>Observaciones</label>
                <textarea rows={2} value={observacionesLoteEnCamino} onChange={(event) => setObservacionesLoteEnCamino(event.target.value)} className={`w-full rounded-xl border px-4 py-3 text-sm ${input}`} />
              </div>
              <div className="flex gap-3">
                <button type="button" onClick={() => setMostrarLoteEnCamino(false)} className={`flex-1 rounded-xl border px-4 py-3 text-sm font-semibold ${input}`}>Cancelar</button>
                <button type="button" disabled={procesandoLoteEnCamino} onClick={registrarLoteEnCamino} className="flex-1 rounded-xl bg-cyan-500 px-4 py-3 text-sm font-bold text-white disabled:opacity-60">
                  {procesandoLoteEnCamino ? 'Registrando...' : 'Marcar lote en camino'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {pesando && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 bg-black/70 backdrop-blur-sm overflow-y-auto">
          <div className={`${card} border rounded-2xl w-full max-w-md p-5 md:p-6 shadow-2xl my-4`}>
            <div className="flex items-center justify-between mb-2">
              <h2 className={`text-lg font-black ${strong}`}>
                {cargaInternaPlanta ? `Marcar en camino · Pedido #${pesando.id}` : `Cargar Pedido #${pesando.id}`}
              </h2>
              <button
                onClick={() => setPesando(null)}
                className={`p-2 rounded-xl ${muted} hover:bg-slate-500/10`}
                aria-label="Cerrar"
              >
                <X size={18} />
              </button>
            </div>
            <p className={`text-xs mb-5 ${muted}`}>
              Destino: <span className={`font-bold ${normal}`}>{pesando.sucursales?.nombre}</span>
              {pesando.sucursales?.sector && ` (${pesando.sucursales.sector})`} ·
              pidió <span className={`font-bold ${normal}`}>{pesando.unidades} unidades</span>.
              {cargaInternaPlanta ? ' Registra la autorización y las evidencias de salida.' : ' Registra quién lo lleva y confirma su salida.'}
            </p>

            <div className="space-y-4">
              <div>
                <label className={`block text-xs font-semibold uppercase tracking-wider mb-2 ${label}`}>
                  Unidades *
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  value={carga.unidades}
                  onChange={(e) => setCarga((actual) => ({ ...actual, unidades: e.target.value }))}
                  className={`w-full px-4 py-3 border rounded-xl text-lg font-bold outline-none focus:ring-2 transition ${input}`}
                />
              </div>

              {cargaInternaPlanta ? (
                <div>
                  <label className={`block text-xs font-semibold uppercase tracking-wider mb-2 ${label}`}>
                    Quién autoriza la salida *
                  </label>
                  <input
                    type="text"
                    required
                    value={carga.entregado_por}
                    onChange={(e) => setCarga((actual) => ({ ...actual, entregado_por: e.target.value }))}
                    placeholder="Nombre de quien autoriza"
                    className={`w-full px-4 py-3 border rounded-xl text-sm outline-none focus:ring-2 transition ${input}`}
                  />
                </div>
              ) : (
                <>
                  <div>
                    <label className={`block text-xs font-semibold uppercase tracking-wider mb-2 ${label}`}>
                      Nombre de quien lo lleva *
                    </label>
                    <div className="relative">
                      <Truck size={16} className={`absolute left-3.5 top-1/2 -translate-y-1/2 ${muted} pointer-events-none`} />
                      <input
                        type="text"
                        required
                        value={carga.transportista}
                        onChange={(e) => setCarga({ ...carga, transportista: e.target.value })}
                        placeholder="Nombre del transportista"
                        className={`w-full pl-10 pr-4 py-3 border rounded-xl text-sm outline-none focus:ring-2 transition ${input}`}
                      />
                    </div>
                  </div>

                  <div>
                <label className={`block text-xs font-semibold uppercase tracking-wider mb-2 ${label}`}>
                  Tiempo estimado de llegada *
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={`mb-1 block text-[11px] ${muted}`}>Horas</label>
                    <input
                      type="number"
                      min="0"
                      max={Number(tiempoLlegadaMinutos) > 0 ? 23 : 24}
                      step="1"
                      required
                      value={tiempoLlegadaHoras}
                      onChange={(e) => {
                        setTiempoLlegadaHoras(e.target.value);
                        if (Number(e.target.value) === 24) setTiempoLlegadaMinutos('0');
                      }}
                      className={`w-full px-4 py-3 border rounded-xl text-sm outline-none focus:ring-2 transition ${input}`}
                    />
                  </div>
                  <div>
                    <label className={`mb-1 block text-[11px] ${muted}`}>Minutos</label>
                    <input
                      type="number"
                      min="0"
                      max={Number(tiempoLlegadaHoras) === 24 ? 0 : 59}
                      step="1"
                      required
                      value={tiempoLlegadaMinutos}
                      onChange={(e) => setTiempoLlegadaMinutos(e.target.value)}
                      className={`w-full px-4 py-3 border rounded-xl text-sm outline-none focus:ring-2 transition ${input}`}
                    />
                  </div>
                </div>
                <p className={`mt-1 text-[11px] ${muted}`}>
                  Ingresa el tiempo en horas y minutos.
                </p>
                  </div>
                </>
              )}

              <FotosObservaciones
                fotos={fotosCarga}
                onCambio={setFotosCarga}
                onError={(texto) => setMensaje({ tipo: 'error', texto })}
                theme={{ borde: input, texto: label, tenue: muted, hoja: card }}
                etiqueta="Fotos de carga"
                maximo={7}
              />

              <FirmaCanvas
                titulo={cargaInternaPlanta ? 'Firma de quien autoriza' : 'Firma de quien lo está llevando'}
                theme={{ card: 'bg-white', borde: 'border-slate-300', texto: label, tenue: muted }}
                onCambio={(dataUrl) => setFirmaCarga(dataUrl)}
              />

              <div>
                <label className={`block text-xs font-semibold uppercase tracking-wider mb-2 ${label}`}>
                  Observaciones
                </label>
                <textarea
                  rows={2}
                  value={carga.observaciones}
                  onChange={(e) => setCarga({ ...carga, observaciones: e.target.value })}
                  placeholder="Ej: se va 1 caja menos / va con refrigeración"
                  className={`w-full px-4 py-3 border rounded-xl text-sm outline-none focus:ring-2 transition ${input}`}
                />
              </div>

              {!cargaInternaPlanta && perfil?.roles?.nombre !== 'despachador' && (
                <MapaUbicacion
                  valor={ubicacion}
                  onCambio={setUbicacion}
                  theme={{ borde: input, texto: label, tenue: muted, hoja: card, pin: '#06b6d4', oscuro: darkMode }}
                />
              )}

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setPesando(null)}
                  className={`flex-1 px-4 py-3 rounded-xl text-sm font-semibold border ${input}`}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={procesando === pesando.id}
                  onClick={despachar}
                  className="flex-1 flex items-center justify-center gap-2 bg-cyan-500 hover:bg-cyan-600 disabled:opacity-60 text-white px-4 py-3 rounded-xl text-sm font-bold transition"
                >
                  {procesando === pesando.id ? <Loader2 size={16} className="animate-spin" /> : <FileCheck2 size={16} />}
                  {cargaInternaPlanta ? 'Firmar y marcar en camino' : 'Firmar y cargar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {recibiendo && (
        <div
          className="fixed inset-0 z-[55] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm md:p-5"
          onMouseDown={(evento) => {
            if (evento.target === evento.currentTarget && !enviandoRecepcion) setRecibiendo(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="titulo-recepcion-pedido"
            className={`max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl ${card}`}
          >
            <FormularioRecepcion
              pedido={recibiendo}
              form={formRecepcion}
              onForm={setFormRecepcion}
              fotosEntrega={fotosEntregaRecepcion}
              onFotosEntrega={setFotosEntregaRecepcion}
              onFirma={setFirmaRecepcion}
              onSubmit={confirmarRecepcion}
              onCancel={() => {
                if (!enviandoRecepcion) setRecibiendo(null);
              }}
              onError={(texto) => setMensaje({ tipo: 'error', texto })}
              enviando={enviandoRecepcion}
              hayFaltantes={hayFaltantesEnRecepcion}
              excede={excedeEnRecepcion}
              faltaObservacion={faltaObservacionFaltante}
              theme={{ input, label, muted, strong, bordeInput, hoja: card }}
            />
          </section>
        </div>
      )}
    </div>
  );
}
