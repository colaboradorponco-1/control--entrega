import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, Archive, ArchiveRestore, ArrowLeft, Boxes, CalendarDays, CheckCircle,
  Loader2, LogOut, RefreshCw, Search, Sun, Moon,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { authRepository } from '../../repositories/AuthRepository';
import { supabase } from '../../config/supabaseClient';
import { useAutoDismiss } from '../../hooks/useAutoDismiss';
import { stockCrudoActualSucursal } from '../../utils/inventarioSucursal';
import { TIPOS_ARCHIVO_PERSONAL } from '../../repositories/archivoPersonalRepository';
import { useArchivoPersonal } from '../../hooks/useArchivoPersonal';

const FECHA = (valor) => (
  valor ? new Date(`${valor}T12:00:00`).toLocaleDateString('es-BO') : '—'
);

const formatoHora = (valor) => (valor ? String(valor).slice(0, 5) : '—');

const conteoFisico = (registro) => {
  const valor = registro.pollos_crudos_contados
    ?? (registro.conteo_guardado_en || registro.cerrado_en ? registro.pollos_crudos : null);
  return valor == null || valor === '' ? null : Number(valor);
};

const disponibleDelDia = (registro) => {
  if (registro.pollos_recibidos_en_conteo != null) {
    return Number(registro.pollos_recibidos_en_conteo) || 0;
  }
  return (Number(registro.pollos_crudos_iniciales) || 0)
    + (Number(registro.pollos_recibidos) || 0)
    + (Number(registro.pollos_ingreso_manual) || 0);
};

