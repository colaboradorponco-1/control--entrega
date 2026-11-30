import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { useAvisos } from '../../hooks/useAvisos';
import TarjetaAviso from '../../components/TarjetaAviso';
import {
  SECCIONES, TEXTO_SECCION, detalleDe, estaActivo, estaArchivado, estaEnPapelera,
  nombreSucursal, normalizarAvisos, seccionDe, textoONulo,
} from './datosAviso';
import { rutaParaAviso } from './rutaAviso';
import {
  AlertTriangle, ArrowLeft, Bell, CheckCheck, ClipboardList,
  Inbox, Loader2, Moon, Package, PackageCheck, RefreshCw, Search, Sun, Warehouse, X,
} from 'lucide-react';

/**
 * Bandeja unificada de notificaciones.
 *
 * Es LA bandeja del sistema: todos los avisos que el usuario recibe
 * (pedidos, recepciones, reportes de entrega y revisiones) en un solo
 * feed, con busqueda, filtros con contador y agrupacion por pedido.
 *
 * Las bandejas viejas por rol (/avisos, /sucursal/avisos, etc.) ya
 * no existen como paginas: esas rutas redirigen acá. Asi hay una sola
 * bandeja y el usuario nunca tiene que preguntarse cual usar.
 */

const ICONO_CATEGORIA = {
  pedidos: Package,
  recepciones: PackageCheck,
  'ingresos-planta': Warehouse,
  reportes: ClipboardList,
  revisiones: AlertTriangle,
  general: Bell,
};

/** Reglas de cada chip de la bandeja. */
const FILTRAR = {
  todos: (aviso) => estaActivo(aviso),
  'sin-leer': (aviso) => estaActivo(aviso) && !aviso.leido,
  pedidos: (aviso) => estaActivo(aviso) && seccionDe(aviso) === 'pedidos',
  recepciones: (aviso) => estaActivo(aviso) && seccionDe(aviso) === 'recepciones',
  'ingresos-planta': (aviso) => estaActivo(aviso) && seccionDe(aviso) === 'ingresos-planta',
  reportes: (aviso) => estaActivo(aviso) && seccionDe(aviso) === 'reportes',
  revisiones: (aviso) => estaActivo(aviso) && seccionDe(aviso) === 'revisiones',
  general: (aviso) => estaActivo(aviso) && seccionDe(aviso) === 'general',
  archivados: (aviso) => estaArchivado(aviso),
  papelera: (aviso) => estaEnPapelera(aviso),
};

