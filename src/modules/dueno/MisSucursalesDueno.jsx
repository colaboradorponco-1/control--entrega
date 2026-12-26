import { Fragment, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useArchivoPersonal } from '../../hooks/useArchivoPersonal';
import { DURACION_BANNER_MS, useAutoDismiss } from '../../hooks/useAutoDismiss';
import { useConfiguracionMultas } from '../../hooks/useConfiguracionMultas';
import { authRepository } from '../../repositories/AuthRepository';
import { TIPOS_ARCHIVO_PERSONAL } from '../../repositories/archivoPersonalRepository';
import { pedidosRepository } from '../../repositories/pedidosRepository';
import { evidenciasRepository } from '../../repositories/evidenciasRepository';
import { supabase } from '../../config/supabaseClient';
import { exportarAExcel } from '../../utils/exportUtils';
import { obtenerEstimacionPedido } from '../../utils/estimacionPedido';
import { stockCrudoActualSucursal } from '../../utils/inventarioSucursal';
import {
  calcularMultaPedido,
  evaluarHorarioPedido,
  fechaHoyBolivia,
  fechaMananaBolivia,
  pedidoAplicaReglaMañana,
  pedidoEsFechaFuturaPosterior,
} from '../../utils/horarioPedidos';
import { tipoDeAviso } from '../../utils/tipoAviso';
import PanelNotificaciones from '../../components/PanelNotificaciones';
import ModalConfirmar from '../../components/ModalConfirmar';
import {
  ArrowLeft, LogOut, Sun, Moon, MapPin, Loader2, Crown, Send,
  Boxes, AlertCircle, Search, Plus, X, ShoppingCart, PackageCheck,
  History, ChevronDown, ChevronUp, Camera, Archive, ArchiveRestore,
  Download, Copy, Clock, ChevronLeft, ChevronRight, FilterX, Truck, CheckCheck, Calendar, AlertTriangle, Eye, FileText, Video, Ban,
} from 'lucide-react';

const ESTADOS_PROGRESO = ['PENDIENTE', 'APROBADO', 'EN_PREPARACION', 'LISTO', 'RECOGIDO', 'ENTREGADO'];
const ESTADOS_FINALES = ['ENTREGADO', 'CANCELADO', 'RECHAZADO'];
const tieneMultaPedidoPendiente = (pedido) => (
  pedido?.es_pedido_tardio === true
  && Number(pedido.monto_multa) > 0
  && (pedido.multa_pago_id === null || pedido.multa_pago_id === undefined)
  && !pedido.multa_excluida_en
);
const AREAS_REVISION = [
  { campo: 'area_atencion_cliente', nombre: 'Atención al cliente', color: 'bg-blue-500/10 text-blue-500' },
  { campo: 'area_personal', nombre: 'Personal', color: 'bg-purple-500/10 text-purple-500' },
  { campo: 'area_comida', nombre: 'Comida', color: 'bg-amber-500/10 text-amber-500' },
  { campo: 'area_limpieza', nombre: 'Limpieza', color: 'bg-emerald-500/10 text-emerald-500' },
  { campo: 'area_infraestructura', nombre: 'Infraestructura', color: 'bg-gray-500/10 text-gray-500' },
];
const ETIQUETA_ESTADO = {
  PENDIENTE: 'Pendiente',
  APROBADO: 'Aprobado',
  EN_PREPARACION: 'En preparación',
  LISTO: 'Listo',
  RECOGIDO: 'En camino',
  ENTREGADO: 'Entregado',
  CANCELADO: 'Cancelado',
  RECHAZADO: 'Rechazado',
};
const ETIQUETA_ESTADO_PRODUCTO = {
  CONFORME: 'Todo me llegó bien',
  FRESCO: 'Fresco y refrigerado',
  TIBIO: 'Fresco, pero tibio',
  EMBALAJE: 'Embalaje dañado o húmedo',
  DETERIORO: 'Presenta deterioro',
  OTRO: 'Problema reportado',
};

// Columnas disponibles para ordenar
const ORDEN_COLS = {
  id: (a, b) => b.id - a.id,
  fecha: (a, b) => (a.fecha || '').localeCompare(b.fecha || ''),
  unidades: (a, b) => (parseInt(b.unidades) || 0) - (parseInt(a.unidades) || 0),
  kilos: (a, b) => (parseFloat(b.kilos_despachados) || 0) - (parseFloat(a.kilos_despachados) || 0),
  estado: (a, b) => (a.estado || '').localeCompare(b.estado || ''),
};

const IconoOrden = ({ col, orden }) => {
  if (orden.col !== col) return <ChevronRight size={12} className="opacity-30 rotate-90" />;
  return orden.dir === 'desc'
    ? <ChevronDown size={12} className="text-amber-500" />
    : <ChevronUp size={12} className="text-amber-500" />;
};

