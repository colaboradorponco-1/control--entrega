import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../config/supabaseClient';
import { authRepository } from '../../repositories/AuthRepository';
import { evidenciasRepository } from '../../repositories/evidenciasRepository';
import { TIPOS_ARCHIVO_PERSONAL } from '../../repositories/archivoPersonalRepository';
import { useArchivoPersonal } from '../../hooks/useArchivoPersonal';
import { useAutoDismiss } from '../../hooks/useAutoDismiss';
import FirmaCanvas from '../../components/FirmaCanvas';
import {
  ArrowLeft, LogOut, Sun, Moon, Loader2, Plus, X,
  ClipboardList, CheckCircle, AlertCircle, Archive, ArchiveRestore,
  Search, ChevronLeft, ChevronRight, Printer, Pencil, History,
} from 'lucide-react';
import {
  normalizarBusqueda,
  POR_PAGINA,
  rangoUltimos30Dias,
} from '../../utils/filtrosHistorial';

const escaparHtml = (valor) => String(valor ?? 'No registrado').replace(/[&<>"']/g, (caracter) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
})[caracter]);
const textoNoInformado = 'No registrado';

const formularioInicialRosticero = () => ({
  sucursal_id: '',
  fecha: new Date().toISOString().slice(0, 10),
  hora_ingreso: '',
  saldo_inicio_dia: '',
  ingresos_dia: '',
  saldo_final_dia: '',
  pollos_vendidos_sistema: '',
  obs_pollos_enfermos: false,
  obs_pollos_pequenos: false,
  obs_otros: false,
  observaciones_detalle: '',
  cajero: '',
  supervisor: '',
});

