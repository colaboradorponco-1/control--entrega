import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useAvisos } from '../hooks/useAvisos';
import { estaActivo } from '../modules/notificaciones/datosAviso';
import { rutaParaAviso } from '../modules/notificaciones/rutaAviso';
import { tipoDeAviso } from '../utils/tipoAviso';
import { Bell, X, CheckCheck, Package, Loader2, Inbox, Video, FileText, ImageIcon } from 'lucide-react';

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

const fotosDelAviso = (aviso) => [...new Set([
  ...(aviso.fotos_observaciones || []),
  ...(aviso.fotos_extra || []),
  aviso.foto_url,
  aviso.firma_url,
].filter(Boolean))];

/**
 * Campana configurable para los distintos paneles y tipos de aviso.
 */
export default function PanelNotificaciones({
  titulo = 'Avisos de las sucursales',
  textoVacio = 'Todavia no hay avisos de las sucursales.',
  rutaBandeja = '/notificaciones',
  rutaPedido = '/sucursal',
  mostrarSucursal = true,
  alAbrirAviso,
}) {
  const { darkMode } = useTheme();
  const { perfil } = useAuth();
  const navigate = useNavigate();
  const [abierto, setAbierto] = useState(false);
  const [panelTop, setPanelTop] = useState(null);
  const [miniaturasFallidas, setMiniaturasFallidas] = useState({});
  const contenedorRef = useRef(null);
  const { avisos, urls, miniaturas, erroresUrl, cargando, error, marcarLeida, marcarTodas } = useAvisos({
    cargarEvidencias: abierto,
  });

  // Cierra el panel al hacer click afuera.
  useEffect(() => {
    if (!abierto) return undefined;

    const manejarClick = (evento) => {
      if (contenedorRef.current && !contenedorRef.current.contains(evento.target)) {
        setAbierto(false);
      }
    };
    document.addEventListener('mousedown', manejarClick);
    return () => document.removeEventListener('mousedown', manejarClick);
  }, [abierto]);

  useEffect(() => {
    if (!abierto) {
      setPanelTop(null);
      return undefined;
    }

    const ajustarPosicion = () => {
      if (!window.matchMedia('(max-width: 767px)').matches) {
        setPanelTop(null);
        return;
      }

      const boton = contenedorRef.current?.querySelector('button');
      if (boton) {
        setPanelTop(Math.ceil(boton.getBoundingClientRect().bottom + 8));
      }
    };

    ajustarPosicion();
    window.addEventListener('resize', ajustarPosicion);
    return () => window.removeEventListener('resize', ajustarPosicion);
  }, [abierto]);

  // La campana solo muestra los avisos activos: lo archivado y lo
  // que esta en la papelera no suena.
  const avisosActivos = avisos.filter((aviso) => estaActivo(aviso));
  const sinLeer = avisosActivos.filter((aviso) => !aviso.leido).length;

  const abrirAviso = async (aviso) => {
    if (!aviso.leido) await marcarLeida(aviso);
    setAbierto(false);
    if (alAbrirAviso) {
      alAbrirAviso(aviso);
      return;
    }
    // Mismo destino que la bandeja unificada: el tipo del aviso
    // decide QUE se abre (recibo, multa, pedido, ingreso de planta)
    // y el rol decide DONDE vive esa pantalla.
    const destino = rutaParaAviso(aviso, perfil?.roles?.nombre);
    if (!destino) {
      navigate(rutaPedido);
      return;
    }
    if (destino.estado) {
      navigate(destino.ruta, { state: destino.estado });
      return;
    }
    navigate(destino.ruta);
  };

  const metaAviso = (aviso) => {
    const tipo = tipoDeAviso(aviso);
    // El ingreso de planta no viene de una sucursal: el lugar es la planta.
    const lugar = tipo === 'RECEPCION_PLANTA'
      ? 'Planta'
      : (aviso.sucursal_nombre || aviso.sucursal_nombre_notif || 'Sucursal');
    return [
      mostrarSucursal ? lugar : null,
      aviso.origen_nombre,
      aviso.creado_en ? fechaCorta(aviso.creado_en) : null,
    ].filter(Boolean).join(' - ');
  };

  const campana = darkMode
    ? 'bg-slate-800 border-slate-700 text-amber-400 hover:bg-slate-700'
    : 'bg-gray-100 border-gray-300 text-amber-600 hover:bg-gray-200';
  const panel = darkMode
    ? 'bg-slate-900 border-slate-800 text-slate-100'
    : 'bg-white border-gray-200 text-gray-900';
  const suave = darkMode ? 'text-slate-400' : 'text-gray-500';
  const borde = darkMode ? 'border-slate-800' : 'border-gray-200';

  return (
    <div className="relative" ref={contenedorRef}>
      <button
        onClick={() => setAbierto((valor) => !valor)}
        className={`relative p-2.5 rounded-xl border transition flex items-center justify-center ${campana}`}
        title={titulo}
      >
        <Bell size={18} />
        {sinLeer > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
            {sinLeer > 9 ? '9+' : sinLeer}
          </span>
        )}
      </button>

      {abierto && (
        <div
          className={`notificaciones-panel absolute right-0 mt-2 w-[340px] max-w-[85vw] rounded-2xl border shadow-2xl overflow-hidden z-50 ${panel}`}
          style={panelTop === null ? undefined : { top: `${panelTop}px` }}
        >
          <div className={`flex items-center justify-between gap-2 px-4 py-3 border-b ${borde}`}>
            <div>
              <p className="text-sm font-extrabold">{titulo}</p>
              <p className={`text-[11px] ${suave}`}>
                {sinLeer > 0 ? `${sinLeer} sin leer` : 'Todo al dia'}
              </p>
            </div>
            <div className="flex items-center gap-1">
              {sinLeer > 0 && (
                <button
                  onClick={marcarTodas}
                  className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-bold border transition ${campana}`}
                  title="Marcar todos como leidos"
                >
                  <CheckCheck size={13} />
                </button>
              )}
              <button
                onClick={() => setAbierto(false)}
                className={`p-1.5 rounded-lg transition ${suave} hover:bg-black/10`}
                title="Cerrar"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          <div className="max-h-[380px] overflow-y-auto">
            {cargando && (
              <div className={`flex items-center justify-center gap-2 py-8 text-sm ${suave}`}>
                <Loader2 size={16} className="animate-spin" /> Cargando avisos...
              </div>
            )}

            {!cargando && error && (
              <div className="px-4 py-6 text-center">
                <p className={`text-sm ${suave}`}>{error}</p>
              </div>
            )}

            {!cargando && !error && avisosActivos.length === 0 && (
              <div className="px-4 py-8 text-center">
                <Package size={22} className={`mx-auto mb-2 ${suave}`} />
                <p className={`text-sm ${suave}`}>
                  {textoVacio}
                </p>
              </div>
            )}

            {avisosActivos.map((aviso) => (
              <div
                key={aviso.id}
                role="button"
                tabIndex={0}
                onClick={() => abrirAviso(aviso)}
                onKeyDown={(evento) => {
                  if (evento.key === 'Enter' || evento.key === ' ') {
                    evento.preventDefault();
                    abrirAviso(aviso);
                  }
                }}
                className={`w-full text-left px-4 py-3 border-b transition hover:bg-black/5 ${borde} ${
                  aviso.leido ? 'opacity-70' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-bold">{aviso.titulo}</p>
                  {!aviso.leido && <span className="mt-1 h-2 w-2 rounded-full bg-red-500 shrink-0" />}
                </div>
                <p className={`text-[11px] mt-0.5 ${suave}`}>
                  {metaAviso(aviso)}
                </p>
                {aviso.mensaje && (
                  <p className={`text-[12px] mt-1 ${suave}`}>{aviso.mensaje}</p>
                )}
                {aviso.monto_multa != null && (
                  <p className="mt-1 text-[12px] font-bold text-red-500">
                    Multa: Bs. {Number(aviso.monto_multa).toFixed(2)}
                  </p>
                )}
                {(aviso.area_atencion_cliente || aviso.area_personal || aviso.area_comida || aviso.area_limpieza || aviso.area_infraestructura) && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {aviso.area_atencion_cliente && <span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-[9px] font-bold text-blue-500">Atención al cliente</span>}
                    {aviso.area_personal && <span className="rounded bg-purple-500/10 px-1.5 py-0.5 text-[9px] font-bold text-purple-500">Personal</span>}
                    {aviso.area_comida && <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-500">Comida</span>}
                    {aviso.area_limpieza && <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-bold text-emerald-500">Limpieza</span>}
                    {aviso.area_infraestructura && <span className="rounded bg-gray-500/10 px-1.5 py-0.5 text-[9px] font-bold text-gray-500">Infraestructura</span>}
                  </div>
                )}
                {aviso.unidades_recibidas != null && (
                  <p className="text-[12px] mt-1 font-bold text-red-500">
                    Recibio {aviso.unidades_recibidas} de {aviso.unidades_pedidas} unidades
                  </p>
                )}
                {aviso.estado_producto && (
                  <p className="text-[12px] mt-1 font-semibold text-purple-500">
                    {aviso.estado_producto}
                  </p>
                )}
                {aviso.videos?.length > 0 && (
                  <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                    <span className={`flex items-center gap-1 text-[10px] font-bold ${suave}`}>
                      <Video size={11} /> {aviso.videos.length} video(s)
                    </span>
                    {aviso.videos.map((ruta, idx) => (
                      <a
                        key={ruta}
                        href={urls[ruta] || ruta}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(evento) => evento.stopPropagation()}
                        className="flex items-center gap-1 rounded-lg bg-blue-500/15 px-2 py-1 text-[10px] font-bold text-blue-600 transition hover:bg-blue-500/25"
                      >
                        <Video size={10} /> Video {idx + 1}
                      </a>
                    ))}
                  </div>
                )}
                {fotosDelAviso(aviso).length > 0 && (
                  <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                    <span className={`flex items-center gap-1 text-[10px] font-bold ${suave}`}>
                      <ImageIcon size={11} /> {fotosDelAviso(aviso).length} foto
                      {fotosDelAviso(aviso).length === 1 ? '' : 's'}
                    </span>
                    {fotosDelAviso(aviso).map((ruta) => {
                      const miniatura = miniaturas[ruta];
                      if (miniatura && !miniaturasFallidas[ruta]) {
                        return (
                          <img
                            key={ruta}
                            src={miniatura}
                            alt="Foto del reporte"
                            loading="lazy"
                            decoding="async"
                            onError={() => setMiniaturasFallidas((actuales) => ({
                              ...actuales,
                              [ruta]: true,
                            }))}
                            className={`h-9 w-9 rounded-lg object-cover border ${borde}`}
                          />
                        );
                      }
                      // Si no se pudo abrir, se avisa: si no, el usuario
                      // ve el numero de fotos pero ninguna imagen.
                      return (
                        <span
                          key={ruta}
                          title={erroresUrl[ruta] === 'no-permiso'
                            ? 'No tenes permiso para ver esta evidencia'
                            : erroresUrl[ruta]
                              ? 'No se pudo abrir la evidencia'
                              : 'Miniatura no disponible'}
                          className={`flex h-9 w-9 items-center justify-center rounded-lg border ${borde}`}
                        >
                          <ImageIcon size={12} className="text-amber-500" />
                        </span>
                      );
                    })}
                  </div>
                )}
                {aviso.documento_url && (
                  <a
                    href={urls[aviso.documento_url] || aviso.documento_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(evento) => evento.stopPropagation()}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-2.5 py-1 text-[10px] font-bold text-amber-600 transition hover:bg-amber-500/25"
                  >
                    <FileText size={10} /> Ver documento
                  </a>
                )}
              </div>
            ))}
          </div>

          <div className={`px-4 py-2.5 border-t ${borde}`}>
            <button
              onClick={() => {
                setAbierto(false);
                navigate(rutaBandeja);
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-500/15 px-3 py-2 text-[11px] font-bold text-amber-600 transition hover:bg-amber-500/25"
            >
              <Inbox size={13} /> Ver la bandeja completa
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
