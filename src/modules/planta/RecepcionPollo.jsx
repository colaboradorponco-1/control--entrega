import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { recepcionRepository } from '../../repositories/recepcionRepository';
import { evidenciasRepository } from '../../repositories/evidenciasRepository';
import { authRepository } from '../../repositories/AuthRepository';
import { TIPOS_ARCHIVO_PERSONAL } from '../../repositories/archivoPersonalRepository';
import { useArchivoPersonal } from '../../hooks/useArchivoPersonal';
import { useAutoDismiss } from '../../hooks/useAutoDismiss';
import FirmaCanvas from '../../components/FirmaCanvas';
import FotosObservaciones from '../../components/FotosObservaciones';
import { exportarAExcel, exportarAPDF } from '../../utils/exportUtils';
import {
  Archive, ArchiveRestore, ArrowLeft, CalendarDays, CheckCircle, ChevronLeft, ChevronRight, Download,
  AlertCircle, DollarSign, FileText, LogOut, Moon, PackagePlus,
  FolderOpen, Pencil, Printer, RotateCcw, Search, ShoppingCart, Sun, User, X,
} from 'lucide-react';

const fechaLocal = () => {
  const fecha = new Date();
  return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`;
};

// Fecha de hace N dias, en formato YYYY-MM-DD. Se usa para abrir un
// rango amplio cuando el admin llega desde un aviso (el ingreso puede
// ser de un dia anterior).
const fechaLocalHaceDias = (dias) => {
  const fecha = new Date();
  fecha.setDate(fecha.getDate() - dias);
  return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`;
};

const escaparHtml = (valor) => String(valor ?? '—').replace(/[&<>"']/g, (caracter) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
})[caracter]);

const fechaBonita = (valor) => (
  valor ? new Date(`${valor}T12:00:00`).toLocaleDateString('es-BO') : '—'
);

const textoDetalleLotes = (detalleLotes, separador = '\n') => (
  Array.isArray(detalleLotes) && detalleLotes.length
    ? detalleLotes.map((lote, indice) => (
      `Lote ${indice + 1}: ${lote?.cajas == null ? '' : `${Number(lote.cajas) || 0} cajas · `}${Number(lote?.unidades) || 0} u · ${(Number(lote?.kilos) || 0).toFixed(2)} kg`
    )).join(separador)
    : 'Sin desglose disponible'
);

const obtenerDevolucion = (row) => (
  Array.isArray(row?.devolucion) ? row.devolucion[0] || null : row?.devolucion || null
);

const obtenerPesoNeto2 = (devolucion) => Number(
  devolucion?.peso_neto_2 ?? devolucion?.peso_neto_devolucion ?? 0
);

const obtenerMontoFinal = (row, devolucion) => (
  devolucion?.monto_final == null && devolucion?.peso_neto_final != null
    ? Number((Number(devolucion.peso_neto_final) * Number(row.precio_por_kilo)).toFixed(2))
    : devolucion?.monto_final
);

const textoFormulaPesoNeto = (row, devolucion) => {
  if (!devolucion) return 'Pendiente';
  const pesoNeto1 = Number(devolucion.peso_neto_1 ?? row.peso_neto_1);
  const pesoNeto2 = obtenerPesoNeto2(devolucion);
  const pesoNetoFinal = Number(devolucion.peso_neto_final);
  return `${pesoNeto1.toFixed(2)} - ${pesoNeto2.toFixed(2)} = ${pesoNetoFinal.toFixed(2)} kg`;
};