export default function ReporteRosticero() {
  const { darkMode, toggleTheme } = useTheme();
  const { perfil } = useAuth();
  const navigate = useNavigate();

  const [reportes, setReportes] = useState([]);
  const [sucursales, setSucursales] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [reporteEnEdicion, setReporteEnEdicion] = useState(null);
  const [error, setError] = useState(null);
  const [mensaje, setMensaje] = useState(null);
  useAutoDismiss(error, setError);
  useAutoDismiss(mensaje, setMensaje);
  const [verArchivadosPersonales, setVerArchivadosPersonales] = useState(false);
  const [procesandoId, setProcesandoId] = useState(null);
  const [historialAbierto, setHistorialAbierto] = useState(null);
  const [historialEdiciones, setHistorialEdiciones] = useState({});
  const [historialCargandoId, setHistorialCargandoId] = useState(null);
  const [errorHistorial, setErrorHistorial] = useState(null);
  const [periodo, setPeriodo] = useState(rangoUltimos30Dias);
  const [sucursalFiltro, setSucursalFiltro] = useState('todas');
  const [busqueda, setBusqueda] = useState('');
  const [busquedaAplicada, setBusquedaAplicada] = useState('');
  const [pagina, setPagina] = useState(0);
  const [totalReportes, setTotalReportes] = useState(0);
  const archivoPersonal = useArchivoPersonal(TIPOS_ARCHIVO_PERSONAL.REPORTES_ROSTICERO);

  const [form, setForm] = useState(formularioInicialRosticero);
  const [firma, setFirma] = useState(null);

  const card = darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200';
  const input = darkMode
    ? 'bg-slate-950/60 border-slate-800 text-white placeholder-slate-500 focus:border-amber-500'
    : 'bg-gray-50 border-gray-300 text-gray-900 placeholder-gray-400 focus:border-amber-500';
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';
  const strong = darkMode ? 'text-white' : 'text-gray-900';
  const normal = darkMode ? 'text-slate-300' : 'text-gray-700';
  const puedeGestionarReportes = perfil?.roles?.nombre === 'rosticero';

  const cargar = useCallback(async (paginaSolicitada = pagina) => {
    if (archivoPersonal.cargando) return;
    try {
      setCargando(true);
      setError(null);
      const sucursalAsignada = Number(perfil?.sucursal_id);
      if (puedeGestionarReportes && (!Number.isInteger(sucursalAsignada) || sucursalAsignada <= 0)) {
        setSucursales([]);
        setReportes([]);
        setTotalReportes(0);
        setError('Tu usuario rosticero no tiene una sucursal asignada. Contacta al administrador.');
        return;
      }

      // Cargar sucursales
      let sucursalesQuery = supabase
        .from('sucursales')
        .select('id, nombre, sector')
        .order('nombre');
      if (puedeGestionarReportes) {
        sucursalesQuery = sucursalesQuery.eq('id', sucursalAsignada);
      }
      const { data: sucData, error: errorSucursales } = await sucursalesQuery;
      if (errorSucursales) throw errorSucursales;
      setSucursales(sucData || []);

      let query = supabase
        .from('reportes_rosticero')
        .select('*, sucursales(nombre, sector)', { count: 'exact' })
        .order('fecha', { ascending: false })
        .range(paginaSolicitada * POR_PAGINA, (paginaSolicitada + 1) * POR_PAGINA - 1);
      const idsPersonales = [...archivoPersonal.ids].map(Number).filter(Number.isFinite);
      if (verArchivadosPersonales) {
        if (!idsPersonales.length) {
          setReportes([]);
          setTotalReportes(0);
          return;
        }
        query = query.in('id', idsPersonales);
      } else if (idsPersonales.length) {
        query = query.not('id', 'in', `(${idsPersonales.join(',')})`);
      }
      if (periodo.desde) query = query.gte('fecha', periodo.desde);
      if (periodo.hasta) query = query.lte('fecha', periodo.hasta);
      if (puedeGestionarReportes) {
        query = query.eq('sucursal_id', sucursalAsignada);
      } else if (sucursalFiltro !== 'todas') {
        query = query.eq('sucursal_id', Number(sucursalFiltro));
      }
      const termino = normalizarBusqueda(busquedaAplicada);
      if (termino) {
        query = query.or(`cajero.ilike.%${termino}%,supervisor.ilike.%${termino}%,observaciones_detalle.ilike.%${termino}%`);
      }
      const { data: repData, error: err, count } = await query;
      if (err) throw err;
      setReportes(repData || []);
      setTotalReportes(count || 0);
    } catch (err) {
      setError(err.message || 'No se pudieron cargar los datos');
    } finally {
      setCargando(false);
    }
  }, [archivoPersonal.cargando, archivoPersonal.ids, busquedaAplicada, pagina, perfil, periodo, puedeGestionarReportes, sucursalFiltro, verArchivadosPersonales]);

  useEffect(() => { cargar(); }, [cargar]);

  useEffect(() => {
    const temporizador = window.setTimeout(() => {
      setBusquedaAplicada(busqueda);
      setPagina(0);
    }, 300);
    return () => window.clearTimeout(temporizador);
  }, [busqueda]);

  const totalPollosHornear = (Number(form.saldo_inicio_dia) || 0) + (Number(form.ingresos_dia) || 0);
  const pollosVendidos = totalPollosHornear - (Number(form.saldo_final_dia) || 0);

  const cancelarFormulario = () => {
    setMostrarForm(false);
    setReporteEnEdicion(null);
    setForm(formularioInicialRosticero());
    setFirma(null);
    setError(null);
  };

  const abrirNuevoReporte = () => {
    const sucursalAsignada = Number(perfil?.sucursal_id);
    if (puedeGestionarReportes && (!Number.isInteger(sucursalAsignada) || sucursalAsignada <= 0)) {
      setError('Tu usuario rosticero no tiene una sucursal asignada. Contacta al administrador.');
      return;
    }
    setReporteEnEdicion(null);
    setForm({
      ...formularioInicialRosticero(),
      sucursal_id: puedeGestionarReportes ? String(sucursalAsignada) : '',
    });
    setFirma(null);
    setError(null);
    setMostrarForm(true);
  };

  const editarReporte = (reporte) => {
    if (!puedeGestionarReportes || reporte.archivado) {
      setError('Solo puedes editar reportes activos de tu sucursal.');
      return;
    }
    if (Number(reporte.sucursal_id) !== Number(perfil?.sucursal_id)) {
      setError('Solo puedes editar reportes de tu sucursal asignada.');
      return;
    }

    setReporteEnEdicion(reporte);
    setForm({
      sucursal_id: String(reporte.sucursal_id),
      fecha: reporte.fecha,
      hora_ingreso: reporte.hora_ingreso || '',
      saldo_inicio_dia: String(reporte.saldo_inicio_dia ?? 0),
      ingresos_dia: String(reporte.ingresos_dia ?? 0),
      saldo_final_dia: String(reporte.saldo_final_dia ?? 0),
      pollos_vendidos_sistema: reporte.pollos_vendidos_sistema ?? '',
      obs_pollos_enfermos: Boolean(reporte.obs_pollos_enfermos),
      obs_pollos_pequenos: Boolean(reporte.obs_pollos_pequenos),
      obs_otros: Boolean(reporte.obs_otros),
      observaciones_detalle: reporte.observaciones_detalle || '',
      cajero: reporte.cajero || '',
      supervisor: reporte.supervisor || '',
    });
    setFirma(null);
    setError(null);
    setMostrarForm(true);
  };

  const verHistorialEdiciones = async (reporteId) => {
    const id = Number(reporteId);
    if (historialAbierto === id) {
      setHistorialAbierto(null);
      setErrorHistorial(null);
      return;
    }

    setHistorialAbierto(id);
    setErrorHistorial(null);
    if (Object.prototype.hasOwnProperty.call(historialEdiciones, id)) return;

    setHistorialCargandoId(id);
    try {
      const { data, error: errorConsulta } = await supabase
        .from('reportes_rosticero_historial')
        .select('id, usuario_nombre, creado_en')
        .eq('reporte_id', id)
        .order('creado_en', { ascending: false });
      if (errorConsulta) throw errorConsulta;
      setHistorialEdiciones((actual) => ({ ...actual, [id]: data || [] }));
    } catch (err) {
      setErrorHistorial(err.message || 'No se pudo cargar el historial de ediciones.');
    } finally {
      setHistorialCargandoId(null);
    }
  };

  const guardarReporte = async (e) => {
    e.preventDefault();
    if (!puedeGestionarReportes) {
      setError('Solo el rol rosticero puede registrar reportes.');
      return;
    }
    if (!form.sucursal_id || !form.fecha) {
      setError('Selecciona sucursal y fecha.');
      return;
    }
    if (
      puedeGestionarReportes
      && Number(form.sucursal_id) !== Number(perfil?.sucursal_id)
    ) {
      setError('Solo puedes registrar reportes para tu sucursal asignada.');
      return;
    }
    if ((Number(form.saldo_final_dia) || 0) > totalPollosHornear) {
      setError(`El saldo final no puede superar el total para hornear (${totalPollosHornear}). Revisa el saldo inicial y los ingresos del día.`);
      return;
    }
    try {
      setEnviando(true);
      setError(null);

      let firmaUrl = null;
      if (firma) {
        const archivoFirma = evidenciasRepository.dataUrlABlob(firma);
        const fileName = `rosticero-firmas/${form.sucursal_id}-${form.fecha}-${Date.now()}.png`;
        const { data: uploadData, error: uploadErr } = await supabase.storage
          .from('revisiones-videos')
          .upload(fileName, archivoFirma, { cacheControl: '3600', upsert: false, contentType: 'image/png' });
        if (uploadErr) {
          if (/mime type .* is not supported/i.test(uploadErr.message || '')) {
            throw new Error('Supabase todavía no acepta firmas PNG. Ejecuta nuevamente supabase/FIRMA_ROSTICERO.sql en el SQL Editor y vuelve a guardar el reporte.');
          }
          throw uploadErr;
        }
        const { data: urlData } = supabase.storage
          .from('revisiones-videos')
          .getPublicUrl(uploadData.path);
        firmaUrl = urlData.publicUrl;
      }

      const esEdicion = Boolean(reporteEnEdicion);
      const parametros = esEdicion
        ? {
          p_reporte_id: reporteEnEdicion.id,
          p_hora_ingreso: form.hora_ingreso || null,
          p_saldo_inicio_dia: Number(form.saldo_inicio_dia) || 0,
          p_ingresos_dia: Number(form.ingresos_dia) || 0,
          p_saldo_final_dia: Number(form.saldo_final_dia) || 0,
          p_obs_pollos_enfermos: form.obs_pollos_enfermos,
          p_obs_pollos_pequenos: form.obs_pollos_pequenos,
          p_obs_otros: form.obs_otros,
          p_observaciones_detalle: form.observaciones_detalle.trim() || null,
          p_cajero: form.cajero.trim() || null,
          p_supervisor: form.supervisor.trim() || null,
          p_firma_url: firmaUrl,
        }
        : {
          p_sucursal_id: Number(form.sucursal_id),
          p_fecha: form.fecha,
          p_hora_ingreso: form.hora_ingreso || null,
          p_saldo_inicio_dia: Number(form.saldo_inicio_dia) || 0,
          p_ingresos_dia: Number(form.ingresos_dia) || 0,
          p_saldo_final_dia: Number(form.saldo_final_dia) || 0,
          p_pollos_vendidos_sistema: form.pollos_vendidos_sistema ? Number(form.pollos_vendidos_sistema) : null,
          p_obs_pollos_enfermos: form.obs_pollos_enfermos,
          p_obs_pollos_pequenos: form.obs_pollos_pequenos,
          p_obs_otros: form.obs_otros,
          p_observaciones_detalle: form.observaciones_detalle.trim() || null,
          p_cajero: form.cajero.trim() || null,
          p_supervisor: form.supervisor.trim() || null,
          p_firma_url: firmaUrl,
        };
      const { error: err } = await supabase.rpc(
        esEdicion ? 'actualizar_reporte_rosticero' : 'crear_reporte_rosticero',
        parametros
      );
      if (err) throw err;
      setMensaje(esEdicion ? 'Reporte actualizado correctamente.' : 'Reporte guardado correctamente.');
      setForm(formularioInicialRosticero());
      setReporteEnEdicion(null);
      setFirma(null);
      setMostrarForm(false);
      setHistorialEdiciones({});
      setHistorialAbierto(null);
      setPagina(0);
      await cargar(0);
    } catch (err) {
      setError(err.message || 'No se pudo guardar el reporte');
    } finally {
      setEnviando(false);
    }
  };

  const archivarReportePersonal = async (id, archivar) => {
    try {
      setProcesandoId(id);
      if (archivar) await archivoPersonal.archivar(id);
      else await archivoPersonal.restaurar(id);
      setMensaje(archivar ? 'Reporte oculto solo para tu cuenta.' : 'Reporte restaurado en tu vista.');
      setPagina(0);
      await cargar(0);
    } catch (err) {
      setError(err.message || 'No se pudo actualizar tu archivo personal.');
    } finally {
      setProcesandoId(null);
    }
  };
  const imprimirReporte = (reporte) => {
    const ventana = window.open('', '_blank', 'width=850,height=750');
    if (!ventana) {
      setError('Permite las ventanas emergentes para imprimir el reporte.');
      return;
    }

    const fechaReporte = reporte.fecha
      ? new Date(`${reporte.fecha}T12:00:00`).toLocaleDateString('es-BO')
      : textoNoInformado;
    const campos = [
      ['Sucursal', reporte.sucursales?.nombre || `Sucursal ${reporte.sucursal_id}`],
      ['Sector', reporte.sucursales?.sector || textoNoInformado],
      ['Fecha', fechaReporte],
      ['Hora de ingreso', reporte.hora_ingreso || textoNoInformado],
      ['Saldo inicial', reporte.saldo_inicio_dia],
      ['Ingresos del día', reporte.ingresos_dia],
      ['Total para hornear', reporte.total_pollos_hornear],
      ['Saldo final', reporte.saldo_final_dia],
      ['Pollos vendidos', reporte.pollos_vendidos],
      ['Pollos vendidos según sistema', reporte.pollos_vendidos_sistema ?? textoNoInformado],
      ['Cajero', reporte.cajero || textoNoInformado],
      ['Supervisor', reporte.supervisor || textoNoInformado],
      ['Registrado por', reporte.creado_por_nombre || textoNoInformado],
      ['Observaciones', reporte.observaciones_detalle || textoNoInformado],
    ];
    const observaciones = [
      reporte.obs_pollos_enfermos && 'Pollos enfermos',
      reporte.obs_pollos_pequenos && 'Pollos pequeños',
      reporte.obs_otros && 'Otros',
    ].filter(Boolean);

    ventana.document.write(`<!doctype html>
      <html lang="es"><head><meta charset="utf-8">
      <title>Reporte rosticero ${escaparHtml(reporte.sucursales?.nombre || reporte.id)}</title>
      <style>
        body{font-family:Arial,sans-serif;color:#111827;margin:32px}
        h1{font-size:22px;margin:0 0 6px}p{color:#4b5563;margin:0 0 20px}
        table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:9px;border-bottom:1px solid #d1d5db}
        th{width:35%;color:#374151}.firma{margin-top:32px;width:280px;text-align:center}
        .firma img{display:block;width:100%;height:100px;object-fit:contain;border-bottom:1px solid #111827}
        .firma span{display:block;margin-top:8px;font-size:12px}
        @media print{body{margin:12mm}}
      </style></head><body>
      <h1>Reporte diario de Rosticero</h1>
      <p>Sistema de Control Avícola</p>
      <table>${campos.map(([etiqueta, valor]) => `<tr><th>${escaparHtml(etiqueta)}</th><td>${escaparHtml(valor)}</td></tr>`).join('')}</table>
      <p style="margin-top:16px"><strong>Observaciones marcadas:</strong> ${escaparHtml(observaciones.join(', ') || 'Ninguna')}</p>
      ${reporte.firma_url ? `<div class="firma"><img src="${escaparHtml(reporte.firma_url)}" alt="Firma del responsable"><span>Firma del responsable</span></div>` : ''}
      </body></html>`);
    ventana.document.close();
    const imagenes = [...ventana.document.images];
    Promise.all(imagenes.map((imagen) => (
      imagen.complete
        ? (imagen.naturalWidth > 0
          ? Promise.resolve()
          : Promise.reject(new Error('No se pudo cargar la firma del reporte.')))
        : new Promise((resolve, reject) => {
          imagen.onload = resolve;
          imagen.onerror = () => reject(new Error('No se pudo cargar la firma del reporte.'));
        })
    ))).then(() => {
      ventana.focus();
      ventana.print();
    }).catch((err) => {
      ventana.close();
      setError(err.message || 'No se pudo preparar el reporte para imprimir.');
    });
  };

  return (
    <div className={`min-h-screen ${darkMode ? 'bg-slate-950 text-slate-200' : 'bg-gray-50 text-gray-800'}`}>
      <header className={`${card} border-b sticky top-0 z-30`}>
        <div className="max-w-7xl mx-auto px-4 md:px-6 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ClipboardList size={20} className="text-amber-500" />
            <h1 className={`font-black tracking-tight ${strong}`}>Reporte de Rosticero</h1>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => navigate('/panel')} className={`p-2.5 rounded-xl border transition ${input}`} aria-label="Volver">
              <ArrowLeft size={18} />
            </button>
            <button onClick={toggleTheme} className={`p-2.5 rounded-xl border transition ${input}`} aria-label="Tema">
              {darkMode ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button onClick={() => authRepository.logout()} className={`p-2.5 rounded-xl border transition ${input}`} aria-label="Salir">
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 md:px-6 py-6">
        {error && (
          <div className={`mb-4 p-3 border text-sm flex items-center gap-2 rounded-xl ${darkMode ? 'bg-red-950/50 border-red-500/50 text-red-200' : 'bg-red-50 border-red-200 text-red-700'}`}>
            <AlertCircle size={16} /> {error}
          </div>
        )}
        {archivoPersonal.error && (
          <div className={`mb-4 rounded-xl border p-3 text-sm ${darkMode ? 'border-amber-500/40 bg-amber-950/30 text-amber-200' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
            No se pudo cargar tu archivo personal. Ejecuta ARCHIVO_PERSONAL_HISTORIALES.sql en Supabase. {archivoPersonal.error}
          </div>
        )}
        {mensaje && (
          <div className={`mb-4 p-3 rounded-xl border text-sm font-medium ${darkMode ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
            {mensaje}
          </div>
        )}

        <div className="flex items-center justify-between mb-6">
          <div className={`text-sm ${muted}`}>
            <p>Reporte diario de pollos rostizados por sucursal.</p>
            <p className="mt-1 text-xs">
              Vendidos (conteo) se calcula: total para hornear menos saldo final. Vendidos (sistema) se sincroniza con la planilla diaria.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setVerArchivadosPersonales((actual) => !actual);
                setPagina(0);
              }}
              className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-bold transition ${input}`}
            >
              {verArchivadosPersonales ? 'Volver a mis reportes' : 'Mi papelera'}
              {archivoPersonal.ids.size > 0 && ` (${archivoPersonal.ids.size})`}
            </button>
            {puedeGestionarReportes && (
              <>
                <button
                  onClick={abrirNuevoReporte}
                  className="flex items-center gap-2 rounded-xl bg-purple-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-purple-700"
                >
                  <Plus size={16} /> Nuevo reporte
                </button>
              </>
            )}
          </div>
        </div>

        <div className={`${card} mb-4 grid gap-3 rounded-2xl border p-4 sm:grid-cols-2 lg:grid-cols-5`}>
          <label className={`relative text-xs font-semibold ${muted}`}>
            Buscar cajero, supervisor u observación
            <Search size={15} className="pointer-events-none absolute left-3 top-9" />
            <input
              value={busqueda}
              onChange={(evento) => setBusqueda(evento.target.value)}
              className={`mt-1 w-full rounded-xl border py-2 pl-9 pr-3 text-sm font-normal ${input}`}
              placeholder="Escribe para buscar..."
            />
          </label>
          {puedeGestionarReportes ? (
            <div className={`text-xs font-semibold ${muted}`}>
              Sucursal asignada
              <p className={`mt-2 text-sm ${strong}`}>
                {sucursales[0]?.nombre || 'Cargando sucursal...'}
              </p>
            </div>
          ) : (
            <label className={`text-xs font-semibold ${muted}`}>
              Sucursal
              <select
                value={sucursalFiltro}
                onChange={(evento) => { setSucursalFiltro(evento.target.value); setPagina(0); }}
                className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm ${input}`}
              >
                <option value="todas">Todas las sucursales</option>
                {sucursales.map((sucursal) => <option key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</option>)}
              </select>
            </label>
          )}
          <label className={`text-xs font-semibold ${muted}`}>
            Desde
            <input
              type="date"
              value={periodo.desde}
              max={periodo.hasta}
              onChange={(evento) => { setPeriodo((actual) => ({ ...actual, desde: evento.target.value })); setPagina(0); }}
              className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm ${input}`}
            />
          </label>
          <label className={`text-xs font-semibold ${muted}`}>
            Hasta
            <input
              type="date"
              value={periodo.hasta}
              min={periodo.desde}
              onChange={(evento) => { setPeriodo((actual) => ({ ...actual, hasta: evento.target.value })); setPagina(0); }}
              className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm ${input}`}
            />
          </label>
          <button
            type="button"
            onClick={() => {
              setPeriodo(rangoUltimos30Dias());
              setSucursalFiltro('todas');
              setBusqueda('');
              setBusquedaAplicada('');
              setPagina(0);
            }}
            className={`self-end rounded-xl border px-3 py-2 text-sm font-semibold ${input}`}
          >
            Limpiar filtros
          </button>
        </div>

        <div className={`mb-3 text-xs ${muted}`}>
          Mostrando {reportes.length} de {totalReportes} reportes de los últimos 30 días o del período elegido.
        </div>

        {puedeGestionarReportes && mostrarForm && (
          <div className={`mb-6 rounded-2xl border p-5 ${card}`}>
            <div className="flex items-center justify-between mb-4">
              <h2 className={`text-lg font-black ${strong}`}>
                {reporteEnEdicion ? 'Editar reporte diario' : 'Nuevo reporte diario'}
              </h2>
              <button onClick={cancelarFormulario} className={`p-2 rounded-lg ${muted} hover:bg-slate-500/10`}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={guardarReporte} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <label className={`block text-xs font-semibold uppercase tracking-wider ${muted}`}>
                  Sucursal *
                  <select
                    required
                    value={form.sucursal_id}
                    onChange={(e) => setForm({ ...form, sucursal_id: e.target.value })}
                    disabled={puedeGestionarReportes || Boolean(reporteEnEdicion)}
                    className={`mt-2 w-full rounded-xl border px-4 py-3 text-sm normal-case ${input}`}
                  >
                    <option value="">Selecciona</option>
                    {sucursales.map((s) => (
                      <option key={s.id} value={s.id}>{s.nombre}{s.sector ? ` · ${s.sector}` : ''}</option>
                    ))}
                  </select>
                </label>
                <label className={`block text-xs font-semibold uppercase tracking-wider ${muted}`}>
                  Fecha *
                  <input
                    type="date" required
                    value={form.fecha}
                    onChange={(e) => setForm({ ...form, fecha: e.target.value })}
                    disabled={Boolean(reporteEnEdicion)}
                    className={`mt-2 w-full rounded-xl border px-4 py-3 text-sm normal-case ${input}`}
                  />
                </label>
                <label className={`block text-xs font-semibold uppercase tracking-wider ${muted}`}>
                  Hora de ingreso
                  <input
                    type="time"
                    value={form.hora_ingreso}
                    onChange={(e) => setForm({ ...form, hora_ingreso: e.target.value })}
                    className={`mt-2 w-full rounded-xl border px-4 py-3 text-sm normal-case ${input}`}
                  />
                </label>
              </div>

              <div className={`rounded-xl border p-4 ${darkMode ? 'border-slate-700 bg-slate-950/50' : 'border-gray-200 bg-gray-50'}`}>
                <p className={`text-xs font-bold uppercase tracking-wider ${muted} mb-3`}>Inventario de pollos</p>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <label className={`block text-xs ${muted}`}>
                    Saldo inicio del día
                    <input
                      type="number" min="0" step="1"
                      value={form.saldo_inicio_dia}
                      onChange={(e) => setForm({ ...form, saldo_inicio_dia: e.target.value })}
                      className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm ${input}`}
                    />
                  </label>
                  <label className={`block text-xs ${muted}`}>
                    Ingresos del día
                    <input
                      type="number" min="0" step="1"
                      value={form.ingresos_dia}
                      onChange={(e) => setForm({ ...form, ingresos_dia: e.target.value })}
                      className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm ${input}`}
                    />
                  </label>
                  <div className={`rounded-xl p-2 ${darkMode ? 'bg-slate-800' : 'bg-gray-100'}`}>
                    <p className={`text-[10px] ${muted}`}>Total para hornear</p>
                    <p className={`text-lg font-black ${strong}`}>{totalPollosHornear}</p>
                  </div>
                  <label className={`block text-xs ${muted}`}>
                    Saldo final del día
                    <input
                      type="number" min="0" max={totalPollosHornear} step="1"
                      value={form.saldo_final_dia}
                      onChange={(e) => setForm({ ...form, saldo_final_dia: e.target.value })}
                      className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm ${input}`}
                    />
                    {pollosVendidos < 0 && (
                      <span className="mt-1 block text-[11px] font-semibold text-rose-500">
                        El saldo final supera el total para hornear.
                      </span>
                    )}
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-3 mt-3">
                  <div className={`rounded-xl p-2 ${darkMode ? 'bg-slate-800' : 'bg-gray-100'}`}>
                    <p className={`text-[10px] ${muted}`}>Pollos vendidos</p>
                    <p className={`text-lg font-black ${strong}`}>{pollosVendidos}</p>
                  </div>
                  <label className={`block text-xs ${muted}`}>
                    Pollos vendidos según sistema
                    <input
                      type="number" min="0" step="1"
                      value={form.pollos_vendidos_sistema}
                      placeholder="Se sincroniza al guardar"
                      readOnly
                      className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm ${input}`}
                    />
                    <span className={`mt-1 block text-[11px] ${muted}`}>
                      Se sincroniza automáticamente con la planilla diaria de ventas de esta sucursal.
                    </span>
                  </label>
                </div>
              </div>

              <div className={`rounded-xl border p-4 ${darkMode ? 'border-slate-700 bg-slate-950/50' : 'border-gray-200 bg-gray-50'}`}>
                <p className={`text-xs font-bold uppercase tracking-wider ${muted} mb-3`}>Observaciones</p>
                <div className="flex flex-wrap gap-4 mb-3">
                  <label className={`flex items-center gap-2 text-xs ${normal}`}>
                    <input
                      type="checkbox"
                      checked={form.obs_pollos_enfermos}
                      onChange={(e) => setForm({ ...form, obs_pollos_enfermos: e.target.checked })}
                      className="h-4 w-4 accent-amber-500"
                    />
                    Pollos enfermos
                  </label>
                  <label className={`flex items-center gap-2 text-xs ${normal}`}>
                    <input
                      type="checkbox"
                      checked={form.obs_pollos_pequenos}
                      onChange={(e) => setForm({ ...form, obs_pollos_pequenos: e.target.checked })}
                      className="h-4 w-4 accent-amber-500"
                    />
                    Pollos pequeños
                  </label>
                  <label className={`flex items-center gap-2 text-xs ${normal}`}>
                    <input
                      type="checkbox"
                      checked={form.obs_otros}
                      onChange={(e) => setForm({ ...form, obs_otros: e.target.checked })}
                      className="h-4 w-4 accent-amber-500"
                    />
                    Otros
                  </label>
                </div>
                <textarea
                  rows={3}
                  value={form.observaciones_detalle}
                  onChange={(e) => setForm({ ...form, observaciones_detalle: e.target.value })}
                  placeholder="Detalle de observaciones..."
                  className={`w-full rounded-xl border px-4 py-3 text-sm normal-case ${input}`}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className={`block text-xs font-semibold uppercase tracking-wider ${muted}`}>
                  Cajero (firma)
                  <input
                    value={form.cajero}
                    onChange={(e) => setForm({ ...form, cajero: e.target.value })}
                    className={`mt-2 w-full rounded-xl border px-4 py-3 text-sm normal-case ${input}`}
                    placeholder="Nombre del cajero"
                  />
                </label>
                <label className={`block text-xs font-semibold uppercase tracking-wider ${muted}`}>
                  Supervisor (firma)
                  <input
                    value={form.supervisor}
                    onChange={(e) => setForm({ ...form, supervisor: e.target.value })}
                    className={`mt-2 w-full rounded-xl border px-4 py-3 text-sm normal-case ${input}`}
                    placeholder="Nombre del supervisor"
                  />
                </label>
              </div>

              <FirmaCanvas
                titulo={reporteEnEdicion ? 'Reemplazar firma (opcional)' : 'Firma del responsable'}
                obligatoria={!reporteEnEdicion}
                onCambio={(dataUrl) => {
                  setFirma(dataUrl);
                }}
                theme={{
                  card: darkMode ? 'bg-slate-950/60' : 'bg-white',
                  borde: darkMode ? 'border-slate-700' : 'border-gray-300',
                  texto: darkMode ? 'text-slate-300' : 'text-gray-600',
                  tenue: darkMode ? 'text-slate-500' : 'text-gray-400',
                  btn: darkMode
                    ? 'border border-slate-700 text-slate-300'
                    : 'border border-gray-300 text-gray-600',
                }}
              />
              {reporteEnEdicion?.firma_url && (
                <div className="flex items-center gap-3">
                  <img
                    src={reporteEnEdicion.firma_url}
                    alt="Firma guardada actualmente"
                    className="h-16 max-w-48 rounded-lg border border-slate-300 bg-white object-contain p-1"
                  />
                  <span className={`text-xs ${muted}`}>
                    Si no dibujas una firma nueva, se conservará esta.
                  </span>
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={cancelarFormulario}
                  className={`flex-1 rounded-xl border px-4 py-3 text-sm font-semibold ${input}`}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={enviando}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-purple-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-purple-700 disabled:opacity-60"
                >
                  {enviando ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle size={16} />}
                  {reporteEnEdicion ? 'Actualizar reporte' : 'Guardar reporte'}
                </button>
              </div>
            </form>
          </div>
        )}

        {cargando ? (
          <div className="flex items-center justify-center gap-3 py-20">
            <Loader2 size={24} className="animate-spin text-amber-500" />
            <span className={muted}>Cargando...</span>
          </div>
        ) : totalReportes === 0 ? (
          <div className={`${card} border rounded-2xl p-10 text-center`}>
            <ClipboardList size={40} className={`mx-auto mb-4 ${muted}`} />
            <p className={`font-bold mb-2 ${strong}`}>No hay resultados</p>
            <p className={`text-sm ${muted}`}>Prueba cambiando el período o los filtros. Los reportes antiguos se conservan.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {reportes.map((r) => (
              <div key={r.id} className={`${card} border rounded-2xl p-4`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`text-sm font-bold ${strong}`}>
                        {r.sucursales?.nombre || `Sucursal ${r.sucursal_id}`}
                      </span>
                      <span className={`text-xs ${muted}`}>
                        {new Date(`${r.fecha}T12:00:00`).toLocaleDateString('es-BO')}
                        {r.hora_ingreso ? ` · ${r.hora_ingreso}` : ''}
                      </span>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-3 xl:grid-cols-6">
                      <div className={`rounded-xl p-3 ${darkMode ? 'bg-slate-800' : 'bg-gray-100'}`}>
                        <p className={`text-xs ${muted}`}>Saldo inicial</p>
                        <p className={`mt-1 text-lg font-bold ${strong}`}>{r.saldo_inicio_dia}</p>
                      </div>
                      <div className={`rounded-xl p-3 ${darkMode ? 'bg-slate-800' : 'bg-gray-100'}`}>
                        <p className={`text-xs ${muted}`}>Ingresos del día</p>
                        <p className={`mt-1 text-lg font-bold ${strong}`}>{r.ingresos_dia}</p>
                      </div>
                      <div className={`rounded-xl p-3 ${darkMode ? 'bg-slate-800' : 'bg-gray-100'}`}>
                        <p className={`text-xs ${muted}`}>Total para hornear</p>
                        <p className={`mt-1 text-lg font-bold ${strong}`}>{r.total_pollos_hornear}</p>
                      </div>
                      <div className={`rounded-xl p-3 ${darkMode ? 'bg-slate-800' : 'bg-gray-100'}`}>
                        <p className={`text-xs ${muted}`}>Saldo final</p>
                        <p className={`mt-1 text-lg font-bold ${strong}`}>{r.saldo_final_dia}</p>
                      </div>
                      <div className={`rounded-xl p-3 ${darkMode ? 'bg-slate-800' : 'bg-gray-100'}`}>
                        <p className={`text-xs ${muted}`}>Vendidos (conteo)</p>
                        <p className={`mt-1 text-lg font-bold ${strong}`}>{r.pollos_vendidos}</p>
                      </div>
                      <div className={`rounded-xl p-3 ${darkMode ? 'bg-slate-800' : 'bg-gray-100'}`}>
                        <p className={`text-xs ${muted}`}>Vendidos (sistema)</p>
                        <p className={`mt-1 ${r.pollos_vendidos_sistema == null ? `text-xs ${muted}` : `text-lg font-bold ${strong}`}`}>
                          {r.pollos_vendidos_sistema ?? textoNoInformado}
                        </p>
                      </div>
                    </div>
                    {(r.obs_pollos_enfermos || r.obs_pollos_pequenos || r.obs_otros) && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {r.obs_pollos_enfermos && <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-red-500/10 text-red-500">Pollos enfermos</span>}
                        {r.obs_pollos_pequenos && <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-amber-500/10 text-amber-500">Pollos pequeños</span>}
                        {r.obs_otros && <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-gray-500/10 text-gray-500">Otros</span>}
                      </div>
                    )}
                    {!cargando && totalReportes > POR_PAGINA && (
                      <div className={`mt-4 flex items-center justify-between ${muted}`}>
                        <span className="text-xs">Página {pagina + 1} de {Math.ceil(totalReportes / POR_PAGINA)}</span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={pagina === 0}
                            onClick={() => setPagina((actual) => actual - 1)}
                            className={`rounded-lg border p-2 disabled:opacity-40 ${input}`}
                            aria-label="Página anterior"
                          >
                            <ChevronLeft size={16} />
                          </button>
                          <button
                            type="button"
                            disabled={(pagina + 1) * POR_PAGINA >= totalReportes}
                            onClick={() => setPagina((actual) => actual + 1)}
                            className={`rounded-lg border p-2 disabled:opacity-40 ${input}`}
                            aria-label="Página siguiente"
                          >
                            <ChevronRight size={16} />
                          </button>
                        </div>
                      </div>
                    )}
                    {r.observaciones_detalle && (
                      <p className={`mt-2 text-xs italic ${muted}`}>“{r.observaciones_detalle}”</p>
                    )}
                    <p className={`mt-2 text-[10px] ${muted}`}>
                      Cajero: {r.cajero || textoNoInformado} · Supervisor: {r.supervisor || textoNoInformado} · Registrado por: {r.creado_por_nombre || textoNoInformado}
                    </p>
                    {puedeGestionarReportes && (
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={() => verHistorialEdiciones(r.id)}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold ${muted} hover:bg-slate-500/10`}
                          aria-expanded={historialAbierto === Number(r.id)}
                        >
                          <History size={14} />
                          {historialAbierto === Number(r.id) ? 'Ocultar historial' : 'Historial de ediciones'}
                        </button>
                        {historialAbierto === Number(r.id) && (
                          <div className={`mt-2 rounded-xl border p-3 text-xs ${darkMode ? 'border-slate-700 bg-slate-950/40' : 'border-gray-200 bg-gray-50'}`}>
                            {historialCargandoId === Number(r.id) ? (
                              <p className={muted}>Cargando historial...</p>
                            ) : errorHistorial ? (
                              <p className="text-red-500">No se pudo cargar el historial: {errorHistorial}</p>
                            ) : historialEdiciones[Number(r.id)]?.length ? (
                              <ul className="space-y-2">
                                {historialEdiciones[Number(r.id)].map((edicion) => (
                                  <li key={edicion.id} className={normal}>
                                    <span className="font-semibold">{edicion.usuario_nombre || 'Usuario'}</span>
                                    <span className={muted}> · {new Date(edicion.creado_en).toLocaleString('es-BO')}</span>
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <p className={muted}>Este reporte todavía no tiene ediciones registradas.</p>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    {r.firma_url && (
                      <img
                        src={r.firma_url}
                        alt={`Firma del responsable del reporte de ${r.sucursales?.nombre || 'la sucursal'}`}
                        className="mt-3 h-20 max-w-xs rounded-lg border border-slate-300 bg-white object-contain p-2"
                      />
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => imprimirReporte(r)}
                      title="Imprimir reporte"
                      aria-label={`Imprimir reporte de ${r.sucursales?.nombre || 'la sucursal'}`}
                      className={`rounded-lg p-2 ${muted} hover:text-cyan-500 hover:bg-cyan-500/10`}
                    >
                      <Printer size={14} />
                    </button>
                    {puedeGestionarReportes && !verArchivadosPersonales && !r.archivado && (
                      <button
                        type="button"
                        onClick={() => editarReporte(r)}
                        disabled={procesandoId === r.id}
                        title="Modificar reporte"
                        aria-label={`Modificar reporte de ${r.sucursales?.nombre || 'la sucursal'}`}
                        className={`rounded-lg p-2 ${muted} hover:text-amber-500 hover:bg-amber-500/10 disabled:opacity-50`}
                      >
                        <Pencil size={14} />
                      </button>
                    )}
                    {verArchivadosPersonales ? (
                      <button
                        onClick={() => archivarReportePersonal(r.id, false)}
                        disabled={procesandoId === r.id}
                        className={`p-2 rounded-lg ${muted} hover:text-emerald-500 hover:bg-emerald-500/10`}
                        title="Restaurar solo para mí"
                      >
                        <ArchiveRestore size={14} />
                      </button>
                    ) : (
                      <button
                        onClick={() => archivarReportePersonal(r.id, true)}
                        disabled={procesandoId === r.id}
                        className={`p-2 rounded-lg ${muted} hover:text-amber-500 hover:bg-amber-500/10`}
                        title="Mover a mi papelera"
                      >
                        <Archive size={14} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

    </div>
  );
}