const coincideBusqueda = (aviso, termino) => {
  const limpio = termino.trim().toLowerCase();
  if (!limpio) return true;
  return [
    aviso.titulo,
    aviso.mensaje,
    detalleDe(aviso),
    aviso.sucursal_nombre,
    nombreSucursal(aviso),
    aviso.origen_nombre,
    aviso.estado_producto,
    aviso.tipo,
    aviso.tipo_notificacion,
    aviso.pedido_id ? `#${aviso.pedido_id}` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .includes(limpio);
};

const fechaCorta = (valor) => {
  if (!valor) return '';
  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) return '';
  return fecha.toLocaleString('es-BO', {
    timeZone: 'America/La_Paz',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export default function BandejaNotificaciones() {
  const { darkMode, toggleTheme } = useTheme();
  const { perfil } = useAuth();
  const navigate = useNavigate();
  const {
    avisos: avisosCrudos, urls, miniaturas, erroresUrl, erroresMiniatura, cargando, error, cargar, marcarLeida, marcarTodas,
    archivar, restaurar, moverAPapelera, restaurarDePapelera, eliminarDefinitivo,
  } = useAvisos();

  // Las columnas que faltan en la base llegan como undefined: se
  // pasan a null para poder mostrar "—" y no romper los filtros.
  const avisos = useMemo(() => normalizarAvisos(avisosCrudos), [avisosCrudos]);

  const [filtro, setFiltro] = useState('todos');
  const [busqueda, setBusqueda] = useState('');
  const [foto, setFoto] = useState(null);
  const [parametrosUrl, setParametrosUrl] = useSearchParams();

  // El filtro vive en la URL: asi se puede abrir la bandeja direto
  // en "Recepciones" (por ejemplo desde el panel del despachador) y
  // el boton "atras" del navegador funciona como se espera.
  useEffect(() => {
    const pedido = parametrosUrl.get('filtro');
    if (pedido && SECCIONES.some((seccion) => seccion.id === pedido)) {
      setFiltro(pedido);
    }
  }, [parametrosUrl]);

  const cambiarFiltro = (nuevo) => {
    setFiltro(nuevo);
    if (nuevo === 'todos') {
      setParametrosUrl((anterior) => {
        const copia = new URLSearchParams(anterior);
        copia.delete('filtro');
        return copia;
      }, { replace: true });
      return;
    }
    setParametrosUrl((anterior) => {
      const copia = new URLSearchParams(anterior);
      copia.set('filtro', nuevo);
      return copia;
    }, { replace: true });
  };

  useEffect(() => {
    const cerrar = (evento) => {
      if (evento.key === 'Escape') setFoto(null);
    };
    document.addEventListener('keydown', cerrar);
    return () => document.removeEventListener('keydown', cerrar);
  }, []);

  const avisosActivos = avisos.filter((aviso) => estaActivo(aviso));
  const sinLeer = avisosActivos.filter((aviso) => !aviso.leido).length;

  const conteos = useMemo(() => {
    const base = {
      todos: avisosActivos.length,
      'sin-leer': sinLeer,
      archivados: avisos.filter((aviso) => estaArchivado(aviso)).length,
      papelera: avisos.filter((aviso) => estaEnPapelera(aviso)).length,
    };
    SECCIONES.forEach(({ id }) => {
      if (['todos', 'sin-leer', 'archivados', 'papelera'].includes(id)) return;
      base[id] = avisosActivos.filter((aviso) => seccionDe(aviso) === id).length;
    });
    return base;
  }, [avisos, avisosActivos, sinLeer]);

  const visibles = useMemo(() => {
    const regla = FILTRAR[filtro] || FILTRAR.todos;
    return avisos
      .filter(regla)
      .filter((aviso) => coincideBusqueda(aviso, busqueda))
      .sort((a, b) => String(b.creado_en || '').localeCompare(String(a.creado_en || '')));
  }, [avisos, filtro, busqueda]);

  // Un hilo por pedido, como los grupos de Gmail. Los avisos sueltos
  // (sin pedido) se muestran por separado.
  const grupos = useMemo(() => {
    const mapa = new Map();
    visibles.forEach((aviso) => {
      const clave = aviso.pedido_id ? `p-${aviso.pedido_id}` : `a-${aviso.id}`;
      if (!mapa.has(clave)) {
        mapa.set(clave, { clave, pedidoId: aviso.pedido_id || null, avisos: [] });
      }
      mapa.get(clave).avisos.push(aviso);
    });
    return [...mapa.values()].map((grupo) => {
      const avisosGrupo = [...grupo.avisos].sort((a, b) =>
        String(b.creado_en || '').localeCompare(String(a.creado_en || ''))
      );
      const masReciente = avisosGrupo[0];
      return {
        ...grupo,
        avisos: avisosGrupo,
        sinLeer: avisosGrupo.filter((aviso) => !aviso.leido).length,
        seccion: seccionDe(masReciente),
        titulo: masReciente?.titulo ?? null,
        detalle: detalleDe(masReciente),
        sucursal: avisosGrupo.map(nombreSucursal).find(Boolean) ?? null,
        origen: avisosGrupo.find((aviso) => aviso.origen_nombre)?.origen_nombre ?? null,
        fecha: masReciente?.creado_en ?? null,
      };
    });
  }, [visibles]);

  const rol = perfil?.roles?.nombre;
  // Solo el administrador y el superadministrador pueden borrar
  // definitivamente un aviso (y solo el suyo, desde la papelera).
  const puedeEliminar = ['administrador', 'superadministrador', 'superadmin'].includes(rol);

  const abrirAviso = async (aviso) => {
    if (!aviso.leido) await marcarLeida(aviso);
    // El destino depende del TIPO del aviso (recibo, multa, pedido,
    // ingreso de planta) y del ROL que lo mira. Todo en un solo
    // helper, para que la campana y la bandeja lleven al mismo lado.
    const destino = rutaParaAviso(aviso, rol);
    if (destino.estado) {
      navigate(destino.ruta, { state: destino.estado });
      return;
    }
    navigate(destino.ruta);
  };

  const verFoto = (url) => {
    if (url) setFoto(url);
  };

  const card = darkMode ? 'border-slate-800 bg-slate-900' : 'border-gray-200 bg-white';
  const texto = darkMode ? 'text-slate-100' : 'text-gray-900';
  const tenue = darkMode ? 'text-slate-400' : 'text-gray-500';
  const borde = darkMode ? 'border-slate-800' : 'border-gray-200';
  const suave = darkMode ? 'bg-slate-800/60' : 'bg-gray-50';
  const tema = { borde, texto, tenue, hoja: darkMode ? 'bg-slate-900' : 'bg-white', suave };

  return (
    <main className={`min-h-screen px-4 py-6 md:px-8 md:py-8 ${darkMode ? 'bg-slate-950 text-slate-100' : 'bg-gray-100 text-gray-900'}`}>
      <div className="mx-auto max-w-5xl">
        <header className={`mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-5 shadow ${card}`}>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className={`rounded-xl border p-2.5 transition ${borde} ${tenue} hover:opacity-80`}
              title="Volver"
            >
              <ArrowLeft size={18} />
            </button>
            <div>
              <h1 className={`flex items-center gap-2 text-xl font-black md:text-2xl ${texto}`}>
                <Bell size={20} className="text-amber-500" /> Notificaciones
              </h1>
              <p className={`text-sm ${tenue}`}>
                Todos tus avisos en un solo lugar: pedidos, recepciones, reportes, revisiones y avisos sueltos.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {sinLeer > 0 && (
              <button
                type="button"
                onClick={marcarTodas}
                className="flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm font-semibold text-amber-600 transition hover:bg-amber-500/20"
              >
                <CheckCheck size={16} /> Marcar todo
              </button>
            )}
            <button
              type="button"
              onClick={() => cargar()}
              className={`rounded-xl border p-2.5 transition ${borde} ${tenue} hover:opacity-80`}
              title="Actualizar"
            >
              <RefreshCw size={18} />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className={`rounded-xl border p-2.5 transition ${borde} ${tenue} hover:opacity-80`}
              title="Cambiar tema"
            >
              {darkMode ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </header>

        <section className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            { texto: 'Avisos totales', valor: avisosActivos.length, icono: Bell },
            { texto: 'Sin leer', valor: sinLeer, icono: Bell },
            { texto: 'Pedidos', valor: conteos.pedidos, icono: Package },
            { texto: 'Recepciones', valor: conteos.recepciones, icono: PackageCheck },
          ].map(({ texto: rotulo, valor, icono: Icono }) => (
            <div key={rotulo} className={`rounded-2xl border p-4 ${card}`}>
              <div className="flex items-center justify-between">
                <p className={`text-xs font-bold uppercase tracking-wide ${tenue}`}>{rotulo}</p>
                <Icono size={14} className="text-amber-500" />
              </div>
              <p className={`mt-1 text-2xl font-black ${texto}`}>{valor}</p>
            </div>
          ))}
        </section>

        <div className={`mb-4 flex flex-wrap items-center gap-2 rounded-2xl border p-3 ${card}`}>
          <div className="relative min-w-0 flex-1">
            <Search size={16} className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 ${tenue}`} />
            <input
              type="search"
              value={busqueda}
              onChange={(evento) => setBusqueda(evento.target.value)}
              placeholder="Buscar por texto, sucursal, origen o #pedido"
              className={`w-full rounded-xl border py-2.5 pl-9 pr-3 text-sm outline-none transition ${
                darkMode
                  ? 'border-slate-800 bg-slate-950/60 text-white placeholder-slate-500 focus:border-amber-500'
                  : 'border-gray-200 bg-gray-50 text-gray-900 placeholder-gray-400 focus:border-amber-500'
              }`}
            />
          </div>
          {busqueda && (
            <button
              type="button"
              onClick={() => setBusqueda('')}
              className={`rounded-xl border p-2.5 transition ${borde} ${tenue} hover:opacity-80`}
              title="Limpiar busqueda"
            >
              <X size={16} />
            </button>
          )}
        </div>

        <div className="mb-2 flex flex-wrap gap-2">
          {SECCIONES.filter((item) => {
            // Las secciones sin avisos se esconden: mostrar un filtro
            // vacio solo confunde. Los estados (Todos, Sin leer,
            // Archivados y Papelera) se muestran siempre, y la
            // seccion activa nunca se oculta.
            if (filtro === item.id) return true;
            if (['todos', 'sin-leer', 'archivados', 'papelera'].includes(item.id)) return true;
            return (conteos[item.id] || 0) > 0;
          }).map((item) => (
            <button
              key={item.id}
              type="button"
              title={item.ayuda}
              onClick={() => cambiarFiltro(item.id)}
              className={`rounded-xl border px-3.5 py-2 text-sm font-semibold transition ${
                filtro === item.id
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-600'
                  : `${borde} ${tenue} hover:opacity-80`
              }`}
            >
              {item.texto}
              {conteos[item.id] > 0 && (
                <span className={`ml-1.5 text-xs ${tenue}`}>({conteos[item.id]})</span>
              )}
            </button>
          ))}
        </div>

        <p className={`mb-4 text-xs ${tenue}`}>
          Cada filtro se abre con el mouse para saber que avisos trae.
          {filtro !== 'todos' && filtro !== 'archivados' && filtro !== 'papelera' && (
            <> Ahora estas viendo: <span className="font-semibold">{SECCIONES.find((s) => s.id === filtro)?.texto}</span>.</>
          )}
        </p>

        {cargando && (
          <div className={`flex items-center justify-center gap-2 py-16 text-sm ${tenue}`}>
            <Loader2 size={18} className="animate-spin" /> Cargando avisos...
          </div>
        )}

        {!cargando && error && (
          <div className={`rounded-2xl border p-6 text-center text-sm ${card} ${tenue}`}>{error}</div>
        )}

        {!cargando && !error && grupos.length === 0 && (
          <div className={`rounded-2xl border p-10 text-center ${card}`}>
            <Inbox size={26} className={`mx-auto mb-2 ${tenue}`} />
            <p className={`text-sm ${tenue}`}>
              {busqueda
                ? 'No hay avisos que coincidan con la busqueda.'
                : filtro === 'archivados'
                  ? 'No tenes avisos archivados.'
                  : filtro === 'papelera'
                    ? 'Tu papelera esta vacia.'
                    : 'Todavia no tenes avisos.'}
            </p>
          </div>
        )}

        <div className="grid gap-3">
          {grupos.map((grupo) => {
            const Icono = ICONO_CATEGORIA[grupo.seccion] || Bell;
            return (
              <section key={grupo.clave} className={`rounded-2xl border p-4 ${card}`}>
                <header className={`mb-3 border-b pb-3 ${borde}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-2 text-amber-500">
                        <Icono size={16} />
                      </span>
                      <div className="min-w-0">
                        <p className={`truncate text-sm font-black ${texto}`}>
                          {grupo.pedidoId ? `Pedido #${grupo.pedidoId}` : textoONulo(grupo.titulo)}
                          {grupo.avisos.length > 1 && (
                            <span className={`ml-2 text-xs font-semibold ${tenue}`}>
                              {grupo.avisos.length} avisos
                            </span>
                          )}
                        </p>
                        <p className={`truncate text-xs ${tenue}`}>
                          {[textoONulo(grupo.sucursal), fechaCorta(grupo.fecha) || '—'].join(' - ')}
                        </p>
                      </div>
                    </div>
                    {grupo.sinLeer > 0 && (
                      <span className="rounded-full bg-red-500/15 px-2.5 py-1 text-[11px] font-bold text-red-500">
                        {grupo.sinLeer} sin leer
                      </span>
                    )}
                  </div>

                  {/* Columnas del hilo: seccion y detalle. */}
                  <dl className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
                    <div className="min-w-0">
                      <dt className={`text-[10px] font-bold uppercase tracking-wide ${tenue}`}>Sección</dt>
                      <dd className="mt-0.5">
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-bold text-amber-600">
                          {TEXTO_SECCION[grupo.seccion] || 'Otros avisos'}
                        </span>
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className={`text-[10px] font-bold uppercase tracking-wide ${tenue}`}>Detalle</dt>
                      <dd className={`mt-0.5 line-clamp-2 text-xs ${texto}`}>
                        {textoONulo(grupo.detalle)}
                      </dd>
                    </div>
                  </dl>

                  <p className={`mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] ${tenue}`}>
                    <span>Origen: {textoONulo(grupo.origen)}</span>
                    <span>Fecha: {fechaCorta(grupo.fecha) || '—'}</span>
                  </p>
                </header>
                <div className="grid gap-2">
                  {grupo.avisos.map((aviso) => (
                    <TarjetaAviso
                      key={aviso.id}
                      aviso={aviso}
                      urls={urls}
                      miniaturas={miniaturas}
                      erroresUrl={erroresUrl}
                      erroresMiniatura={erroresMiniatura}
                      theme={tema}
                      onMarcarLeida={marcarLeida}
                      onAbrir={abrirAviso}
                      onVerFoto={verFoto}
                      onArchivar={archivar}
                      onRestaurar={restaurar}
                      onMoverAPapelera={moverAPapelera}
                      onRestaurarDePapelera={restaurarDePapelera}
                      onEliminarDefinitivo={puedeEliminar ? eliminarDefinitivo : undefined}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {foto && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4"
          onClick={() => setFoto(null)}
          role="presentation"
        >
          <img src={foto} alt="Evidencia del aviso" className="max-h-[85vh] max-w-full rounded-xl shadow-2xl" />
        </div>
      )}
    </main>
  );
}
