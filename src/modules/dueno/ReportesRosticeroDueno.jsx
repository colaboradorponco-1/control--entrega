import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Archive, ArchiveRestore, ArrowLeft, ChevronLeft, ChevronRight, ClipboardList, Loader2, Moon, Printer, Sun } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useArchivoPersonal } from '../../hooks/useArchivoPersonal';
import { useAutoDismiss } from '../../hooks/useAutoDismiss';
import { pedidosRepository } from '../../repositories/pedidosRepository';
import { TIPOS_ARCHIVO_PERSONAL } from '../../repositories/archivoPersonalRepository';
import { supabase } from '../../config/supabaseClient';
import { rangoUltimos30Dias } from '../../utils/filtrosHistorial';

const POR_PAGINA = 25;
const TEXTO_NO_INFORMADO = 'No registrado';
const escaparHtml = (valor) => String(valor ?? TEXTO_NO_INFORMADO).replace(/[&<>"']/g, (caracter) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
})[caracter]);

export default function ReportesRosticeroDueno() {
  const { darkMode, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [sucursales, setSucursales] = useState([]);
  const [reportes, setReportes] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');
  useAutoDismiss(error, setError, '');
  useAutoDismiss(mensaje, setMensaje, '');
  const [periodo, setPeriodo] = useState(rangoUltimos30Dias);
  const [sucursalFiltro, setSucursalFiltro] = useState('todas');
  const [verArchivadosPersonales, setVerArchivadosPersonales] = useState(false);
  const [pagina, setPagina] = useState(0);
  const [total, setTotal] = useState(0);
  const [procesandoId, setProcesandoId] = useState(null);
  const archivoPersonal = useArchivoPersonal(TIPOS_ARCHIVO_PERSONAL.REPORTES_ROSTICERO);

  const cargar = useCallback(async () => {
    if (archivoPersonal.cargando) return;
    try {
      setCargando(true);
      setError('');
      const asignadas = await pedidosRepository.listarSucursalesParaPedidoDueno();
      setSucursales(asignadas);
      if (asignadas.length === 0) {
        setReportes([]);
        setTotal(0);
        return;
      }

      const ids = asignadas.map((sucursal) => sucursal.id);
      let consulta = supabase
        .from('reportes_rosticero')
        .select(
          'id,sucursal_id,fecha,hora_ingreso,saldo_inicio_dia,ingresos_dia,total_pollos_hornear,saldo_final_dia,pollos_vendidos,pollos_vendidos_sistema,obs_pollos_enfermos,obs_pollos_pequenos,obs_otros,observaciones_detalle,cajero,supervisor,firma_url,creado_por_nombre,creado_en,sucursales(nombre,sector)',
          { count: 'exact' }
        )
        .in('sucursal_id', ids)
        .order('fecha', { ascending: false })
        .order('creado_en', { ascending: false })
        .range(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA - 1);
      const idsPersonales = [...archivoPersonal.ids].map(Number).filter(Number.isFinite);
      if (verArchivadosPersonales) {
        if (idsPersonales.length === 0) {
          setReportes([]);
          setTotal(0);
          return;
        }
        consulta = consulta.in('id', idsPersonales);
      } else if (idsPersonales.length > 0) {
        consulta = consulta.not('id', 'in', `(${idsPersonales.join(',')})`);
      }
      if (periodo.desde) consulta = consulta.gte('fecha', periodo.desde);
      if (periodo.hasta) consulta = consulta.lte('fecha', periodo.hasta);
      if (sucursalFiltro !== 'todas') consulta = consulta.eq('sucursal_id', Number(sucursalFiltro));

      const { data, error: errorConsulta, count } = await consulta;
      if (errorConsulta) throw errorConsulta;
      setReportes(data || []);
      setTotal(count || 0);
    } catch (err) {
      setError(err.message || 'No se pudieron cargar los reportes de rosticero.');
    } finally {
      setCargando(false);
    }
  }, [archivoPersonal.cargando, archivoPersonal.ids, pagina, periodo, sucursalFiltro, verArchivadosPersonales]);

  useEffect(() => {
    cargar();
    const canal = supabase
      .channel('dueno-reportes-rosticero')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reportes_rosticero' }, cargar)
      .subscribe();
    return () => { supabase.removeChannel(canal); };
  }, [cargar]);

  const card = darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200';
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';
  const strong = darkMode ? 'text-white' : 'text-gray-900';
  const input = darkMode
    ? 'bg-slate-950/60 border-slate-800 text-white'
    : 'bg-gray-50 border-gray-300 text-gray-900';

  const cambiarPeriodo = (campo, valor) => {
    setPeriodo((actual) => ({ ...actual, [campo]: valor }));
    setPagina(0);
  };

  const archivarReportePersonal = async (id, archivar) => {
    try {
      setProcesandoId(id);
      if (archivar) await archivoPersonal.archivar(id);
      else await archivoPersonal.restaurar(id);
      setMensaje(archivar
        ? 'Reporte archivado solo para tu cuenta.'
        : 'Reporte restaurado en tu vista.');
      setPagina(0);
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
      : TEXTO_NO_INFORMADO;
    const campos = [
      ['Sucursal', reporte.sucursales?.nombre || `Sucursal ${reporte.sucursal_id}`],
      ['Sector', reporte.sucursales?.sector || TEXTO_NO_INFORMADO],
      ['Fecha', fechaReporte],
      ['Hora de ingreso', reporte.hora_ingreso || TEXTO_NO_INFORMADO],
      ['Saldo inicial', reporte.saldo_inicio_dia],
      ['Ingresos del día', reporte.ingresos_dia],
      ['Total para hornear', reporte.total_pollos_hornear],
      ['Saldo final', reporte.saldo_final_dia],
      ['Pollos vendidos', reporte.pollos_vendidos],
      ['Pollos vendidos según sistema', reporte.pollos_vendidos_sistema ?? TEXTO_NO_INFORMADO],
      ['Cajero', reporte.cajero || TEXTO_NO_INFORMADO],
      ['Supervisor', reporte.supervisor || TEXTO_NO_INFORMADO],
      ['Registrado por', reporte.creado_por_nombre || TEXTO_NO_INFORMADO],
      ['Observaciones', reporte.observaciones_detalle || TEXTO_NO_INFORMADO],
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
    <main className={`min-h-screen px-4 py-6 md:px-8 md:py-8 ${darkMode ? 'bg-slate-950 text-slate-100' : 'bg-gray-100 text-gray-900'}`}>
      <div className="mx-auto max-w-7xl">
        <header className={`mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-5 shadow ${card}`}>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/panel')}
              className={`rounded-xl border p-2.5 ${input}`}
              aria-label="Volver al panel"
            >
              <ArrowLeft size={18} />
            </button>
            <div>
              <h1 className={`flex items-center gap-2 text-xl font-black md:text-2xl ${strong}`}>
                <ClipboardList className="text-amber-500" size={21} />
                Reportes de rosticero
              </h1>
              <p className={`mt-1 text-sm ${muted}`}>Reportes detallados de tus sucursales.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            className={`rounded-xl border p-2.5 ${input}`}
            aria-label="Cambiar tema"
          >
            {darkMode ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </header>

        <section className={`mb-4 grid gap-3 rounded-2xl border p-4 sm:grid-cols-3 ${card}`}>
          <label className={`text-xs font-semibold ${muted}`}>
            Sucursal
            <select
              value={sucursalFiltro}
              onChange={(evento) => { setSucursalFiltro(evento.target.value); setPagina(0); }}
              className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm ${input}`}
            >
              <option value="todas">Todas mis sucursales</option>
              {sucursales.map((sucursal) => (
                <option key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</option>
              ))}
            </select>
          </label>
          <label className={`text-xs font-semibold ${muted}`}>
            Desde
            <input
              type="date"
              value={periodo.desde}
              max={periodo.hasta}
              onChange={(evento) => cambiarPeriodo('desde', evento.target.value)}
              className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm ${input}`}
            />
          </label>
          <label className={`text-xs font-semibold ${muted}`}>
            Hasta
            <input
              type="date"
              value={periodo.hasta}
              min={periodo.desde}
              onChange={(evento) => cambiarPeriodo('hasta', evento.target.value)}
              className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm ${input}`}
            />
          </label>
        </section>

        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className={`text-xs ${muted}`}>
            Mostrando {reportes.length} de {total} reportes del período seleccionado.
          </p>
          <button
            type="button"
            onClick={() => { setVerArchivadosPersonales((actual) => !actual); setPagina(0); }}
            className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${input}`}
          >
            {verArchivadosPersonales ? 'Volver a mis reportes' : 'Mi papelera'}
            {archivoPersonal.ids.size > 0 && ` (${archivoPersonal.ids.size})`}
          </button>
        </div>

        {error && (
          <div className={`mb-4 flex items-center gap-2 rounded-xl border p-3 text-sm ${darkMode ? 'border-red-500/40 bg-red-950/30 text-red-200' : 'border-red-200 bg-red-50 text-red-700'}`}>
            <AlertCircle size={16} /> {error}
          </div>
        )}
        {archivoPersonal.error && (
          <div className={`mb-4 rounded-xl border p-3 text-xs ${darkMode ? 'border-amber-500/40 bg-amber-950/30 text-amber-200' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
            No se pudo cargar tu archivo personal. Ejecuta ARCHIVO_PERSONAL_HISTORIALES.sql en Supabase. {archivoPersonal.error}
          </div>
        )}
        {mensaje && (
          <div className={`mb-4 rounded-xl border p-3 text-sm font-medium ${darkMode ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
            {mensaje}
          </div>
        )}

        {cargando ? (
          <div className={`flex items-center justify-center gap-2 py-16 text-sm ${muted}`}>
            <Loader2 size={18} className="animate-spin" /> Cargando reportes...
          </div>
        ) : total === 0 ? (
          <div className={`rounded-2xl border p-10 text-center ${card}`}>
            <ClipboardList size={36} className={`mx-auto mb-3 ${muted}`} />
            <p className={`font-bold ${strong}`}>No hay reportes en este período</p>
            <p className={`mt-1 text-sm ${muted}`}>Prueba con otras fechas o selecciona todas tus sucursales.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {reportes.map((reporte) => (
              <article key={reporte.id} className={`rounded-2xl border p-4 ${card}`}>
                <div className="flex items-start justify-between gap-3">
                  <h2 className={`text-sm font-bold ${strong}`}>
                    {reporte.sucursales?.nombre || `Sucursal ${reporte.sucursal_id}`}
                    <span className={`ml-2 text-xs font-normal ${muted}`}>
                      {new Date(`${reporte.fecha}T12:00:00`).toLocaleDateString('es-BO')}
                      {reporte.hora_ingreso ? ` · ${reporte.hora_ingreso}` : ''}
                    </span>
                  </h2>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => imprimirReporte(reporte)}
                      title="Imprimir reporte"
                      aria-label={`Imprimir reporte de ${reporte.sucursales?.nombre || 'la sucursal'}`}
                      className={`rounded-lg p-2 ${muted} transition hover:bg-cyan-500/10 hover:text-cyan-500`}
                    >
                      <Printer size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => archivarReportePersonal(reporte.id, !verArchivadosPersonales)}
                      disabled={procesandoId === reporte.id}
                      title={verArchivadosPersonales ? 'Restaurar solo para mí' : 'Mover a mi papelera'}
                      aria-label={`${verArchivadosPersonales ? 'Restaurar' : 'Archivar'} reporte de ${reporte.sucursales?.nombre || 'la sucursal'} solo para mí`}
                      className={`rounded-lg p-2 ${muted} transition hover:bg-amber-500/10 hover:text-amber-500 disabled:opacity-50`}
                    >
                      {verArchivadosPersonales
                        ? <ArchiveRestore size={15} />
                        : <Archive size={15} />}
                    </button>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-3 xl:grid-cols-6">
                  {[
                    ['Saldo inicial', reporte.saldo_inicio_dia],
                    ['Ingresos del día', reporte.ingresos_dia],
                    ['Total para hornear', reporte.total_pollos_hornear],
                    ['Saldo final', reporte.saldo_final_dia],
                    ['Vendidos (conteo)', reporte.pollos_vendidos],
                    ['Vendidos (sistema)', reporte.pollos_vendidos_sistema ?? TEXTO_NO_INFORMADO],
                  ].map(([label, valor]) => (
                    <div key={label} className={`rounded-xl p-3 ${darkMode ? 'bg-slate-800' : 'bg-gray-100'}`}>
                      <p className={`text-xs ${muted}`}>{label}</p>
                      <p className={`mt-1 text-lg font-bold ${strong}`}>{valor}</p>
                    </div>
                  ))}
                </div>
                {(reporte.obs_pollos_enfermos || reporte.obs_pollos_pequenos || reporte.obs_otros) && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {reporte.obs_pollos_enfermos && <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-[9px] font-bold text-red-500">Pollos enfermos</span>}
                    {reporte.obs_pollos_pequenos && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-500">Pollos pequeños</span>}
                    {reporte.obs_otros && <span className="rounded-full bg-gray-500/10 px-2 py-0.5 text-[9px] font-bold text-gray-500">Otros</span>}
                  </div>
                )}
                {reporte.observaciones_detalle && (
                  <p className={`mt-2 whitespace-pre-wrap text-xs italic ${muted}`}>“{reporte.observaciones_detalle}”</p>
                )}
                <p className={`mt-2 text-[10px] ${muted}`}>
                  Cajero: {reporte.cajero || TEXTO_NO_INFORMADO} · Supervisor: {reporte.supervisor || TEXTO_NO_INFORMADO} · Registrado por: {reporte.creado_por_nombre || TEXTO_NO_INFORMADO}
                </p>
                {reporte.firma_url && (
                  <img
                    src={reporte.firma_url}
                    alt={`Firma del reporte de ${reporte.sucursales?.nombre || 'la sucursal'}`}
                    className="mt-3 h-20 max-w-xs rounded-lg border border-slate-300 bg-white object-contain p-2"
                  />
                )}
              </article>
            ))}

            {total > POR_PAGINA && (
              <div className={`flex items-center justify-between pt-2 ${muted}`}>
                <span className="text-xs">Página {pagina + 1} de {Math.ceil(total / POR_PAGINA)}</span>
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
                    disabled={(pagina + 1) * POR_PAGINA >= total}
                    onClick={() => setPagina((actual) => actual + 1)}
                    className={`rounded-lg border p-2 disabled:opacity-40 ${input}`}
                    aria-label="Página siguiente"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