export default function RecepcionPollo() {
  const navigate = useNavigate();
  const [parametrosUrl] = useSearchParams();
  const { perfil } = useAuth();
  const { darkMode, toggleTheme } = useTheme();
  const rol = perfil?.roles?.nombre;
  const puedeRegistrar = rol === 'operador_planta';
  const puedeEditarRecepciones = [
    'operador_planta', 'administrador', 'superadministrador', 'superadmin',
  ].includes(rol);
  const puedeGestionarDevoluciones = [
    'operador_planta', 'administrador', 'superadministrador', 'superadmin',
  ].includes(rol);
  const [proveedores, setProveedores] = useState([]);
  const [historial, setHistorial] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [cargandoHistorial, setCargandoHistorial] = useState(true);
  const [procesandoArchivoId, setProcesandoArchivoId] = useState(null);
  const [mensaje, setMensaje] = useState(null);
  useAutoDismiss(mensaje, setMensaje);
  const [ingresoEnEdicion, setIngresoEnEdicion] = useState(null);
  const [formEdicionIngreso, setFormEdicionIngreso] = useState(null);
  const [guardandoEdicionId, setGuardandoEdicionId] = useState(null);
  const [errorEdicion, setErrorEdicion] = useState('');
  useAutoDismiss(errorEdicion, setErrorEdicion, '');
  const [fechaDesde, setFechaDesde] = useState(fechaLocal);
  const [fechaHasta, setFechaHasta] = useState(fechaLocal);
  const [busqueda, setBusqueda] = useState('');
  const [verArchivadasPersonales, setVerArchivadasPersonales] = useState(false);
  const archivoPersonal = useArchivoPersonal(TIPOS_ARCHIVO_PERSONAL.RECEPCIONES_PLANTA);

  const [proveedorId, setProveedorId] = useState('');
  const [numeroRecibo, setNumeroRecibo] = useState('');
  const [precioPorKilo, setPrecioPorKilo] = useState('');
  const [entregadoPor, setEntregadoPor] = useState('');
  const [recibidoPor, setRecibidoPor] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [cantidadLotes, setCantidadLotes] = useState('');
  const [detalleLotes, setDetalleLotes] = useState([]);

  // Evidencia del lote y las firmas de entrega y recepción.
  const [fotosLote, setFotosLote] = useState([]);
  const [firmaEntrega, setFirmaEntrega] = useState(null);
  const [firmaRecepcion, setFirmaRecepcion] = useState(null);
  const [formularioReset, setFormularioReset] = useState(0);
  const [fotosExtra, setFotosExtra] = useState([]);
  const [viendo, setViendo] = useState(null);
  const [devolucionSeleccionada, setDevolucionSeleccionada] = useState(null);
  const [formDevolucion, setFormDevolucion] = useState({
    unidades: '',
    kilos: '',
    cajas: '',
  });
  const [fotosDevolucion, setFotosDevolucion] = useState([]);
  const [procesandoDevolucionId, setProcesandoDevolucionId] = useState(null);
  const galeriaAbierta = Boolean(viendo);
  const solicitudGaleriaRef = useRef(0);
  const deslizamientoGaleriaRef = useRef(null);

  const calculoDevolucion = useMemo(() => {
    if (
      !devolucionSeleccionada
      || formDevolucion.unidades === ''
      || formDevolucion.kilos === ''
      || formDevolucion.cajas === ''
    ) return null;

    const unidadesDevueltas = Number(formDevolucion.unidades);
    const kilosDevueltos = Number(formDevolucion.kilos);
    const cajasDevueltas = Number(formDevolucion.cajas);
    const netoDevolucion = Number((kilosDevueltos - (cajasDevueltas * 2)).toFixed(2));
    const netoOriginal = Number(devolucionSeleccionada.peso_neto_1 || 0);
    const netoFinal = Number((netoOriginal - netoDevolucion).toFixed(2));

    return {
      pesoNeto1: netoOriginal,
      pesoNeto2: netoDevolucion,
      pesoNetoFinal: netoFinal,
      montoFinal: Number((netoFinal * Number(devolucionSeleccionada.precio_por_kilo || 0)).toFixed(2)),
      unidadesFinales: Number(devolucionSeleccionada.unidades) - unidadesDevueltas,
    };
  }, [devolucionSeleccionada, formDevolucion]);
  const devolucionFormValido = Boolean(
    devolucionSeleccionada
    && calculoDevolucion
    && Number.isInteger(Number(formDevolucion.unidades))
    && Number(formDevolucion.unidades) > 0
    && Number(formDevolucion.unidades) <= Number(devolucionSeleccionada.unidades)
    && Number.isFinite(Number(formDevolucion.kilos))
    && Number(formDevolucion.kilos) > 0
    && Number(formDevolucion.kilos) <= Number(devolucionSeleccionada.kilos)
    && Number.isInteger(Number(formDevolucion.cajas))
    && Number(formDevolucion.cajas) >= 0
    && Number(formDevolucion.cajas) <= Number(devolucionSeleccionada.total_cajas)
    && calculoDevolucion.pesoNeto2 > 0
    && calculoDevolucion.pesoNeto2 <= Number(devolucionSeleccionada.peso_neto_1)
    && calculoDevolucion.pesoNetoFinal >= 0
    && calculoDevolucion.unidadesFinales >= 0
  );

  const cajas = useMemo(
    () => detalleLotes.reduce((total, lote) => total + (Number(lote.cajas) || 0), 0),
    [detalleLotes]
  );
  const unidades = useMemo(
    () => detalleLotes.reduce((total, lote) => total + (Number(lote.unidades) || 0), 0),
    [detalleLotes]
  );
  const kilos = useMemo(
    () => Number(detalleLotes.reduce((total, lote) => total + (Number(lote.kilos) || 0), 0).toFixed(2)),
    [detalleLotes]
  );
  const pesoNeto1 = useMemo(
    () => Number((kilos - (cajas * 2)).toFixed(2)),
    [cajas, kilos]
  );

  const cargarDatos = useCallback(async () => {
    if (fechaDesde && fechaHasta && fechaDesde > fechaHasta) {
      setHistorial([]);
      setCargandoHistorial(false);
      setMensaje({ tipo: 'error', texto: 'La fecha inicial no puede ser posterior a la fecha final.' });
      return;
    }

    try {
      setCargandoHistorial(true);
      const [listProveedores, resultadoHistorial] = await Promise.all([
        puedeEditarRecepciones
          ? recepcionRepository.obtenerProveedores({ soloActivos: false })
          : Promise.resolve([]),
        recepcionRepository.obtenerHistorialRecepciones({
          desde: fechaDesde,
          hasta: fechaHasta,
        }),
      ]);
      setProveedores(listProveedores);
      setHistorial(resultadoHistorial.recepciones.filter((registro) => (
        archivoPersonal.ids.has(String(registro.id)) === verArchivadasPersonales
      )));
    } catch (err) {
      console.error('Error al cargar datos:', err);
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudieron cargar proveedores y recepciones.' });
    } finally {
      setCargandoHistorial(false);
    }
  }, [archivoPersonal.ids, fechaDesde, fechaHasta, verArchivadasPersonales, puedeEditarRecepciones]);

  useEffect(() => {
    cargarDatos();
  }, [cargarDatos]);

  // Cuando el admin llega desde un aviso ("Nuevo ingreso de planta"),
  // la URL trae ?buscar=<numero de recibo>. Se busca ese recibo y se
  // abre un rango de fechas amplio (el ingreso puede ser de un dia
  // anterior, y la pantalla arranca filtrando solo por hoy).
  const buscarDesdeAviso = parametrosUrl.get('buscar');
  useEffect(() => {
    if (!buscarDesdeAviso) return;
    setBusqueda(buscarDesdeAviso);
    setFechaDesde(fechaLocalHaceDias(90));
    setFechaHasta(fechaLocal());
  }, [buscarDesdeAviso]);

  useEffect(() => {
    if (!galeriaAbierta) return undefined;
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflowAnterior;
    };
  }, [galeriaAbierta]);

  const total = useMemo(() => {
    const p = Number(precioPorKilo);
    if (!Number.isFinite(pesoNeto1) || pesoNeto1 <= 0 || !Number.isFinite(p) || p <= 0) return null;
    return (pesoNeto1 * p).toFixed(2);
  }, [pesoNeto1, precioPorKilo]);

  const historialFiltrado = useMemo(() => {
    const termino = busqueda.trim().toLocaleLowerCase('es-BO');
    if (!termino) return historial;
    return historial.filter((row) => [
      row.numero_recibo,
      row.proveedores?.nombre,
      row.entregado_por_nombre,
      row.recibido_por_nombre,
      row.observaciones,
    ].some((valor) => String(valor || '').toLocaleLowerCase('es-BO').includes(termino)));
  }, [busqueda, historial]);

  const limpiarFormulario = () => {
    setProveedorId('');
    setNumeroRecibo('');
    setPrecioPorKilo('');
    setEntregadoPor('');
    setRecibidoPor(perfil?.nombre_completo || '');
    setObservaciones('');
    setCantidadLotes('');
    setDetalleLotes([]);
    setFotosLote([]);
    setFirmaEntrega(null);
    setFirmaRecepcion(null);
    setFotosExtra([]);
    setFormularioReset((version) => version + 1);
  };

  const cambiarCantidadLotes = (valor) => {
    setCantidadLotes(valor);
    const cantidad = Number(valor);
    if (!Number.isInteger(cantidad) || cantidad < 1) {
      setDetalleLotes([]);
      return;
    }

    setDetalleLotes((actuales) => Array.from(
      { length: cantidad },
      (_, indice) => actuales[indice] || {
        id: crypto.randomUUID(),
        cajas: '',
        unidades: '',
        kilos: '',
      }
    ));
  };

  const cambiarDetalleLote = (indice, campo, valor) => {
    setDetalleLotes((actuales) => actuales.map((lote, actual) => (
      actual === indice ? { ...lote, [campo]: valor } : lote
    )));
  };

  const abrirEdicionIngreso = (row) => {
    if (!puedeEditarRecepciones || verArchivadasPersonales) return;
    if (obtenerDevolucion(row)) {
      setMensaje({ tipo: 'error', texto: 'No se puede editar un ingreso con devolución confirmada.' });
      return;
    }
    if (!Array.isArray(row.detalle_lotes) || row.detalle_lotes.length === 0) {
      setMensaje({ tipo: 'error', texto: 'Este ingreso no tiene el desglose por lote necesario para editarlo.' });
      return;
    }

    setErrorEdicion('');
    setIngresoEnEdicion(row);
    setFormEdicionIngreso({
      proveedor_id: row.proveedor_id == null ? '' : String(row.proveedor_id),
      numero_recibo: row.numero_recibo || '',
      precio_por_kilo: String(row.precio_por_kilo ?? ''),
      observaciones: row.observaciones || '',
      detalle_lotes: row.detalle_lotes.map((lote, indice) => ({
        id: `${row.id}-${indice}`,
        cajas: String(lote.cajas ?? ''),
        unidades: String(lote.unidades ?? ''),
        kilos: String(lote.kilos ?? ''),
      })),
    });
  };

  const cerrarEdicionIngreso = () => {
    if (guardandoEdicionId != null) return;
    setIngresoEnEdicion(null);
    setFormEdicionIngreso(null);
    setErrorEdicion('');
  };

  const cambiarLoteEdicion = (indice, campo, valor) => {
    setFormEdicionIngreso((actual) => ({
      ...actual,
      detalle_lotes: actual.detalle_lotes.map((lote, actualIndice) => (
        actualIndice === indice ? { ...lote, [campo]: valor } : lote
      )),
    }));
  };

  const guardarEdicionIngreso = async (evento) => {
    evento.preventDefault();
    if (!ingresoEnEdicion || !formEdicionIngreso) return;
    if (obtenerDevolucion(ingresoEnEdicion)) {
      setErrorEdicion('No se puede editar un ingreso con devolución confirmada.');
      return;
    }
    if (!formEdicionIngreso.numero_recibo.trim()) {
      setErrorEdicion('Escribe el número de recibo.');
      return;
    }
    if (!formEdicionIngreso.proveedor_id) {
      setErrorEdicion('Selecciona un proveedor.');
      return;
    }
    const proveedor = proveedores.find(
      (item) => String(item.id) === formEdicionIngreso.proveedor_id
    );
    if (!proveedor) {
      setErrorEdicion('El proveedor seleccionado ya no existe.');
      return;
    }
    if (!Number.isFinite(Number(formEdicionIngreso.precio_por_kilo))
      || Number(formEdicionIngreso.precio_por_kilo) <= 0) {
      setErrorEdicion('El precio por kilo debe ser mayor a cero.');
      return;
    }
    const loteInvalido = formEdicionIngreso.detalle_lotes.findIndex((lote) => (
      !Number.isInteger(Number(lote.cajas))
      || Number(lote.cajas) < 1
      || !Number.isInteger(Number(lote.unidades))
      || Number(lote.unidades) < 1
      || !Number.isFinite(Number(lote.kilos))
      || Number(lote.kilos) <= 0
    ));
    if (loteInvalido !== -1) {
      setErrorEdicion(`Completa cajas, unidades y kilos válidos para el lote ${loteInvalido + 1}.`);
      return;
    }
    const kilosEdicion = Number(formEdicionIngreso.detalle_lotes
      .reduce((acumulado, lote) => acumulado + Number(lote.kilos), 0).toFixed(2));
    const cajasEdicion = formEdicionIngreso.detalle_lotes
      .reduce((acumulado, lote) => acumulado + Number(lote.cajas), 0);
    if (Number((kilosEdicion - (cajasEdicion * 2)).toFixed(2)) <= 0) {
      setErrorEdicion('El Peso Neto 1 debe ser mayor a cero después de descontar la tara de las cajas.');
      return;
    }

    try {
      setGuardandoEdicionId(ingresoEnEdicion.id);
      setErrorEdicion('');
      await recepcionRepository.actualizarLote(ingresoEnEdicion.id, {
        ...formEdicionIngreso,
        cantidad_lotes: formEdicionIngreso.detalle_lotes.length,
      });
      const recibo = formEdicionIngreso.numero_recibo.trim();
      setIngresoEnEdicion(null);
      setFormEdicionIngreso(null);
      setMensaje({
        tipo: 'exito',
        texto: `Ingreso ${recibo} actualizado. Se recalcularon el inventario y el monto.`,
      });
      await cargarDatos();
    } catch (error) {
      setErrorEdicion(error.message || 'No se pudo actualizar el ingreso.');
    } finally {
      setGuardandoEdicionId(null);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMensaje(null);

    if (!proveedorId) {
      setMensaje({ tipo: 'error', texto: 'Selecciona el proveedor del lote' });
      return;
    }
    if (!numeroRecibo.trim()) {
      setMensaje({ tipo: 'error', texto: 'Escribe el número de recibo o nota' });
      return;
    }

    const precioNumero = Number(precioPorKilo);
    const cantidadLotesNumero = Number(cantidadLotes);

    if (!Number.isInteger(cantidadLotesNumero) || cantidadLotesNumero < 1) {
      setMensaje({ tipo: 'error', texto: 'Escribe cuántos lotes llegan' });
      return;
    }
    if (detalleLotes.length !== cantidadLotesNumero) {
      setMensaje({ tipo: 'error', texto: 'Genera el detalle de todos los lotes antes de guardar' });
      return;
    }
    const loteInvalido = detalleLotes.findIndex((lote) => (
      !Number.isInteger(Number(lote.cajas))
      || Number(lote.cajas) < 1
      || !Number.isInteger(Number(lote.unidades))
      || Number(lote.unidades) < 1
      || !Number.isFinite(Number(lote.kilos))
      || Number(lote.kilos) <= 0
    ));
    if (loteInvalido !== -1) {
      setMensaje({
        tipo: 'error',
        texto: `Completa cajas, unidades y kilos válidos para el lote ${loteInvalido + 1}`,
      });
      return;
    }
    if (!Number.isFinite(precioNumero) || precioNumero <= 0) {
      setMensaje({ tipo: 'error', texto: 'El precio por kilo debe ser mayor a cero' });
      return;
    }

    const unidadesNumero = detalleLotes.reduce((suma, lote) => suma + Number(lote.unidades), 0);
    const kilosNumero = Number(detalleLotes.reduce((suma, lote) => suma + Number(lote.kilos), 0).toFixed(2));
    const cajasNumero = detalleLotes.reduce((suma, lote) => suma + Number(lote.cajas), 0);
    if (Number((kilosNumero - (cajasNumero * 2)).toFixed(2)) <= 0) {
      setMensaje({ tipo: 'error', texto: 'El Peso Neto 1 debe ser mayor a cero después de descontar la tara de las cajas' });
      return;
    }

    // Aviso antes de subir nada: si falta la firma, no tiene
    // sentido gastar datos moviendo archivos al servidor.
    if (!entregadoPor.trim()) {
      setMensaje({ tipo: 'error', texto: 'Escribe quién trae el pollo' });
      return;
    }
    if (!fotosLote.length) {
      setMensaje({ tipo: 'error', texto: 'Adjunta al menos una foto del lote que está llegando' });
      return;
    }
    if (fotosLote.length > 24 || fotosExtra.length > 8) {
      setMensaje({ tipo: 'error', texto: 'El máximo es 24 fotos del lote y 8 fotos de observación' });
      return;
    }
    if (!firmaEntrega) {
      setMensaje({ tipo: 'error', texto: 'Falta la firma de quien trae el pollo' });
      return;
    }
    if (!firmaRecepcion) {
      setMensaje({ tipo: 'error', texto: 'Falta la firma del encargado que recibe' });
      return;
    }
    if (!recibidoPor.trim()) {
      setMensaje({ tipo: 'error', texto: 'Escribe el nombre de quien recibe en planta' });
      return;
    }

    setCargando(true);

    try {
      await recepcionRepository.registrarLote({
        proveedor_id: proveedorId,
        numero_recibo: numeroRecibo.trim(),
        kilos: kilosNumero,
        unidades: unidadesNumero,
        precio_por_kilo: precioNumero,
        cantidadLotes: cantidadLotesNumero,
        detalleLotes: detalleLotes.map((lote) => ({
          cajas: Number(lote.cajas),
          unidades: Number(lote.unidades),
          kilos: Number(Number(lote.kilos).toFixed(2)),
        })),
        observaciones: observaciones.trim(),
        entregado_por: entregadoPor.trim(),
        recibido_por: recibidoPor.trim(),
        fotosExtra,
        fotosLote,
        firmaEntrega: evidenciasRepository.dataUrlABlob(firmaEntrega),
        firmaRecepcion: evidenciasRepository.dataUrlABlob(firmaRecepcion),
      });

      setMensaje({ tipo: 'exito', texto: 'Lote registrado con foto y las dos firmas' });
      limpiarFormulario();
      cargarDatos();
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'Error al guardar el registro' });
    } finally {
      setCargando(false);
    }
  };

  const abrirGaleriaEvidencia = async (tipo, fotos, indice = 0) => {
    if (indice < 0 || indice >= fotos.length) return;
    const solicitud = solicitudGaleriaRef.current + 1;
    solicitudGaleriaRef.current = solicitud;
    setViendo({ tipo, fotos, indice, url: null, cargando: true });

    try {
      const url = await recepcionRepository.verEvidencia(fotos[indice].ruta);
      if (!url) throw new Error('No se pudo abrir la foto.');
      if (solicitud === solicitudGaleriaRef.current) {
        setViendo({ tipo, fotos, indice, url, cargando: false });
      }
    } catch (err) {
      if (solicitud !== solicitudGaleriaRef.current) return;
      setViendo(null);
      console.error('No se pudo abrir la evidencia:', err);
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudo abrir la evidencia' });
    }
  };

  const cerrarGaleriaEvidencia = () => {
    solicitudGaleriaRef.current += 1;
    deslizamientoGaleriaRef.current = null;
    setViendo(null);
  };

  const iniciarDeslizamientoGaleria = (event) => {
    if (event.touches.length !== 1) {
      deslizamientoGaleriaRef.current = null;
      return;
    }
    const touch = event.touches[0];
    deslizamientoGaleriaRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const terminarDeslizamientoGaleria = (event) => {
    const inicio = deslizamientoGaleriaRef.current;
    deslizamientoGaleriaRef.current = null;
    if (!inicio || !viendo || viendo.cargando || event.changedTouches.length !== 1) return;

    const touch = event.changedTouches[0];
    const cambioX = touch.clientX - inicio.x;
    const cambioY = touch.clientY - inicio.y;
    if (Math.abs(cambioX) < 48 || Math.abs(cambioX) <= Math.abs(cambioY)) return;

    const siguienteIndice = viendo.indice + (cambioX < 0 ? 1 : -1);
    abrirGaleriaEvidencia(viendo.tipo, viendo.fotos, siguienteIndice);
  };

  const confirmarDevolucion = async (row, datos, cerrarModal = false) => {
    if (procesandoDevolucionId === row.id) return;
    setMensaje(null);
    setProcesandoDevolucionId(row.id);

    try {
      const devolucion = await recepcionRepository.confirmarDevolucion(row.id, datos);
      setHistorial((actual) => actual.map((registro) => (
        registro.id === row.id ? { ...registro, devolucion } : registro
      )));
      if (cerrarModal) cerrarModalDevolucion();
      const pagoFinal = obtenerMontoFinal(row, devolucion);
      setMensaje({
        tipo: 'exito',
        texto: datos.modo === 'SIN_DEVOLUCIONES'
          ? `Recibo ${row.numero_recibo}: ${Number(devolucion.peso_neto_1).toFixed(2)} - ${Number(devolucion.peso_neto_2).toFixed(2)} = ${Number(devolucion.peso_neto_final).toFixed(2)} kg. Pago final: Bs ${Number(pagoFinal).toFixed(2)}.`
          : `Devolución guardada: ${Number(devolucion.peso_neto_1).toFixed(2)} - ${Number(devolucion.peso_neto_2).toFixed(2)} = ${Number(devolucion.peso_neto_final).toFixed(2)} kg. Pago final: Bs ${Number(pagoFinal).toFixed(2)}.`,
        duracionMs: 7000,
      });
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudo guardar la devolución.' });
    } finally {
      setProcesandoDevolucionId(null);
    }
  };

  const abrirModalDevolucion = (row) => {
    setMensaje(null);
    setFormDevolucion({ unidades: '', kilos: '', cajas: '' });
    setFotosDevolucion([]);
    setDevolucionSeleccionada(row);
  };

  const cerrarModalDevolucion = () => {
    setDevolucionSeleccionada(null);
    setFotosDevolucion([]);
  };

  const guardarDevolucionModal = async (e) => {
    e.preventDefault();
    if (!devolucionSeleccionada) return;

    const unidadesDevueltas = Number(formDevolucion.unidades);
    const kilosDevueltos = Number(formDevolucion.kilos);
    const cajasDevueltas = Number(formDevolucion.cajas);
    if (
      formDevolucion.unidades === ''
      || !Number.isInteger(unidadesDevueltas)
      || formDevolucion.kilos === ''
      || !Number.isFinite(kilosDevueltos)
      || formDevolucion.cajas === ''
      || !Number.isInteger(cajasDevueltas)
    ) {
      setMensaje({ tipo: 'error', texto: 'Completa unidades, kilos y cajas devueltas con valores válidos.' });
      return;
    }
    if (!devolucionFormValido) {
      setMensaje({ tipo: 'error', texto: 'Verifica los límites de unidades, kilos y cajas, y que los pesos netos no sean negativos.' });
      return;
    }

    await confirmarDevolucion(devolucionSeleccionada, {
      modo: 'CON_DEVOLUCIONES',
      unidades_devueltas: unidadesDevueltas,
      kilos_devueltos: kilosDevueltos,
      cajas_devueltas: cajasDevueltas,
      fotos_devolucion: fotosDevolucion,
    }, true);
  };

  const imprimirRecepcion = async (row) => {
    const ventana = window.open('', '_blank', 'width=800,height=700');
    if (!ventana) {
      setMensaje({ tipo: 'error', texto: 'Permite las ventanas emergentes para imprimir el recibo.' });
      return;
    }

    try {
      ventana.document.write('<!doctype html><html lang="es"><head><title>Preparando comprobante...</title></head><body>Preparando comprobante...</body></html>');
      ventana.document.close();

      const [firmaEntregaUrl, firmaRecepcionUrl] = await Promise.all([
        row.firma_entrega_url ? recepcionRepository.verEvidencia(row.firma_entrega_url) : null,
        row.firma_recepcion_url ? recepcionRepository.verEvidencia(row.firma_recepcion_url) : null,
      ]);
      const proveedor = row.proveedores?.nombre || 'Sin proveedor';
      const devolucion = obtenerDevolucion(row);
      const detalles = [
        ['Recibo', row.numero_recibo],
        ['Fecha', fechaBonita(row.fecha)],
        ['Proveedor', proveedor],
        ['Cantidad de lotes', row.cantidad_lotes],
        ['Detalle por lote', textoDetalleLotes(row.detalle_lotes)],
        ['Cajas totales', row.total_cajas ?? '—'],
        ['Unidades', `${row.unidades} u`],
        ['Kilos brutos', `${row.kilos} kg`],
        ['Peso Neto 1', row.peso_neto_1 == null ? '—' : `${row.peso_neto_1} kg`],
        ['Estado de devolución', devolucion?.estado_devolucion?.replaceAll('_', ' ') || 'Pendiente'],
        ['Unidades devueltas', devolucion?.unidades_devueltas ?? '—'],
        ['Kilos devueltos', devolucion?.kilos_devueltos == null ? '—' : `${devolucion.kilos_devueltos} kg`],
        ['Cajas devueltas', devolucion?.cajas_devueltas ?? '—'],
        ['Peso Neto 2', devolucion ? `${obtenerPesoNeto2(devolucion).toFixed(2)} kg` : 'Pendiente'],
        ['Unidades Reales Finales', devolucion?.unidades_finales ?? '—'],
        ['Fórmula de peso neto final', textoFormulaPesoNeto(row, devolucion)],
        ['Precio por kilo', `Bs ${row.precio_por_kilo}`],
        ['Monto original', `Bs ${row.total_monto}`],
        ['Pago final', devolucion ? `Bs ${Number(obtenerMontoFinal(row, devolucion)).toFixed(2)}` : 'Pendiente'],
        ['Traído por', row.entregado_por_nombre],
        ['Recibido por', row.recibido_por_nombre],
        ['Observaciones', row.observaciones],
      ];
      const firmas = [
        ['Firma de quien trae', firmaEntregaUrl],
        ['Firma de quien recibe', firmaRecepcionUrl],
      ];
      ventana.document.open();
      ventana.document.write(`<!doctype html>
        <html lang="es"><head><meta charset="utf-8"><title>Ingreso ${escaparHtml(row.numero_recibo)}</title>
        <style>
          body{font-family:Arial,sans-serif;color:#111827;margin:32px}
          h1{font-size:22px;margin:0 0 6px}p{color:#4b5563;margin:0 0 24px}
          table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:10px;border-bottom:1px solid #d1d5db}
          td{white-space:pre-line}
          th{width:35%;color:#374151}.total{font-weight:bold;font-size:18px}
          .firmas{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-top:48px}
          .firma{text-align:center}.firma img{display:block;width:100%;height:100px;object-fit:contain;border-bottom:1px solid #111827}
          .firma span{display:block;margin-top:8px;font-size:12px}
          @media print{body{margin:12mm}}
        </style></head><body><h1>Comprobante de ingreso de pollo</h1>
        <p>Sistema de Control Avícola · Módulo de Planta</p>
        <table>${detalles.map(([etiqueta, valor]) => `<tr><th>${escaparHtml(etiqueta)}</th><td class="${etiqueta === 'Pago final' ? 'total' : ''}">${escaparHtml(valor)}</td></tr>`).join('')}</table>
        <section class="firmas">${firmas.map(([etiqueta, url]) => `
          <div class="firma">
            ${url ? `<img src="${escaparHtml(url)}" alt="${escaparHtml(etiqueta)}">` : '<div style="height:100px;border-bottom:1px solid #111827"></div>'}
            <span>${escaparHtml(etiqueta)}</span>
          </div>`).join('')}
        </section></body></html>`);
      ventana.document.close();

      const imagenes = [...ventana.document.images];
      await Promise.all(imagenes.map((imagen) => (
        imagen.complete
          ? (imagen.naturalWidth > 0 ? Promise.resolve() : Promise.reject(new Error('No se pudo cargar una firma para imprimir.')))
          : new Promise((resolve, reject) => {
            imagen.onload = resolve;
            imagen.onerror = () => reject(new Error('No se pudo cargar una firma para imprimir.'));
          })
      )));
      ventana.focus();
      ventana.print();
    } catch (err) {
      ventana.close();
      console.error('No se pudo preparar el comprobante para imprimir:', err);
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudo preparar el comprobante para imprimir.' });
    }
  };

  const exportarExcel = () => {
    const filas = historialFiltrado.map((row) => {
      const devolucion = obtenerDevolucion(row);
      return {
        Fecha: row.fecha,
        Recibo: row.numero_recibo,
        Proveedor: row.proveedores?.nombre || 'Sin proveedor',
        Lotes: Number(row.cantidad_lotes || 0),
        'Detalle por lote': textoDetalleLotes(row.detalle_lotes),
        'Cajas totales': row.total_cajas == null ? '' : Number(row.total_cajas),
        Unidades: Number(row.unidades || 0),
        'Kilos brutos': Number(row.kilos || 0),
        'Peso Neto 1 (kg)': row.peso_neto_1 == null ? '' : Number(row.peso_neto_1),
        'Estado de devolución': devolucion?.estado_devolucion?.replaceAll('_', ' ') || 'Pendiente',
        'Unidades devueltas': devolucion?.unidades_devueltas ?? '',
        'Kilos devueltos': devolucion?.kilos_devueltos == null ? '' : Number(devolucion.kilos_devueltos),
        'Cajas devueltas': devolucion?.cajas_devueltas ?? '',
        'Peso Neto 2 (kg)': devolucion ? obtenerPesoNeto2(devolucion) : '',
        'Unidades Reales Finales': devolucion?.unidades_finales ?? '',
        'Fórmula Peso Neto Final': textoFormulaPesoNeto(row, devolucion),
        'Peso Neto Final (kg)': devolucion?.peso_neto_final == null ? '' : Number(devolucion.peso_neto_final),
        'Promedio kg/unidad': Number(row.promedio_kilo_unidad || 0),
        'Precio por kilo (Bs)': Number(row.precio_por_kilo || 0),
        'Monto original (Bs)': Number(row.total_monto || 0),
        'Pago final (Bs)': devolucion ? Number(obtenerMontoFinal(row, devolucion)) : '',
        'Traído por': row.entregado_por_nombre || '',
        'Recibido por': row.recibido_por_nombre || '',
        Observaciones: row.observaciones || '',
      };
    });
    exportarAExcel(filas, 'Ingresos_Planta');
  };

  const exportarPdf = () => {
    const columnas = ['Fecha', 'Recibo', 'Proveedor', 'Detalle por lote', 'Recepción y devolución', 'Precio/kg', 'Monto original', 'Pago final'];
    const filas = historialFiltrado.map((row) => {
      const devolucion = obtenerDevolucion(row);
      return [
        fechaBonita(row.fecha),
        row.numero_recibo,
        row.proveedores?.nombre || 'Sin proveedor',
        textoDetalleLotes(row.detalle_lotes, ' | '),
        `${row.total_cajas == null ? 'Cajas —' : `${row.total_cajas} cajas`} · ${row.unidades} u · Bruto ${row.kilos} kg · Neto 1 ${row.peso_neto_1 == null ? '—' : `${row.peso_neto_1} kg`} · ${devolucion ? `Fórmula ${textoFormulaPesoNeto(row, devolucion)} · Final ${devolucion.unidades_finales} u` : 'Devolución pendiente'}`,
        `Bs ${row.precio_por_kilo}`,
        `Bs ${row.total_monto}`,
        devolucion ? `Bs ${Number(obtenerMontoFinal(row, devolucion)).toFixed(2)}` : 'Pendiente',
      ];
    });
    exportarAPDF(columnas, filas, 'Ingresos de Planta', 'Ingresos_Planta');
  };

  const restaurarRecepcionPersonal = async (row) => {
    try {
      setProcesandoArchivoId(row.id);
      await archivoPersonal.restaurar(row.id);
      setMensaje({ tipo: 'exito', texto: `Recibo ${row.numero_recibo} restaurado en tu bandeja.` });
      await cargarDatos();
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudo restaurar el recibo en tu bandeja.' });
    } finally {
      setProcesandoArchivoId(null);
    }
  };

  const ocultarRecepcionPersonal = async (row) => {
    try {
      setProcesandoArchivoId(row.id);
      await archivoPersonal.archivar(row.id);
      setMensaje({ tipo: 'exito', texto: `Recibo ${row.numero_recibo} oculto solo para tu cuenta.` });
      await cargarDatos();
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err.message || 'No se pudo ocultar el recibo.' });
    } finally {
      setProcesandoArchivoId(null);
    }
  };

  const card = darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200';
  const input = darkMode
    ? 'bg-slate-950/60 border-slate-800 text-white placeholder-slate-500 focus:border-amber-500 focus:ring-amber-500/20'
    : 'bg-gray-50 border-gray-300 text-gray-900 placeholder-gray-400 focus:border-amber-500 focus:ring-amber-500/20';
  const label = darkMode ? 'text-slate-300' : 'text-gray-600';
  const tableHead = darkMode ? 'bg-slate-950 text-slate-400 border-slate-800' : 'bg-gray-50 text-gray-600 border-gray-200';
  const rowHover = darkMode ? 'hover:bg-slate-800/50' : 'hover:bg-gray-50';
  const divider = darkMode ? 'border-slate-800' : 'border-gray-200';
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';
  const strong = darkMode ? 'text-white' : 'text-gray-900';
  const normal = darkMode ? 'text-slate-300' : 'text-gray-700';
  const totalesHistorial = historialFiltrado.reduce((totales, row) => {
    const devolucion = obtenerDevolucion(row);
    return {
      unidades: totales.unidades + Number(devolucion?.unidades_finales ?? row.unidades ?? 0),
      kilos: totales.kilos + Number(devolucion?.peso_neto_final ?? row.peso_neto_1 ?? 0),
      monto: totales.monto + Number(devolucion ? obtenerMontoFinal(row, devolucion) || 0 : 0),
    };
  }, { unidades: 0, kilos: 0, monto: 0 });
  const resumenEdicion = useMemo(() => {
    if (!formEdicionIngreso) return null;
    const lotes = formEdicionIngreso.detalle_lotes;
    const cajasTotales = lotes.reduce((acumulado, lote) => acumulado + (Number(lote.cajas) || 0), 0);
    const unidadesTotales = lotes.reduce((acumulado, lote) => acumulado + (Number(lote.unidades) || 0), 0);
    const kilosTotales = Number(lotes.reduce((acumulado, lote) => acumulado + (Number(lote.kilos) || 0), 0).toFixed(2));
    const pesoNeto = Number((kilosTotales - (cajasTotales * 2)).toFixed(2));
    return {
      cajas: cajasTotales,
      unidades: unidadesTotales,
      kilos: kilosTotales,
      pesoNeto,
      monto: Number((pesoNeto * Number(formEdicionIngreso.precio_por_kilo || 0)).toFixed(2)),
    };
  }, [formEdicionIngreso]);

  return (
    <div className={`min-h-screen p-4 md:p-6 lg:p-8 transition-colors duration-300 ${darkMode ? 'bg-slate-950 text-slate-100' : 'bg-gray-100 text-gray-900'}`}>
      {/* Encabezado */}
      <div className={`flex flex-col md:flex-row justify-between items-start md:items-center p-4 md:p-6 rounded-2xl shadow mb-6 md:mb-8 border gap-4 transition-colors duration-300 ${card}`}>
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-amber-500 font-semibold text-xs uppercase tracking-wider mb-1">
            <PackagePlus size={16} className="shrink-0" /> {puedeRegistrar ? 'Módulo de Planta' : 'Comprobantes de planta'}
          </div>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-extrabold tracking-tight break-words">Recepción de Pollo</h1>
          <p className={`text-xs sm:text-sm mt-1 ${muted}`}>
            {puedeRegistrar ? 'Operador' : 'Consulta e impresión'}:{' '}
            <span className={`font-medium ${strong}`}>{perfil?.nombre_completo}</span>
          </p>
        </div>
        <div className="flex items-center gap-2 w-full md:w-auto shrink-0">
          <button
            onClick={() => navigate('/panel')}
            aria-label="Volver al panel"
            className={`p-2.5 rounded-xl border transition ${darkMode ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-gray-100 border-gray-300 text-gray-700 hover:bg-gray-200'}`}
          >
            <ArrowLeft size={18} />
          </button>
          <button
            onClick={toggleTheme}
            aria-label="Cambiar modo"
            className={`p-2.5 rounded-xl border transition flex items-center justify-center shrink-0 ${darkMode ? 'bg-slate-800 border-slate-700 text-amber-400 hover:bg-slate-700' : 'bg-gray-100 border-gray-300 text-amber-600 hover:bg-gray-200'}`}
          >
            {darkMode ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button
            onClick={() => navigate('/planta/pedidos')}
            className="flex-1 md:flex-none flex items-center justify-center gap-2 bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 text-blue-500 px-3 md:px-4 py-2.5 rounded-xl text-sm font-semibold transition md:shrink-0"
          >
            <ShoppingCart size={16} /> <span className="hidden sm:inline">Pedidos</span>
          </button>
          <button
            onClick={() => authRepository.logout()}
            className="flex-1 md:flex-none flex items-center justify-center gap-2 bg-red-950/50 hover:bg-red-900/60 border border-red-800/50 text-red-300 px-3 md:px-4 py-2.5 rounded-xl text-sm font-semibold transition md:shrink-0"
          >
            <LogOut size={16} /> <span className="hidden sm:inline">Cerrar Sesión</span><span className="sm:hidden">Salir</span>
          </button>
        </div>
      </div>

      {mensaje && (
        <div className={`mb-6 p-4 rounded-xl border flex items-center gap-3 shadow-lg text-sm ${mensaje.tipo === 'exito' ? 'bg-emerald-950/50 border-emerald-500/50 text-emerald-200' : 'bg-red-950/50 border-red-500/50 text-red-200'}`}>
          {mensaje.tipo === 'exito' ? <CheckCircle size={20} className="text-emerald-400 shrink-0" /> : <AlertCircle size={20} className="text-red-400 shrink-0" />}
          <span>{mensaje.texto}</span>
        </div>
      )}
      {archivoPersonal.error && (
        <div className={`mb-4 rounded-xl border p-3 text-sm ${darkMode ? 'border-amber-500/40 bg-amber-950/30 text-amber-200' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
          No se pudo cargar tu archivo personal. Ejecuta ARCHIVO_PERSONAL_HISTORIALES.sql en Supabase. {archivoPersonal.error}
        </div>
      )}

      {!puedeRegistrar && (
        <p className={`mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm ${darkMode ? 'text-amber-200' : 'text-amber-800'}`}>
          Vista de consulta: puedes revisar e imprimir comprobantes. Los ingresos nuevos se registran desde el operador de planta.
        </p>
      )}

      {buscarDesdeAviso && (
        <p className={`mb-6 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm ${darkMode ? 'text-emerald-200' : 'text-emerald-800'}`}>
          <Search size={16} className="shrink-0" />
          <span>
            Mostrando el recibo <strong>{buscarDesdeAviso}</strong>, el del aviso que abriste.
            Para ver todos los ingresos, borra la busqueda y pon el rango de fechas.
          </span>
        </p>
      )}

      <div className={`grid grid-cols-1 gap-6 lg:gap-8 ${puedeRegistrar ? 'lg:grid-cols-3' : ''}`}>
        {/* Formulario */}
        {puedeRegistrar && (
        <div className={`p-5 md:p-6 rounded-2xl shadow border transition-colors duration-300 lg:col-span-1 ${card}`}>
          <h2 className={`text-lg font-bold mb-4 border-b pb-3 ${strong} ${divider}`}>Nuevo Ingreso</h2>
          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <label className={`block text-xs font-semibold uppercase tracking-wider mb-2 ${label}`}>Proveedor</label>
              <select
                required
                value={proveedorId}
                onChange={(e) => setProveedorId(e.target.value)}
                className={`w-full border rounded-xl p-3 text-sm focus:outline-none focus:ring-2 transition ${input}`}
              >
                <option value="">Seleccione proveedor...</option>
                {proveedores.filter((p) => p.activo !== false).map((p) => (
                  <option key={p.id} value={p.id}>{p.nombre}</option>
                ))}
              </select>
            </div>

            <div>
              <label className={`block text-xs font-semibold uppercase tracking-wider mb-2 ${label}`}>N° de Recibo / Nota</label>
              <div className="relative">
                <FileText className={`absolute left-3.5 top-3.5 ${muted}`} size={18} />
                <input
                  type="text"
                  required
                  value={numeroRecibo}
                  onChange={(e) => setNumeroRecibo(e.target.value)}
                  placeholder="Ej: REC-1024"
                  className={`w-full pl-11 pr-4 py-3 border rounded-xl text-sm focus:outline-none focus:ring-2 transition ${input}`}
                />
              </div>
            </div>

            <div>
              <label className={`block text-xs font-semibold uppercase tracking-wider mb-2 ${label}`}>Cantidad de lotes</label>
              <div className="relative">
                <PackagePlus className={`absolute left-3.5 top-3.5 ${muted}`} size={18} />
                <input
                  type="number"
                  required
                  min="1"
                  step="1"
                  value={cantidadLotes}
                  onChange={(e) => cambiarCantidadLotes(e.target.value)}
                  placeholder="¿Cuántos lotes son?"
                  className={`w-full pl-11 pr-4 py-3 border rounded-xl text-sm focus:outline-none focus:ring-2 transition ${input}`}
                />
              </div>
            </div>

            {detalleLotes.length > 0 && (
              <>
                <div className="space-y-2">
                  <p className={`text-xs font-semibold uppercase tracking-wider ${label}`}>Cajas, unidades y kilos brutos por lote</p>
                  {detalleLotes.map((lote, indice) => (
                    <fieldset
                      key={lote.id}
                      className={`rounded-xl border p-3 ${divider}`}
                    >
                      <legend className={`px-1 text-xs font-bold ${strong}`}>Lote {indice + 1}</legend>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <label className={`text-[11px] font-semibold uppercase tracking-wider ${label}`}>
                          Cajas
                          <input
                            type="number"
                            required
                            min="1"
                            step="1"
                            value={lote.cajas}
                            onChange={(e) => cambiarDetalleLote(indice, 'cajas', e.target.value)}
                            placeholder="0"
                            className={`mt-1 w-full rounded-lg border px-3 py-2.5 text-sm normal-case ${input}`}
                          />
                        </label>
                        <label className={`text-[11px] font-semibold uppercase tracking-wider ${label}`}>
                          Unidades
                          <input
                            type="number"
                            required
                            min="1"
                            step="1"
                            value={lote.unidades}
                            onChange={(e) => cambiarDetalleLote(indice, 'unidades', e.target.value)}
                            placeholder="0"
                            className={`mt-1 w-full rounded-lg border px-3 py-2.5 text-sm normal-case ${input}`}
                          />
                        </label>
                        <label className={`text-[11px] font-semibold uppercase tracking-wider ${label}`}>
                          Kilos brutos
                          <input
                            type="number"
                            required
                            min="0.01"
                            step="0.01"
                            value={lote.kilos}
                            onChange={(e) => cambiarDetalleLote(indice, 'kilos', e.target.value)}
                            placeholder="0.00"
                            className={`mt-1 w-full rounded-lg border px-3 py-2.5 text-sm normal-case ${input}`}
                          />
                        </label>
                      </div>
                    </fieldset>
                  ))}
                </div>

                <div className={`grid grid-cols-2 gap-2 rounded-xl border p-3 sm:grid-cols-4 ${divider}`}>
                  <p className={`text-xs ${muted}`}>Cajas totales: <strong className={strong}>{cajas}</strong></p>
                  <p className={`text-xs ${muted}`}>Unidades totales: <strong className={strong}>{unidades}</strong></p>
                  <p className={`text-xs ${muted}`}>Kilos brutos: <strong className={strong}>{kilos.toFixed(2)} kg</strong></p>
                  <p className={`text-xs ${muted}`}>Peso Neto 1: <strong className={strong}>{pesoNeto1.toFixed(2)} kg</strong></p>
                </div>
              </>
            )}

            <div>
              <label className={`block text-xs font-semibold uppercase tracking-wider mb-2 ${label}`}>Precio por Kilo (Bs)</label>
              <div className="relative">
                <DollarSign className={`absolute left-3.5 top-3.5 ${muted}`} size={18} />
                <input
                  type="number"
                  step="0.01"
                  required
                  min="0.01"
                  value={precioPorKilo}
                  onChange={(e) => setPrecioPorKilo(e.target.value)}
                  placeholder="0.00"
                  className={`w-full pl-11 pr-4 py-3 border rounded-xl text-sm focus:outline-none focus:ring-2 transition ${input}`}
                />
              </div>
            </div>

            {/* El total lo calcula la persona, pero la base tambien lo revisa */}
            {total !== null && (
              <div className={`flex items-center justify-between rounded-xl px-4 py-3 border ${darkMode ? 'bg-amber-500/10 border-amber-500/20' : 'bg-amber-50 border-amber-200'}`}>
                <span className={`text-xs font-bold uppercase tracking-wider ${label}`}>Total a pagar (Peso Neto 1)</span>
                <span className="text-xl font-black text-amber-500">{total} Bs</span>
              </div>
            )}

            <div>
              <label className={`block text-xs font-bold uppercase tracking-wider mb-2 ${label}`}>
                Quién trae el pollo *
              </label>
              <div className="relative">
                <User className={`absolute left-3.5 top-3.5 ${muted}`} size={18} />
                <input
                  type="text"
                  required
                  value={entregadoPor}
                  onChange={(e) => setEntregadoPor(e.target.value)}
                  placeholder="Nombre del chofer o representante"
                  className={`w-full pl-11 pr-4 py-3 border rounded-xl text-sm focus:outline-none focus:ring-2 transition ${input}`}
                />
              </div>
            </div>

            <div>
              <label className={`block text-xs font-bold uppercase tracking-wider mb-2 ${label}`}>
                Quién recibe en planta *
              </label>
              <div className="relative">
                <User className={`absolute left-3.5 top-3.5 ${muted}`} size={18} />
                <input
                  type="text"
                  required
                  value={recibidoPor}
                  onChange={(e) => setRecibidoPor(e.target.value)}
                  placeholder="Tu nombre, o el del encargado que recibe"
                  className={`w-full pl-11 pr-4 py-3 border rounded-xl text-sm focus:outline-none focus:ring-2 transition ${input}`}
                />
              </div>
            </div>

            <div>
              <FotosObservaciones
                fotos={fotosLote}
                onCambio={setFotosLote}
                etiqueta="Fotos del lote"
                maximo={24}
                theme={{ borde: input, texto: label, tenue: muted, hoja: card }}
                onError={(texto) => setMensaje({ tipo: 'error', texto })}
              />
            </div>

            <FirmaCanvas
              key={`entrega-${formularioReset}`}
              titulo="Firma de quien trae"
              alto={140}
              theme={{ card: 'bg-white', borde: 'border-slate-300', texto: label, tenue: muted }}
              onCambio={(dataUrl) => setFirmaEntrega(dataUrl)}
            />

            <FirmaCanvas
              key={`recepcion-${formularioReset}`}
              titulo="Firma de quien recibe"
              alto={140}
              theme={{ card: 'bg-white', borde: 'border-slate-300', texto: label, tenue: muted }}
              onCambio={(dataUrl) => setFirmaRecepcion(dataUrl)}
            />
            <p className={`-mt-3 text-[11px] ${muted}`}>
              Arriba firma quien trae el pollo; aquí abajo, vos como responsable de la planta.
            </p>

            <div>
              <label className={`block text-xs font-bold uppercase tracking-wider mb-2 ${label}`}>
                Observaciones
              </label>
              <textarea
                rows={2}
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
                placeholder="Ej: todo en buen estado / llegó frío / iban 3 cajas menos"
                className={`w-full px-4 py-3 border rounded-xl text-sm focus:outline-none focus:ring-2 transition ${input}`}
              />
            </div>

            <FotosObservaciones
              fotos={fotosExtra}
              onCambio={setFotosExtra}
              etiqueta="Fotos de observación"
              maximo={8}
              onError={(texto) => setMensaje({ tipo: 'error', texto })}
              theme={{ borde: input, texto: label, tenue: muted, hoja: card }}
            />

            {puedeRegistrar && <button
              type="submit"
              disabled={cargando}
              className="w-full bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white font-bold py-3.5 rounded-xl transition shadow-lg shadow-amber-500/25 disabled:opacity-50 text-sm uppercase tracking-wide mt-2"
            >
              {cargando ? 'Guardando...' : 'Registrar Ingreso'}
            </button>}
          </form>
        </div>
        )}

        {/* Historial */}
        <div className={`p-5 md:p-6 rounded-2xl shadow border transition-colors duration-300 ${puedeRegistrar ? 'lg:col-span-2' : ''} flex flex-col ${card}`}>
          <div className={`mb-4 border-b pb-4 ${divider}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className={`text-lg font-bold ${strong}`}>
                {verArchivadasPersonales ? 'Mi papelera de ingresos' : 'Historial de ingresos'}
              </h2>
              <span className="text-xs font-semibold px-2.5 py-1 bg-amber-500/10 text-amber-500 rounded-lg border border-amber-500/20">
                {historialFiltrado.length} registros
              </span>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <label className={`flex items-center gap-2 text-xs font-semibold ${label}`}>
                <CalendarDays size={15} />
                Desde
                <input
                  type="date"
                  value={fechaDesde}
                  onChange={(e) => setFechaDesde(e.target.value)}
                  className={`min-w-0 flex-1 border rounded-lg px-2 py-2 ${input}`}
                />
              </label>
              <label className={`flex items-center gap-2 text-xs font-semibold ${label}`}>
                <CalendarDays size={15} />
                Hasta
                <input
                  type="date"
                  value={fechaHasta}
                  onChange={(e) => setFechaHasta(e.target.value)}
                  className={`min-w-0 flex-1 border rounded-lg px-2 py-2 ${input}`}
                />
              </label>
              <label className={`flex items-center gap-2 border rounded-lg px-3 py-2 ${input}`}>
                <Search size={15} className={muted} />
                <input
                  type="search"
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  placeholder="Buscar recibo o proveedor"
                  aria-label="Buscar recibo, proveedor o persona"
                  className="min-w-0 flex-1 bg-transparent text-xs outline-none"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setVerArchivadasPersonales((actual) => !actual)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${input}`}
                >
                  <Archive size={14} /> {verArchivadasPersonales ? 'Volver a mi bandeja' : 'Mi papelera'}
                </button>
                <button
                  type="button"
                  onClick={exportarExcel}
                  disabled={!historialFiltrado.length}
                  title="Exportar resultados a Excel"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 px-3 py-2 text-xs font-semibold text-emerald-600 transition hover:bg-emerald-500/10 disabled:opacity-40"
                >
                  <Download size={14} /> Excel
                </button>
                <button
                  type="button"
                  onClick={exportarPdf}
                  disabled={!historialFiltrado.length}
                  title="Exportar resultados a PDF"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 px-3 py-2 text-xs font-semibold text-rose-500 transition hover:bg-rose-500/10 disabled:opacity-40"
                >
                  <FileText size={14} /> PDF
                </button>
              </div>
            </div>
            <p className={`mt-3 text-xs ${muted}`}>
              {totalesHistorial.unidades} unidades efectivas · {totalesHistorial.kilos.toFixed(2)} kg netos recibidos/finales · Bs {totalesHistorial.monto.toFixed(2)}
              {' '}en pagos finales confirmados. Archivar no modifica el inventario.
            </p>
          </div>
          {cargandoHistorial ? (
            <p className={`text-center py-12 ${muted}`}>Cargando ingresos...</p>
          ) : historialFiltrado.length === 0 ? (
            <p className={`text-center py-12 ${muted}`}>
              No hay ingresos {verArchivadasPersonales ? 'en tu papelera' : 'en el historial'} para las fechas y búsqueda seleccionadas.
            </p>
          ) : (
            <div className={`overflow-x-auto rounded-xl border -mx-5 md:mx-0 ${divider}`}>
              <table className="w-full text-left border-collapse min-w-[1900px]">
                <thead>
                  <tr className={`text-xs font-bold uppercase tracking-wider sticky top-0 border-b ${tableHead}`}>
                    <th className="p-3 md:p-3.5">Fecha</th>
                    <th className="p-3 md:p-3.5">Recibo</th>
                    <th className="p-3 md:p-3.5">Proveedor</th>
                    <th className="p-3 md:p-3.5">Lotes</th>
                    <th className="p-3 md:p-3.5">Detalle por lote</th>
                    <th className="p-3 md:p-3.5">Cajas</th>
                    <th className="p-3 md:p-3.5">Unidades recibidas</th>
                    <th className="p-3 md:p-3.5">Unidades devueltas</th>
                    <th className="p-3 md:p-3.5">Unidades finales</th>
                    <th className="p-3 md:p-3.5">Kilos brutos</th>
                    <th className="p-3 md:p-3.5">Peso Neto 1</th>
                    <th className="p-3 md:p-3.5">Peso Neto 2</th>
                    <th className="p-3 md:p-3.5">Fórmula Peso Neto Final</th>
                    <th className="p-3 md:p-3.5">Estado devolución</th>
                    <th className="p-3 md:p-3.5">Monto original</th>
                    <th className="p-3 md:p-3.5">Pago final</th>
                    <th className="p-3 md:p-3.5">Evidencia</th>
                    <th className="p-3 md:p-3.5">Acciones</th>
                  </tr>
                </thead>
                <tbody className={`divide-y text-sm ${darkMode ? 'divide-slate-800' : 'divide-gray-200'} ${normal}`}>
                  {historialFiltrado.map((row) => {
                    const devolucion = obtenerDevolucion(row);
                    const evidenciasLote = (row.fotos_lote?.length
                      ? row.fotos_lote
                      : row.foto_url
                        ? [row.foto_url]
                        : []
                    ).map((ruta, index) => ({ ruta, nombre: `Lote ${index + 1}` }));
                    const firmas = [
                      row.firma_entrega_url && { ruta: row.firma_entrega_url, nombre: 'Firma de quien trae' },
                      row.firma_recepcion_url && { ruta: row.firma_recepcion_url, nombre: 'Firma de quien recibe' },
                    ].filter(Boolean);
                    const fotosObservacion = (row.fotos_extra || []).map((ruta, index) => ({
                      ruta,
                      nombre: `Foto de observación ${index + 1}`,
                    }));
                    const fotosDevolucionGuardadas = (devolucion?.fotos_devolucion || []).map((ruta, index) => ({
                      ruta,
                      nombre: `Foto de devolución ${index + 1}`,
                    }));
                    const puedeConfirmar = puedeGestionarDevoluciones
                      && !verArchivadasPersonales
                      && !devolucion
                      && Number(row.peso_neto_1) > 0;
                    const tieneDetalleEditable = Array.isArray(row.detalle_lotes)
                      && row.detalle_lotes.length > 0
                      && row.detalle_lotes.length === Number(row.cantidad_lotes)
                      && row.total_cajas != null
                      && row.proveedor_id != null;
                    return (
                    <tr key={row.id} className={`transition ${rowHover}`}>
                      <td className="p-3 md:p-3.5">{fechaBonita(row.fecha)}</td>
                      <td className={`p-3 md:p-3.5 font-semibold ${strong}`}>{row.numero_recibo}</td>
                      <td className="p-3 md:p-3.5">{row.proveedores?.nombre || 'Sin proveedor'}</td>
                      <td className="p-3 md:p-3.5">{row.cantidad_lotes || '—'}</td>
                      <td className="p-3 md:p-3.5">
                        <span className={`whitespace-pre-line text-xs ${normal}`}>
                          {textoDetalleLotes(row.detalle_lotes)}
                        </span>
                      </td>
                      <td className="p-3 md:p-3.5">{row.total_cajas ?? '—'}</td>
                      <td className="p-3 md:p-3.5">{row.unidades} u</td>
                      <td className="p-3 md:p-3.5">{devolucion?.unidades_devueltas ?? (devolucion ? 0 : '—')}</td>
                      <td className="p-3 md:p-3.5">{devolucion?.unidades_finales ?? '—'}</td>
                      <td className="p-3 md:p-3.5">{row.kilos} kg</td>
                      <td className="p-3 md:p-3.5">{row.peso_neto_1 == null ? '—' : `${row.peso_neto_1} kg`}</td>
                      <td className="p-3 md:p-3.5">{devolucion ? `${obtenerPesoNeto2(devolucion).toFixed(2)} kg` : '—'}</td>
                      <td className="p-3 md:p-3.5 font-semibold">{textoFormulaPesoNeto(row, devolucion)}</td>
                      <td className="p-3 md:p-3.5">
                        {devolucion?.estado_devolucion?.replaceAll('_', ' ') || 'Pendiente'}
                      </td>
                      <td className="p-3 md:p-3.5">Bs {row.total_monto}</td>
                      <td className="p-3 md:p-3.5 font-bold text-emerald-500">
                        {devolucion ? `Bs ${Number(obtenerMontoFinal(row, devolucion)).toFixed(2)}` : 'Pendiente'}
                      </td>
                      <td className="p-3 md:p-3.5">
                        <div className="flex flex-wrap gap-1.5">
                          {evidenciasLote.length > 0 && (
                            <button
                              type="button"
                              onClick={() => abrirGaleriaEvidencia('Lotes', evidenciasLote)}
                              aria-label={`Abrir carpeta Lotes, ${evidenciasLote.length} fotos`}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold ${input}`}
                            >
                              <FolderOpen size={11} /> Lotes <span>({evidenciasLote.length})</span>
                            </button>
                          )}
                          {firmas.length > 0 && (
                            <button
                              type="button"
                              onClick={() => abrirGaleriaEvidencia('Firmas', firmas)}
                              aria-label={`Abrir carpeta Firmas, ${firmas.length} archivos`}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold ${input}`}
                            >
                              <FolderOpen size={11} /> Firmas <span>({firmas.length})</span>
                            </button>
                          )}
                          {fotosObservacion.length > 0 && (
                            <button
                              type="button"
                              onClick={() => abrirGaleriaEvidencia('Observaciones', fotosObservacion)}
                              aria-label={`Abrir carpeta Observaciones, ${fotosObservacion.length} fotos`}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold ${input}`}
                            >
                              <FolderOpen size={11} /> Observaciones <span>({fotosObservacion.length})</span>
                            </button>
                          )}
                          {fotosDevolucionGuardadas.length > 0 && (
                            <button
                              type="button"
                              onClick={() => abrirGaleriaEvidencia('Devoluciones', fotosDevolucionGuardadas)}
                              aria-label={`Abrir carpeta Devoluciones, ${fotosDevolucionGuardadas.length} fotos`}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold ${input}`}
                            >
                              <FolderOpen size={11} /> Devoluciones <span>({fotosDevolucionGuardadas.length})</span>
                            </button>
                          )}
                        </div>
                        {row.entregado_por_nombre && (
                          <p className={`text-[10px] mt-1 ${muted}`}>
                            Trajo: {row.entregado_por_nombre}
                          </p>
                        )}
                      </td>
                      <td className="p-3 md:p-3.5">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => imprimirRecepcion(row)}
                            title="Imprimir recibo"
                            aria-label={`Imprimir recibo ${row.numero_recibo}`}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold ${input}`}
                          >
                            <Printer size={13} /> Imprimir
                          </button>
                          {puedeEditarRecepciones && !verArchivadasPersonales && (
                            <button
                              type="button"
                              onClick={() => abrirEdicionIngreso(row)}
                              disabled={Boolean(devolucion) || !tieneDetalleEditable || guardandoEdicionId === row.id}
                              title={devolucion
                                ? 'No se puede editar un ingreso con devolución confirmada.'
                                : !tieneDetalleEditable
                                  ? 'Este ingreso no tiene proveedor y desglose por lote completos para editar.'
                                  : 'Editar datos del ingreso; las evidencias y firmas se conservarán.'}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${input}`}
                            >
                              <Pencil size={13} /> Editar
                            </button>
                          )}
                          {verArchivadasPersonales ? (
                            <button
                              type="button"
                              onClick={() => restaurarRecepcionPersonal(row)}
                              disabled={procesandoArchivoId === row.id}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold disabled:opacity-50 ${input}`}
                              title="Restaurar solo para mí"
                            >
                              <ArchiveRestore size={13} /> Restaurar de mi papelera
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => ocultarRecepcionPersonal(row)}
                              disabled={procesandoArchivoId === row.id}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold disabled:opacity-50 ${input}`}
                              title="Ocultar solo para mí; los demás seguirán viendo este ingreso"
                            >
                              <Archive size={13} /> Mover a mi papelera
                            </button>
                          )}
                        </div>
                        <div className="mt-2 flex flex-col gap-1.5">
                          <button
                            type="button"
                            onClick={() => confirmarDevolucion(row, { modo: 'SIN_DEVOLUCIONES' })}
                            disabled={!puedeConfirmar || procesandoDevolucionId === row.id}
                            title={!puedeGestionarDevoluciones
                              ? 'No tienes permiso para confirmar devoluciones.'
                              : Number(row.peso_neto_1) <= 0
                                ? 'Este recibo no tiene un Peso Neto 1 válido.'
                                : devolucion
                                  ? 'La devolución de este recibo ya fue confirmada.'
                                  : ''}
                            className={`rounded-lg border px-2 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${input}`}
                          >
                            {procesandoDevolucionId === row.id ? 'Guardando...' : 'Sin Devoluciones'}
                          </button>
                          <button
                            type="button"
                            onClick={() => abrirModalDevolucion(row)}
                            disabled={!puedeConfirmar || procesandoDevolucionId === row.id}
                            title={!puedeGestionarDevoluciones
                              ? 'No tienes permiso para confirmar devoluciones.'
                              : Number(row.peso_neto_1) <= 0
                                ? 'Este recibo no tiene un Peso Neto 1 válido.'
                                : devolucion
                                  ? 'La devolución de este recibo ya fue confirmada.'
                                  : ''}
                            className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-xs font-semibold text-amber-600 transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <span className="inline-flex items-center gap-1"><RotateCcw size={12} /> Con Devoluciones</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {ingresoEnEdicion && formEdicionIngreso && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) cerrarEdicionIngreso();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-editar-ingreso-titulo"
            className={`max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border p-5 shadow-2xl md:p-6 ${card}`}
          >
            <div className={`mb-4 flex items-start justify-between gap-3 border-b pb-3 ${divider}`}>
              <div>
                <h2 id="modal-editar-ingreso-titulo" className={`text-lg font-bold ${strong}`}>Editar ingreso de planta</h2>
                <p className={`mt-1 text-sm ${muted}`}>Recibo {ingresoEnEdicion.numero_recibo}</p>
              </div>
              <button
                type="button"
                onClick={cerrarEdicionIngreso}
                disabled={guardandoEdicionId === ingresoEnEdicion.id}
                aria-label="Cerrar edición de ingreso"
                className={`rounded-lg border p-2 disabled:opacity-40 ${input}`}
              >
                <X size={17} />
              </button>
            </div>

            <form onSubmit={guardarEdicionIngreso} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className={`text-xs font-semibold uppercase tracking-wide ${label}`}>
                  Proveedor
                  <select
                    required
                    value={formEdicionIngreso.proveedor_id}
                    onChange={(event) => setFormEdicionIngreso((actual) => ({
                      ...actual,
                      proveedor_id: event.target.value,
                    }))}
                    className={`mt-1 w-full rounded-lg border px-3 py-2.5 text-sm normal-case ${input}`}
                  >
                    <option value="">Seleccione proveedor...</option>
                    {proveedores.map((proveedor) => (
                      <option
                        key={proveedor.id}
                        value={proveedor.id}
                        disabled={proveedor.activo === false
                          && String(proveedor.id) !== formEdicionIngreso.proveedor_id}
                      >
                        {proveedor.nombre}{proveedor.activo === false ? ' (inactivo)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={`text-xs font-semibold uppercase tracking-wide ${label}`}>
                  Número de recibo
                  <input
                    required
                    maxLength={100}
                    value={formEdicionIngreso.numero_recibo}
                    onChange={(event) => setFormEdicionIngreso((actual) => ({
                      ...actual,
                      numero_recibo: event.target.value,
                    }))}
                    className={`mt-1 w-full rounded-lg border px-3 py-2.5 text-sm normal-case ${input}`}
                  />
                </label>
                <label className={`text-xs font-semibold uppercase tracking-wide ${label} sm:col-span-2`}>
                  Precio por kilo (Bs)
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={formEdicionIngreso.precio_por_kilo}
                    onChange={(event) => setFormEdicionIngreso((actual) => ({
                      ...actual,
                      precio_por_kilo: event.target.value,
                    }))}
                    className={`mt-1 w-full rounded-lg border px-3 py-2.5 text-sm normal-case sm:max-w-xs ${input}`}
                  />
                </label>
              </div>

              <div className="space-y-3">
                <h3 className={`text-xs font-bold uppercase tracking-wide ${label}`}>Detalle por lote</h3>
                {formEdicionIngreso.detalle_lotes.map((lote, indice) => (
                  <div key={lote.id} className={`rounded-xl border p-3 ${divider}`}>
                    <p className={`mb-2 text-sm font-semibold ${strong}`}>Lote {indice + 1}</p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      {[
                        ['cajas', 'Cajas', '1'],
                        ['unidades', 'Unidades', '1'],
                        ['kilos', 'Kilos brutos', '0.01'],
                      ].map(([campo, texto, paso]) => (
                        <label key={campo} className={`text-xs font-semibold uppercase tracking-wide ${label}`}>
                          {texto}
                          <input
                            type="number"
                            required
                            min={campo === 'kilos' ? '0.01' : '1'}
                            step={paso}
                            value={lote[campo]}
                            onChange={(event) => cambiarLoteEdicion(indice, campo, event.target.value)}
                            className={`mt-1 w-full rounded-lg border px-3 py-2.5 text-sm normal-case ${input}`}
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <label className={`block text-xs font-semibold uppercase tracking-wide ${label}`}>
                Observaciones
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={formEdicionIngreso.observaciones}
                  onChange={(event) => setFormEdicionIngreso((actual) => ({
                    ...actual,
                    observaciones: event.target.value,
                  }))}
                  className={`mt-1 w-full resize-y rounded-lg border px-3 py-2.5 text-sm normal-case ${input}`}
                />
              </label>

              {resumenEdicion && (
                <div className={`grid grid-cols-2 gap-3 rounded-xl border p-4 text-xs sm:grid-cols-3 ${divider}`}>
                  <p className={muted}>Cajas<strong className={`mt-1 block text-base ${strong}`}>{resumenEdicion.cajas}</strong></p>
                  <p className={muted}>Unidades<strong className={`mt-1 block text-base ${strong}`}>{resumenEdicion.unidades}</strong></p>
                  <p className={muted}>Kilos brutos<strong className={`mt-1 block text-base ${strong}`}>{resumenEdicion.kilos.toFixed(2)} kg</strong></p>
                  <p className={muted}>Peso Neto 1<strong className={`mt-1 block text-base ${strong}`}>{resumenEdicion.pesoNeto.toFixed(2)} kg</strong></p>
                  <p className={muted}>Monto recalculado<strong className="mt-1 block text-base text-emerald-500">Bs {resumenEdicion.monto.toFixed(2)}</strong></p>
                </div>
              )}

              <p className={`rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs ${darkMode ? 'text-amber-200' : 'text-amber-800'}`}>
                Las fotos y firmas no se modifican. El inventario y el monto se recalcularán al guardar.
                Los ingresos con devolución confirmada, de semanas cerradas o archivadas no se pueden editar.
              </p>

              {errorEdicion && (
                <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">
                  {errorEdicion}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={cerrarEdicionIngreso}
                  disabled={guardandoEdicionId === ingresoEnEdicion.id}
                  className={`rounded-xl border px-4 py-2.5 text-sm font-semibold disabled:opacity-40 ${input}`}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={guardandoEdicionId === ingresoEnEdicion.id}
                  className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {guardandoEdicionId === ingresoEnEdicion.id ? 'Guardando...' : 'Guardar cambios'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {devolucionSeleccionada && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget && procesandoDevolucionId !== devolucionSeleccionada.id) {
              cerrarModalDevolucion();
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-devolucion-titulo"
            className={`w-full max-w-xl rounded-2xl border p-5 shadow-2xl md:p-6 ${card}`}
          >
            <div className={`mb-4 flex items-start justify-between gap-3 border-b pb-3 ${divider}`}>
              <div>
                <h2 id="modal-devolucion-titulo" className={`text-lg font-bold ${strong}`}>Registrar devolución</h2>
                <p className={`mt-1 text-sm ${muted}`}>
                  Recibo {devolucionSeleccionada.numero_recibo} · Peso Neto 1 original:{' '}
                  {Number(devolucionSeleccionada.peso_neto_1).toFixed(2)} kg
                </p>
              </div>
              <button
                type="button"
                onClick={cerrarModalDevolucion}
                disabled={procesandoDevolucionId === devolucionSeleccionada.id}
                aria-label="Cerrar modal de devolución"
                className={`rounded-lg border p-2 disabled:opacity-40 ${input}`}
              >
                <X size={17} />
              </button>
            </div>

            <form onSubmit={guardarDevolucionModal} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className={`text-xs font-semibold uppercase tracking-wide ${label}`}>
                  Unidades devueltas
                  <input
                    type="number"
                    required
                    min="1"
                    max={devolucionSeleccionada.unidades}
                    step="1"
                    value={formDevolucion.unidades}
                    onChange={(event) => setFormDevolucion((actual) => ({ ...actual, unidades: event.target.value }))}
                    className={`mt-1 w-full rounded-lg border px-3 py-2.5 text-sm normal-case ${input}`}
                  />
                </label>
                <label className={`text-xs font-semibold uppercase tracking-wide ${label}`}>
                  Kilos devueltos
                  <input
                    type="number"
                    required
                    min="0.01"
                    max={devolucionSeleccionada.kilos}
                    step="0.01"
                    value={formDevolucion.kilos}
                    onChange={(event) => setFormDevolucion((actual) => ({ ...actual, kilos: event.target.value }))}
                    className={`mt-1 w-full rounded-lg border px-3 py-2.5 text-sm normal-case ${input}`}
                  />
                </label>
                <label className={`text-xs font-semibold uppercase tracking-wide ${label}`}>
                  Cajas devueltas
                  <input
                    type="number"
                    required
                    min="0"
                    max={devolucionSeleccionada.total_cajas}
                    step="1"
                    value={formDevolucion.cajas}
                    onChange={(event) => setFormDevolucion((actual) => ({ ...actual, cajas: event.target.value }))}
                    className={`mt-1 w-full rounded-lg border px-3 py-2.5 text-sm normal-case ${input}`}
                  />
                </label>
              </div>

              <FotosObservaciones
                fotos={fotosDevolucion}
                onCambio={setFotosDevolucion}
                etiqueta="Fotos de devolución"
                maximo={4}
                theme={{ borde: input, texto: label, tenue: muted, hoja: card }}
                onError={(texto) => setMensaje({ tipo: 'error', texto })}
              />

              <div className={`grid grid-cols-1 gap-3 rounded-xl border p-4 sm:grid-cols-2 ${divider}`}>
                <p className={`text-xs ${muted}`}>
                  Fórmula del Peso Neto Final
                  <strong className={`mt-1 block text-base ${strong}`}>
                    {calculoDevolucion
                      ? `${calculoDevolucion.pesoNeto1.toFixed(2)} - ${calculoDevolucion.pesoNeto2.toFixed(2)} = ${calculoDevolucion.pesoNetoFinal.toFixed(2)} kg`
                      : '—'}
                  </strong>
                </p>
                <p className={`text-xs ${muted}`}>
                  Peso Neto 2 (devolución)
                  <strong className={`mt-1 block text-base ${strong}`}>
                    {calculoDevolucion ? `${calculoDevolucion.pesoNeto2.toFixed(2)} kg` : '—'}
                  </strong>
                </p>
                <p className={`text-xs ${muted}`}>
                  Pago final
                  <strong className={`mt-1 block text-base ${strong}`}>
                    {calculoDevolucion ? `Bs ${calculoDevolucion.montoFinal.toFixed(2)}` : '—'}
                  </strong>
                </p>
                <p className={`text-xs ${muted}`}>
                  Unidades Reales Finales
                  <strong className={`mt-1 block text-base ${strong}`}>
                    {calculoDevolucion ? calculoDevolucion.unidadesFinales : '—'}
                  </strong>
                </p>
              </div>

              {mensaje?.tipo === 'error' && (
                <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">
                  {mensaje.texto}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={cerrarModalDevolucion}
                  disabled={procesandoDevolucionId === devolucionSeleccionada.id}
                  className={`rounded-xl border px-4 py-2.5 text-sm font-semibold disabled:opacity-40 ${input}`}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!devolucionFormValido || procesandoDevolucionId === devolucionSeleccionada.id}
                  className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {procesandoDevolucionId === devolucionSeleccionada.id ? 'Guardando...' : 'Confirmar devolución'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {viendo && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Galería de ${viendo.tipo}`}
          className="fixed inset-0 z-[80] flex flex-col items-center justify-center gap-4 bg-black/90 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) cerrarGaleriaEvidencia();
          }}
        >
          <div className="flex w-full max-w-5xl items-center justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-white">{viendo.tipo}</p>
              <p className="mt-1 text-xs text-slate-300">
                {viendo.fotos[viendo.indice].nombre} · {viendo.indice + 1} de {viendo.fotos.length}
              </p>
            </div>
            <button
              type="button"
              onClick={cerrarGaleriaEvidencia}
              aria-label="Cerrar galería"
              className="rounded-lg bg-white/10 p-2 text-white transition hover:bg-white/20"
            >
              <X size={18} />
            </button>
          </div>
          <div className="flex min-h-0 w-full max-w-5xl flex-1 items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => abrirGaleriaEvidencia(viendo.tipo, viendo.fotos, viendo.indice - 1)}
              disabled={viendo.indice === 0 || viendo.cargando}
              aria-label="Foto anterior"
              className="rounded-full bg-white/10 p-3 text-white transition hover:bg-white/20 disabled:opacity-30"
            >
              <ChevronLeft size={22} />
            </button>
            {viendo.cargando ? (
              <p className="text-sm font-semibold text-white">Cargando foto...</p>
            ) : (
              <img
                src={viendo.url}
                alt={viendo.fotos[viendo.indice].nombre}
                onTouchStart={iniciarDeslizamientoGaleria}
                onTouchEnd={terminarDeslizamientoGaleria}
                onTouchCancel={() => { deslizamientoGaleriaRef.current = null; }}
                className="max-h-[78vh] max-w-[calc(100%-5rem)] touch-pan-y rounded-xl bg-white object-contain shadow-2xl"
              />
            )}
            <button
              type="button"
              onClick={() => abrirGaleriaEvidencia(viendo.tipo, viendo.fotos, viendo.indice + 1)}
              disabled={viendo.indice === viendo.fotos.length - 1 || viendo.cargando}
              aria-label="Foto siguiente"
              className="rounded-full bg-white/10 p-3 text-white transition hover:bg-white/20 disabled:opacity-30"
            >
              <ChevronRight size={22} />
            </button>
          </div>
          {viendo.fotos.length > 1 && (
            <p className="text-center text-xs text-slate-400 sm:hidden">Desliza para cambiar de foto</p>
          )}
        </div>
      )}
    </div>
  );
}