export default function MisSucursalesDueno() {
  const { usuario, perfil } = useAuth();
  const { darkMode, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();

  const [pedidos, setPedidos] = useState([]);
  const [ahoraEstimacion, setAhoraEstimacion] = useState(() => Date.now());
  const [cargando, setCargando] = useState(true);
  const [busqueda, setBusqueda] = useState('');
  const [error, setErrorRaw] = useState(null);
  const [mensaje, setMensajeRaw] = useState('');
  useAutoDismiss(error, setErrorRaw);

  // Limpian el opuesto al setearse para que nunca convivan los dos.
  const setError = useCallback((msg) => { setErrorRaw(msg); if (msg) setMensajeRaw(''); }, []);
  const setMensaje = useCallback((msg) => { setMensajeRaw(msg); if (msg) setErrorRaw(null); }, []);

  // Auto-cierre del mensaje de éxito.
  useEffect(() => {
    if (!mensaje) return;
    const t = setTimeout(() => setMensajeRaw(''), DURACION_BANNER_MS);
    return () => clearTimeout(t);
  }, [mensaje]);

  useEffect(() => {
    const intervalo = window.setInterval(() => setAhoraEstimacion(Date.now()), 30000);
    return () => window.clearInterval(intervalo);
  }, []);

  // Título de la pestaña con contador de pendientes.
  // Se define aquí con placeholder; el valor real viene de metricas (calculado más abajo).

  const [sucursales, setSucursales] = useState([]);
  const [inventariosSucursal, setInventariosSucursal] = useState({});
  const [inventariosRosticeroSucursal, setInventariosRosticeroSucursal] = useState({});
  const [mostrarPedido, setMostrarPedido] = useState(false);
  const [enviandoPedido, setEnviandoPedido] = useState(false);
  const [aceptaMultaPedido, setAceptaMultaPedido] = useState(false);
  const [formPedido, setFormPedido] = useState({
    sucursal_id: '',
    unidades: '',
    fecha: fechaMananaBolivia(),
    observaciones: '',
  });
  const [filtroEstado, setFiltroEstado] = useState(
    // Desde un aviso se abre el pedido exacto: no se filtra por
    // estado, porque el pedido puede estar en cualquier etapa.
    () => 'TODOS'
  );
  const [filtroDesde, setFiltroDesde] = useState('');
  const [filtroHasta, setFiltroHasta] = useState('');
  const [filtroSucursal, setFiltroSucursal] = useState('TODAS');
  const [verArchivadosPersonales, setVerArchivadosPersonales] = useState(false);
  const [expandidoId, setExpandidoId] = useState(() => location.state?.pedidoId || null);
  const [procesandoId, setProcesandoId] = useState(null);
  const [pedidoCancelacion, setPedidoCancelacion] = useState(null);
  const [confirmar, setConfirmar] = useState(null);
  const [procesandoConfirm, setProcesandoConfirm] = useState(false);
  const [motivoCancelacion, setMotivoCancelacion] = useState('');
  const [enviandoCancelacion, setEnviandoCancelacion] = useState(false);
  const [enviandoReporteAdminId, setEnviandoReporteAdminId] = useState(null);
  const [fotoUrl, setFotoUrl] = useState(null);
  const [cargandoFoto, setCargandoFoto] = useState(false);
  // Ordenamiento de tabla: { col: keyof ORDEN_COLS, dir: 'asc'|'desc' }
  const [orden, setOrden] = useState({ col: 'id', dir: 'desc' });
  const archivoPersonal = useArchivoPersonal(TIPOS_ARCHIVO_PERSONAL.PEDIDOS);
  const { ids: pedidosArchivadosIds, cargando: cargandoArchivoPersonal } = archivoPersonal;
  const pedidoAvisoProcesado = useRef(null);
  const {
    configuracion: configuracionMultas,
    error: errorConfiguracionMultas,
    cargando: cargandoConfiguracionMultas,
    ahoraServidor,
  } = useConfiguracionMultas();

  // ─── Revisiones y Multas (notificaciones del admin/superadministrador) ──────
  const [duenoId, setDuenoId] = useState(undefined);
  const [revisiones, setRevisiones] = useState([]);
  const [cargandoRevisiones, setCargandoRevisiones] = useState(false);
  const [revisionSeleccionada, setRevisionSeleccionada] = useState(null);

  const cargarRevisiones = useCallback(async () => {
    try {
      setCargandoRevisiones(true);
      if (!duenoId) { setRevisiones([]); return; }
      const { data, error: err } = await supabase
        .from('revisiones_dueno')
        .select('*')
        .eq('dueno_id', duenoId)
        .order('creado_en', { ascending: false })
        .limit(20);
      if (err) throw err;
      setRevisiones(data || []);
    } catch (e) {
      console.error('Error cargando revisiones:', e);
    } finally {
      setCargandoRevisiones(false);
    }
  }, [duenoId]);

  useEffect(() => {
    if (duenoId) cargarRevisiones();
  }, [duenoId, cargarRevisiones]);

  useEffect(() => {
    if (!duenoId) return undefined;
    const canal = supabase
      .channel(`dueno-revisiones-${duenoId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'revisiones_dueno',
          filter: `dueno_id=eq.${duenoId}`,
        },
        () => cargarRevisiones()
      )
      .subscribe();

    return () => { supabase.removeChannel(canal); };
  }, [duenoId, cargarRevisiones]);

  const marcarRevisionLeida = async (rev) => {
    if (rev.leido) return;
    try {
      await supabase.rpc('marcar_revision_leida', { p_revision_id: rev.id });
      setRevisiones((prev) => prev.map((r) => r.id === rev.id ? { ...r, leido: true, leido_en: new Date().toISOString() } : r));
    } catch (e) {
      console.error('Error marcando revisión:', e);
    }
  };

  const enviarReporteEntregaAlAdministrador = async (pedidoId) => {
    try {
      setEnviandoReporteAdminId(pedidoId);
      await pedidosRepository.enviarReporteEntregaAlAdministrador(pedidoId);
      setMensaje(`Observación del pedido #${pedidoId} enviada al administrador.`);
      await cargar({ silencioso: true });
    } catch (err) {
      setError(err.message || 'No se pudo enviar la observación al administrador.');
    } finally {
      setEnviandoReporteAdminId(null);
    }
  };

  const abrirRevision = (rev) => {
    setRevisionSeleccionada(rev);
    marcarRevisionLeida(rev);
  };

  const card = darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200';
  const input = darkMode
    ? 'bg-slate-950/60 border-slate-800 text-white placeholder-slate-500 focus:border-amber-500 focus:ring-amber-500/20'
    : 'bg-gray-50 border-gray-300 text-gray-900 placeholder-gray-400 focus:border-amber-500 focus:ring-amber-500/20';
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';
  const strong = darkMode ? 'text-white' : 'text-gray-900';
  const normal = darkMode ? 'text-slate-300' : 'text-gray-700';
  const tableHead = darkMode ? 'bg-slate-950 text-slate-400 border-slate-800' : 'bg-gray-50 text-gray-600 border-gray-200';
  const rowHover = darkMode ? 'hover:bg-slate-800/50' : 'hover:bg-gray-50';

  const cargar = useCallback(async ({ silencioso = false } = {}) => {
    try {
      if (!silencioso) setCargando(true);
      setError(null);
      const todos = await pedidosRepository.listar({
        incluirMultasPendientes: perfil?.roles?.nombre === 'dueno',
      });
      setPedidos(todos);
    } catch (err) {
      setError(err.message || 'No se pudieron cargar los pedidos');
    } finally {
      if (!silencioso) setCargando(false);
    }
  }, [perfil, setError]);

  useEffect(() => {
    cargar();

    const canal = supabase
      .channel('dueno-pedidos-rt')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos' },
        () => cargar({ silencioso: true }))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pedido_estado_historial' },
        () => cargar({ silencioso: true }))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pedido_reportes_entrega' },
        () => cargar({ silencioso: true }))
      .subscribe();

    return () => { supabase.removeChannel(canal); };
  }, [cargar]);


  useEffect(() => {
    const revisar = async () => {
      const { data, error: err } = await supabase
        .from('perfiles_usuario')
        .select('dueno_id')
        .eq('usuario_id', usuario?.id)
        .maybeSingle();
      if (err) { setDuenoId(null); return; }
      setDuenoId(data?.dueno_id ?? null);
    };
    if (usuario?.id) revisar();
  }, [usuario?.id]);

  const cargarSucursales = useCallback(async () => {
    try {
      const asignadas = await pedidosRepository.listarSucursalesParaPedidoDueno();
      setSucursales(asignadas);
    } catch (err) {
      setError(err.message || 'No se pudieron cargar tus sucursales');
    }
  }, [setError]);

  const cargarInventariosSucursal = useCallback(async () => {
    if (!sucursales.length) {
      setInventariosSucursal({});
      setInventariosRosticeroSucursal({});
      return;
    }
    try {
      const sucursalesIds = sucursales.map((sucursal) => sucursal.id);
      const [inventarios, reportesRosticero] = await Promise.all([
        supabase
          .from('inventario_sucursal')
          .select('sucursal_id, fecha, pollos_crudos, pollos_crudos_iniciales, pollos_recibidos, pollos_recibidos_en_conteo, conteo_guardado_en, hora_corte, cerrado_en')
          .eq('fecha', fechaHoyBolivia())
          .in('sucursal_id', sucursalesIds),
        Promise.all(sucursalesIds.map((sucursalId) => supabase
          .from('reportes_rosticero')
          .select('sucursal_id, fecha, saldo_final_dia, creado_en')
          .eq('sucursal_id', sucursalId)
          .order('fecha', { ascending: false })
          .order('creado_en', { ascending: false })
          .limit(1)
          .maybeSingle())),
      ]);
      if (inventarios.error) throw inventarios.error;
      const errorReporte = reportesRosticero.find((resultado) => resultado.error);
      if (errorReporte) throw errorReporte.error;
      setInventariosSucursal(Object.fromEntries((inventarios.data || []).map((inventario) => [
        inventario.sucursal_id,
        inventario,
      ])));
      setInventariosRosticeroSucursal(Object.fromEntries(
        reportesRosticero
          .map(({ data }) => data)
          .filter(Boolean)
          .map((reporte) => [reporte.sucursal_id, reporte])
      ));
    } catch (err) {
      setError(err.message || 'No se pudo cargar el inventario de las sucursales');
    }
  }, [sucursales, setError]);

  useEffect(() => {
    if (!duenoId) return undefined;

    cargarSucursales();

    // Si el administrador cambia datos de una sucursal (por ejemplo el
    // stock mínimo), el panel del dueño se actualiza sin recargar.
    const canal = supabase
      .channel('dueno-sucursales-rt')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sucursales' },
        () => cargarSucursales())
      .subscribe();

    return () => { supabase.removeChannel(canal); };
  }, [duenoId, cargarSucursales]);

  useEffect(() => {
    if (!sucursales.length) return;
    cargarInventariosSucursal();

    const canal = supabase
      .channel('dueno-inventario-sucursal-rt')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventario_sucursal' },
        () => cargarInventariosSucursal())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reportes_rosticero' },
        () => cargarInventariosSucursal())
      .subscribe();

    return () => { supabase.removeChannel(canal); };
  }, [sucursales, cargarInventariosSucursal]);

  const esDueño = perfil?.roles?.nombre === 'dueno';
  const sinVinculo = esDueño && duenoId === null;
  const hoy = fechaHoyBolivia();
  const fechaMinimaPedido = fechaMananaBolivia();
  const errorHorarioPedido = errorConfiguracionMultas
    || (!cargandoConfiguracionMultas && !configuracionMultas
      ? 'No se recibió la configuración de horario y multas.'
      : '');
  const reglaHorarioPedido = configuracionMultas
    ? evaluarHorarioPedido(ahoraServidor, configuracionMultas.hora_cierre)
    : null;
  const horarioPedidosAbierto = Boolean(reglaHorarioPedido?.abierto && !errorHorarioPedido);
  const multaPedido = configuracionMultas
    ? calcularMultaPedido(
      ahoraServidor,
      configuracionMultas.monto_por_minuto,
      configuracionMultas.tope_maximo_bs ?? 150,
    )
    : 0;
  const esPedidoParaMañana = pedidoAplicaReglaMañana(formPedido.fecha, ahoraServidor);
  const esPedidoFechaFutura = pedidoEsFechaFuturaPosterior(formPedido.fecha, ahoraServidor);

  // ─── Crear pedido ────────────────────────────────────────────────────────────
  const crearPedido = async (e) => {
    e.preventDefault();
    if (errorHorarioPedido || cargandoConfiguracionMultas || !reglaHorarioPedido) {
      if (!esPedidoFechaFutura) {
        setError(errorHorarioPedido || 'No se pudo validar el horario del pedido.');
        return;
      }
    }
    const sucursalId = Number(formPedido.sucursal_id);
    const unidades = Number(formPedido.unidades);
    if (!Number.isInteger(sucursalId) || sucursalId <= 0 || !Number.isInteger(unidades) || unidades <= 0) {
      setError('Selecciona una sucursal e ingresa una cantidad válida de unidades.');
      return;
    }
    if (!formPedido.fecha) {
      setError('Selecciona la fecha en que necesitas el pedido.');
      return;
    }
    if (formPedido.fecha < fechaMananaBolivia()) {
      setError('La fecha requerida debe ser desde mañana en adelante.');
      return;
    }
    if (esPedidoParaMañana) {
      if (errorHorarioPedido || cargandoConfiguracionMultas || !reglaHorarioPedido) {
        setError(errorHorarioPedido || 'No se pudo validar el horario del pedido.');
        return;
      }
      if (!reglaHorarioPedido.abierto) {
        setError(`El plazo para pedidos de mañana cerró a las ${configuracionMultas.hora_cierre}, hora de Bolivia.`);
        return;
      }
      if (reglaHorarioPedido.tardio && !aceptaMultaPedido) {
        setError(`Debes aceptar la multa estimada de Bs ${multaPedido.toFixed(2)} para registrar este pedido tardío.`);
        return;
      }
    }
    try {
      setEnviandoPedido(true);
      const pedidoCreado = await pedidosRepository.crearParaDueno({
        sucursalId,
        unidades,
        fecha: formPedido.fecha,
        observaciones: formPedido.observaciones,
        aceptaMulta: esPedidoParaMañana && Boolean(reglaHorarioPedido?.tardio) && aceptaMultaPedido,
      });
      setFormPedido({ sucursal_id: '', unidades: '', fecha: fechaMananaBolivia(), observaciones: '' });
      setAceptaMultaPedido(false);
      setMostrarPedido(false);
      setError(null);
      const multaRegistrada = Number(pedidoCreado?.monto_multa);
      setMensaje(reglaHorarioPedido.tardio && Number.isFinite(multaRegistrada) && multaRegistrada > 0
        ? `✓ Pedido enviado. Multa pendiente registrada: Bs. ${multaRegistrada.toFixed(2)}.`
        : '✓ Pedido enviado a la planta. Ya aparece en el seguimiento.');
      await cargar();
    } catch (err) {
      setError(err.message || 'No se pudo enviar el pedido');
    } finally {
      setEnviandoPedido(false);
    }
  };

  // ─── Repetir pedido ──────────────────────────────────────────────────────────
  const repetirPedido = async (pedido) => {
    setFormPedido({
      sucursal_id: String(pedido.sucursal_id),
      unidades: String(pedido.unidades),
      fecha: fechaMananaBolivia(),
      observaciones: pedido.observaciones || '',
    });
    setError(null);
    setMensaje('');
    setAceptaMultaPedido(false);
    setMostrarPedido(true);
  };

  const cancelarPedido = async (pedido, motivo) => {
    const motivoLimpio = String(motivo || '').trim();
    if (pedido.estado !== 'PENDIENTE') {
      setError('Solo puedes cancelar pedidos pendientes.');
      return;
    }
    if (motivoLimpio.length < 5) {
      setError('Escribe el motivo de la cancelación (mínimo 5 caracteres).');
      return;
    }
    try {
      setEnviandoCancelacion(true);
      await pedidosRepository.cancelar(pedido.id, motivoLimpio);
      setPedidoCancelacion(null);
      setMotivoCancelacion('');
      setMensaje(`Pedido #${pedido.id} cancelado.`);
      await cargar({ silencioso: true });
    } catch (err) {
      setPedidoCancelacion(null);
      setError(err.message || 'No se pudo cancelar el pedido.');
    } finally {
      setEnviandoCancelacion(false);
    }
  };

  // ─── Abrir nuevo pedido vacío ─────────────────────────────────────────────────
  const abrirNuevoPedido = useCallback(async () => {
    setFormPedido({ sucursal_id: '', unidades: '', fecha: fechaMinimaPedido, observaciones: '' });
    setAceptaMultaPedido(false);
    setError(null);
    setMensaje('');
    setMostrarPedido(true);
  }, [fechaMinimaPedido, setError, setMensaje]);

  const archivarPedido = async (pedido) => {
    const archivar = !archivoPersonal.ids.has(String(pedido.id));
    try {
      setProcesandoId(pedido.id);
      if (archivar) await archivoPersonal.archivar(pedido.id);
      else await archivoPersonal.restaurar(pedido.id);
      setMensaje(archivar
        ? `Pedido #${pedido.id} enviado a tu papelera personal.`
        : `Pedido #${pedido.id} restaurado en tu bandeja.`);
      setVerArchivadosPersonales(archivar);
      setExpandidoId(null);
    } catch (err) {
      setError(err.message || 'No se pudo actualizar tu papelera personal.');
    } finally {
      setProcesandoId(null);
    }
  };

  const verFoto = async (ruta) => {
    try {
      setCargandoFoto(true);
      setFotoUrl(await evidenciasRepository.url(ruta));
    } catch (err) {
      setError(err.message || 'No se pudo abrir la foto');
    } finally {
      setCargandoFoto(false);
    }
  };

  // ─── Datos derivados ──────────────────────────────────────────────────────────
  const visibles = useMemo(
    () => pedidos.filter((pedido) => (
      archivoPersonal.ids.has(String(pedido.id)) === verArchivadosPersonales
    )),
    [archivoPersonal.ids, pedidos, verArchivadosPersonales]
  );

  const filtrados = useMemo(() => {
    const t = busqueda.trim().toLowerCase();
    const base = visibles.filter((p) => {
      if (filtroEstado !== 'TODOS' && p.estado !== filtroEstado) return false;
      if (filtroSucursal !== 'TODAS' && String(p.sucursal_id) !== filtroSucursal) return false;
      const fecha = p.fecha || (p.creado_en ? p.creado_en.slice(0, 10) : '');
      if (filtroDesde && fecha < filtroDesde) return false;
      if (filtroHasta && fecha > filtroHasta) return false;
      if (!t) return true;
      return (
        String(p.id).includes(t) ||
        (p.sucursales?.nombre || '').toLowerCase().includes(t) ||
        (p.estado || '').toLowerCase().includes(t) ||
        (p.emergencia && ['emergencia', 'urgente'].some((termino) => termino.includes(t)))
      );
    });

    // Ordenamiento por columna
    const comparador = ORDEN_COLS[orden.col] || ORDEN_COLS.id;
    const ordenados = [...base].sort(comparador);
    return orden.dir === 'asc' ? ordenados.reverse() : ordenados;
  }, [visibles, busqueda, filtroEstado, filtroSucursal, filtroDesde, filtroHasta, orden]);

  const multasPedidosPendientes = useMemo(
    () => pedidos.filter(tieneMultaPedidoPendiente),
    [pedidos],
  );
  const saldoMultasPedidosPendiente = useMemo(
    () => multasPedidosPendientes.reduce((total, pedido) => total + Number(pedido.monto_multa), 0),
    [multasPedidosPendientes],
  );

  useEffect(() => {
    const pedidoId = location.state?.pedidoId;
    if (!pedidoId || cargando || cargandoArchivoPersonal || pedidoAvisoProcesado.current === String(pedidoId)) return;
    pedidoAvisoProcesado.current = String(pedidoId);
    setFiltroEstado('TODOS');
    setFiltroSucursal('TODAS');
    setFiltroDesde('');
    setFiltroHasta('');
    setBusqueda('');
    setVerArchivadosPersonales(pedidosArchivadosIds.has(String(pedidoId)));
    setExpandidoId(pedidoId);
  }, [cargando, cargandoArchivoPersonal, location.state?.pedidoId, pedidosArchivadosIds]);

  useEffect(() => {
    const pedidoId = location.state?.pedidoId;
    if (!pedidoId || cargando || !filtrados.some((pedido) => String(pedido.id) === String(pedidoId))) return;
    document.getElementById(`pedido-${pedidoId}`)?.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
    });
  }, [cargando, filtrados, location.state?.pedidoId]);

  const metricas = useMemo(() => {
    const num = (v) => parseFloat(v) || 0;
    return {
      pedidos: visibles.length,
      unidades: visibles.reduce((a, p) => a + (parseInt(p.unidades) || 0), 0),
      kilos: visibles.reduce((a, p) => a + num(p.kilos_despachados), 0),
      pendientes: visibles.filter((p) => !ESTADOS_FINALES.includes(p.estado)).length,
      porRecibir: visibles.filter((p) => p.estado === 'RECOGIDO' && !p.pedido_recepciones?.length).length,
      sinReporte: visibles.filter(
        (p) => p.estado === 'ENTREGADO' && p.pedido_recepciones?.length && !p.reporte_entrega
      ).length,
      reportesPorEnviar: visibles.filter(
        (p) => p.reporte_entrega && !p.reporte_entrega.enviado_admin_en
      ).length,
    };
  }, [visibles]);

  const pedidosPorRecibir = useMemo(
    () => visibles.filter((p) => p.estado === 'RECOGIDO' && !p.pedido_recepciones?.length),
    [visibles]
  );

  // Título de pestaña con pendientes
  useEffect(() => {
    const titulo = metricas.pendientes > 0
      ? `Mis Sucursales (${metricas.pendientes} pendiente${metricas.pendientes > 1 ? 's' : ''})`
      : 'Mis Sucursales';
    document.title = titulo;
    return () => { document.title = 'Control Pollo'; };
  }, [metricas.pendientes]);

  // ─── Atajos de teclado ───────────────────────────────────────────────────────
  useEffect(() => {
    const manejarTecla = (e) => {
      // Ctrl+N: nuevo pedido
      if (e.ctrlKey && e.key === 'n') {
        e.preventDefault();
        if (esDueño && !sinVinculo && sucursales.length > 0) {
          abrirNuevoPedido();
        }
      }
      // Ctrl+F: focus en búsqueda
      if (e.ctrlKey && e.key === 'f') {
        e.preventDefault();
        const inputBusqueda = document.querySelector('input[placeholder="Buscar por número o sucursal"]');
        if (inputBusqueda) inputBusqueda.focus();
      }
      // Esc: cerrar modal de pedido
      if (e.key === 'Escape' && mostrarPedido) {
        setMostrarPedido(false);
      }
    };
    document.addEventListener('keydown', manejarTecla);
    return () => document.removeEventListener('keydown', manejarTecla);
  }, [esDueño, sinVinculo, sucursales.length, mostrarPedido, abrirNuevoPedido]);

  // ─── Alertas de SLA (pedidos estancados) ────────────────────────────────────
  const alertasSLA = useMemo(() => {
    const ahora = new Date();
    const limites = {
      PENDIENTE: 24,
      APROBADO: 12,
      EN_PREPARACION: 48,
      LISTO: 24,
      RECOGIDO: 12,
    };
    const alertas = [];
    for (const p of visibles) {
      if (ESTADOS_FINALES.includes(p.estado)) continue;
      const limite = limites[p.estado];
      if (!limite) continue;
      const fechaRef = p.actualizado_en || p.creado_en;
      if (!fechaRef) continue;
      const horas = (ahora - new Date(fechaRef)) / (1000 * 60 * 60);
      if (horas > limite) {
        alertas.push({
          pedido: p,
          estado: p.estado,
          horas: Math.round(horas),
          limite,
        });
      }
    }
    return alertas.sort((a, b) => b.horas - a.horas);
  }, [visibles]);

  // ─── Notificaciones del navegador ───────────────────────────────────────────
  useEffect(() => {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, []);

  useEffect(() => {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const criticas = alertasSLA.filter((a) => a.horas > a.limite * 2);
    if (criticas.length === 0) return;
    const clave = 'sla-notificado-' + new Date().toDateString();
    if (sessionStorage.getItem(clave)) return;
    sessionStorage.setItem(clave, '1');
    void new Notification('⚠️ Pedidos estancados', {
      body: `${criticas.length} pedido(s) llevan más del doble del tiempo límite en su estado actual.`,
      icon: '/logo-192.png',
    });
  }, [alertasSLA]);

  // ─── Notificaciones push al dueño ───────────────────────────────────────────
  const pedidosAnterioresRef = useRef(new Map());
  const pedidosInicializadosRef = useRef(false);

  useEffect(() => {
    if (cargando) return;
    const anteriores = pedidosAnterioresRef.current;
    const nuevos = new Map(pedidos.map((p) => [p.id, p]));

    if (!pedidosInicializadosRef.current) {
      pedidosAnterioresRef.current = nuevos;
      pedidosInicializadosRef.current = true;
      return;
    }

    const notificacionesDisponibles = 'Notification' in window
      && Notification.permission === 'granted';
    for (const [id, pedido] of nuevos) {
      const anterior = anteriores.get(id);
      if (notificacionesDisponibles
          && tieneMultaPedidoPendiente(pedido)
          && (!anterior || !tieneMultaPedidoPendiente(anterior))) {
        void new Notification('Multa pendiente por pedido', {
          body: `Pedido #${id} para ${pedido.sucursales?.nombre || 'sucursal'}: Bs. ${Number(pedido.monto_multa).toFixed(2)} pendiente de pago.`,
          icon: '/logo-192.png',
        });
      }

      if (!anterior || !notificacionesDisponibles) continue;

      // Pedido recién entregado
      if (anterior.estado !== 'ENTREGADO' && pedido.estado === 'ENTREGADO') {
        const recepcion = pedido.pedido_recepciones?.[0];
        const faltantes = recepcion && recepcion.unidades_recibidas < pedido.unidades;
        void new Notification(faltantes ? '⚠️ Pedido entregado con faltantes' : '✅ Pedido entregado', {
          body: `Pedido #${id} para ${pedido.sucursales?.nombre || 'sucursal'} fue entregado${faltantes ? ` con faltantes (${recepcion.unidades_recibidas} de ${pedido.unidades} u)` : ''}.`,
          icon: '/logo-192.png',
        });
      }

      // Pedido recién recogido (en camino)
      if (anterior.estado !== 'RECOGIDO' && pedido.estado === 'RECOGIDO') {
        void new Notification('🚚 Pedido en camino', {
          body: `Pedido #${id} para ${pedido.sucursales?.nombre || 'sucursal'} está en camino.`,
          icon: '/logo-192.png',
        });
      }
    }

    pedidosAnterioresRef.current = nuevos;
  }, [cargando, pedidos]);
  const [vistaCalendario, setVistaCalendario] = useState(false);
  const [vistaPanel, setVistaPanel] = useState(
    () => ['inventario', 'revisiones'].includes(location.state?.seccionInicial)
      ? location.state.seccionInicial
      : 'pedidos',
  );
  const [mesCalendario, setMesCalendario] = useState(() => {
    const ahora = new Date();
    return new Date(ahora.getFullYear(), ahora.getMonth(), 1);
  });
  const calendarioMes = useMemo(() => {
    const año = mesCalendario.getFullYear();
    const mes = mesCalendario.getMonth();
    const primerDia = new Date(año, mes, 1);
    const ultimoDia = new Date(año, mes + 1, 0);
    const dias = [];
    for (let i = 0; i < primerDia.getDay(); i++) {
      dias.push({ vacio: true, fecha: `vacio-${año}-${mes}-${i}` });
    }
    for (let d = 1; d <= ultimoDia.getDate(); d++) {
      const fechaStr = `${año}-${String(mes + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const pedidosDelDia = visibles.filter((p) => (
        (p.fecha || p.creado_en?.slice(0, 10)) === fechaStr
      ));
      dias.push({ dia: d, fecha: fechaStr, pedidos: pedidosDelDia });
    }
    return { año, mes, dias, nombreMes: primerDia.toLocaleString('es-BO', { month: 'long', year: 'numeric' }) };
  }, [mesCalendario, visibles]);

  // ─── Dashboard personalizable (widgets) ─────────────────────────────────────
  // (pendiente de implementar UI de reordenamiento)

  const hayFiltros = filtroEstado !== 'TODOS' || filtroSucursal !== 'TODAS' || filtroDesde || filtroHasta || busqueda;
  const limpiarFiltros = () => {
    setFiltroEstado('TODOS');
    setFiltroSucursal('TODAS');
    setFiltroDesde('');
    setFiltroHasta('');
    setBusqueda('');
  };
  const seleccionarFechaCalendario = (fecha) => {
    setFiltroDesde(fecha);
    setFiltroHasta(fecha);
    setFiltroEstado('TODOS');
    setFiltroSucursal('TODAS');
    setBusqueda('');
    setExpandidoId(null);
  };

  // ─── Ordenamiento por cabecera ────────────────────────────────────────────────
  const toggleOrden = (col) => {
    setOrden((prev) =>
      prev.col === col
        ? { col, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
        : { col, dir: 'desc' }
    );
  };
  // ─── Exportar a PDF ─────────────────────────────────────────────────────────
  const exportarPDF = async () => {
    const { jsPDF } = await import('jspdf');
    const { default: autoTable } = await import('jspdf-autotable');
    const doc = new jsPDF();

    doc.setFontSize(18);
    doc.text('Reporte de Pedidos - Mis Sucursales', 14, 20);
    doc.setFontSize(10);
    doc.text('Generado: ' + new Date().toLocaleString('es-BO'), 14, 28);
    doc.text('Total de pedidos: ' + metricas.pedidos, 14, 34);
    doc.text('Unidades: ' + metricas.unidades + ' | Kilos: ' + metricas.kilos.toFixed(1) + ' | Pendientes: ' + metricas.pendientes, 14, 40);

    const filas = filtrados.map((p) => [
      '#' + p.id,
      p.sucursales?.nombre || '—',
      p.fecha ? new Date(`${p.fecha}T12:00:00`).toLocaleDateString('es-BO') : '—',
      p.creado_en ? new Date(p.creado_en).toLocaleString('es-BO', { dateStyle: 'short', timeStyle: 'short' }) : '—',
      String(p.unidades),
      p.kilos_despachados ? parseFloat(p.kilos_despachados).toFixed(1) : '—',
      ETIQUETA_ESTADO[p.estado] || p.estado,
    ]);

    autoTable(doc, {
      head: [['#', 'Sucursal', 'Fecha requerida', 'Fecha de creación', 'Unidades', 'Kilos', 'Estado']],
      body: filas,
      startY: 48,
      styles: { fontSize: 8 },
      headStyles: { fillColor: [124, 58, 237] },
    });

    doc.save('reporte-pedidos-' + new Date().toISOString().slice(0, 10) + '.pdf');
  };

  const exportarPedidos = () => {
    const filas = filtrados.map((p) => ({
      'N°': p.id,
      Sucursal: p.sucursales?.nombre || '—',
      'Fecha requerida': p.fecha ? new Date(`${p.fecha}T12:00:00`).toLocaleDateString('es-BO') : '—',
      'Fecha de creación del pedido': p.creado_en
        ? new Date(p.creado_en).toLocaleString('es-BO', { dateStyle: 'short', timeStyle: 'short' })
        : '—',
      Unidades: p.unidades,
      'Kilos despachados': p.kilos_despachados ? parseFloat(p.kilos_despachados).toFixed(1) : '—',
      Estado: ETIQUETA_ESTADO[p.estado] || p.estado,
      'Estado del pollo': p.reporte_entrega?.estado_producto
        ? (ETIQUETA_ESTADO_PRODUCTO[p.reporte_entrega.estado_producto] || p.reporte_entrega.estado_producto)
        : '—',
      'Observaciones entrega': p.reporte_entrega?.observaciones_entrega || '—',
      'Motivo rechazo': p.motivo_rechazo || '—',
    }));
    const sufijo = verArchivadosPersonales ? 'papelera-personal' : 'activos';
    exportarAExcel(filas, `pedidos-${sufijo}-${new Date().toISOString().slice(0, 10)}`);
  };

  const renderPedidoMovil = (p) => {
    const atrasado = p.fecha && p.fecha < hoy && !ESTADOS_FINALES.includes(p.estado);
    const enPreparacion = p.estado === 'EN_PREPARACION';
    const muestraEstimacion = ['EN_PREPARACION', 'RECOGIDO'].includes(p.estado);
    const estimacion = muestraEstimacion
      ? obtenerEstimacionPedido(p, ahoraEstimacion)
      : null;

    return (
      <article
        key={p.id}
        id={`pedido-movil-${p.id}`}
        className={`rounded-2xl border p-4 ${card} ${
          atrasado ? darkMode ? 'border-red-500/30 bg-red-950/10' : 'border-red-200 bg-red-50/50' : ''
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className={`font-black ${strong}`}>Pedido #{p.id}</p>
            <p className={`mt-1 break-words text-sm font-semibold ${normal}`}>{p.sucursales?.nombre || 'Sucursal'}</p>
            {p.emergencia && (
              <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-bold text-red-500">
                <AlertTriangle size={11} /> Emergencia
              </span>
            )}
          </div>
          <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-bold ${
            p.estado === 'ENTREGADO' ? 'bg-emerald-500/10 text-emerald-500'
            : p.estado === 'CANCELADO' ? 'bg-red-500/10 text-red-500'
            : p.estado === 'RECHAZADO' ? 'bg-rose-500/10 text-rose-500'
            : 'bg-amber-500/10 text-amber-500'
          }`}>
            {ETIQUETA_ESTADO[p.estado] || p.estado}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className={`rounded-xl p-3 ${darkMode ? 'bg-slate-950/60' : 'bg-gray-50'}`}>
            <p className={`text-[10px] font-bold uppercase tracking-wide ${muted}`}>Fecha requerida</p>
            <p className={`mt-1 text-sm font-semibold ${atrasado ? 'text-red-500' : normal}`}>
              {p.fecha ? new Date(`${p.fecha}T12:00:00`).toLocaleDateString('es-BO') : '—'}
              {atrasado && <Clock size={12} className="ml-1 inline" aria-label="Fecha vencida" />}
            </p>
          </div>
          <div className={`rounded-xl p-3 ${darkMode ? 'bg-slate-950/60' : 'bg-gray-50'}`}>
            <p className={`text-[10px] font-bold uppercase tracking-wide ${muted}`}>Unidades</p>
            <p className={`mt-1 text-sm font-semibold ${normal}`}>{p.unidades}</p>
          </div>
          <div className={`rounded-xl p-3 ${darkMode ? 'bg-slate-950/60' : 'bg-gray-50'}`}>
            <p className={`text-[10px] font-bold uppercase tracking-wide ${muted}`}>Kilos despachados</p>
            <p className={`mt-1 text-sm font-semibold ${normal}`}>
              {p.kilos_despachados ? `${parseFloat(p.kilos_despachados).toFixed(1)} kg` : '—'}
            </p>
          </div>
          {p.creado_en && (
            <div className={`rounded-xl p-3 ${darkMode ? 'bg-slate-950/60' : 'bg-gray-50'}`}>
              <p className={`text-[10px] font-bold uppercase tracking-wide ${muted}`}>Creado</p>
              <p className={`mt-1 text-xs font-semibold ${normal}`}>
                {new Date(p.creado_en).toLocaleString('es-BO', { dateStyle: 'short', timeStyle: 'short' })}
              </p>
            </div>
          )}
        </div>

        {p.estado !== 'CANCELADO' && p.estado !== 'RECHAZADO' && (
          <div className="mt-3 flex gap-1" aria-label={`Avance: ${ETIQUETA_ESTADO[p.estado] || p.estado}`}>
            {ESTADOS_PROGRESO.map((estado, i) => (
              <span
                key={estado}
                className={`h-1.5 flex-1 rounded-full ${
                  i <= ESTADOS_PROGRESO.indexOf(p.estado) ? 'bg-emerald-500'
                  : darkMode ? 'bg-slate-700' : 'bg-gray-200'
                }`}
              />
            ))}
          </div>
        )}

        {tieneMultaPedidoPendiente(p) && (
          <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-600 dark:text-amber-300">
            Multa pendiente · Bs. {Number(p.monto_multa).toFixed(2)}
          </p>
        )}

        {muestraEstimacion && (
          <div className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
            enPreparacion
              ? `border-blue-500/25 bg-blue-500/10 ${darkMode ? 'text-blue-300' : 'text-blue-800'}`
              : `border-cyan-500/25 bg-cyan-500/10 ${darkMode ? 'text-cyan-300' : 'text-cyan-800'}`
          }`}>
            <p className="flex items-start gap-2 font-semibold">
              {enPreparacion ? <PackageCheck size={14} className="mt-0.5 shrink-0" /> : <Truck size={14} className="mt-0.5 shrink-0" />}
              <span>
                {estimacion
                  ? estimacion.vencida
                    ? `Se cumplió la hora estimada (${estimacion.hora})`
                    : `${enPreparacion ? 'Planta estima que estará listo' : 'Llega aproximadamente'} en ${estimacion.minutosRestantes} min · ${estimacion.hora}`
                  : enPreparacion
                    ? 'Planta aún no informó el tiempo estimado.'
                    : 'Aún no se registró la hora estimada de llegada.'}
              </span>
            </p>
            {estimacion?.vencida && (
              <p className="mt-1 pl-6 text-[10px]">
                {enPreparacion ? 'Planta puede actualizar la estimación o marcar el pedido listo.' : 'Puede haber demora.'}
              </p>
            )}
          </div>
        )}

        {(p.estado === 'RECHAZADO' || p.estado === 'CANCELADO') && p.motivo_rechazo && (
          <p className="mt-3 rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
            Motivo: {p.motivo_rechazo}
          </p>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setExpandidoId(expandidoId === p.id ? null : p.id)}
            aria-expanded={expandidoId === p.id}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold ${input}`}
          >
            {expandidoId === p.id ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            {expandidoId === p.id ? 'Ocultar detalle' : 'Ver detalle'}
          </button>
          {esDueño && !sinVinculo && (
            <>
              {!verArchivadosPersonales && p.estado === 'PENDIENTE' && (
                <button
                  type="button"
                  onClick={() => {
                    setPedidoCancelacion(p);
                    setMotivoCancelacion('');
                  }}
                  disabled={procesandoId === p.id || enviandoCancelacion}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-2 text-xs font-bold text-red-400 disabled:opacity-50"
                >
                  <Ban size={14} /> Cancelar
                </button>
              )}
              {!verArchivadosPersonales && (
                <button
                  type="button"
                  onClick={() => repetirPedido(p)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold ${input}`}
                >
                  <Copy size={14} /> Repetir
                </button>
              )}
              {ESTADOS_FINALES.includes(p.estado) && (
                <button
                  type="button"
                  onClick={() => archivarPedido(p)}
                  disabled={procesandoId === p.id}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50 ${input}`}
                >
                  {procesandoId === p.id
                    ? <Loader2 size={14} className="animate-spin" />
                    : verArchivadosPersonales ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                  {verArchivadosPersonales ? 'Restaurar' : 'Archivar'}
                </button>
              )}
            </>
          )}
        </div>

        {expandidoId === p.id && (
          <div className={`mt-4 grid gap-4 border-t pt-4 ${darkMode ? 'border-slate-800' : 'border-gray-200'} sm:grid-cols-2`}>
            <div>
              <p className={`mb-2 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider ${muted}`}>
                <History size={12} /> Historial de estados
              </p>
              {p.historial_estado?.length ? (
                <ol className="space-y-2">
                  {p.historial_estado.map((ev) => (
                    <li key={ev.id} className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                      <span className={`font-semibold ${strong}`}>{ETIQUETA_ESTADO[ev.estado] || ev.estado}</span>
                      <span className={muted}>
                        {ev.cambiado_en
                          ? new Date(ev.cambiado_en).toLocaleString('es-BO', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
                          : ''}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className={`text-xs ${muted}`}>Sin historial registrado.</p>
              )}
            </div>
            <div>
              <p className={`mb-2 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider ${muted}`}>
                <Camera size={12} /> Reporte de entrega
              </p>
              {p.reporte_entrega ? (
                <div className={`space-y-2 text-xs ${normal}`}>
                  {p.reporte_entrega.estado_producto && (
                    <p>Estado del pollo: <span className={`font-bold ${strong}`}>
                      {ETIQUETA_ESTADO_PRODUCTO[p.reporte_entrega.estado_producto] || p.reporte_entrega.estado_producto}
                    </span></p>
                  )}
                  {p.reporte_entrega.observaciones_entrega && (
                    <p className="break-words whitespace-pre-wrap">{p.reporte_entrega.observaciones_entrega}</p>
                  )}
                  {p.reporte_entrega.enviado_admin_en ? (
                    <p className="text-emerald-500">Enviado al administrador</p>
                  ) : (
                    <p className="text-rose-500">Pendiente de enviar al administrador</p>
                  )}
                  {esDueño && !sinVinculo && !p.reporte_entrega.enviado_admin_en && (
                    <button
                      type="button"
                      onClick={() => enviarReporteEntregaAlAdministrador(p.id)}
                      disabled={enviandoReporteAdminId === p.id}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                    >
                      {enviandoReporteAdminId === p.id
                        ? <Loader2 size={14} className="animate-spin" />
                        : <Send size={14} />}
                      Enviar al administrador
                    </button>
                  )}
                  {p.reporte_entrega.fotos_observaciones?.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {p.reporte_entrega.fotos_observaciones.map((ruta) => (
                        <button
                          key={ruta}
                          type="button"
                          onClick={() => verFoto(ruta)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-bold ${input}`}
                        >
                          <Camera size={12} /> Ver foto
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <p className={`text-xs ${muted}`}>La sucursal todavía no envió un reporte.</p>
              )}
            </div>
          </div>
        )}
      </article>
    );
  };

  // ─── Render ───────────────────────────────────────────────────────────────────
  return (
    <div className={`min-h-screen ${darkMode ? 'bg-slate-950 text-slate-200' : 'bg-gray-50 text-gray-800'}`}>
      <header className={`${card} border-b sticky top-0 z-30`}>
        <div className="max-w-7xl mx-auto px-4 md:px-6 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
          <div className="flex min-w-0 w-full sm:w-auto sm:flex-1 items-center gap-2">
            <Crown size={20} className="shrink-0 text-amber-500" />
            <h1 className={`whitespace-nowrap text-base sm:text-lg font-black tracking-tight ${strong}`}>Mis Sucursales</h1>
          </div>
          <div className="flex w-full sm:w-auto flex-nowrap items-center justify-between sm:justify-end gap-1.5 sm:gap-2">
          <button onClick={() => navigate('/panel')} className={`p-2.5 rounded-xl border transition ${input}`} aria-label="Volver al panel">
            <ArrowLeft size={18} />
          </button>
          <PanelNotificaciones
            rutaPedido="/mis-sucursales"
            rutaBandeja="/notificaciones"
            alAbrirAviso={(aviso) => {
              const tipo = tipoDeAviso(aviso);
              if (tipo === 'REPORTE_ENTREGA_PENDIENTE_DUENO') {
                setFiltroEstado('ENTREGADO');
                setExpandidoId(aviso.pedido_id || null);
              }
              setVistaPanel(
                ['MULTA', 'REVISION', 'OBSERVACION', 'ALERTA', 'INFO'].includes(tipo)
                  ? 'revisiones'
                  : 'pedidos',
              );
            }}
          />
          <button
            onClick={() => {
              setVistaPanel('pedidos');
              setVistaCalendario((v) => !v);
            }}
            className={`p-2.5 rounded-xl border transition ${vistaCalendario ? 'border-amber-500 bg-amber-500/10 text-amber-500' : input}`}
            aria-label={vistaCalendario ? 'Ocultar calendario' : 'Mostrar calendario'}
            aria-pressed={vistaCalendario}
            title={vistaCalendario ? 'Ocultar calendario' : 'Mostrar calendario'}
          >
            <Calendar size={18} />
          </button>
          <button
            onClick={toggleTheme}
            className={`p-2.5 rounded-xl border transition ${input}`}
            aria-label="Cambiar modo"
          >
            {darkMode ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button onClick={() => authRepository.logout()} className={`p-2.5 rounded-xl border transition ${input}`} aria-label="Salir">
            <LogOut size={18} />
          </button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 md:px-6 py-6">
        <div className={`mb-6 p-4 border rounded-2xl ${darkMode ? 'bg-blue-950/30 border-blue-500/30' : 'bg-blue-50 border-blue-200'}`}>
          <p className={`text-sm ${normal}`}>
            <span className="font-bold">{perfil?.nombre_completo}</span>, desde aquí puedes crear
            pedidos para tus sucursales y revisar el avance. La planta y despacho actualizan los
            estados; la sucursal confirma la recepción.
          </p>
        </div>

        {sinVinculo && (
          <div className={`mb-6 p-4 border text-sm flex items-start gap-3 rounded-xl ${darkMode ? 'bg-amber-950/50 border-amber-500/50 text-amber-200' : 'bg-amber-50 border-amber-200 text-amber-700'}`}>
            <AlertCircle size={18} className="shrink-0 mt-0.5" />
            <span>
              Tu cuenta tiene el rol de dueño pero no está vinculada a un dueño concreto.
              Avisale al administrador para que te asigne el tuyo en la pantalla de Dueños.
            </span>
          </div>
        )}

        {error && (
          <div className={`mb-6 p-4 border text-sm flex items-center gap-3 rounded-xl ${darkMode ? 'bg-red-950/50 border-red-500/50 text-red-200' : 'bg-red-50 border-red-200 text-red-700'}`}>
            <AlertCircle size={18} /> <span>{error}</span>
          </div>
        )}
        {mensaje && (
          <div className={`mb-6 rounded-xl border p-4 text-sm font-medium ${darkMode ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
            {mensaje}
          </div>
        )}

        <nav
          aria-label="Secciones de Mis Sucursales"
          className={`mb-6 flex flex-wrap gap-2 rounded-2xl border p-2 ${card}`}
        >
          {[
            { id: 'pedidos', label: 'Pedidos', icon: ShoppingCart, badge: metricas.pendientes },
            { id: 'inventario', label: 'Inventario', icon: Boxes },
            {
              id: 'revisiones',
              label: 'Revisiones y multas',
              icon: AlertTriangle,
              badge: revisiones.filter((revision) => !revision.leido).length,
            },
          ].map(({ id, label, icon: Icon, badge }) => (
            <button
              key={id}
              type="button"
              aria-pressed={vistaPanel === id}
              onClick={() => setVistaPanel(id)}
              className={`inline-flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs font-bold transition ${
                vistaPanel === id
                  ? 'bg-amber-500 text-white'
                  : darkMode ? 'text-slate-300 hover:bg-slate-800' : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              <Icon size={15} />
              {label}
              {badge > 0 && (
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                  vistaPanel === id ? 'bg-white/20 text-white' : 'bg-red-500 text-white'
                }`}>
                  {badge}
                </span>
              )}
            </button>
          ))}
        </nav>

        {/* ── Dashboard de Prioridades ── */}
        {vistaPanel === 'pedidos' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          {/* Alertas de Acción */}
          {(metricas.porRecibir > 0 || metricas.sinReporte > 0 || metricas.reportesPorEnviar > 0) && (
            <div className={`rounded-2xl border p-4 ${darkMode ? 'bg-indigo-950/30 border-indigo-500/30' : 'bg-indigo-50 border-indigo-200'}`}>
              <p className={`text-sm font-bold mb-3 ${darkMode ? 'text-indigo-300' : 'text-indigo-900'}`}>
                Acciones necesarias
              </p>
              <div className="flex flex-wrap gap-2">
                {metricas.porRecibir > 0 && (
                  <button
                    onClick={() => { setFiltroEstado('RECOGIDO'); window.scrollTo({ top: 800, behavior: 'smooth' }); }}
                    className="flex items-center gap-2 rounded-xl bg-cyan-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-cyan-700"
                  >
                    <Truck size={14} /> {metricas.porRecibir} pedidos por confirmar
                  </button>
                )}
                {metricas.sinReporte > 0 && (
                  <button
                    onClick={() => { setFiltroEstado('ENTREGADO'); window.scrollTo({ top: 800, behavior: 'smooth' }); }}
                    className="flex items-center gap-2 rounded-xl bg-purple-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-purple-700"
                  >
                    <CheckCheck size={14} /> {metricas.sinReporte} sin reporte final
                  </button>
                )}
                {metricas.reportesPorEnviar > 0 && (
                  <button
                    onClick={() => { setFiltroEstado('ENTREGADO'); window.scrollTo({ top: 800, behavior: 'smooth' }); }}
                    className="flex items-center gap-2 rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-rose-700"
                  >
                    <Send size={14} /> {metricas.reportesPorEnviar} observación(es) por enviar al administrador
                  </button>
                )}
              </div>
            </div>
          )}
          </div>
        )}

        {/* ── Alertas de SLA ── */}
        {vistaPanel === 'pedidos' && alertasSLA.length > 0 && (
          <div className={`mb-6 rounded-2xl border p-4 ${darkMode ? 'bg-red-950/30 border-red-500/30' : 'bg-red-50 border-red-200'}`}>
            <div className="flex items-center gap-2 mb-3">
              <AlertCircle size={18} className="text-red-500" />
              <p className={`text-sm font-bold ${darkMode ? 'text-red-300' : 'text-red-900'}`}>
                {alertasSLA.length} pedido(s) estancado(s) — superaron el tiempo límite
              </p>
            </div>
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {alertasSLA.slice(0, 10).map((a) => (
                <div
                  key={a.pedido.id}
                  className={`flex items-center justify-between p-2.5 rounded-xl ${darkMode ? 'bg-slate-900/50' : 'bg-white/70'}`}
                >
                  <div className="flex items-center gap-2">
                    <span className={`text-xs font-bold ${strong}`}>#{a.pedido.id}</span>
                    <span className={`text-xs ${muted}`}>{a.pedido.sucursales?.nombre || 'Sucursal'}</span>
                    <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                      darkMode ? 'bg-slate-800 text-slate-300' : 'bg-gray-100 text-gray-600'
                    }`}>
                      {ETIQUETA_ESTADO[a.estado] || a.estado}
                    </span>
                  </div>
                  <span className="text-xs font-bold text-red-500">
                    {a.horas}h / {a.limite}h
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── Inventario de mis sucursales ── */}
        {vistaPanel === 'inventario' && sucursales.length > 0 && (
          <div className={`mb-6 rounded-2xl border p-4 ${card}`}>
            <div className="flex items-center justify-between mb-4">
              <p className={`text-sm font-bold ${strong}`}>Inventario general de mis sucursales</p>
              <button
                type="button"
                onClick={() => navigate('/inventarios-sucursales')}
                className="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 px-3 py-2 text-xs font-bold text-amber-500 transition hover:bg-amber-500/10"
              >
                <Boxes size={16} /> Ver inventarios diarios
              </button>
            </div>
            <div className={`mb-4 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 ${normal}`}>
              <p className={`text-xs font-semibold uppercase tracking-wide ${muted}`}>Pollo crudo disponible en sucursales</p>
              <p className="mt-1 text-2xl font-black text-amber-500">
                {Object.values(inventariosSucursal).reduce(
                  (total, inventario) => total + (stockCrudoActualSucursal(inventario) || 0),
                  0
                )} u
              </p>
              <p className={`mt-1 text-xs ${muted}`}>
                Suma de los conteos de hoy. El saldo rostizado se muestra aparte, según el último reporte de cada rosticero.
              </p>
            </div>
            <div className={`mb-4 rounded-xl border border-orange-500/20 bg-orange-500/5 p-4 ${normal}`}>
              <p className={`text-xs font-semibold uppercase tracking-wide ${muted}`}>Pollo rostizado · último saldo reportado</p>
              <p className="mt-1 text-2xl font-black text-orange-500">
                {Object.values(inventariosRosticeroSucursal).reduce(
                  (total, reporte) => total + (Number(reporte.saldo_final_dia) || 0),
                  0
                )} u
              </p>
              <p className={`mt-1 text-xs ${muted}`}>Este saldo proviene del reporte del rosticero y no se mezcla con el pollo crudo.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className={tableHead}>
                  <tr>
                    <th className={`px-4 py-2 text-left ${muted}`}>Sucursal</th>
                    <th className={`px-4 py-2 text-right ${muted}`}>Mínimo crudo</th>
                    <th className={`px-4 py-2 text-right ${muted}`}>Pollo crudo</th>
                    <th className={`px-4 py-2 text-right ${muted}`}>Pollo rostizado</th>
                    <th className={`px-4 py-2 text-right ${muted}`}>Fecha reporte</th>
                    <th className={`px-4 py-2 text-center ${muted}`}>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {sucursales.map((s) => {
                    const minimo = parseInt(s.stock_minimo, 10) || 0;
                    const inventario = inventariosSucursal[s.id];
                    const reporteRosticero = inventariosRosticeroSucursal[s.id];
                    const stockSucursal = stockCrudoActualSucursal(inventario);
                    const pct = minimo > 0 && stockSucursal !== null
                      ? Math.round((stockSucursal / minimo) * 100)
                      : 100;
                    const estado = stockSucursal === null
                      ? 'sin_datos'
                      : pct < 50 ? 'critico' : pct < 100 ? 'alerta' : 'ok';
                    return (
                      <tr key={s.id} className={`border-t border-inherit ${rowHover}`}>
                        <td className={`px-4 py-2 ${normal}`}>{s.nombre}</td>
                        <td className={`px-4 py-2 text-right ${normal}`}>{minimo} u</td>
                        <td className={`px-4 py-2 text-right ${normal}`}>
                          {stockSucursal === null
                            ? 'Sin inventario de hoy'
                            : `${stockSucursal} u${inventario.cerrado_en ? ' · cerrado' : inventario.hora_corte ? ' · en curso' : ' · sin iniciar'}`}
                        </td>
                        <td className={`px-4 py-2 text-right ${normal}`}>
                          {reporteRosticero ? `${Number(reporteRosticero.saldo_final_dia) || 0} u` : 'Sin reporte'}
                        </td>
                        <td className={`px-4 py-2 text-right ${muted}`}>
                          {reporteRosticero ? new Date(`${reporteRosticero.fecha}T12:00:00`).toLocaleDateString('es-BO') : '—'}
                        </td>
                        <td className="px-4 py-2 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                            estado === 'critico' ? 'bg-red-500/10 text-red-500'
                            : estado === 'alerta' ? 'bg-amber-500/10 text-amber-500'
                            : estado === 'sin_datos' ? 'bg-slate-500/10 text-slate-500'
                            : 'bg-emerald-500/10 text-emerald-500'
                          }`}>
                            {estado === 'critico' ? 'Crítico' : estado === 'alerta' ? 'Alerta' : estado === 'sin_datos' ? 'Sin datos' : 'OK'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className={`mt-3 text-xs ${muted}`}>
              El stock mostrado corresponde al último conteo diario de cada sucursal. El mínimo es el que definiste en la gestión.
            </p>
          </div>
        )}

        {/* ── Revisiones y Multas (notificaciones) ── */}
        {vistaPanel === 'revisiones' && (
          <div className="mb-6 grid items-start gap-4 md:grid-cols-2">
          <section className={`rounded-2xl border p-4 ${card}`}>
            <header className="mb-4">
              <p className={`text-sm font-bold ${strong}`}>Multas de pedidos</p>
              <p className={`mt-1 text-xs ${muted}`}>
                Los pedidos tardíos pendientes de pago aparecen aquí.
              </p>
            </header>
            {cargando ? (
              <div className={`flex items-center gap-2 py-4 text-sm ${muted}`}>
                <Loader2 size={16} className="animate-spin text-amber-500" />
                Cargando multas...
              </div>
            ) : multasPedidosPendientes.length === 0 ? (
              <p className={`py-4 text-center text-sm ${muted}`}>
                No tienes multas de pedidos pendientes.
              </p>
            ) : (
              <>
                <div className={`mb-3 rounded-xl border p-3 ${
                  darkMode
                    ? 'border-amber-500/40 bg-amber-950/30 text-amber-100'
                    : 'border-amber-300 bg-amber-50 text-amber-950'
                }`}>
                  <p className="text-sm font-bold">
                    Saldo pendiente: Bs. {saldoMultasPedidosPendiente.toFixed(2)}
                  </p>
                  <p className="mt-1 text-xs">
                    {multasPedidosPendientes.length} pedido(s). Se quitarán de pendientes cuando el superadministrador registre el pago.
                  </p>
                </div>
                <div className="max-h-80 space-y-2 overflow-y-auto">
                  {multasPedidosPendientes.map((pedido) => (
                    <div
                      key={pedido.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 ${
                        darkMode ? 'border-slate-800' : 'border-gray-200'
                      }`}
                    >
                      <div>
                        <p className={`text-sm font-bold ${strong}`}>
                          Pedido #{pedido.id}
                          {pedido.emergencia ? ' · Emergencia' : ''}
                        </p>
                        <p className={`mt-0.5 text-xs ${muted}`}>
                          {pedido.sucursales?.nombre || 'Sucursal'}
                          {pedido.minutos_retraso
                            ? ` · ${pedido.minutos_retraso} min de retraso`
                            : ''}
                        </p>
                      </div>
                      <p className="whitespace-nowrap text-sm font-black text-amber-600 dark:text-amber-300">
                        Bs. {Number(pedido.monto_multa).toFixed(2)}
                      </p>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>

          <section className={`rounded-2xl border p-4 ${card}`}>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <AlertTriangle size={18} className="text-amber-500" />
              <p className={`text-sm font-bold ${strong}`}>Revisiones y Multas</p>
              {revisiones.filter((r) => !r.leido).length > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
                  {revisiones.filter((r) => !r.leido).length}
                </span>
              )}
            </div>
          </div>
          {cargandoRevisiones ? (
            <div className="flex items-center justify-center gap-2 py-8">
              <Loader2 size={18} className="animate-spin text-amber-500" />
              <span className={muted}>Cargando revisiones...</span>
            </div>
          ) : revisiones.length === 0 ? (
            <p className={`text-sm text-center py-4 ${muted}`}>No hay revisiones ni multas.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {revisiones.map((r) => (
                <button
                  key={r.id}
                  onClick={() => abrirRevision(r)}
                  className={`w-full text-left p-3 rounded-xl border transition hover:bg-black/5 ${
                    r.leido ? 'opacity-70' : ''
                  } ${darkMode ? 'border-slate-800' : 'border-gray-200'} ${
                    !r.leido ? (darkMode ? 'bg-amber-950/20 border-amber-500/30' : 'bg-amber-50 border-amber-200') : ''
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {!r.leido && <span className="h-2 w-2 rounded-full bg-red-500 shrink-0" />}
                      <span className={`text-xs font-bold ${strong}`}>{r.titulo}</span>
                      <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold ${
                        r.severidad === 'GRAVE' ? 'bg-red-500/10 text-red-500'
                        : r.severidad === 'ADVERTENCIA' ? 'bg-amber-500/10 text-amber-500'
                        : 'bg-blue-500/10 text-blue-500'
                      }`}>
                        {r.tipo}
                      </span>
                    </div>
                    <span className={`text-[10px] ${muted}`}>
                      {new Date(r.creado_en).toLocaleDateString('es-BO')}
                    </span>
                  </div>
                  <p className={`text-[11px] mt-1 ${muted} line-clamp-1`}>
                    {r.descripcion}
                  </p>
                  {AREAS_REVISION.some(({ campo }) => r[campo]) && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {AREAS_REVISION.filter(({ campo }) => r[campo]).map(({ campo, nombre, color }) => (
                        <span key={campo} className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${color}`}>
                          {nombre}
                        </span>
                      ))}
                    </div>
                  )}
                  {r.sucursal_id && (
                    <p className={`mt-1 text-[11px] font-semibold ${muted}`}>
                      Sucursal: {sucursales.find((s) => String(s.id) === String(r.sucursal_id))?.nombre || `#${r.sucursal_id}`}
                    </p>
                  )}
                  {r.monto_multa && (
                    <p className="text-[11px] mt-1 font-bold text-red-500">
                      Monto: Bs. {Number(r.monto_multa).toFixed(2)}
                    </p>
                  )}
                </button>
              ))}
            </div>
          )}
          </section>
          </div>
        )}

        {/* ── Modal de revisión ── */}
        {revisionSeleccionada && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <div className={`${card} w-full max-w-lg rounded-2xl border p-5 shadow-2xl max-h-[80vh] overflow-y-auto`}>
              <div className="flex items-center justify-between mb-4">
                <h2 className={`text-lg font-black ${strong}`}>{revisionSeleccionada.titulo}</h2>
                <button
                  onClick={() => setRevisionSeleccionada(null)}
                  className={`p-2 rounded-lg ${muted} hover:bg-slate-500/10`}
                >
                  <X size={18} />
                </button>
              </div>
              <div className="space-y-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    revisionSeleccionada.severidad === 'GRAVE' ? 'bg-red-500/10 text-red-500'
                    : revisionSeleccionada.severidad === 'ADVERTENCIA' ? 'bg-amber-500/10 text-amber-500'
                    : 'bg-blue-500/10 text-blue-500'
                  }`}>
                    {revisionSeleccionada.severidad}
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${darkMode ? 'bg-slate-800 text-slate-300' : 'bg-gray-100 text-gray-600'}`}>
                    {revisionSeleccionada.tipo}
                  </span>
                </div>
                <p className={`text-sm ${normal} whitespace-pre-wrap`}>{revisionSeleccionada.descripcion}</p>
                <div className={`rounded-xl p-3 ${darkMode ? 'bg-slate-900/70' : 'bg-gray-50'}`}>
                  <p className={`mb-2 text-xs font-bold ${strong}`}>Áreas marcadas</p>
                  {AREAS_REVISION.some(({ campo }) => revisionSeleccionada[campo]) ? (
                    <div className="flex flex-wrap gap-1.5">
                      {AREAS_REVISION.filter(({ campo }) => revisionSeleccionada[campo]).map(({ campo, nombre, color }) => (
                        <span key={campo} className={`rounded-lg px-2 py-1 text-[11px] font-bold ${color}`}>
                          {nombre}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className={`text-xs ${muted}`}>No se marcaron áreas específicas.</p>
                  )}
                </div>
                {revisionSeleccionada.monto_multa && (
                  <div className={`p-3 rounded-xl ${darkMode ? 'bg-red-950/30 border border-red-500/30' : 'bg-red-50 border border-red-200'}`}>
                    <p className="text-sm font-bold text-red-500">
                      Monto de multa: Bs. {Number(revisionSeleccionada.monto_multa).toFixed(2)}
                    </p>
                  </div>
                )}
                {revisionSeleccionada.documento_url && (
                  <a
                    href={revisionSeleccionada.documento_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-xl bg-amber-500/15 px-4 py-2.5 text-sm font-bold text-amber-600 transition hover:bg-amber-500/25"
                  >
                    <Eye size={16} /> Ver documento adjunto
                  </a>
                )}
                {revisionSeleccionada.videos?.length > 0 && (
                  <div className="space-y-2">
                    <p className={`text-xs font-bold ${strong}`}>Evidencia enviada</p>
                    {revisionSeleccionada.videos.map((url, index) => (
                      <a
                        key={url}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 rounded-xl bg-blue-500/10 px-4 py-2.5 text-sm font-bold text-blue-600 transition hover:bg-blue-500/20"
                      >
                        <Video size={16} /> Ver video {index + 1}
                      </a>
                    ))}
                  </div>
                )}
                <p className={`text-[10px] ${muted}`}>
                  Creado por: {revisionSeleccionada.creado_por_nombre || 'Sistema'} · {new Date(revisionSeleccionada.creado_en).toLocaleString('es-BO')}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ── Pedidos en camino sin recepción ── */}        {/* ── Pedidos en camino sin recepción ── */}
        {vistaPanel === 'pedidos' && !verArchivadosPersonales && pedidosPorRecibir.length > 0 && (
          <div className={`mb-6 rounded-2xl border p-4 ${darkMode ? 'border-cyan-500/30 bg-cyan-950/30' : 'border-cyan-200 bg-cyan-50'}`}>
            <div className="flex items-start gap-3">
              <Truck size={18} className="mt-0.5 shrink-0 text-cyan-500" />
              <div className="flex-1">
                <p className={`text-sm font-bold ${strong}`}>
                  {pedidosPorRecibir.length === 1
                    ? '1 pedido está en camino y todavía sin recepción'
                    : `${pedidosPorRecibir.length} pedidos están en camino y todavía sin recepción`}
                </p>
                <p className={`mt-0.5 text-xs ${muted}`}>
                  La sucursal debe confirmar la recepción con foto y firma al recibirlo.
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {pedidosPorRecibir.slice(0, 8).map((p) => (
                    <span
                      key={p.id}
                      className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${darkMode ? 'border-slate-700 text-slate-300' : 'border-gray-300 text-gray-600'}`}
                    >
                      #{p.id} · {p.sucursales?.nombre || 'Sucursal'}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── Modal nuevo/repetir pedido ── */}
        {mostrarPedido && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <div className={`${card} w-full max-w-lg rounded-2xl border p-5 shadow-2xl`}>
              <div className="mb-5 flex items-center justify-between">
                <h2 className={`text-lg font-black ${strong}`}>
                  {formPedido.sucursal_id ? 'Repetir pedido' : 'Nuevo pedido'}
                </h2>
                <button
                  onClick={() => setMostrarPedido(false)}
                  className={`rounded-xl p-2 ${muted} hover:bg-slate-500/10`}
                  aria-label="Cerrar"
                >
                  <X size={18} />
                </button>
              </div>
              <form onSubmit={crearPedido} className="space-y-4">
                {/* Sucursal */}
                <div>
                  <label className={`block text-xs font-semibold uppercase tracking-wider ${muted}`}>Sucursal *</label>
                  <select
                    required
                    value={formPedido.sucursal_id}
                    onChange={(e) => setFormPedido({ ...formPedido, sucursal_id: e.target.value })}
                    className={`mt-2 w-full rounded-xl border px-4 py-3 text-sm normal-case ${input}`}
                  >
                    <option value="">{sucursales.length ? 'Selecciona una sucursal' : 'No tienes sucursales asignadas'}</option>
                    {sucursales.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.nombre}{s.sector ? ` · ${s.sector}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Unidades */}
                <label className={`block text-xs font-semibold uppercase tracking-wider ${muted}`}>
                  Unidades *
                  <input
                    type="number" min="1" step="1" required
                    value={formPedido.unidades}
                    onChange={(e) => setFormPedido({ ...formPedido, unidades: e.target.value })}
                    className={`mt-2 w-full rounded-xl border px-4 py-3 text-sm normal-case ${input}`}
                  />
                </label>

                {/* Fecha */}
                <label className={`block text-xs font-semibold uppercase tracking-wider ${muted}`}>
                  Fecha requerida *
                  <input
                    type="date" min={fechaMinimaPedido} required
                    value={formPedido.fecha}
                    onChange={(e) => setFormPedido({ ...formPedido, fecha: e.target.value })}
                    className={`mt-2 w-full rounded-xl border px-4 py-3 text-sm normal-case ${input}`}
                  />
                  <span className="mt-1.5 block text-[11px] normal-case">
                    {esPedidoFechaFutura
                      ? 'Fecha futura posterior a mañana: la regla de recargo de mañana no aplica.'
                      : esPedidoParaMañana
                        ? errorHorarioPedido
                          ? errorHorarioPedido
                          : cargandoConfiguracionMultas
                            ? 'Verificando el horario del servidor...'
                            : !horarioPedidosAbierto
                              ? `El plazo para pedidos de mañana cerró a las ${configuracionMultas?.hora_cierre || 'hora configurada'}, hora de Bolivia.`
                              : reglaHorarioPedido?.tardio
                                ? `Pedido para mañana fuera de horario regular. Puedes enviarlo hasta las ${configuracionMultas.hora_cierre} con la multa correspondiente.`
                                : `Pedido para mañana sin recargo hasta las 16:00, hora de Bolivia. Después, se acepta hasta las ${configuracionMultas.hora_cierre} con recargo.`
                        : 'Selecciona mañana o una fecha futura.'}
                  </span>
                </label>

                {esPedidoParaMañana && reglaHorarioPedido?.tardio && horarioPedidosAbierto && (
                  <div className={`rounded-xl border p-3 ${
                    darkMode
                      ? 'border-amber-500/40 bg-amber-950/30 text-amber-200'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}>
                    <p className="text-sm font-bold">
                      Pedido para mañana fuera de horario. Multa estimada: Bs {multaPedido.toFixed(2)}.
                    </p>
                    <p className="mt-1 text-xs">
                      El monto definitivo se calculará en el servidor al registrar el pedido.
                    </p>
                    <label className="mt-3 flex cursor-pointer items-start gap-2 text-xs font-semibold">
                      <input
                        type="checkbox"
                        checked={aceptaMultaPedido}
                        onChange={(event) => setAceptaMultaPedido(event.target.checked)}
                        className="mt-0.5 accent-amber-600"
                      />
                      <span>Acepto la multa estimada para este pedido.</span>
                    </label>
                  </div>
                )}

                {/* Observaciones */}
                <label className={`block text-xs font-semibold uppercase tracking-wider ${muted}`}>
                  Nota para planta (opcional)
                  <textarea
                    rows={2} maxLength={1000}
                    value={formPedido.observaciones}
                    onChange={(e) => setFormPedido({ ...formPedido, observaciones: e.target.value })}
                    className={`mt-2 w-full rounded-xl border px-4 py-3 text-sm normal-case ${input}`}
                  />
                </label>

                <div className="flex gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setMostrarPedido(false)}
                    className={`flex-1 rounded-xl border px-4 py-3 text-sm font-semibold ${input}`}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={
                      enviandoPedido
                        || (esPedidoParaMañana && (
                          cargandoConfiguracionMultas
                          || Boolean(errorHorarioPedido)
                          || !horarioPedidosAbierto
                          || (Boolean(reglaHorarioPedido?.tardio) && !aceptaMultaPedido)
                        ))
                    }
                    className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-purple-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-purple-700 disabled:opacity-60"
                  >
                    {enviandoPedido
                      ? <Loader2 size={16} className="animate-spin" />
                      : <ShoppingCart size={16} />}
                    {esPedidoParaMañana
                      ? cargandoConfiguracionMultas
                        ? 'Verificando horario...'
                        : !horarioPedidosAbierto
                          ? 'Pedidos de mañana cerrados'
                          : reglaHorarioPedido?.tardio
                            ? aceptaMultaPedido ? 'Aceptar multa y enviar' : 'Acepta la multa para continuar'
                            : 'Enviar pedido'
                      : 'Enviar pedido'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ── Barra de búsqueda + acciones ── */}
        {vistaPanel === 'pedidos' && (
          <div className="mb-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="relative w-full sm:max-w-md sm:flex-1">
              <Search className={`absolute left-3.5 top-3.5 ${muted}`} size={18} />
              <input
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar por número o sucursal"
                className={`w-full pl-11 pr-4 py-3 border rounded-xl text-sm ${input}`}
              />
              <p className={`mt-1 text-[10px] ${muted}`}>Atajos: Ctrl+N nuevo pedido · Ctrl+F buscar · Esc cerrar</p>
              </div>
            {esDueño && !sinVinculo && (
              <button
                onClick={abrirNuevoPedido}
                disabled={
                  !sucursales.length
                }
                title={!sucursales.length ? 'No tienes sucursales asignadas.' : undefined}
                className="flex w-full sm:w-auto justify-center items-center gap-2 rounded-xl bg-purple-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-purple-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus size={17} /> Crear pedido
              </button>
            )}
          </div>

          {/* ── Filtros ── */}
          <div className="mt-3 grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap">
            <label className={`text-[11px] font-semibold uppercase tracking-wider ${muted}`}>
              Estado
              <select
                value={filtroEstado}
                onChange={(e) => setFiltroEstado(e.target.value)}
                className={`mt-1 block w-full sm:w-auto rounded-xl border px-3 py-2 text-xs font-semibold normal-case ${input}`}
              >
                <option value="TODOS">Todos</option>
                {Object.entries(ETIQUETA_ESTADO).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </label>
            <label className={`text-[11px] font-semibold uppercase tracking-wider ${muted}`}>
              Desde
              <input type="date" value={filtroDesde} onChange={(e) => setFiltroDesde(e.target.value)}
                className={`mt-1 block w-full sm:w-auto rounded-xl border px-3 py-2 text-xs normal-case ${input}`} />
            </label>
            <label className={`text-[11px] font-semibold uppercase tracking-wider ${muted}`}>
              Hasta
              <input type="date" value={filtroHasta} onChange={(e) => setFiltroHasta(e.target.value)}
                className={`mt-1 block w-full sm:w-auto rounded-xl border px-3 py-2 text-xs normal-case ${input}`} />
            </label>

            {sucursales.length > 1 && (
              <label className={`text-[11px] font-semibold uppercase tracking-wider ${muted}`}>
                Sucursal
                <select
                  value={filtroSucursal}
                  onChange={(e) => setFiltroSucursal(e.target.value)}
                  className={`mt-1 block w-full sm:w-auto rounded-xl border px-3 py-2 text-xs font-semibold normal-case ${input}`}
                >
                  <option value="TODAS">Todas</option>
                  {sucursales.map((s) => (
                    <option key={s.id} value={String(s.id)}>{s.nombre}</option>
                  ))}
                </select>
              </label>
            )}

            {/* Limpiar filtros */}
            {hayFiltros && (
              <button
                type="button"
                onClick={limpiarFiltros}
                className={`col-span-2 sm:col-span-1 flex items-center justify-center sm:justify-start gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition text-amber-500 border-amber-500/30 hover:bg-amber-500/10`}
                title="Limpiar todos los filtros"
              >
                <FilterX size={14} /> Limpiar filtros
              </button>
            )}

            {esDueño && !sinVinculo && (
              <button
                type="button"
                onClick={() => { setVerArchivadosPersonales((v) => !v); setExpandidoId(null); }}
                className={`col-span-2 sm:col-span-1 flex items-center justify-center sm:justify-start gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition ${input}`}
              >
                {verArchivadosPersonales ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                {verArchivadosPersonales ? 'Volver a mi bandeja' : (
                  <>Mi papelera{archivoPersonal.ids.size > 0 && (
                    <span className="ml-1 rounded-full bg-slate-500/20 px-1.5 py-0.5 text-[10px]">
                      {archivoPersonal.ids.size}
                    </span>
                  )}</>
                )}
              </button>
            )}

            {filtrados.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={exportarPedidos}
                  className={`col-span-2 sm:col-span-1 flex items-center justify-center sm:justify-start gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition ${input}`}
                  title="Exportar a Excel los pedidos visibles"
                >
                  <Download size={14} /> Exportar Excel
                </button>
                <button
                  type="button"
                  onClick={exportarPDF}
                  className={`col-span-2 sm:col-span-1 flex items-center justify-center sm:justify-start gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition ${input}`}
                  title="Exportar reporte a PDF"
                >
                  <FileText size={14} /> Exportar PDF
                </button>
              </>
            )}
          </div>
        </div>
        )}

        {/* ── Tabla ── */}
        {vistaPanel === 'pedidos' && (
          <div className={vistaCalendario ? 'grid items-start gap-4 xl:grid-cols-[280px_minmax(0,1fr)]' : ''}>
            {vistaCalendario && (
              <aside className={`rounded-2xl border p-3 ${card}`}>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <p className={`text-sm font-bold capitalize ${strong}`}>{calendarioMes.nombreMes}</p>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setMesCalendario((actual) => new Date(actual.getFullYear(), actual.getMonth() - 1, 1))}
                      className={`rounded-lg border p-1.5 transition ${input}`}
                      aria-label="Mes anterior"
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setMesCalendario((actual) => new Date(actual.getFullYear(), actual.getMonth() + 1, 1))}
                      className={`rounded-lg border p-1.5 transition ${input}`}
                      aria-label="Mes siguiente"
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá'].map((dia) => (
                    <span key={dia} className={`py-1 text-center text-[10px] font-bold uppercase ${muted}`}>{dia}</span>
                  ))}
                  {calendarioMes.dias.map((dia) => (
                    dia.vacio ? (
                      <span key={dia.fecha} className="h-9" />
                    ) : (
                      <button
                        key={dia.fecha}
                        type="button"
                        onClick={() => seleccionarFechaCalendario(dia.fecha)}
                        aria-label={`Ver ${dia.pedidos.length} pedidos del ${new Date(`${dia.fecha}T12:00:00`).toLocaleDateString('es-BO')}`}
                        aria-pressed={filtroDesde === dia.fecha && filtroHasta === dia.fecha}
                        className={`relative h-9 rounded-lg border text-xs font-semibold transition hover:border-amber-500 hover:bg-amber-500/10 ${
                          filtroDesde === dia.fecha && filtroHasta === dia.fecha
                            ? 'border-amber-500 bg-amber-500 text-white'
                            : dia.pedidos.length > 0
                              ? darkMode ? 'border-amber-500/30 bg-amber-950/20' : 'border-amber-200 bg-amber-50'
                              : darkMode ? 'border-slate-800' : 'border-gray-200'
                        }`}
                      >
                        {dia.dia}
                        {dia.pedidos.length > 0 && (
                          <span className={`absolute bottom-0 right-1 text-[8px] font-black ${
                            filtroDesde === dia.fecha && filtroHasta === dia.fecha ? 'text-white' : 'text-amber-500'
                          }`}>
                            {dia.pedidos.length}
                          </span>
                        )}
                      </button>
                    )
                  ))}
                </div>
                <p className={`mt-3 text-[11px] ${muted}`}>El número pequeño indica pedidos. Selecciona una fecha para verlos.</p>
              </aside>
            )}
            <section className="min-w-0">
              {filtroDesde && filtroDesde === filtroHasta && (
                <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 ${card}`}>
                  <p className={`text-sm font-semibold ${strong}`}>
                    Pedidos del {new Date(`${filtroDesde}T12:00:00`).toLocaleDateString('es-BO', {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}
                  </p>
                  <button
                    type="button"
                    onClick={limpiarFiltros}
                    className="text-xs font-bold text-amber-500 hover:underline"
                  >
                    Ver todos
                  </button>
                </div>
              )}
        {cargando ? (
          <div className="flex items-center justify-center gap-3 py-20">
            <Loader2 size={24} className="animate-spin text-amber-500" />
            <span className={muted}>Cargando...</span>
          </div>
        ) : filtrados.length === 0 ? (
          <div className={`${card} border rounded-2xl p-10 text-center`}>
            <MapPin size={40} className={`mx-auto mb-4 ${muted}`} />
            <p className={`font-bold mb-2 ${strong}`}>Sin pedidos para mostrar</p>
            <p className={`text-sm ${muted}`}>
              {hayFiltros
                ? 'No hay resultados con esos filtros.'
                : verArchivadosPersonales
                  ? 'Tu papelera personal está vacía.'
                  : 'Todavía no hay pedidos en tus sucursales.'}
            </p>
            {hayFiltros && (
              <button onClick={limpiarFiltros} className="mt-4 text-xs font-bold text-amber-500 underline">
                Limpiar filtros
              </button>
            )}
          </div>
        ) : (
          <>
          <div className="space-y-3 xl:hidden">
            {filtrados.map(renderPedidoMovil)}
          </div>
          <div className={`hidden xl:block ${card} border rounded-2xl overflow-x-auto`}>
            <table className="w-full table-fixed min-w-[1120px] text-sm">
              <thead className={tableHead}>
                <tr>
                  {[
                    { col: 'id', label: '#', align: 'left', width: 'w-[10%]' },
                    { col: null, label: 'Sucursal', align: 'left', width: 'w-[12%]' },
                    { col: 'fecha', label: 'Fecha requerida', align: 'left', width: 'w-[16%]' },
                    { col: 'unidades', label: 'Unidades', align: 'right', width: 'w-[8%]' },
                    { col: 'kilos', label: 'Kilos', align: 'right', width: 'w-[7%]' },
                    { col: 'estado', label: 'Estado', align: 'left', width: 'w-[18%]' },
                    { col: null, label: 'Reporte de entrega', align: 'left', width: 'w-[14%]' },
                    { col: null, label: 'Acciones', align: 'left', width: 'w-[15%]' },
                  ].map(({ col, label, align, width }) => (
                    <th
                      key={label}
                      onClick={col ? () => toggleOrden(col) : undefined}
                      className={`${width} whitespace-nowrap px-3 py-3 font-black text-xs uppercase tracking-wider ${muted} text-${align} ${col ? 'cursor-pointer select-none hover:text-amber-500' : ''}`}
                    >
                      <span className="inline-flex items-center gap-1">
                        {label}
                        {col && <IconoOrden col={col} orden={orden} />}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtrados.map((p) => {
                  const atrasado = p.fecha && p.fecha < hoy && !ESTADOS_FINALES.includes(p.estado);
                  return (
                    <Fragment key={p.id}>
                      <tr id={`pedido-${p.id}`} className={`border-t border-inherit ${rowHover} ${atrasado ? (darkMode ? 'bg-red-950/10' : 'bg-red-50/50') : ''}`}>
                        <td className={`whitespace-nowrap px-3 py-3 font-bold ${normal}`}>
                          <div>{p.id}</div>
                          {p.emergencia && (
                            <span className="mt-1 inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-bold text-red-500">
                              <AlertTriangle size={11} /> Emergencia
                            </span>
                          )}
                        </td>
                        <td className={`px-3 py-3 break-words ${normal}`}>{p.sucursales?.nombre || '—'}</td>
                        <td className={`px-3 py-3 ${atrasado ? 'text-red-500 font-semibold' : muted}`}>
                          <div>
                            <span className="inline-flex whitespace-nowrap items-center gap-1">
                              {p.fecha ? new Date(`${p.fecha}T12:00:00`).toLocaleDateString('es-BO') : '—'}
                              {atrasado && <Clock size={12} title="Fecha requerida vencida" />}
                            </span>
                            {p.creado_en && (
                              <span className={`mt-1 block text-[10px] font-normal ${muted}`}>
                                Creado: {new Date(p.creado_en).toLocaleString('es-BO', { dateStyle: 'short', timeStyle: 'short' })}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className={`px-3 py-3 text-right font-semibold ${normal}`}>{p.unidades}</td>
                        <td className={`px-3 py-3 text-right font-semibold ${normal}`}>
                          {p.kilos_despachados ? parseFloat(p.kilos_despachados).toFixed(1) : '—'}
                        </td>
                        <td className="px-3 py-3">
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                                p.estado === 'ENTREGADO' ? 'bg-emerald-500/10 text-emerald-500'
                                : p.estado === 'CANCELADO' ? 'bg-red-500/10 text-red-500'
                                : p.estado === 'RECHAZADO' ? 'bg-rose-500/10 text-rose-500'
                                : 'bg-amber-500/10 text-amber-500'
                              }`}>
                                {ETIQUETA_ESTADO[p.estado] || p.estado}
                              </span>
                              {atrasado && (
                                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-red-500/15 text-red-500 flex items-center gap-0.5">
                                  <Clock size={10} /> Atrasado
                                </span>
                              )}
                            </div>
                            {p.estado !== 'CANCELADO' && p.estado !== 'RECHAZADO' && (
                              <div className="flex max-w-32 gap-1" aria-label={`Avance: ${p.estado}`}>
                                {ESTADOS_PROGRESO.map((estado, i) => (
                                  <span key={estado} className={`h-1.5 flex-1 rounded-full ${
                                    i <= ESTADOS_PROGRESO.indexOf(p.estado) ? 'bg-emerald-500'
                                    : darkMode ? 'bg-slate-700' : 'bg-gray-200'
                                  }`} />
                                ))}
                              </div>
                            )}
                            {tieneMultaPedidoPendiente(p) && (
                              <span className="inline-flex max-w-full rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-amber-600 dark:text-amber-300">
                                Multa pendiente · Bs. {Number(p.monto_multa).toFixed(2)}
                              </span>
                            )}
                            {['EN_PREPARACION', 'RECOGIDO'].includes(p.estado) && (() => {
                              const estimacion = obtenerEstimacionPedido(p, ahoraEstimacion);
                              const enPreparacion = p.estado === 'EN_PREPARACION';
                              return (
                                <div className={`w-full max-w-[220px] rounded-lg border px-2.5 py-2 text-[11px] ${
                                  enPreparacion
                                    ? `border-blue-500/25 bg-blue-500/10 ${darkMode ? 'text-blue-300' : 'text-blue-800'}`
                                    : `border-cyan-500/25 bg-cyan-500/10 ${darkMode ? 'text-cyan-300' : 'text-cyan-800'}`
                                }`}>
                                  <p className="flex items-start gap-1.5 font-bold break-normal">
                                    {enPreparacion
                                      ? <PackageCheck size={14} className="mt-0.5 shrink-0" />
                                      : <Truck size={14} className="mt-0.5 shrink-0" />}
                                    <span className="min-w-0">
                                      {estimacion
                                        ? estimacion.vencida
                                          ? `Se cumplió la hora estimada (${estimacion.hora})`
                                          : `${enPreparacion ? 'Planta estima que estará listo' : 'Llega aproximadamente'} en ${estimacion.minutosRestantes} min · ${estimacion.hora}`
                                        : enPreparacion
                                          ? 'Planta aún no informó el tiempo estimado.'
                                          : 'Aún no se registró la hora estimada de llegada.'}
                                    </span>
                                  </p>
                                  {estimacion?.vencida && (
                                    <p className="mt-1 pl-5 text-[10px]">
                                      {enPreparacion ? 'Planta puede actualizar la estimación o marcar el pedido listo.' : 'Puede haber demora.'}
                                    </p>
                                  )}
                                </div>
                              );
                            })()}
                            {(p.estado === 'RECHAZADO' || p.estado === 'CANCELADO') && p.motivo_rechazo && (
                              <p className="text-[11px] text-rose-400 max-w-[160px] leading-tight">
                                {p.motivo_rechazo}
                              </p>
                            )}
                          </div>
                        </td>
                        <td className={`px-3 py-3 text-xs ${muted}`}>
                          <div className="space-y-1">
                            {p.reporte_entrega?.estado_producto && (
                              <span className="block font-bold text-emerald-500">
                                {ETIQUETA_ESTADO_PRODUCTO[p.reporte_entrega.estado_producto] || p.reporte_entrega.estado_producto}
                              </span>
                            )}
                            <span className="block max-w-56">{p.reporte_entrega?.observaciones_entrega || '—'}</span>
                            {p.reporte_entrega && (
                              <p className={`text-[10px] ${p.reporte_entrega.enviado_admin_en ? 'text-emerald-500' : 'text-rose-500'}`}>
                                {p.reporte_entrega.enviado_admin_en ? 'Enviado al administrador' : 'Pendiente de enviar al administrador'}
                              </p>
                            )}
                            {esDueño && !sinVinculo && p.reporte_entrega && !p.reporte_entrega.enviado_admin_en && (
                              <button
                                type="button"
                                onClick={() => enviarReporteEntregaAlAdministrador(p.id)}
                                disabled={enviandoReporteAdminId === p.id}
                                className="flex items-center gap-1 rounded-lg bg-rose-600 px-2 py-1 text-[11px] font-bold text-white transition hover:bg-rose-700 disabled:opacity-50"
                              >
                                {enviandoReporteAdminId === p.id
                                  ? <Loader2 size={12} className="animate-spin" />
                                  : <Send size={12} />}
                                Enviar al administrador
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setExpandidoId(expandidoId === p.id ? null : p.id)}
                              className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition ${input}`}
                            >
                              {expandidoId === p.id ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                              {expandidoId === p.id ? 'Ocultar' : 'Ver detalle'}
                            </button>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          {esDueño && !sinVinculo && (
                            <div className="flex flex-wrap gap-1.5">
                              {!verArchivadosPersonales && p.estado === 'PENDIENTE' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPedidoCancelacion(p);
                                    setMotivoCancelacion('');
                                  }}
                                  disabled={procesandoId === p.id || enviandoCancelacion}
                                  title="Cancelar pedido pendiente"
                                  className="flex items-center gap-1 rounded-lg border border-red-500/30 px-2 py-1 text-[11px] font-bold text-red-400 transition hover:bg-red-500/10 disabled:opacity-50"
                                >
                                  <Ban size={12} /> Cancelar
                                </button>
                              )}
                              {/* Repetir pedido */}
                              {!verArchivadosPersonales && (
                                <button
                                  type="button"
                                  onClick={() => repetirPedido(p)}
                                  title="Repetir este pedido para una fecha futura"
                                  className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition ${input}`}
                                >
                                  <Copy size={12} /> Repetir
                                </button>
                              )}
                              {/* El archivado personal solo aplica a estados finales */}
                              {ESTADOS_FINALES.includes(p.estado) && (
                                <button
                                  type="button"
                                  onClick={() => archivarPedido(p)}
                                  disabled={procesandoId === p.id}
                                  className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition disabled:opacity-50 ${input}`}
                                >
                                  {procesandoId === p.id
                                    ? <Loader2 size={12} className="animate-spin" />
                                    : verArchivadosPersonales ? <ArchiveRestore size={12} /> : <Archive size={12} />}
                                  {verArchivadosPersonales ? 'Restaurar para mí' : 'Mover a mi papelera'}
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>

                      {/* ── Fila expandida: historial + reporte ── */}
                      {expandidoId === p.id && (
                        <tr>
                          <td colSpan={8} className={`px-4 pb-4 pt-1 ${darkMode ? 'bg-slate-950/40' : 'bg-gray-50/60'}`}>
                            <div className="grid gap-4 md:grid-cols-2">
                              <div>
                                <p className={`mb-2 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider ${muted}`}>
                                  <History size={12} /> Historial de estados
                                </p>
                                {p.historial_estado?.length ? (
                                  <ol className="space-y-1.5">
                                    {p.historial_estado.map((ev) => (
                                      <li key={ev.id} className="flex flex-wrap items-center gap-2 text-xs">
                                        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                                        <span className={`font-semibold ${strong}`}>{ETIQUETA_ESTADO[ev.estado] || ev.estado}</span>
                                        <span className={muted}>
                                          {ev.cambiado_en
                                            ? new Date(ev.cambiado_en).toLocaleString('es-BO', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
                                            : ''}
                                        </span>
                                        {ev.cambiado_por_nombre && <span className={muted}>· {ev.cambiado_por_nombre}</span>}
                                      </li>
                                    ))}
                                  </ol>
                                ) : (
                                  <p className={`text-xs ${muted}`}>Sin historial registrado.</p>
                                )}
                              </div>
                              <div>
                                <p className={`mb-2 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider ${muted}`}>
                                  <Camera size={12} /> Reporte de entrega
                                </p>
                                {p.reporte_entrega ? (
                                  <div className={`space-y-1.5 text-xs ${normal}`}>
                                    {p.reporte_entrega.estado_producto && (
                                      <p>Estado del pollo: <span className={`font-bold ${strong}`}>
                                        {ETIQUETA_ESTADO_PRODUCTO[p.reporte_entrega.estado_producto] || p.reporte_entrega.estado_producto}
                                      </span></p>
                                    )}
                                    {p.reporte_entrega.observaciones_entrega && (
                                      <p className="whitespace-pre-wrap">"{p.reporte_entrega.observaciones_entrega}"</p>
                                    )}
                                    {p.reporte_entrega.fotos_observaciones?.length > 0 && (
                                      <div className="flex flex-wrap gap-1.5 pt-1">
                                        {p.reporte_entrega.fotos_observaciones.map((ruta) => (
                                          <button
                                            key={ruta}
                                            type="button"
                                            onClick={() => verFoto(ruta)}
                                            className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition ${input}`}
                                          >
                                            <Camera size={12} /> Ver foto
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                    {p.reporte_entrega.observaciones_entrega_en && (
                                      <p className={`text-[10px] ${muted}`}>
                                        Enviado el{' '}
                                        {new Date(p.reporte_entrega.observaciones_entrega_en).toLocaleString('es-BO', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                      </p>
                                    )}
                                  </div>
                                ) : (
                                  <p className={`text-xs ${muted}`}>La sucursal todavía no envió un reporte.</p>
                                )}
                                {p.motivo_rechazo && (
                                  <p className="mt-2 text-xs font-semibold text-rose-400">
                                    Motivo del rechazo: {p.motivo_rechazo}
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}

                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
            </section>
          </div>
        )}
      </div>

      {/* ── Lightbox foto ── */}
      {fotoUrl && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setFotoUrl(null)}
          role="presentation"
        >
          <img src={fotoUrl} alt="Evidencia del reporte de entrega" className="max-h-[85vh] max-w-full rounded-xl shadow-2xl" />
        </div>
      )}
      {cargandoFoto && (
        <div className="fixed bottom-5 right-5 z-[70] flex items-center gap-2 rounded-xl border border-amber-500/40 bg-slate-900/90 px-3 py-2 text-xs font-bold text-amber-300">
          <Loader2 size={14} className="animate-spin" /> Abriendo foto...
        </div>
      )}
      <ModalConfirmar
        config={pedidoCancelacion ? {
          titulo: `Cancelar pedido #${pedidoCancelacion.id}`,
          mensaje: 'Solo el dueño puede cancelar un pedido pendiente. La acción no se puede deshacer. Escribe el motivo:',
          labelConfirmar: 'Cancelar pedido',
          variante: 'danger',
          onConfirmar: () => cancelarPedido(pedidoCancelacion, motivoCancelacion),
          inputMotivo: {
            value: motivoCancelacion,
            onChange: (event) => setMotivoCancelacion(event.target.value),
            placeholder: 'Motivo de la cancelación...',
            minLength: 5,
            maxLength: 500,
          },
        } : null}
        onCerrar={() => {
          if (!enviandoCancelacion) setPedidoCancelacion(null);
        }}
        cargando={enviandoCancelacion}
      />
      <ModalConfirmar
        config={confirmar}
        onCerrar={() => { if (!procesandoConfirm) setConfirmar(null); }}
        cargando={procesandoConfirm}
      />
    </div>
  );
}