export default function InventarioGeneral() {
  const { usuario, perfil } = useAuth();
  const { darkMode, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [registros, setRegistros] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [procesandoId, setProcesandoId] = useState(null);
  const [verArchivadosPersonales, setVerArchivadosPersonales] = useState(false);
  const [sucursalFiltro, setSucursalFiltro] = useState('');
  const [fechaFiltro, setFechaFiltro] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');
  useAutoDismiss(error, setError, '');
  useAutoDismiss(mensaje, setMensaje, '');
  const rolActual = perfil?.roles?.nombre;
  const usuarioId = usuario?.id;
  const sucursalPerfilId = perfil?.sucursal_id;
  const archivoPersonal = useArchivoPersonal(TIPOS_ARCHIVO_PERSONAL.INVENTARIOS_SUCURSAL);

  const cargar = useCallback(async ({ silencioso = false } = {}) => {
    try {
      if (!silencioso) setCargando(true);
      setError('');
      let sucursalIdsPermitidas = null;
      if (rolActual === 'dueno') {
        const { data: perfilDueno, error: perfilError } = await supabase
          .from('perfiles_usuario')
          .select('dueno_id')
          .eq('usuario_id', usuarioId)
          .maybeSingle();
        if (perfilError) throw perfilError;
        if (!perfilDueno?.dueno_id) sucursalIdsPermitidas = [];
        else {
          const { data: asignaciones, error: asignacionesError } = await supabase
            .from('sucursal_duenos')
            .select('sucursal_id')
            .eq('dueno_id', perfilDueno.dueno_id);
          if (asignacionesError) throw asignacionesError;
          sucursalIdsPermitidas = (asignaciones || []).map((item) => Number(item.sucursal_id));
        }
      } else if (rolActual === 'sucursal') {
        sucursalIdsPermitidas = sucursalPerfilId ? [Number(sucursalPerfilId)] : [];
      }

      let query = supabase
        .from('inventario_sucursal')
        .select(`
          id, sucursal_id, fecha, pollos_crudos, pollos_crudos_contados, pollos_crudos_iniciales,
          pollos_recibidos, pollos_ingreso_manual, pollos_recibidos_en_conteo,
          hora_corte, conteo_guardado_en, cerrado_en,
          observaciones, observaciones_producto,
          sucursales ( nombre, sector )
        `)
        .not('hora_corte', 'is', null)
        .order('fecha', { ascending: false })
        .order('sucursal_id', { ascending: true })
        .limit(500);
      if (sucursalIdsPermitidas?.length) query = query.in('sucursal_id', sucursalIdsPermitidas);
      if (sucursalIdsPermitidas?.length === 0) {
        setRegistros([]);
        return;
      }
      const { data, error: consultaError } = await query;
      if (consultaError) throw consultaError;
      setRegistros(data || []);
    } catch (err) {
      setError(err.message || 'No se pudieron cargar los inventarios diarios.');
      setRegistros([]);
    } finally {
      if (!silencioso) setCargando(false);
    }
  }, [rolActual, sucursalPerfilId, usuarioId]);

  useEffect(() => {
    cargar();
    const canal = supabase
      .channel('inventario-general-sucursales')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventario_sucursal' },
        () => cargar({ silencioso: true }))
      .subscribe();
    return () => { supabase.removeChannel(canal); };
  }, [cargar]);

  const sucursales = useMemo(() => {
    const unicas = new Map();
    registros.forEach((registro) => {
      if (!unicas.has(registro.sucursal_id)) {
        unicas.set(registro.sucursal_id, registro.sucursales?.nombre || `Sucursal ${registro.sucursal_id}`);
      }
    });
    return [...unicas.entries()].sort((a, b) => a[1].localeCompare(b[1], 'es'));
  }, [registros]);

  const visibles = useMemo(() => {
    const termino = busqueda.trim().toLocaleLowerCase('es-BO');
    return registros.filter((registro) => (
      (archivoPersonal.ids.has(String(registro.id)) === verArchivadosPersonales)
      && (!sucursalFiltro || Number(registro.sucursal_id) === Number(sucursalFiltro))
      && (!fechaFiltro || registro.fecha === fechaFiltro)
      && (!termino
        || (registro.sucursales?.nombre || '').toLocaleLowerCase('es-BO').includes(termino)
        || (registro.sucursales?.sector || '').toLocaleLowerCase('es-BO').includes(termino)
        || registro.fecha.includes(termino))
    ));
  }, [archivoPersonal.ids, busqueda, fechaFiltro, registros, sucursalFiltro, verArchivadosPersonales]);

  const continuidadPorId = useMemo(() => {
    const grupos = new Map();
    registros.forEach((registro) => {
      if (!grupos.has(registro.sucursal_id)) grupos.set(registro.sucursal_id, []);
      grupos.get(registro.sucursal_id).push(registro);
    });

    const inconsistencias = new Map();
    grupos.forEach((planillas) => {
      let ultimoCierre = null;
      [...planillas].sort((a, b) => a.fecha.localeCompare(b.fecha)).forEach((registro) => {
        const inicial = Number(registro.pollos_crudos_iniciales) || 0;
        if (ultimoCierre) {
          inconsistencias.set(registro.id, {
            coincide: inicial === ultimoCierre.conteo,
            esperado: ultimoCierre.conteo,
            recibido: inicial,
            fechaCierre: ultimoCierre.fecha,
          });
        }

        const conteo = conteoFisico(registro);
        if (registro.cerrado_en && conteo !== null) {
          ultimoCierre = { conteo, fecha: registro.fecha };
        }
      });
    });
    return inconsistencias;
  }, [registros]);

  const saldosVigentes = useMemo(() => {
    const termino = busqueda.trim().toLocaleLowerCase('es-BO');
    const ultimosPorSucursal = new Map();
    registros.forEach((registro) => {
      const coincideSucursal = !sucursalFiltro
        || Number(registro.sucursal_id) === Number(sucursalFiltro);
      const coincideBusqueda = !termino
        || (registro.sucursales?.nombre || '').toLocaleLowerCase('es-BO').includes(termino)
        || (registro.sucursales?.sector || '').toLocaleLowerCase('es-BO').includes(termino);
      if (coincideSucursal && coincideBusqueda && !ultimosPorSucursal.has(registro.sucursal_id)) {
        ultimosPorSucursal.set(registro.sucursal_id, registro);
      }
    });
    return [...ultimosPorSucursal.values()];
  }, [busqueda, registros, sucursalFiltro]);

  const cambiarArchivoPersonal = async (registro, archivar) => {
    try {
      setProcesandoId(registro.id);
      setError('');
      if (archivar) await archivoPersonal.archivar(registro.id);
      else await archivoPersonal.restaurar(registro.id);
      setMensaje(archivar ? 'Inventario oculto solo para tu cuenta.' : 'Inventario restaurado en tu vista.');
    } catch (err) {
      setError(err.message || 'No se pudo actualizar tu archivo personal.');
    } finally {
      setProcesandoId(null);
    }
  };

  const rol = perfil?.roles?.nombre;
  const alcanceTitulo = rol === 'dueno'
    ? 'Mis sucursales · consulta general'
    : rol === 'sucursal'
      ? 'Mi sucursal · consulta general'
      : 'Consulta general · solo lectura';
  const descripcionAlcance = rol === 'dueno'
    ? 'Solo se muestran las sucursales asignadas a tu cuenta de dueño.'
    : rol === 'sucursal'
      ? 'Solo se muestra el inventario de tu sucursal asignada.'
      : 'Puedes consultar todas las sucursales. La papelera solo afecta tu cuenta.';
  const resumen = useMemo(() => ({
    sucursales: new Set(visibles.map((registro) => registro.sucursal_id)).size,
    saldoActual: saldosVigentes.reduce(
      (total, registro) => total + (stockCrudoActualSucursal(registro) || 0),
      0,
    ),
    cerrados: visibles.filter((registro) => registro.cerrado_en).length,
    abiertos: visibles.filter((registro) => !registro.cerrado_en).length,
    continuidadPendiente: visibles.filter(
      (registro) => continuidadPorId.get(registro.id)?.coincide === false,
    ).length,
    sucursalesConSaldo: saldosVigentes.length,
    saldosProvisionales: saldosVigentes.filter((registro) => !registro.cerrado_en).length,
  }), [continuidadPorId, saldosVigentes, visibles]);
  const card = 'inventario-glass';
  const muted = 'inventario-text-muted';
  const strong = 'inventario-text-strong';
  const input = 'inventario-glass-control';

  return (
    <main className={`inventario-aero-page min-h-screen p-4 md:p-8 ${darkMode ? 'text-slate-100' : 'text-gray-900'}`}>
      <header className={`mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5 ${card}`}>
        <div className="flex items-center gap-3">
          <span className="inventario-brand-icon rounded-xl p-2.5"><Boxes size={21} /></span>
          <div>
            <p className="inventario-brand-kicker text-xs font-bold uppercase tracking-wide">{alcanceTitulo}</p>
            <h1 className={`text-xl font-black ${strong}`}>Inventario diario de pollo crudo</h1>
            <p className={`text-xs ${muted}`}>{descripcionAlcance}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => navigate(-1)} className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${input}`}>
            <ArrowLeft size={15} /> Volver
          </button>
          <button type="button" onClick={toggleTheme} className={`rounded-lg border p-2 ${input}`} aria-label="Cambiar tema">
            {darkMode ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <button type="button" onClick={() => authRepository.logout()} className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 px-3 py-2 text-sm font-semibold text-red-500">
            <LogOut size={15} /> Salir
          </button>
        </div>
      </header>

      <section className={`rounded-2xl border p-4 md:p-6 ${card}`}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <label className={`flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border px-3 py-2 ${input}`}>
            <Search size={16} className={muted} />
            <input value={busqueda} onChange={(event) => setBusqueda(event.target.value)} placeholder="Buscar sucursal o sector" className="w-full bg-transparent text-sm outline-none" />
          </label>
          <label className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${input}`}>
            <CalendarDays size={15} className={muted} />
            <input type="date" value={fechaFiltro} onChange={(event) => setFechaFiltro(event.target.value)} className="bg-transparent" aria-label="Filtrar por fecha" />
          </label>
          <select value={sucursalFiltro} onChange={(event) => setSucursalFiltro(event.target.value)} className={`rounded-lg border px-3 py-2 text-sm ${input}`} aria-label="Filtrar por sucursal">
            <option value="">Todas las sucursales visibles</option>
            {sucursales.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
          </select>
          <button type="button" onClick={() => setVerArchivadosPersonales((valor) => !valor)} className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${input}`}>
            <Archive size={15} /> {verArchivadosPersonales ? 'Volver a mi bandeja' : 'Mi papelera'}
          </button>
          <button type="button" onClick={() => cargar()} disabled={cargando} className="inventario-brand-primary inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-bold disabled:opacity-50">
            <RefreshCw size={15} className={cargando ? 'animate-spin' : ''} /> Actualizar
          </button>
        </div>

        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-5">
          <div className={`rounded-xl border px-4 py-3 ${card}`}>
            <p className={`text-[11px] font-bold uppercase tracking-wide ${muted}`}>{verArchivadosPersonales ? 'Mi papelera' : 'Inventarios visibles para mí'}</p>
            <p className={`mt-1 text-2xl font-black ${strong}`}>{visibles.length}</p>
          </div>
          <div className={`rounded-xl border px-4 py-3 ${card}`}>
            <p className={`text-[11px] font-bold uppercase tracking-wide ${muted}`}>Sucursales</p>
            <p className={`mt-1 text-2xl font-black ${strong}`}>{resumen.sucursales}</p>
          </div>
          <div className={`rounded-xl border px-4 py-3 ${card}`}>
            <p className={`text-[11px] font-bold uppercase tracking-wide ${muted}`}>Saldo actual</p>
            <p className="mt-1 text-2xl font-black text-[#795b00] dark:text-[#FCC302]">
              {resumen.sucursalesConSaldo ? `${resumen.saldoActual} u` : '—'}
            </p>
            <p className={`mt-1 text-[10px] ${muted}`}>
              Último inventario por sucursal; no suma días.
              {resumen.saldosProvisionales > 0 ? ` ${resumen.saldosProvisionales} abierto(s), provisional.` : ''}
            </p>
          </div>
          <div className={`rounded-xl border px-4 py-3 ${card}`}>
            <p className={`text-[11px] font-bold uppercase tracking-wide ${muted}`}>Cerrados / abiertos</p>
            <p className={`mt-1 text-2xl font-black ${strong}`}><span className="text-[#424243] dark:text-[#FCC302]">{resumen.cerrados}</span> <span className={muted}>/</span> <span className="text-[#795b00] dark:text-white">{resumen.abiertos}</span></p>
          </div>
          <div className={`rounded-xl border px-4 py-3 ${card}`}>
            <p className={`text-[11px] font-bold uppercase tracking-wide ${muted}`}>Continuidad por revisar</p>
            <p className={`mt-1 text-2xl font-black ${resumen.continuidadPendiente ? 'text-[#CF141D]' : 'text-[#424243] dark:text-[#FCC302]'}`}>
              {resumen.continuidadPendiente}
            </p>
          </div>
        </div>

        {error && <p role="alert" className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">{error}</p>}
        {mensaje && <p role="status" className="inventario-brand-note mb-4 rounded-lg border px-3 py-2 text-sm">{mensaje}</p>}

        <div className="inventario-brand-note mb-4 rounded-xl border p-4 text-sm">
          <p className="font-bold">Cómo leer este inventario</p>
          <p className={`mt-1 text-xs ${muted}`}>
            Saldo inicial + recepciones + ingreso manual = disponible teórico. El conteo físico es lo que se contó realmente; su diferencia puede ser faltante o sobrante. Al cerrar, el conteo físico pasa a ser el saldo inicial del siguiente inventario. El saldo actual de arriba usa solo la última planilla de cada sucursal.
          </p>
        </div>

        {resumen.continuidadPendiente > 0 && (
          <p role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-[#CF141D]/30 bg-[#CF141D]/10 px-3 py-2 text-sm text-[#CF141D]">
            <AlertTriangle size={17} className="mt-0.5 shrink-0" />
            Hay planillas cuyo saldo inicial no coincide con el conteo del cierre anterior. Revisa las filas marcadas y confirma físicamente el saldo antes de continuar.
          </p>
        )}

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1320px] text-sm">
            <thead className="inventario-table-head">
              <tr>
                <th className="px-3 py-3 text-left">Fecha / corte</th>
                <th className="px-3 py-3 text-left">Sucursal</th>
                <th className="px-3 py-3 text-right">Saldo inicial</th>
                <th className="px-3 py-3 text-right">Recepciones</th>
                <th className="px-3 py-3 text-right">Ingreso manual</th>
                <th className="px-3 py-3 text-right">Disponible teórico</th>
                <th className="px-3 py-3 text-right">Conteo físico</th>
                <th className="px-3 py-3 text-right">Diferencia</th>
                <th className="px-3 py-3 text-left">Continuidad</th>
                <th className="px-3 py-3 text-left">Estado</th>
                <th className="px-3 py-3 text-left">Observaciones</th>
                <th className="px-3 py-3 text-right">Mi papelera</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((registro) => {
                const disponible = disponibleDelDia(registro);
                const ajusteManual = Number(registro.pollos_ingreso_manual) || 0;
                const recepciones = Math.max(
                  disponible - (Number(registro.pollos_crudos_iniciales) || 0) - ajusteManual,
                  0,
                );
                const conteo = conteoFisico(registro);
                const diferencia = conteo === null ? null : conteo - disponible;
                const continuidad = continuidadPorId.get(registro.id);
                return (
                  <tr key={registro.id} className="border-t border-inherit transition-colors">
                    <td className={`px-3 py-3 ${strong}`}>{FECHA(registro.fecha)}<span className={`block text-xs ${muted}`}>Corte {formatoHora(registro.hora_corte)}</span></td>
                    <td className={`px-3 py-3 ${strong}`}>{registro.sucursales?.nombre || `Sucursal ${registro.sucursal_id}`}<span className={`block text-xs ${muted}`}>{registro.sucursales?.sector || ''}</span></td>
                    <td className={`px-3 py-3 text-right ${muted}`}>{registro.pollos_crudos_iniciales ?? 0}</td>
                    <td className="px-3 py-3 text-right text-[#424243] dark:text-[#FCC302]">{recepciones}</td>
                    <td className="px-3 py-3 text-right text-[#795b00] dark:text-[#FCC302]">{ajusteManual}</td>
                    <td className={`px-3 py-3 text-right font-bold ${strong}`}>{disponible}</td>
                    <td className={`px-3 py-3 text-right font-black ${strong}`}>{conteo ?? '—'}</td>
                    <td className={`px-3 py-3 text-right font-bold ${
                      diferencia === null ? muted
                        : diferencia < 0 ? 'text-[#CF141D]'
                          : diferencia > 0 ? 'text-[#424243] dark:text-[#FCC302]' : 'text-[#424243] dark:text-[#FCC302]'
                    }`}>
                      {diferencia === null ? '—'
                        : diferencia < 0 ? `Faltan ${Math.abs(diferencia)}`
                          : diferencia > 0 ? `Sobran ${diferencia}` : 'Cuadra'}
                    </td>
                    <td className="px-3 py-3">
                      {continuidad?.coincide === false ? (
                        <span className="inline-flex items-start gap-1 text-xs font-semibold text-[#CF141D]" title={`El cierre del ${FECHA(continuidad.fechaCierre)} fue ${continuidad.esperado} unidades.`}>
                          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                          Esperado {continuidad.esperado}; figura {continuidad.recibido}
                        </span>
                      ) : continuidad ? (
                        <span className="inline-flex items-center gap-1 text-xs text-[#424243] dark:text-[#FCC302]">
                          <CheckCircle size={13} /> Sin descuadre detectado
                        </span>
                      ) : <span className={`text-xs ${muted}`}>Sin cierre previo</span>}
                    </td>
                    <td className="px-3 py-3">
                      <span className={`rounded-full px-2 py-1 text-xs font-bold ${registro.cerrado_en ? 'bg-[#FCC302]/25 text-[#0C0908] dark:text-[#FCC302]' : 'bg-[#424243]/10 text-[#424243] dark:text-white'}`}>
                        {registro.cerrado_en ? 'Cerrado' : 'Abierto'}
                      </span>
                    </td>
                    <td className={`max-w-[240px] px-3 py-3 ${muted}`}>
                      {registro.observaciones_producto || registro.observaciones || '—'}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <div className="flex flex-wrap justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => cambiarArchivoPersonal(registro, !verArchivadosPersonales)}
                          disabled={procesandoId !== null}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold disabled:opacity-40 ${input}`}
                          title={verArchivadosPersonales ? 'Restaurar solo para mí' : 'Mover a mi papelera'}
                        >
                          {verArchivadosPersonales ? <ArchiveRestore size={13} /> : <Archive size={13} />}
                          {verArchivadosPersonales ? 'Restaurar para mí' : 'Mi papelera'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!cargando && visibles.length === 0 && (
                <tr><td colSpan={12} className={`px-3 py-10 text-center ${muted}`}>No hay inventarios diarios reales para estos filtros.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="space-y-3 md:hidden">
          {visibles.map((registro) => {
            const disponible = disponibleDelDia(registro);
            const inicial = Number(registro.pollos_crudos_iniciales) || 0;
            const ajusteManual = Number(registro.pollos_ingreso_manual) || 0;
            const recepciones = Math.max(disponible - inicial - ajusteManual, 0);
            const conteo = conteoFisico(registro);
            const diferencia = conteo === null ? null : conteo - disponible;
            const continuidad = continuidadPorId.get(registro.id);
            return (
              <article key={registro.id} className={`inventario-glass rounded-2xl border p-4 ${strong}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-black">{FECHA(registro.fecha)}</h2>
                    <p className={`mt-1 text-sm font-semibold ${strong}`}>
                      {registro.sucursales?.nombre || `Sucursal ${registro.sucursal_id}`}
                    </p>
                    <p className={`text-xs ${muted}`}>
                      {registro.sucursales?.sector || ''} · corte {formatoHora(registro.hora_corte)}
                    </p>
                  </div>
                  <span className={`rounded-full px-2 py-1 text-xs font-bold ${registro.cerrado_en ? 'bg-[#FCC302]/25 text-[#0C0908] dark:text-[#FCC302]' : 'bg-[#424243]/10 text-[#424243] dark:text-white'}`}>
                    {registro.cerrado_en ? 'Cerrado' : 'Abierto'}
                  </span>
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                  <div><dt className={`text-xs ${muted}`}>Saldo inicial</dt><dd className="font-bold">{inicial} u</dd></div>
                  <div><dt className={`text-xs ${muted}`}>Recepciones</dt><dd className="font-bold">{recepciones} u</dd></div>
                  <div><dt className={`text-xs ${muted}`}>Ingreso manual</dt><dd className="font-bold">{ajusteManual} u</dd></div>
                  <div><dt className={`text-xs ${muted}`}>Disponible teórico</dt><dd className="font-bold">{disponible} u</dd></div>
                  <div><dt className={`text-xs ${muted}`}>Conteo físico</dt><dd className="font-bold">{conteo === null ? 'Pendiente' : `${conteo} u`}</dd></div>
                  <div>
                    <dt className={`text-xs ${muted}`}>Diferencia</dt>
                    <dd className={`font-bold ${
                      diferencia === null ? muted
                        : diferencia < 0 ? 'text-[#CF141D]'
                          : 'text-[#424243] dark:text-[#FCC302]'
                    }`}>
                      {diferencia === null ? '—'
                        : diferencia < 0 ? `Faltan ${Math.abs(diferencia)}`
                          : diferencia > 0 ? `Sobran ${diferencia}` : 'Cuadra'}
                    </dd>
                  </div>
                </dl>
                <div className={`mt-3 rounded-lg border p-2 text-xs ${
                  continuidad?.coincide === false
                    ? 'border-[#CF141D]/30 bg-[#CF141D]/10 text-[#CF141D]'
                    : 'border-[#424243]/15 bg-[#424243]/5 text-[#424243] dark:border-white/15 dark:bg-white/5 dark:text-white/80'
                }`}>
                  {continuidad?.coincide === false
                    ? `Revisar continuidad: debían iniciar ${continuidad.esperado} u y figura ${continuidad.recibido} u.`
                    : continuidad
                      ? 'Saldo inicial coincide con el cierre anterior.'
                      : 'Sin cierre anterior para comparar.'}
                </div>
                {(registro.observaciones_producto || registro.observaciones) && (
                  <p className={`mt-3 text-xs ${muted}`}>
                    {registro.observaciones_producto || registro.observaciones}
                  </p>
                )}
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    onClick={() => cambiarArchivoPersonal(registro, !verArchivadosPersonales)}
                    disabled={procesandoId !== null}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-40 ${input}`}
                  >
                    {verArchivadosPersonales ? <ArchiveRestore size={13} /> : <Archive size={13} />}
                    {verArchivadosPersonales ? 'Restaurar para mí' : 'Mover a mi papelera'}
                  </button>
                </div>
              </article>
            );
          })}
          {!cargando && visibles.length === 0 && (
            <p className={`py-8 text-center text-sm ${muted}`}>No hay inventarios diarios reales para estos filtros.</p>
          )}
        </div>
        {cargando && <p className={`mt-3 flex items-center justify-center gap-2 text-sm ${muted}`}><Loader2 size={16} className="animate-spin" /> Consultando inventarios...</p>}
        <p className={`mt-4 text-xs ${muted}`}>Esta vista no permite editar cantidades. Mover un registro a tu papelera no cambia el inventario ni lo oculta a otros usuarios.</p>
      </section>
    </main>
  );
}
