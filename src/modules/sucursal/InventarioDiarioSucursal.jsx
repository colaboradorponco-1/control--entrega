import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, Archive, Boxes, CheckCircle, Clock3, Download, Search,
  Loader2, Plus, Printer, RefreshCw, Save, X,
} from 'lucide-react';
import { supabase } from '../../config/supabaseClient';
import ModalConfirmar from '../../components/ModalConfirmar';
import { TIPOS_ARCHIVO_PERSONAL } from '../../repositories/archivoPersonalRepository';
import { useArchivoPersonal } from '../../hooks/useArchivoPersonal';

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

const horaActual = () => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/La_Paz',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
}).format(new Date());

const normalizarFila = (data) => (Array.isArray(data) ? data[0] : data);

const normalizarIngresoManual = (valor) => {
  const numero = Number(valor);
  return Number.isFinite(numero) && numero >= 0 ? Math.trunc(numero) : 0;
};

export default function InventarioDiarioSucursal({ sucursalId, nombreSucursal, darkMode }) {
  const [fecha, setFecha] = useState(fechaHoyBolivia());
  const [inventario, setInventario] = useState(null);
  const [historial, setHistorial] = useState([]);
  const [planillasPendientes, setPlanillasPendientes] = useState([]);
  const [pollosCrudos, setPollosCrudos] = useState('');
  const [ingresoUnidades, setIngresoUnidades] = useState('');
  const [ingresoManualGuardado, setIngresoManualGuardado] = useState(0);
  const [observacionesProducto, setObservacionesProducto] = useState('');
  const [horaCorte, setHoraCorte] = useState(horaActual());
  const [observaciones, setObservaciones] = useState('');
  const [filtroDesde, setFiltroDesde] = useState('');
  const [filtroHasta, setFiltroHasta] = useState('');
  const [busquedaHistorial, setBusquedaHistorial] = useState('');
  const [filtroEstadoHistorial, setFiltroEstadoHistorial] = useState('todos');
  const [bandejaHistorial, setBandejaHistorial] = useState('activos');
  const archivoPersonal = useArchivoPersonal(TIPOS_ARCHIVO_PERSONAL.INVENTARIOS_SUCURSAL);
  const [mostrarPlanilla, setMostrarPlanilla] = useState(false);
  const [confirmar, setConfirmar] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState(null);

  const cargar = useCallback(async ({
    silencioso = false,
    conservarEdicion = false,
    confirmarActualizacion = false,
  } = {}) => {
    try {
      if (!silencioso) setCargando(true);
      const [actual, registros, pendientes] = await Promise.all([
        supabase
          .from('inventario_sucursal')
          .select('*')
          .eq('sucursal_id', sucursalId)
          .eq('fecha', fecha)
          .maybeSingle(),
        supabase
          .from('inventario_sucursal')
          .select('id, fecha, pollos_crudos, pollos_crudos_contados, pollos_crudos_iniciales, pollos_recibidos, pollos_ingreso_manual, pollos_recibidos_en_conteo, conteo_guardado_en, actualizado_por_nombre, hora_corte, cerrado_en')
          .eq('sucursal_id', sucursalId)
          .not('hora_corte', 'is', null)
          .order('fecha', { ascending: false })
          .limit(60),
        supabase
          .from('inventario_sucursal')
          .select('id, fecha, pollos_crudos, pollos_crudos_contados, pollos_crudos_iniciales, pollos_recibidos, pollos_ingreso_manual, pollos_recibidos_en_conteo, conteo_guardado_en, actualizado_por_nombre, hora_corte, cerrado_en')
          .eq('sucursal_id', sucursalId)
          .not('hora_corte', 'is', null)
          .is('cerrado_en', null)
          .order('fecha', { ascending: true }),
      ]);
      if (actual.error) throw actual.error;
      if (registros.error) throw registros.error;
      if (pendientes.error) throw pendientes.error;

      setInventario(actual.data);
      setHistorial(registros.data || []);
      setPlanillasPendientes(pendientes.data || []);
      if (!silencioso && !conservarEdicion) {
        setPollosCrudos(actual.data
          ? String(actual.data.pollos_crudos_contados ?? (actual.data.cerrado_en ? actual.data.pollos_crudos : ''))
          : '');
        setObservaciones(actual.data?.observaciones || '');
        setObservacionesProducto(actual.data?.observaciones_producto || '');
        const ajusteGuardado = normalizarIngresoManual(actual.data?.pollos_ingreso_manual);
        setIngresoManualGuardado(ajusteGuardado);
        setIngresoUnidades(String(ajusteGuardado));
      }
      setMensaje(confirmarActualizacion
        ? { tipo: 'exito', texto: 'Datos del inventario actualizados.' }
        : null);
      return true;
    } catch (error) {
      setMensaje({ tipo: 'error', texto: error.message || 'No se pudo cargar el inventario diario.' });
      return false;
    } finally {
      if (!silencioso) setCargando(false);
    }
  }, [fecha, sucursalId]);

  useEffect(() => {
    cargar();
    const canal = supabase
      .channel(`inventario-sucursal-${sucursalId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'inventario_sucursal',
          filter: `sucursal_id=eq.${sucursalId}`,
        },
        () => cargar({ silencioso: true }),
      )
      .subscribe();

    return () => { supabase.removeChannel(canal); };
  }, [cargar, sucursalId]);

  const hoy = fechaHoyBolivia();
  const ingresoManualPendiente = Number(ingresoUnidades) || 0;
  const ingresosAutomaticos = Math.max(
    (Number(inventario?.pollos_recibidos) || 0)
      - (Number(inventario?.pollos_ingreso_manual) || 0),
    0,
  );
  const saldoInicialDisponible = (Number(inventario?.pollos_crudos_iniciales) || 0)
    + ingresosAutomaticos;
  const disponible = saldoInicialDisponible + ingresoManualPendiente;
  const contado = Number(pollosCrudos) || 0;
  const cerrado = Boolean(inventario?.cerrado_en);
  const conteoGuardado = Boolean(
    pollosCrudos !== ''
      && inventario?.conteo_guardado_en
      && Number(inventario.pollos_crudos_contados ?? inventario.pollos_crudos) === contado,
  );
  const disponibleAlGuardar = (Number(inventario?.pollos_crudos_iniciales) || 0)
    + ingresosAutomaticos
    + (Number(inventario?.pollos_ingreso_manual) || 0);
  const disponibleParaConteo = conteoGuardado
    ? Number(inventario?.pollos_recibidos_en_conteo ?? disponibleAlGuardar)
    : disponible;
  const diferencia = pollosCrudos === ''
    ? null
    : contado - disponibleParaConteo;
  const iniciado = Boolean(inventario?.hora_corte);
  const esHoy = fecha === hoy;
  const fechaVisible = useMemo(
    () => new Date(`${fecha}T12:00:00`).toLocaleDateString('es-BO'),
    [fecha],
  );
  const horaVisible = inventario?.hora_corte
    ? String(inventario.hora_corte).slice(0, 5)
    : '—';
  const historialVisible = useMemo(() => {
    const termino = busquedaHistorial.trim().toLocaleLowerCase('es-BO');
    return historial.filter((registro) => {
      if (bandejaHistorial === 'activos' && archivoPersonal.ids.has(String(registro.id))) return false;
      if (bandejaHistorial === 'personales' && !archivoPersonal.ids.has(String(registro.id))) return false;
      if (filtroDesde && registro.fecha < filtroDesde) return false;
      if (filtroHasta && registro.fecha > filtroHasta) return false;
      if (filtroEstadoHistorial === 'abiertos' && registro.cerrado_en) return false;
      if (filtroEstadoHistorial === 'cerrados' && !registro.cerrado_en) return false;
      if (!termino) return true;
      const conteo = registro.pollos_crudos_contados ?? (registro.cerrado_en ? registro.pollos_crudos : '');
      return `pollo crudo ${registro.fecha} ${nombreSucursal || ''} ${registro.actualizado_por_nombre || ''} ${conteo ?? ''}`
        .toLocaleLowerCase('es-BO')
        .includes(termino);
    });
  }, [archivoPersonal.ids, bandejaHistorial, busquedaHistorial, filtroDesde, filtroHasta, filtroEstadoHistorial, historial, nombreSucursal]);
  const planillaPendienteAnterior = planillasPendientes.find((registro) => registro.fecha < hoy);
  const puedeResolverPendiente = !esHoy && iniciado && !cerrado;
  const puedeEditarConteo = !cerrado && (esHoy || puedeResolverPendiente);

  const iniciarInventario = async () => {
    if (!horaCorte) {
      setMensaje({ tipo: 'error', texto: 'Indica la hora de corte.' });
      return;
    }
    try {
      setGuardando(true);
      const { data, error } = await supabase.rpc('iniciar_planilla_inventario_sucursal', {
        p_hora_corte: horaCorte,
        p_observaciones: observaciones.trim() || null,
      });
      if (error) throw error;
      const fila = normalizarFila(data);
      setInventario(fila);
      setPollosCrudos(String(fila?.pollos_crudos_contados ?? (fila?.cerrado_en ? fila.pollos_crudos : '')));
      setObservaciones(fila?.observaciones || '');
      setObservacionesProducto(fila?.observaciones_producto || '');
      const ajusteGuardado = Number(fila?.pollos_ingreso_manual) || 0;
      setIngresoManualGuardado(ajusteGuardado);
      setIngresoUnidades(String(ajusteGuardado));
      setMostrarPlanilla(true);
      setMensaje({ tipo: 'exito', texto: 'Inventario del día iniciado.' });
      await cargar({ silencioso: true });
    } catch (error) {
      setMensaje({ tipo: 'error', texto: error.message || 'No se pudo iniciar el inventario.' });
    } finally {
      setGuardando(false);
    }
  };

  const guardarConteo = async (cerrar = false) => {
    const crudos = pollosCrudos === '' ? null : Number(pollosCrudos);
    const ingresoManualNuevo = ingresoUnidades === '' ? 0 : Number(ingresoUnidades);
    if ((cerrar && crudos === null) || (crudos !== null && (!Number.isInteger(crudos) || crudos < 0))) {
      setMensaje({ tipo: 'error', texto: 'Ingresa una cantidad entera igual o mayor que cero.' });
      return false;
    }
    if (!Number.isInteger(ingresoManualNuevo) || ingresoManualNuevo < 0) {
      setMensaje({ tipo: 'error', texto: 'El ingreso manual debe ser un número entero igual o mayor que cero.' });
      return false;
    }

    try {
      setGuardando(true);
      const { data, error } = cerrar && puedeResolverPendiente
        ? await supabase.rpc('cerrar_planilla_inventario_sucursal_pendiente', {
          p_inventario_id: inventario.id,
          p_pollos_crudos: crudos,
          p_ingreso_manual: ingresoManualNuevo,
          p_observaciones_producto: observacionesProducto.trim() || null,
          p_observaciones: observaciones.trim() || null,
        })
        : await supabase.rpc('guardar_conteo_inventario_crudo_sucursal', {
          p_pollos_crudos: crudos,
          p_ingreso_manual: ingresoManualNuevo,
          p_observaciones_producto: observacionesProducto.trim() || null,
          p_cerrar: cerrar,
          p_observaciones: observaciones.trim() || null,
        });
      if (error) throw error;
      const fila = normalizarFila(data);
      setInventario(fila);
      setPollosCrudos(fila?.pollos_crudos_contados == null ? '' : String(fila.pollos_crudos_contados));
      const ajusteGuardado = Number(fila?.pollos_ingreso_manual) || 0;
      setIngresoManualGuardado(ajusteGuardado);
      setIngresoUnidades(String(ajusteGuardado));
      setObservaciones(fila?.observaciones || '');
      setObservacionesProducto(fila?.observaciones_producto || '');
      setMensaje({
        tipo: 'exito',
        texto: cerrar
          ? puedeResolverPendiente
            ? 'Inventario pendiente cerrado. Su conteo final será el saldo inicial del siguiente día.'
            : 'Inventario cerrado y ajuste registrado.'
          : crudos === null
            ? 'Borrador guardado sin ajustar el stock.'
            : 'Conteo guardado sin ajustar el stock.',
      });
      await cargar({ silencioso: true });
      return true;
    } catch (error) {
      setMensaje({ tipo: 'error', texto: error.message || 'No se pudo guardar el conteo.' });
      return false;
    } finally {
      setGuardando(false);
    }
  };

  const cerrarGuardandoConteo = async () => {
    if (inventario) {
      setPollosCrudos(
        inventario.pollos_crudos_contados == null
          ? ''
          : String(inventario.pollos_crudos_contados),
      );
      setObservaciones(inventario.observaciones || '');
      setObservacionesProducto(inventario.observaciones_producto || '');
      const ajusteGuardado = Number(inventario.pollos_ingreso_manual) || 0;
      setIngresoManualGuardado(ajusteGuardado);
      setIngresoUnidades(String(ajusteGuardado));
    }
    setFecha(fechaHoyBolivia());
    setInventario(null);
    setMostrarPlanilla(false);
  };

  const abrirPlanilla = async (registro) => {
    try {
      setCargando(true);
      setMensaje(null);
      const { data, error } = await supabase
        .from('inventario_sucursal')
        .select('*')
        .eq('sucursal_id', sucursalId)
        .eq('fecha', registro.fecha)
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('No se encontró la planilla seleccionada.');

      setFecha(data.fecha);
      setInventario(data);
      setPollosCrudos(data.pollos_crudos_contados == null
        ? (data.cerrado_en ? String(data.pollos_crudos) : '')
        : String(data.pollos_crudos_contados));
      const ajusteGuardado = Number(data?.pollos_ingreso_manual) || 0;
      setIngresoManualGuardado(ajusteGuardado);
      setIngresoUnidades(String(ajusteGuardado));
      setObservaciones(data.observaciones || '');
      setObservacionesProducto(data.observaciones_producto || '');
      setHoraCorte(data.hora_corte ? String(data.hora_corte).slice(0, 5) : horaActual());
      setMostrarPlanilla(true);
    } catch (error) {
      setMensaje({ tipo: 'error', texto: error.message || 'No se pudo abrir la planilla.' });
    } finally {
      setCargando(false);
    }
  };

  const cambiarArchivoPersonal = async (registro, archivar) => {
    try {
      setGuardando(true);
      if (archivar) await archivoPersonal.archivar(registro.id);
      else await archivoPersonal.restaurar(registro.id);
      setMensaje({
        tipo: 'exito',
        texto: archivar ? 'Inventario oculto solo para tu cuenta.' : 'Inventario restaurado en tu vista.',
      });
    } catch (error) {
      setMensaje({ tipo: 'error', texto: error.message || 'No se pudo actualizar tu archivo personal.' });
    } finally {
      setGuardando(false);
    }
  };

  const solicitarCerrarDia = () => {
    setConfirmar({
      titulo: puedeResolverPendiente ? '¿Cerrar el inventario pendiente?' : '¿Cerrar el inventario de hoy?',
      mensaje: puedeResolverPendiente
        ? 'El conteo final quedará bloqueado y se usará como saldo inicial del siguiente inventario. Esta acción no se puede deshacer desde esta pantalla.'
        : 'El conteo quedará bloqueado y la diferencia se aplicará al stock. Esta acción no se puede deshacer desde esta pantalla.',
      labelConfirmar: puedeResolverPendiente ? 'Cerrar pendiente' : 'Cerrar y ajustar stock',
      variante: 'warning',
      onConfirmar: async () => {
        setConfirmar(null);
        await guardarConteo(true);
      },
    });
  };

  const exportar = () => {
    if (!inventario) return;
    const conteoExportado = pollosCrudos === '' ? '' : contado;
    const filas = [
      ['Fecha', 'Hora de corte', 'Producto', 'Unidad', 'Saldo inicial', 'Ingreso manual', 'Disponible teórico', 'Conteo físico', 'Diferencia (conteo - disponible)', 'Observaciones'],
      [
        fecha,
        horaVisible,
        'Pollo crudo',
        'unidad',
        saldoInicialDisponible,
        inventario.pollos_ingreso_manual || 0,
        disponibleParaConteo,
        conteoExportado,
        conteoExportado === '' ? '' : Number(conteoExportado) - disponibleParaConteo,
        inventario.observaciones_producto || '',
      ],
    ];
    filas[0].push('Observaciones generales');
    filas[1].push(inventario.observaciones || '');
    const contenido = filas.map((fila) => fila.map((celda) => `"${String(celda).replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(new Blob([`\uFEFF${contenido}`], { type: 'text/csv;charset=utf-8' }));
    enlace.download = `inventario-sucursal-${fecha}.csv`;
    enlace.click();
    URL.revokeObjectURL(enlace.href);
  };

  const card = 'inventario-glass';
  const muted = 'inventario-text-muted';
  const texto = 'inventario-text-strong';
  const input = 'inventario-glass-control';
  const accion = 'inventario-brand-primary inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
  const secundario = `inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold transition disabled:opacity-50 ${input}`;

  if (cargando && !inventario && !historial.length) {
    return (
      <div className={`${card} flex items-center justify-center gap-2 rounded-2xl border p-10 ${muted}`}>
        <Loader2 size={18} className="animate-spin" /> Cargando inventario diario...
      </div>
    );
  }

  return (
    <section className={`inventario-aero-panel ${card} overflow-hidden rounded-2xl border`}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-inherit p-4">
        <div className="flex items-center gap-3">
          <span className="inventario-brand-icon rounded-xl p-2"><Boxes size={20} /></span>
          <div>
            <h2 className={`text-base font-black ${texto}`}>{mostrarPlanilla ? 'Planilla de inventario diario de pollo crudo' : 'Inventarios diarios'}</h2>
            <p className={`text-xs ${muted}`}>{nombreSucursal || 'Mi sucursal'}{mostrarPlanilla ? ` · ${fechaVisible}` : ''}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mostrarPlanilla && inventario && (iniciado || !esHoy) && (
            <span className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold ${
              cerrado ? 'bg-[#FCC302]/25 text-[#0C0908] dark:text-[#FCC302]' : 'bg-[#424243]/10 text-[#424243] dark:text-white'
            }`}>
              {cerrado ? <CheckCircle size={14} /> : <Clock3 size={14} />}
              {cerrado ? 'Cerrado' : 'Abierto'} · corte {horaVisible}
            </span>
          )}
          <button
            type="button"
            onClick={() => cargar({ conservarEdicion: true, confirmarActualizacion: true })}
            disabled={cargando || guardando}
            className={secundario}
          >
            <RefreshCw size={14} className={cargando ? 'animate-spin' : ''} /> Actualizar datos
          </button>
          {mostrarPlanilla && (
            <button
              type="button"
              onClick={cerrarGuardandoConteo}
              disabled={guardando}
              className={secundario}
              aria-label="Cerrar planilla sin guardar cambios nuevos"
              title="Cerrar sin guardar los cambios nuevos"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </header>

      {mensaje && (
        <p className={`mx-4 mt-4 rounded-lg border px-3 py-2 text-sm ${
          mensaje.tipo === 'error'
            ? 'border-[#CF141D]/30 bg-[#CF141D]/10 text-[#CF141D]'
            : 'border-[#FCC302]/40 bg-[#FCC302]/15 text-[#424243] dark:text-[#FCC302]'
        }`}>
          {mensaje.texto}
        </p>
      )}
      {archivoPersonal.error && (
        <p role="alert" className="mx-4 mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
          No se pudo cargar tu archivo personal. Ejecuta supabase/ARCHIVO_PERSONAL_HISTORIALES.sql.
        </p>
      )}

      {(!inventario || !iniciado) && esHoy && !mostrarPlanilla && (
        <div className={`m-4 flex flex-wrap items-end justify-between gap-4 rounded-xl border-l-4 border-[#FCC302] p-4 shadow-sm ${card}`}>
          {planillaPendienteAnterior && (
            <div className="inventario-brand-note flex w-full flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm" role="alert">
              <p>
                El inventario del {new Date(`${planillaPendienteAnterior.fecha}T12:00:00`).toLocaleDateString('es-BO')} sigue abierto.
                Ciérralo antes de iniciar el de hoy; su borrador no se usará como saldo final.
              </p>
              <button
                type="button"
                onClick={() => abrirPlanilla(planillaPendienteAnterior)}
                disabled={cargando || guardando}
                className={secundario}
              >
                <Boxes size={14} /> Resolver inventario pendiente
              </button>
            </div>
          )}
          <div className="min-w-[220px] flex-1">
            <h3 className={`font-black ${texto}`}>Planilla de Inventario Diario de Pollo Crudo</h3>
            <p className={`mt-1 max-w-2xl text-xs ${muted}`}>
              Iníciala una vez al día. El saldo inicial viene del último cierre; el conteo físico solo cambia el saldo cuando cierras.
            </p>
          </div>
          <label className="inventario-brand-kicker text-xs font-semibold">
            Hora de corte
            <input type="time" value={horaCorte} onChange={(event) => setHoraCorte(event.target.value)} className={`mt-1 block min-w-36 rounded-lg border px-3 py-2 text-sm ${input}`} />
          </label>
          <button type="button" onClick={iniciarInventario} disabled={guardando || Boolean(planillaPendienteAnterior)} className={`${accion} min-h-10`}>
            {guardando ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            Iniciar inventario del día
          </button>
          <label className={`w-full text-xs font-semibold ${muted}`}>
            Observaciones generales (opcional)
            <input value={observaciones} onChange={(event) => setObservaciones(event.target.value)} maxLength={500} placeholder="Novedad de apertura, si hay" className={`mt-1 block w-full rounded-lg border px-3 py-2 text-sm font-normal ${input}`} />
          </label>
        </div>
      )}

      {!inventario && !esHoy && (
        !mostrarPlanilla && <p className={`m-4 rounded-lg bg-slate-500/5 p-4 text-sm ${muted}`}>
          No hay una planilla guardada para esta fecha. Los inventarios anteriores se conservan en el historial y no se pueden iniciar retroactivamente.
        </p>
      )}

      {!mostrarPlanilla && inventario && iniciado && esHoy && (
        <div className={`m-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${card}`}>
          <div>
            <h3 className={`font-black ${texto}`}>Planilla de hoy guardada</h3>
            <p className={`mt-1 text-xs ${muted}`}>
              {inventario.cerrado_en
                ? `Cerrada · conteo: ${inventario.pollos_crudos_contados ?? inventario.pollos_crudos}`
                : inventario.conteo_guardado_en
                  ? `Borrador guardado · conteo: ${inventario.pollos_crudos_contados}`
                  : 'Borrador guardado · conteo pendiente'}
            </p>
          </div>
          <button type="button" onClick={() => abrirPlanilla({ fecha })} disabled={cargando} className={accion}>
            {cargando ? <Loader2 size={14} className="animate-spin" /> : <Boxes size={14} />}
            Abrir planilla
          </button>
        </div>
      )}

      {mostrarPlanilla && inventario && (iniciado || !esHoy) && (
        <>
          <div className="inventario-brand-note mx-4 mt-4 rounded-xl border p-3 text-xs">
            <p className={`font-bold ${texto}`}>
              {puedeResolverPendiente ? 'Cierre del inventario pendiente' : 'Cómo llenar la planilla'}
            </p>
            <p className="mt-1">
              {puedeResolverPendiente
              ? 'El saldo inicial disponible ya incluye el saldo anterior y las recepciones confirmadas. Cuenta físicamente el pollo y cierra la planilla; el conteo será el saldo inicial del siguiente día.'
              : 'El saldo inicial disponible ya incluye las recepciones confirmadas. El ingreso manual se suma para calcular el disponible. Al cerrar, el conteo físico será el saldo inicial del siguiente día.'}
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
            <div className={`min-w-0 rounded-xl border p-4 ${darkMode ? 'border-slate-700 bg-slate-900/50' : 'border-gray-200 bg-white/70'}`}>
              <p className={`text-xs font-bold uppercase tracking-wide ${muted}`}>Saldo inicial disponible</p>
              <p className={`mt-2 text-2xl font-black tabular-nums ${texto}`}>{saldoInicialDisponible} <span className="text-sm font-semibold">pollos</span></p>
            </div>

            <div className={`min-w-0 rounded-xl border p-4 ${darkMode ? 'border-slate-700 bg-slate-900/50' : 'border-gray-200 bg-white/70'}`}>
              <label htmlFor="ingreso-manual-pollos" className={`text-xs font-bold uppercase tracking-wide ${muted}`}>Ingreso manual</label>
              <div className="mt-2 flex items-center gap-2">
                <input
                  id="ingreso-manual-pollos"
                  type="number"
                  min="0"
                  step="1"
                  value={ingresoUnidades}
                  disabled={!puedeEditarConteo}
                  onChange={(event) => {
                    const valor = event.target.value;
                    if (valor === '') {
                      setIngresoUnidades('');
                      return;
                    }

                    const numero = Number(valor);
                    if (!Number.isFinite(numero)) return;
                    setIngresoUnidades(String(Math.max(0, Math.trunc(numero))));
                  }}
                  placeholder="0"
                  className={`min-w-0 flex-1 rounded-lg border px-3 py-2 text-right text-sm font-semibold disabled:opacity-60 ${input}`}
                />
                {Number(ingresoUnidades) !== ingresoManualGuardado && !cerrado && esHoy && (
                  <button
                    type="button"
                    onClick={() => setIngresoUnidades(String(ingresoManualGuardado))}
                    className={`shrink-0 rounded-md border p-2 ${input}`}
                    aria-label="Restablecer ingreso manual guardado"
                    title="Restablecer ingreso manual guardado"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              <p className={`mt-1 text-right text-[10px] ${muted}`}>
                Guardado: {Number(inventario.pollos_ingreso_manual) || 0}
              </p>
            </div>

            <div className={`min-w-0 rounded-xl border p-4 ${darkMode ? 'border-slate-700 bg-slate-900/50' : 'border-gray-200 bg-white/70'}`}>
              <p className={`text-xs font-bold uppercase tracking-wide ${muted}`}>Disponible teórico</p>
              <p className={`mt-2 text-2xl font-black tabular-nums ${texto}`}>{disponible} <span className="text-sm font-semibold">pollos</span></p>
            </div>

            <div className={`min-w-0 rounded-xl border p-4 ${darkMode ? 'border-slate-700 bg-slate-900/50' : 'border-gray-200 bg-white/70'}`}>
              <label htmlFor="conteo-fisico-pollos" className={`text-xs font-bold uppercase tracking-wide ${muted}`}>Conteo físico</label>
              <input
                id="conteo-fisico-pollos"
                type="number"
                min="0"
                step="1"
                value={pollosCrudos}
                disabled={!puedeEditarConteo}
                onChange={(event) => setPollosCrudos(event.target.value)}
                className={`mt-2 w-full rounded-lg border px-3 py-2 text-right text-lg font-semibold disabled:opacity-60 ${input}`}
              />
            </div>

            <div className={`min-w-0 rounded-xl border p-4 ${darkMode ? 'border-slate-700 bg-slate-900/50' : 'border-gray-200 bg-white/70'}`}>
              <p className={`text-xs font-bold uppercase tracking-wide ${muted}`}>Diferencia</p>
              <p className={`mt-2 text-xl font-black tabular-nums ${
                diferencia > 0 ? 'text-[#424243] dark:text-[#FCC302]' : diferencia < 0 ? 'text-[#CF141D]' : texto
              }`}>
                {diferencia === null ? '—' : diferencia > 0 ? `+${diferencia} sobrante` : diferencia < 0 ? `${Math.abs(diferencia)} faltante` : 'Cuadra'}
              </p>
              <p className={`mt-1 flex items-center gap-1.5 text-xs ${
                diferencia < 0 ? 'text-[#CF141D]' : diferencia > 0 ? 'text-amber-600 dark:text-[#FCC302]' : muted
              }`}>
                {diferencia > 0 || diferencia < 0
                  ? <AlertCircle size={13} />
                  : diferencia === null ? <Clock3 size={13} /> : <CheckCircle size={13} />}
                {diferencia > 0
                  ? 'Conteo mayor al disponible'
                  : diferencia === null
                    ? 'Conteo pendiente'
                    : diferencia < 0
                      ? 'Conteo menor al disponible'
                      : cerrado ? 'Stock ajustado al cierre'
                        : conteoGuardado ? 'Conteo guardado, sin ajustar'
                          : 'Conteo pendiente de guardar'}
              </p>
            </div>

            <div className={`min-w-0 rounded-xl border p-4 ${darkMode ? 'border-slate-700 bg-slate-900/50' : 'border-gray-200 bg-white/70'}`}>
              <label htmlFor="observaciones-pollo-crudo" className={`text-xs font-bold uppercase tracking-wide ${muted}`}>Observaciones del pollo</label>
              <input
                id="observaciones-pollo-crudo"
                value={observacionesProducto}
                onChange={(event) => setObservacionesProducto(event.target.value)}
                disabled={!puedeEditarConteo}
                maxLength={300}
                placeholder="Anota una observación"
                className={`mt-2 w-full min-w-0 rounded-lg border px-3 py-2 text-sm disabled:opacity-60 ${input}`}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3 border-t border-inherit p-4">
            <label className={`min-w-[240px] flex-1 text-xs font-semibold ${muted}`}>
              Observaciones generales
              <textarea value={observaciones} onChange={(event) => setObservaciones(event.target.value)} disabled={!puedeEditarConteo} maxLength={500} rows={2} placeholder="Anota novedades del inventario" className={`mt-1 block w-full resize-y rounded-lg border px-3 py-2 text-sm font-normal disabled:opacity-60 ${input}`} />
            </label>
            {inventario.cerrado_en ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-1.5 rounded-lg bg-[#FCC302]/20 px-3 py-2 text-xs font-bold text-[#0C0908] dark:text-[#FCC302]">
                  <CheckCircle size={14} /> Cierre confirmado
                </span>
              </div>
            ) : esHoy || puedeResolverPendiente ? (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={exportar} className={secundario}><Download size={14} /> Exportar planilla</button>
                <button type="button" onClick={() => window.print()} className={secundario}><Printer size={14} /> Imprimir planilla</button>
                {esHoy && (
                  <button type="button" onClick={() => guardarConteo(false)} disabled={guardando} className={secundario}>
                    {guardando ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                    Guardar conteo
                  </button>
                )}
                <button
                  type="button"
                  onClick={solicitarCerrarDia}
                  disabled={guardando}
                  className={accion}
                  title={puedeResolverPendiente ? 'Cerrar el día pendiente y continuar con su conteo final' : 'Cerrar el día y aplicar el ajuste al stock'}
                >
                  {guardando ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
                  {puedeResolverPendiente ? 'Cerrar inventario pendiente' : 'Cerrar día y ajustar stock'}
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={exportar} className={secundario}><Download size={14} /> Exportar planilla</button>
                <button type="button" onClick={() => window.print()} className={secundario}><Printer size={14} /> Imprimir planilla</button>
              </div>
            )}
          </div>
          <p className={`px-4 pb-4 text-xs ${muted}`}>
            La diferencia entre disponible e inventario final se registra como ajuste únicamente al cerrar el día. Archivar desde Inventario general solo oculta/organiza el registro; no cambia el saldo.
          </p>
        </>
      )}

      {!mostrarPlanilla && <footer className="border-t border-inherit p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className={`text-sm font-bold ${texto}`}>Historial de inventarios</h3>
          <span className={`text-xs ${muted}`}>Últimos {historial.length} registros</span>
        </div>
        {historial.length ? (
          <>
            <div className="mb-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setBandejaHistorial('activos')}
                className={`rounded-lg border px-3 py-2 text-xs font-bold transition ${
                  bandejaHistorial === 'activos'
                    ? 'border-[#FCC302] bg-[#FCC302] text-[#0C0908]'
                    : 'border-inherit text-slate-500 hover:bg-slate-500/10'
                }`}
              >
                Mi bandeja ({historial.filter((registro) => !archivoPersonal.ids.has(String(registro.id))).length})
              </button>
              <button
                type="button"
                onClick={() => setBandejaHistorial('personales')}
                className={`rounded-lg border px-3 py-2 text-xs font-bold transition ${
                  bandejaHistorial === 'personales'
                    ? 'border-amber-500 bg-amber-500 text-white'
                    : 'border-inherit text-slate-500 hover:bg-slate-500/10'
                }`}
              >
                Mi papelera ({historial.filter((registro) => archivoPersonal.ids.has(String(registro.id))).length})
              </button>
            </div>
            <div className="mb-3 grid gap-2 md:grid-cols-2 xl:grid-cols-[1fr_1fr_1.5fr_1fr_auto_auto]">
              <label className={`text-xs font-semibold ${muted}`}>
                Desde
                <input type="date" value={filtroDesde} max={filtroHasta || hoy} onChange={(event) => setFiltroDesde(event.target.value)} className={`mt-1 block w-full rounded-lg border px-3 py-2 text-sm ${input}`} />
              </label>
              <label className={`text-xs font-semibold ${muted}`}>
                Hasta
                <input type="date" value={filtroHasta} min={filtroDesde} max={hoy} onChange={(event) => setFiltroHasta(event.target.value)} className={`mt-1 block w-full rounded-lg border px-3 py-2 text-sm ${input}`} />
              </label>
              <label className={`text-xs font-semibold ${muted}`}>
                Buscar
                <span className={`mt-1 flex items-center gap-2 rounded-lg border px-3 py-2 ${input}`}>
                  <Search size={14} />
                  <input value={busquedaHistorial} onChange={(event) => setBusquedaHistorial(event.target.value)} placeholder="Producto, fecha o conteo" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
                </span>
              </label>
              <label className={`text-xs font-semibold ${muted}`}>
                Estado
                <select value={filtroEstadoHistorial} onChange={(event) => setFiltroEstadoHistorial(event.target.value)} className={`mt-1 block w-full rounded-lg border px-3 py-2 text-sm ${input}`}>
                  <option value="todos">Todos</option>
                  <option value="abiertos">Abiertos</option>
                  <option value="cerrados">Cerrados</option>
                </select>
              </label>
              <button type="button" onClick={() => { setFiltroDesde(''); setFiltroHasta(''); setBusquedaHistorial(''); setFiltroEstadoHistorial('todos'); }} className={`${secundario} self-end`}>
                Limpiar
              </button>
              <span className={`self-center text-xs ${muted}`}>{historialVisible.length} de {historial.length}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="inventario-responsive-table w-full min-w-[980px] text-left text-xs">
                <thead className="inventario-table-head">
                  <tr>
                    <th className="px-3 py-3">Fecha</th>
                    <th className="px-3 py-3">Producto</th>
                    <th className="px-3 py-3">Sucursal</th>
                    <th className="px-3 py-3">Hora de corte</th>
                    <th className="px-3 py-3">Estado</th>
                    <th className="px-3 py-3 text-right">Conteo físico</th>
                    <th className="px-3 py-3 text-right">Faltan</th>
                    <th className="px-3 py-3 text-right">Sobran</th>
                    <th className="px-3 py-3 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {historialVisible.map((registro) => {
                    const conteo = registro.pollos_crudos_contados ?? (registro.cerrado_en ? registro.pollos_crudos : null);
                    const ingresosSistemaRegistro = Math.max(
                      (Number(registro.pollos_recibidos) || 0)
                        - (Number(registro.pollos_ingreso_manual) || 0),
                      0,
                    );
                    const disponibleRegistroActual = (Number(registro.pollos_crudos_iniciales) || 0)
                      + ingresosSistemaRegistro
                      + (Number(registro.pollos_ingreso_manual) || 0);
                    const disponibleRegistro = registro.conteo_guardado_en
                      ? Number(registro.pollos_recibidos_en_conteo ?? disponibleRegistroActual)
                      : disponibleRegistroActual;
                    const diferenciaRegistro = conteo === null || !registro.conteo_guardado_en
                      ? null
                      : Number(conteo) - disponibleRegistro;
                    return (
                      <tr key={registro.id} className={`border-t border-inherit ${registro.fecha === fecha ? 'bg-[#FCC302]/10' : ''}`}>
                        <td data-label="Fecha" className={`whitespace-nowrap px-3 py-3 ${texto}`}>{new Date(`${registro.fecha}T12:00:00`).toLocaleDateString('es-BO')}</td>
                        <td data-label="Producto" className={`px-3 py-3 font-semibold ${texto}`}>Pollo crudo</td>
                        <td data-label="Sucursal" className={`px-3 py-3 ${muted}`}>{nombreSucursal || 'Mi sucursal'}</td>
                        <td data-label="Hora de corte" className={`px-3 py-3 tabular-nums ${muted}`}>{registro.hora_corte ? String(registro.hora_corte).slice(0, 5) : '—'}</td>
                        <td data-label="Estado" className="px-3 py-3">
                          <span className={`rounded-full px-2 py-1 font-bold ${
                            registro.cerrado_en
                              ? 'bg-[#FCC302]/20 text-[#0C0908] dark:text-[#FCC302]'
                              : registro.conteo_guardado_en
                                ? 'bg-[#424243]/10 text-[#424243] dark:text-white'
                                : 'bg-[#424243]/5 text-[#424243] dark:text-white/70'
                          }`}>
                            {registro.cerrado_en ? 'Cerrado' : registro.conteo_guardado_en ? 'Abierto' : 'Borrador'}
                          </span>
                        </td>
                        <td data-label="Conteo físico" className={`px-3 py-3 text-right tabular-nums ${texto}`}>{conteo ?? '—'}</td>
                        <td data-label="Faltan" className="px-3 py-3 text-right font-semibold tabular-nums text-[#CF141D]">{diferenciaRegistro === null ? '—' : Math.max(-diferenciaRegistro, 0)}</td>
                        <td data-label="Sobran" className="px-3 py-3 text-right font-semibold tabular-nums text-[#424243] dark:text-[#FCC302]">{diferenciaRegistro === null ? '—' : Math.max(diferenciaRegistro, 0)}</td>
                        <td data-label="Acción" className="px-3 py-3 text-right">
                          <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => abrirPlanilla(registro)} disabled={cargando} className="rounded-lg border border-[#FCC302]/50 px-3 py-1.5 font-bold text-[#795b00] transition hover:bg-[#FCC302]/15 disabled:opacity-50 dark:text-[#FCC302]">
                              Abrir
                            </button>
                            {bandejaHistorial === 'personales' ? (
                              <button type="button" onClick={() => cambiarArchivoPersonal(registro, false)} disabled={guardando || cargando} className="rounded-lg border border-emerald-500/40 px-3 py-1.5 font-bold text-emerald-700 transition hover:bg-emerald-500/10 disabled:opacity-50">
                                Restaurar para mí
                              </button>
                            ) : (
                              <button type="button" onClick={() => cambiarArchivoPersonal(registro, true)} disabled={guardando || cargando} className="rounded-lg border border-slate-400/50 px-3 py-1.5 font-bold text-slate-600 transition hover:bg-slate-500/10 disabled:opacity-50">
                                <span className="inline-flex items-center gap-1"><Archive size={13} />Mover a mi papelera</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!historialVisible.length && (
                    <tr><td colSpan={9} className={`px-3 py-8 text-center ${muted}`}>No hay registros que coincidan con los filtros.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className={`text-xs ${muted}`}>Todavía no hay inventarios guardados.</p>
        )}
      </footer>}
      <ModalConfirmar
        config={confirmar}
        onCerrar={() => { if (!guardando) setConfirmar(null); }}
        cargando={guardando}
      />
    </section>
  );
}
