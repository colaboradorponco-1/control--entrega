import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { pedidosRepository } from '../repositories/pedidosRepository';
import { authRepository } from '../repositories/AuthRepository';
import { proveedoresRepository } from '../repositories/proveedoresRepository';
import { supabase } from '../config/supabaseClient';
import { obtenerEstimacionPedido } from '../utils/estimacionPedido';
import FirmaCanvas from './FirmaCanvas';
import FotosObservaciones from './FotosObservaciones';
import MapaUbicacion from './MapaUbicacion';
import {
  LogOut, Sun, Moon, ArrowLeft, CheckCircle, AlertCircle,
  PackageCheck, Loader2, Store, CalendarDays, ShoppingCart, X, Truck,
  FileCheck2, Boxes, RefreshCw
} from 'lucide-react';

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

// Pantalla compartida por planta y despachador
// config.acciones: lista de { estado, texto, siguiente, color, icono }
export default function PedidosProduccion({ titulo, subtitulo, color, acciones }) {
  const { darkMode, toggleTheme } = useTheme();
  const { perfil } = useAuth();
  const navigate = useNavigate();
  // Cuando se llega desde un aviso, la URL trae ?pedido=N: esa
  // pantalla tiene que abrir ese pedido exacto, no la lista entera.
  const [searchParams] = useSearchParams();
  const pedidoObjetivo = searchParams.get('pedido');
  const [destacadoId, setDestacadoId] = useState(null);

  const [pedidos, setPedidos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [mensaje, setMensaje] = useState(null);
  const [procesando, setProcesando] = useState(null);
  const [pedidoEstimacion, setPedidoEstimacion] = useState(null);
  const [tiempoPreparacionMinutos, setTiempoPreparacionMinutos] = useState('');
  const [ahora, setAhora] = useState(() => Date.now());
  const [pesando, setPesando] = useState(null);
  const [carga, setCarga] = useState({
    unidades: '', kilos: '',
    transportista: '', entregado_por: '', observaciones: '', tiempo_estimado_minutos: '15',
  });
  const [proveedoresActivos, setProveedoresActivos] = useState([]);
  const [distribucion, setDistribucion] = useState([]);
  const [fotosCarga, setFotosCarga] = useState([]);
  const [firmaCarga, setFirmaCarga] = useState(null);
  const [ubicacion, setUbicacion] = useState(null);
  const [estadoGps, setEstadoGps] = useState('');
  const [disponibilidad, setDisponibilidad] = useState(null);
  const [errorDisponibilidad, setErrorDisponibilidad] = useState('');
  const [inventarioAvicola, setInventarioAvicola] = useState([]);
  const [errorInventarioAvicola, setErrorInventarioAvicola] = useState('');
  const [controlInventarioAvicolaIniciado, setControlInventarioAvicolaIniciado] = useState(false);
  const [proveedoresInventario, setProveedoresInventario] = useState([]);
  const [mostrarInventario, setMostrarInventario] = useState(false);
  const [actualizandoInventario, setActualizandoInventario] = useState(false);
  const ultimaActualizacionGps = useRef(0);
  const contadorDistribucion = useRef(0);

  const pedidosEnCaminoKey = useMemo(
    () => pedidos.filter((pedido) => pedido.estado === 'RECOGIDO').map((pedido) => pedido.id).join(','),
    [pedidos]
  );

  const card = darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200';
  const input = darkMode
    ? 'bg-slate-950/60 border-slate-800 text-white placeholder-slate-500 focus:border-amber-500 focus:ring-amber-500/20'
    : 'bg-gray-50 border-gray-300 text-gray-900 placeholder-gray-400 focus:border-amber-500 focus:ring-amber-500/20';
  const label = darkMode ? 'text-slate-300' : 'text-gray-600';
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';
  const strong = darkMode ? 'text-white' : 'text-gray-900';
  const normal = darkMode ? 'text-slate-300' : 'text-gray-700';

  const cargar = useCallback(async ({ silencioso = false } = {}) => {
    try {
      if (!silencioso) setCargando(true);
      setPedidos(await pedidosRepository.listar());
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudieron cargar los pedidos' });
    } finally {
      if (!silencioso) setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();

    let realtimeConectado = false;
    const actualizarSiVisible = () => {
      if (document.visibilityState === 'visible') cargar({ silencioso: true });
    };
    document.addEventListener('visibilitychange', actualizarSiVisible);

    const canal = supabase
      .channel('operacion-pedidos-rt')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos' },
        () => cargar({ silencioso: true }))
      .subscribe((estado) => {
        realtimeConectado = estado === 'SUBSCRIBED';
      });

    const intervalo = window.setInterval(() => {
      if (!realtimeConectado && document.visibilityState === 'visible') {
        cargar({ silencioso: true });
      }
    }, 20000);

    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', actualizarSiVisible);
      supabase.removeChannel(canal);
    };
  }, [cargar]);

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
    if (!mensaje) return;
    const t = setTimeout(() => setMensaje(null), 5000);
    return () => clearTimeout(t);
  }, [mensaje]);

  useEffect(() => {
    const intervalo = window.setInterval(() => setAhora(Date.now()), 30000);
    return () => window.clearInterval(intervalo);
  }, []);

  // Aviso abierto desde la bandeja: la URL trae ?pedido=N. Se
  // resalta ese pedido y se baja hasta el, para que la persona vea
  // de una vez el pedido del que le hablaron.
  useEffect(() => {
    if (!pedidoObjetivo || pedidos.length === 0) return;
    const existe = pedidos.some((p) => String(p.id) === String(pedidoObjetivo));
    if (!existe) return;
    setDestacadoId(Number(pedidoObjetivo));
    const destino = document.getElementById(`pedido-${pedidoObjetivo}`);
    if (destino) {
      destino.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [pedidoObjetivo, pedidos]);

  const unidadesDistribuidas = useMemo(
    () => distribucion.reduce((total, item) => total + (Number(item.unidades) || 0), 0),
    [distribucion],
  );
  const kilosDistribuidos = useMemo(
    () => distribucion.reduce((total, item) => total + (Number(item.kilos) || 0), 0),
    [distribucion],
  );

  const cambiarTotalCarga = (campo, valor) => {
    setCarga((actual) => ({ ...actual, [campo]: valor }));
    setDistribucion((actual) => (
      actual.length === 1 ? [{ ...actual[0], [campo]: valor }] : actual
    ));
  };

  const agregarLineaDistribucion = () => {
    const id = `linea-${++contadorDistribucion.current}`;
    setDistribucion((actual) => [...actual, {
      id,
      proveedor_id: '',
      unidades: '',
      kilos: '',
    }]);
  };

  const abrirCarga = async (p) => {
    let inventarioIniciado;
    try {
      inventarioIniciado = await pedidosRepository.inventarioAvicolaEstaIniciado();
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudo verificar el inventario por avícola.' });
      return;
    }
    if (!inventarioIniciado) {
      setMensaje({
        tipo: 'error',
        texto: 'El control automático por avícola no está activo. Ejecuta la migración INVENTARIO_POR_AVICOLA.sql antes de despachar.',
      });
      return;
    }

    let listaProveedores;
    try {
      listaProveedores = await proveedoresRepository.listar({ soloActivos: true });
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudieron cargar las avícolas.' });
      return;
    }
    setProveedoresActivos(listaProveedores);
    setDistribucion([{
      id: 'principal',
      proveedor_id: listaProveedores.length === 1 ? String(listaProveedores[0].id) : '',
      unidades: String(p.unidades),
      kilos: p.kilos_despachados ? String(p.kilos_despachados) : '',
    }]);
    setPesando(p);
    setCarga({
      unidades: String(p.unidades),
      kilos: p.kilos_despachados ? String(p.kilos_despachados) : '',
      transportista: '',
      entregado_por: perfil?.nombre_completo || '',
      observaciones: '',
      tiempo_estimado_minutos: '15',
    });
    setFotosCarga([]);
    setFirmaCarga(null);
    setUbicacion(null);
  };

  const cambiarEstado = async (p, siguiente) => {
    try {
      setProcesando(p.id);
      await pedidosRepository.actualizarEstado(p.id, siguiente);
      setMensaje({ tipo: 'exito', texto: `Pedido #${p.id} de ${p.sucursales?.nombre} → ${ESTADOS[siguiente]}` });
      await cargar();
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

  const guardarTiempoPreparacion = async () => {
    const minutos = Number(tiempoPreparacionMinutos);
    if (!Number.isInteger(minutos) || minutos < 1 || minutos > 1440) {
      setMensaje({ tipo: 'error', texto: 'Ingresa un tiempo de preparación entre 1 y 1440 minutos.' });
      return;
    }

    try {
      setProcesando(pedidoEstimacion.id);
      await pedidosRepository.actualizarTiempoPreparacion(pedidoEstimacion.id, minutos);
      setMensaje({ tipo: 'exito', texto: `Tiempo estimado actualizado: ${minutos} min.` });
      setPedidoEstimacion(null);
      setTiempoPreparacionMinutos('');
      await cargar();
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudo guardar el tiempo de preparación' });
    } finally {
      setProcesando(null);
    }
  };

  // El despacho es el unico cambio que pide evidencia
  const despachar = async () => {
    if (!carga.kilos || Number(carga.kilos) <= 0) {
      setMensaje({ tipo: 'error', texto: 'Ingresa el peso que sale de la planta' });
      return;
    }
    if (!carga.unidades || Number(carga.unidades) <= 0) {
      setMensaje({ tipo: 'error', texto: 'Ingresa cuántas unidades van' });
      return;
    }
    if (!distribucion.length || distribucion.some((item) => (
      !item.proveedor_id || Number(item.unidades) <= 0 || Number(item.kilos) <= 0
    ))) {
      setMensaje({ tipo: 'error', texto: 'Indica la avícola, los pollos y los kilos de cada parte del despacho' });
      return;
    }
    if (new Set(distribucion.map((item) => item.proveedor_id)).size !== distribucion.length) {
      setMensaje({ tipo: 'error', texto: 'No repitas una avícola; combina sus cantidades en una sola fila' });
      return;
    }
    if (unidadesDistribuidas !== Number(carga.unidades)
      || Math.abs(kilosDistribuidos - Number(carga.kilos)) > 0.01) {
      setMensaje({ tipo: 'error', texto: 'La distribución por avícola debe sumar exactamente los pollos y kilos del despacho' });
      return;
    }
    if (!carga.transportista.trim()) {
      setMensaje({ tipo: 'error', texto: 'Escribe con quién va el pollo' });
      return;
    }
    const tiempoEstimado = Number(carga.tiempo_estimado_minutos);
    if (!Number.isInteger(tiempoEstimado) || tiempoEstimado < 1 || tiempoEstimado > 1440) {
      setMensaje({ tipo: 'error', texto: 'Ingresa un tiempo estimado entre 1 y 1440 minutos.' });
      return;
    }
    if (fotosCarga.length === 0) {
      setMensaje({ tipo: 'error', texto: 'Adjunta al menos una foto de la carga' });
      return;
    }
    if (!firmaCarga) {
      setMensaje({ tipo: 'error', texto: 'Falta la firma de quien autoriza la salida' });
      return;
    }

    try {
      setProcesando(pesando.id);
      await pedidosRepository.despachar(pesando.id, {
        ...carga,
        tiempoEstimadoMinutos: tiempoEstimado,
        asignaciones: distribucion.map((item) => ({
          proveedor_id: Number(item.proveedor_id),
          unidades: Number(item.unidades),
          kilos: Number(item.kilos),
        })),
        foto: fotosCarga[0],
        fotosExtra: fotosCarga.slice(1),
        firma: firmaCarga,
        ubicacion,
      });
      setMensaje({ tipo: 'exito', texto: `Carga registrada hacia ${pesando.sucursales?.nombre}` });
      setPesando(null);
      await cargar();
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudo registrar la carga' });
    } finally {
      setProcesando(null);
    }
  };

  const ejecutarAccion = (p, accion) => {
    if (accion.siguiente === 'RECOGIDO') {
      abrirCarga(p);
      return;
    }
    cambiarEstado(p, accion.siguiente);
  };

  const abrirEstimacionPreparacion = (pedido) => {
    const estimacion = pedido.preparacion_estimada_hasta
      ? new Date(pedido.preparacion_estimada_hasta).getTime()
      : NaN;
    const minutosRestantes = Number.isFinite(estimacion)
      ? Math.max(1, Math.ceil((estimacion - Date.now()) / 60000))
      : '';
    setPedidoEstimacion(pedido);
    setTiempoPreparacionMinutos(String(minutosRestantes));
  };

  const porEstado = useMemo(
    () => ORDEN.map((e) => ({ estado: e, items: pedidos.filter((p) => p.estado === e) })).filter((g) => g.items.length > 0),
    [pedidos]
  );

  const pendientesAccion = pedidos.filter((p) => acciones.some((a) => a.estado === p.estado)).length;
  const puedeVerInventario = ['operador_planta', 'administrador', 'superadmin'].includes(perfil?.roles?.nombre);
  const proveedoresInventarioPorId = useMemo(
    () => new Map(proveedoresInventario.map((proveedor) => [String(proveedor.id), proveedor])),
    [proveedoresInventario],
  );
  const inventarioAvicolaActiva = inventarioAvicola.filter(
    (fila) => proveedoresInventarioPorId.get(String(fila.proveedor_id))?.activo !== false,
  );
  const totalesInventarioAvicola = inventarioAvicolaActiva.reduce((total, fila) => ({
    unidades: total.unidades + Number(fila.unidades_hoy || 0),
    kilos: total.kilos + Number(fila.kilos_hoy || 0),
  }), { unidades: 0, kilos: 0 });

  const actualizarInventario = async () => {
    setActualizandoInventario(true);
    setErrorDisponibilidad('');
    setErrorInventarioAvicola('');
    try {
      setDisponibilidad(await pedidosRepository.obtenerDisponibilidadPedidosPlanta());
    } catch (err) {
      setErrorDisponibilidad(err.message || 'No se pudo actualizar el inventario de planta');
    }

    try {
      const iniciado = await pedidosRepository.inventarioAvicolaEstaIniciado();
      setControlInventarioAvicolaIniciado(iniciado);
      if (!iniciado) {
        setInventarioAvicola([]);
        setProveedoresInventario([]);
        setErrorInventarioAvicola('El control automático por avícola no está activo. Ejecuta la migración INVENTARIO_POR_AVICOLA.sql.');
        return;
      }

      const hoy = new Date();
      const fecha = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
      const [filas, listaProveedores] = await Promise.all([
        pedidosRepository.listarInventarioPorAvicola({ desde: fecha, hasta: fecha }),
        proveedoresRepository.listar(),
      ]);
      setInventarioAvicola(filas);
      setProveedoresInventario(listaProveedores);
    } catch (err) {
      setErrorInventarioAvicola(err.message || 'No se pudo cargar el detalle por avícola.');
      setInventarioAvicola([]);
      setProveedoresInventario([]);
    } finally {
      setActualizandoInventario(false);
    }
  };

  return (
    <div className={`min-h-screen ${darkMode ? 'bg-slate-950 text-slate-100' : 'bg-gray-100 text-gray-900'}`}>
      <header className={`sticky top-0 z-20 border-b backdrop-blur-xl ${darkMode ? 'bg-slate-950/90 border-slate-800' : 'bg-white/90 border-gray-200'}`}>
        <div className="max-w-5xl mx-auto px-4 md:px-6 py-3 md:py-4">
          <div className="flex items-center gap-3">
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

      <main className="max-w-5xl mx-auto px-4 md:px-6 py-5 space-y-5">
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

        {cargando ? (
          <div className={`flex items-center justify-center gap-2 py-20 ${muted}`}>
            <Loader2 size={20} className="animate-spin" /> Cargando pedidos...
          </div>
        ) : pedidos.length === 0 ? (
          <div className={`${card} border rounded-2xl py-16 text-center ${muted}`}>
            <ShoppingCart size={28} className="mx-auto mb-2 opacity-40" />
            <p className="text-sm font-semibold">No hay pedidos registrados</p>
          </div>
        ) : (
          porEstado.map(({ estado, items }) => (
            <section key={estado}>
              <div className="flex items-center gap-2 mb-2.5">
                <h2 className={`text-xs font-bold uppercase tracking-wider ${muted}`}>{ESTADOS[estado]}</h2>
                <span className={`px-2 py-0.5 text-[10px] font-bold rounded-lg border ${BADGE[estado]}`}>{items.length}</span>
              </div>
              <div className="space-y-2.5">
                {items.map((p) => {
                  const disponibles = acciones.filter((a) => a.estado === estado);
                  const accion = disponibles[0];
                  const requiereStock = accion?.siguiente === 'EN_PREPARACION';
                  const stockVerificado = Boolean(disponibilidad) && !errorDisponibilidad;
                  const stockInsuficiente = requiereStock
                    && stockVerificado
                    && Number(disponibilidad.unidades_disponibles) < Number(p.unidades);
                  const esperaStock = requiereStock && !stockVerificado;
                  return (
                    <div
                      key={p.id}
                      id={`pedido-${p.id}`}
                      className={`${card} border rounded-2xl p-4 ${
                        destacadoId === p.id
                          ? 'ring-2 ring-amber-500 border-amber-500/60'
                          : ''
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div className={`p-2.5 rounded-xl shrink-0 ${darkMode ? 'bg-slate-800' : 'bg-gray-100'}`}>
                          <Store size={17} className="text-amber-500" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`text-sm font-bold ${strong}`}>{p.sucursales?.nombre || 'Sucursal'}</span>
                            {p.sucursales?.sector && (
                              <span className={`px-2 py-0.5 text-[10px] font-bold rounded-md border ${BADGE[estado]}`}>
                                {p.sucursales.sector}
                              </span>
                            )}
                            <span className={`text-[11px] ${muted}`}>#{p.id}</span>
                            {p.emergencia && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-bold text-red-500">
                                <AlertCircle size={11} /> Emergencia
                              </span>
                            )}
                          </div>

                          <p className={`mt-1.5 text-sm ${normal}`}>
                            <span className="font-bold">{p.unidades} unidades</span>
                            {Number(p.kilos_despachados) > 0 && <span className={muted}> · {p.kilos_despachados} kg</span>}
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
                          <p className={`mt-1 flex items-center gap-1.5 text-xs ${muted}`}>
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
                              className={`mt-3 w-full flex items-center justify-center gap-2 ${accion.clase} disabled:opacity-60 px-4 py-2.5 rounded-xl text-sm font-bold transition`}
                            >
                              {procesando === p.id ? <Loader2 size={16} className="animate-spin" /> : <accion.icono size={16} />}
                              {stockInsuficiente
                                ? 'Stock insuficiente'
                                : esperaStock
                                  ? 'Verificando inventario...'
                                  : accion.texto}
                            </button>
                          )}
                          {perfil?.roles?.nombre === 'operador_planta' && estado === 'EN_PREPARACION' && (
                            <button
                              type="button"
                              onClick={() => abrirEstimacionPreparacion(p)}
                              disabled={procesando === p.id}
                              className={`mt-2 w-full rounded-xl border px-4 py-2.5 text-sm font-bold transition disabled:opacity-60 ${
                                darkMode
                                  ? 'border-blue-500/30 text-blue-300 hover:bg-blue-500/10'
                                  : 'border-blue-300 text-blue-700 hover:bg-blue-50'
                              }`}
                            >
                              {p.preparacion_estimada_hasta ? 'Actualizar tiempo estimado' : 'Informar tiempo estimado'}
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
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </main>

      {pedidoEstimacion && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="tiempo-preparacion-titulo"
            className={`${card} w-full max-w-md rounded-2xl border p-5 shadow-2xl`}
          >
            <h2 id="tiempo-preparacion-titulo" className={`text-lg font-black ${strong}`}>
              {pedidoEstimacion.preparacion_estimada_hasta ? 'Actualizar' : 'Informar'} tiempo de preparación #{pedidoEstimacion.id}
            </h2>
            <p className={`mt-2 text-sm ${muted}`}>
              El pedido ya está en preparación. Indica cuántos minutos faltan para dejarlo listo para {pedidoEstimacion.sucursales?.nombre || 'la sucursal'}.
            </p>
            <label htmlFor="tiempo-preparacion-minutos" className={`mt-5 block text-xs font-semibold uppercase tracking-wider ${label}`}>
              Tiempo estimado (minutos)
            </label>
            <input
              id="tiempo-preparacion-minutos"
              type="number"
              min="1"
              max="1440"
              step="1"
              required
              autoFocus
              value={tiempoPreparacionMinutos}
              onChange={(e) => setTiempoPreparacionMinutos(e.target.value)}
              className={`mt-2 w-full rounded-xl border px-4 py-3 text-lg font-bold outline-none focus:ring-2 ${input}`}
              placeholder="Ej. 30"
            />
            <p className={`mt-1 text-[11px] ${muted}`}>La sucursal verá esta estimación y la hora aproximada en que estaría listo.</p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                  onClick={() => setPedidoEstimacion(null)}
                  disabled={procesando === pedidoEstimacion.id}
                className={`flex-1 rounded-xl border px-4 py-3 text-sm font-semibold ${input}`}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={guardarTiempoPreparacion}
                disabled={procesando === pedidoEstimacion.id}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-blue-700 disabled:opacity-60"
              >
                {procesando === pedidoEstimacion.id && <Loader2 size={16} className="animate-spin" />}
                Guardar estimación
              </button>
            </div>
          </section>
        </div>
      )}

      {mostrarInventario && (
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

            <div className={`mb-4 rounded-xl border p-3 ${darkMode ? 'border-slate-800 bg-slate-950/40' : 'border-gray-200 bg-gray-50'}`}>
              <h3 className={`mb-2 text-sm font-bold ${strong}`}>Saldo actual por avícola</h3>
              <p className={`mb-2 text-xs ${muted}`}>
                Solo se muestran las avícolas activas. Los proveedores inactivos no forman parte de este saldo activo.
              </p>
              {actualizandoInventario ? (
                <p className={`flex items-center gap-2 py-2 text-xs ${muted}`}>
                  <Loader2 size={14} className="animate-spin" /> Cargando saldos...
                </p>
              ) : errorInventarioAvicola ? (
                <p role="status" className={`py-2 text-xs ${muted}`}>{errorInventarioAvicola}</p>
              ) : controlInventarioAvicolaIniciado ? (
                <div className="space-y-2">
                  {inventarioAvicolaActiva.length > 0 ? inventarioAvicolaActiva.map((fila) => (
                      <div key={fila.proveedor_id} className={`flex items-center justify-between gap-3 border-b pb-2 last:border-b-0 last:pb-0 ${darkMode ? 'border-slate-800' : 'border-gray-200'}`}>
                        <span className={`truncate text-xs font-semibold ${normal}`}>{fila.proveedor_nombre}</span>
                        <span className={`shrink-0 text-right text-xs ${strong}`}>
                          {Number(fila.unidades_hoy || 0).toLocaleString('es-BO')} unid. · {Number(fila.kilos_hoy || 0).toLocaleString('es-BO', { maximumFractionDigits: 2 })} kg
                        </span>
                      </div>
                    )) : (
                      <p className={`py-2 text-xs ${muted}`}>No hay saldos asignados a avícolas activas.</p>
                    )}
                  <div className={`flex items-center justify-between gap-3 border-t pt-2 font-bold ${darkMode ? 'border-slate-800' : 'border-gray-200'}`}>
                    <span className={`text-xs ${strong}`}>Total actual de avícolas activas</span>
                    <span className={`shrink-0 text-right text-xs ${strong}`}>
                      {totalesInventarioAvicola.unidades.toLocaleString('es-BO')} unid. · {totalesInventarioAvicola.kilos.toLocaleString('es-BO', { maximumFractionDigits: 2 })} kg
                    </span>
                  </div>
                </div>
              ) : (
                <p className={`py-2 text-xs ${muted}`}>
                  El detalle automático por avícola aparece al aplicar la migración de inventario.
                </p>
              )}
            </div>
            {errorDisponibilidad ? (
              <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-500">
                No se pudo consultar el inventario: {errorDisponibilidad}
              </p>
            ) : disponibilidad ? (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className={`${card} rounded-xl border p-3`}>
                    <p className={`text-[10px] font-bold uppercase tracking-wide ${muted}`}>Stock activo disponible</p>
                    <p className={`mt-1 text-xl font-black ${strong}`}>{disponibilidad.unidades_stock} <span className="text-xs font-semibold">unid.</span></p>
                    <p className={`text-xs ${muted}`}>{Number(disponibilidad.kilos_stock).toLocaleString()} kg</p>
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
                  Se reservan pedidos en preparación y listos. Los pedidos en camino ya fueron descontados del inventario al despacharse.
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
      {pesando && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 bg-black/70 backdrop-blur-sm overflow-y-auto">
          <div className={`${card} border rounded-2xl w-full max-w-md p-5 md:p-6 shadow-2xl my-4`}>
            <div className="flex items-center justify-between mb-2">
              <h2 className={`text-lg font-black ${strong}`}>Cargar Pedido #{pesando.id}</h2>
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
              Pesá, valuá y firmá antes de que salga.
            </p>

            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={`block text-xs font-semibold uppercase tracking-wider mb-2 ${label}`}>
                    Unidades *
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={carga.unidades}
                    onChange={(e) => cambiarTotalCarga('unidades', e.target.value)}
                    className={`w-full px-4 py-3 border rounded-xl text-lg font-bold outline-none focus:ring-2 transition ${input}`}
                  />
                </div>
                <div>
                  <label className={`block text-xs font-semibold uppercase tracking-wider mb-2 ${label}`}>
                    Kilos *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={carga.kilos}
                    onChange={(e) => cambiarTotalCarga('kilos', e.target.value)}
                    placeholder="0.00"
                    autoFocus
                    className={`w-full px-4 py-3 border rounded-xl text-lg font-bold outline-none focus:ring-2 transition ${input}`}
                  />
                </div>
              </div>

              <section className={`rounded-xl border p-3 ${darkMode ? 'border-slate-800 bg-slate-950/40' : 'border-gray-200 bg-gray-50'}`}>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div>
                    <p className={`text-xs font-bold ${strong}`}>Origen del despacho por avícola</p>
                    <p className={`mt-1 text-[11px] ${muted}`}>Distribuye aquí los pollos y kilos que salen de cada una.</p>
                  </div>
                  <button
                    type="button"
                    onClick={agregarLineaDistribucion}
                    className="shrink-0 rounded-lg border border-cyan-500/30 px-2.5 py-1.5 text-xs font-semibold text-cyan-500"
                  >
                    Agregar avícola
                  </button>
                </div>
                <div className="space-y-2">
                  {distribucion.map((item, indice) => (
                    <div key={item.id} className="grid grid-cols-12 gap-2">
                      <select
                        value={item.proveedor_id}
                        onChange={(evento) => setDistribucion((actual) => actual.map((fila, i) => (
                          i === indice ? { ...fila, proveedor_id: evento.target.value } : fila
                        )))}
                        className={`col-span-12 rounded-lg border px-2 py-2 text-xs sm:col-span-5 ${input}`}
                        aria-label={`Avícola de la parte ${indice + 1}`}
                        required
                      >
                        <option value="">Selecciona avícola</option>
                        {proveedoresActivos.map((proveedor) => (
                          <option key={proveedor.id} value={proveedor.id}>{proveedor.nombre}</option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={item.unidades}
                        onChange={(evento) => setDistribucion((actual) => actual.map((fila, i) => (
                          i === indice ? { ...fila, unidades: evento.target.value } : fila
                        )))}
                        placeholder="Pollos"
                        aria-label={`Pollos de la avícola ${indice + 1}`}
                        className={`col-span-5 rounded-lg border px-2 py-2 text-right text-xs sm:col-span-3 ${input}`}
                        required
                      />
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={item.kilos}
                        onChange={(evento) => setDistribucion((actual) => actual.map((fila, i) => (
                          i === indice ? { ...fila, kilos: evento.target.value } : fila
                        )))}
                        placeholder="Kilos"
                        aria-label={`Kilos de la avícola ${indice + 1}`}
                        className={`col-span-5 rounded-lg border px-2 py-2 text-right text-xs sm:col-span-3 ${input}`}
                        required
                      />
                      {distribucion.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setDistribucion((actual) => actual.filter((_, i) => i !== indice))}
                          className="col-span-2 rounded-lg border border-red-500/30 px-2 text-xs font-bold text-red-500 sm:col-span-1"
                          aria-label={`Quitar avícola ${indice + 1}`}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <p className={`mt-2 text-[11px] ${muted}`}>
                  Repartido: {unidadesDistribuidas} / {Number(carga.unidades) || 0} pollos · {kilosDistribuidos.toFixed(2)} / {(Number(carga.kilos) || 0).toFixed(2)} kg
                </p>
              </section>

              {carga.kilos && carga.unidades && (
                <p className={`-mt-2 text-[11px] ${muted}`}>
                  Promedio: {((Number(carga.kilos) / Number(carga.unidades)) || 0).toFixed(3)} kg por unidad
                </p>
              )}

              <div>
                <label className={`block text-xs font-semibold uppercase tracking-wider mb-2 ${label}`}>
                  Con quién va el pollo *
                </label>
                <div className="relative">
                  <Truck size={16} className={`absolute left-3.5 top-1/2 -translate-y-1/2 ${muted} pointer-events-none`} />
                  <input
                    type="text"
                    required
                    value={carga.transportista}
                    onChange={(e) => setCarga({ ...carga, transportista: e.target.value })}
                    placeholder="Nombre del distribuidor o chofer"
                    className={`w-full pl-10 pr-4 py-3 border rounded-xl text-sm outline-none focus:ring-2 transition ${input}`}
                  />
                </div>
              </div>

              <div>
                <label className={`block text-xs font-semibold uppercase tracking-wider mb-2 ${label}`}>
                  Tiempo estimado de llegada (minutos) *
                </label>
                <input
                  type="number"
                  min="1"
                  max="1440"
                  step="1"
                  required
                  value={carga.tiempo_estimado_minutos}
                  onChange={(e) => setCarga({ ...carga, tiempo_estimado_minutos: e.target.value })}
                  className={`w-full px-4 py-3 border rounded-xl text-sm outline-none focus:ring-2 transition ${input}`}
                />
                <p className={`mt-1 text-[11px] ${muted}`}>
                  La sucursal verá los minutos restantes y la hora aproximada de llegada.
                </p>
              </div>

              <FotosObservaciones
                fotos={fotosCarga}
                onCambio={setFotosCarga}
                onError={(texto) => setMensaje({ tipo: 'error', texto })}
                theme={{ borde: input, texto: label, tenue: muted, hoja: card }}
                etiqueta="Fotos de carga"
                maximo={7}
              />

              <FirmaCanvas
                titulo="Firma de quien autoriza la salida"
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

              {perfil?.roles?.nombre !== 'despachador' && (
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
                  Firmar y cargar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
