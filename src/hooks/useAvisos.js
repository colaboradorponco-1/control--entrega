import { useState, useEffect, useCallback, useId, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { notificacionesRepository } from '../repositories/notificacionesRepository';
import { evidenciasRepository } from '../repositories/evidenciasRepository';
import { supabase } from '../config/supabaseClient';

const rutasDeEvidencia = (aviso) => [
  ...(aviso.fotos_observaciones || []),
  ...(aviso.fotos_extra || []),
  ...(aviso.videos || []),
  aviso.documento_url,
  aviso.foto_url,
  aviso.firma_url,
].filter(Boolean);

const rutasDeImagen = (aviso) => [
  ...(aviso.fotos_observaciones || []),
  ...(aviso.fotos_extra || []),
  aviso.foto_url,
  aviso.firma_url,
].filter(Boolean);

const MAX_ENLACES_POR_LOTE = 8;

/**
 * Avisos del administrador.
 *
 * Los carga y escucha los que llegan en vivo por realtime. Las vistas
 * pueden aplazar los enlaces temporales de evidencias hasta necesitarlos.
 * Lo usan la campana del panel y la bandeja completa.
 */
export function useAvisos({ cargarEvidencias = true } = {}) {
  const { usuario } = useAuth();
  const [avisos, setAvisos] = useState([]);
  const [urls, setUrls] = useState({});
  const [miniaturas, setMiniaturas] = useState({});
  // Evidencias que no se pudieron abrir (permisos del bucket o
  // archivo que ya no existe). Se guardan para poder avisarle a la
  // persona en vez de dejar un spinner girando para siempre.
  const [erroresUrl, setErroresUrl] = useState({});
  const [erroresMiniatura, setErroresMiniatura] = useState({});
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const rutasFirmadasProcesadas = useRef('');

  // Un canal por instancia: la campana y la bandeja pueden estar
  // montadas a la vez y no se pisan entre si. El id de React trae
  // dos puntos, que no van bien en el nombre del canal.
  const idInstancia = useId().replace(/[^a-zA-Z0-9]/g, '');

  const cargar = useCallback(async ({ silencioso = false } = {}) => {
    try {
      if (!silencioso) setCargando(true);
      const lista = await notificacionesRepository.listar();
      setAvisos(lista);
      setError('');
    } catch (err) {
      setError(err.message || 'No se pudieron cargar los avisos.');
    } finally {
      if (!silencioso) setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  // Respaldo por si el realtime no esta habilitado o se cae la
  // conexion: igual se refresca cada 25 segundos.
  useEffect(() => {
    const intervalo = setInterval(() => cargar({ silencioso: true }), 25000);
    return () => clearInterval(intervalo);
  }, [cargar]);

  // El aviso llega solo, sin recargar la pagina.
  useEffect(() => {
    if (!usuario?.id) return undefined;

    const canal = supabase
      .channel(`admin-notificaciones-${idInstancia}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notificaciones',
          filter: `destinatario_usuario_id=eq.${usuario.id}`,
        },
        () => cargar({ silencioso: true })
      )
      .subscribe();

    return () => {
      supabase.removeChannel(canal);
    };
  }, [usuario?.id, idInstancia, cargar]);

  // Las evidencias viven en un bucket privado: pedir enlaces temporales.
  useEffect(() => {
    if (!cargarEvidencias) {
      rutasFirmadasProcesadas.current = '';
      return undefined;
    }

    const rutas = [...new Set(avisos.flatMap(rutasDeEvidencia))];
    if (rutas.length === 0) {
      setUrls({});
      setMiniaturas({});
      setErroresUrl({});
      setErroresMiniatura({});
      rutasFirmadasProcesadas.current = '';
      return undefined;
    }
    const claveRutas = rutas.join('|');
    if (rutasFirmadasProcesadas.current === claveRutas) return undefined;
    rutasFirmadasProcesadas.current = claveRutas;

    let vivo = true;
    (async () => {
      const rutasVigentes = new Set(rutas);
      setUrls((actuales) => Object.fromEntries(
        Object.entries(actuales).filter(([ruta]) => rutasVigentes.has(ruta))
      ));
      setErroresUrl((actuales) => Object.fromEntries(
        Object.entries(actuales).filter(([ruta]) => rutasVigentes.has(ruta))
      ));
      setMiniaturas((actuales) => Object.fromEntries(
        Object.entries(actuales).filter(([ruta]) => rutasVigentes.has(ruta))
      ));
      setErroresMiniatura((actuales) => Object.fromEntries(
        Object.entries(actuales).filter(([ruta]) => rutasVigentes.has(ruta))
      ));
      const rutasImagen = new Set(avisos.flatMap(rutasDeImagen));

      const cargarLote = async (inicio) => {
        const lote = rutas.slice(inicio, inicio + MAX_ENLACES_POR_LOTE);
        const pares = await Promise.all(
          lote.map(async (ruta) => {
            try {
              const esExterna = /^https?:\/\//i.test(ruta);
              const esImagen = rutasImagen.has(ruta);
              const [url, miniatura] = await Promise.all([
                esExterna ? Promise.resolve(ruta) : evidenciasRepository.url(ruta),
                esImagen
                  ? esExterna
                    ? Promise.resolve({ miniaturaUrl: ruta })
                    : evidenciasRepository.miniaturaUrl(ruta)
                      .then((miniaturaUrl) => ({ miniaturaUrl }))
                      .catch(() => ({ errorMiniatura: true }))
                  : Promise.resolve({}),
              ]);
              return [ruta, {
                url,
                miniatura: miniatura?.miniaturaUrl,
                errorMiniatura: miniatura?.errorMiniatura,
              }];
            } catch (fallo) {
              let falloActual = fallo;
              if (rutasImagen.has(ruta)) {
                try {
                  const url = /^https?:\/\//i.test(ruta)
                    ? ruta
                    : await evidenciasRepository.url(ruta);
                  return [ruta, { url, errorMiniatura: true }];
                } catch (errorOriginal) {
                  falloActual = errorOriginal;
                }
              }
              // No se lo come: la tarjeta le avisa a la persona que la
              // evidencia no se pudo abrir y por que.
              const mensaje = String(falloActual?.message || '').toLowerCase();
              const sinPermiso = /denied|not authorized|permission|row-level|política|policy/i.test(mensaje);
              const noExiste = /nosuchkey|object not found|no such (key|object)|404/.test(mensaje)
                || falloActual?.statusCode === '404'
                || falloActual?.status === 404
                || falloActual?.code === 'NoSuchKey';
              return [ruta, {
                error: noExiste
                  ? 'no-existe'
                  : sinPermiso
                    ? 'no-permiso'
                    : 'no-se-pudo-abrir',
              }];
            }
          })
        );
        if (!vivo) return;

        const nuevasUrls = {};
        const nuevasMiniaturas = {};
        const nuevosErrores = {};
        const nuevosErroresMiniatura = {};
        pares.forEach(([ruta, resultado]) => {
          if (resultado.url) nuevasUrls[ruta] = resultado.url;
          if (resultado.miniatura) nuevasMiniaturas[ruta] = resultado.miniatura;
          if (resultado.error) nuevosErrores[ruta] = resultado.error;
          if (resultado.errorMiniatura) nuevosErroresMiniatura[ruta] = true;
        });

        setUrls((actuales) => {
          const siguientes = { ...actuales, ...nuevasUrls };
          Object.keys(nuevosErrores).forEach((ruta) => delete siguientes[ruta]);
          return siguientes;
        });
        setMiniaturas((actuales) => {
          const siguientes = { ...actuales, ...nuevasMiniaturas };
          Object.keys(nuevosErroresMiniatura).forEach((ruta) => delete siguientes[ruta]);
          return siguientes;
        });
        setErroresMiniatura((actuales) => {
          const siguientes = { ...actuales, ...nuevosErroresMiniatura };
          Object.keys(nuevasMiniaturas).forEach((ruta) => delete siguientes[ruta]);
          return siguientes;
        });
        setErroresUrl((actuales) => {
          const siguientes = { ...actuales, ...nuevosErrores };
          Object.keys(nuevasUrls).forEach((ruta) => delete siguientes[ruta]);
          return siguientes;
        });

        if (inicio + MAX_ENLACES_POR_LOTE < rutas.length) {
          await cargarLote(inicio + MAX_ENLACES_POR_LOTE);
        }
      };

      cargarLote(0);
    })();

    return () => {
      vivo = false;
    };
  }, [avisos, cargarEvidencias]);

  const marcarLeida = useCallback(async (aviso) => {
    try {
      await notificacionesRepository.marcarLeida(aviso.id);
      setAvisos((actuales) =>
        actuales.map((a) => (a.id === aviso.id ? { ...a, leido: true } : a))
      );
    } catch {
      // si no se pudo marcar, el aviso igual queda visible
    }
  }, []);

  const marcarTodas = useCallback(async () => {
    try {
      await notificacionesRepository.marcarTodasLeidas();
      setAvisos((actuales) => actuales.map((a) => ({ ...a, leido: true })));
    } catch {
      // sin aviso, el boton no hace nada
    }
  }, []);

  const archivar = useCallback(async (aviso) => {
    await notificacionesRepository.archivar(aviso.id);
    setAvisos((actuales) =>
      actuales.map((actual) => (
        actual.id === aviso.id ? { ...actual, archivado: true } : actual
      ))
    );
  }, []);

  const restaurar = useCallback(async (aviso) => {
    await notificacionesRepository.restaurar(aviso.id);
    setAvisos((actuales) =>
      actuales.map((actual) => (
        actual.id === aviso.id ? { ...actual, archivado: false, archivado_en: null } : actual
      ))
    );
  }, []);

  // Mandar a la papelera: no borra nada, solo deja de verse.
  const moverAPapelera = useCallback(async (aviso) => {
    await notificacionesRepository.moverAPapelera(aviso.id);
    setAvisos((actuales) =>
      actuales.map((actual) => (
        actual.id === aviso.id
          ? { ...actual, eliminado: true, eliminado_en: new Date().toISOString() }
          : actual
      ))
    );
  }, []);

  const restaurarDePapelera = useCallback(async (aviso) => {
    await notificacionesRepository.restaurarDePapelera(aviso.id);
    setAvisos((actuales) =>
      actuales.map((actual) => (
        actual.id === aviso.id
          ? { ...actual, eliminado: false, eliminado_en: null }
          : actual
      ))
    );
  }, []);

  // Borrado definitivo: solo admin/superadmin y solo desde la papelera.
  const eliminarDefinitivo = useCallback(async (aviso) => {
    await notificacionesRepository.eliminarDefinitivo(aviso.id);
    setAvisos((actuales) => actuales.filter((actual) => actual.id !== aviso.id));
  }, []);

  return {
    avisos,
    urls,
    miniaturas,
    erroresUrl,
    erroresMiniatura,
    cargando,
    error,
    cargar,
    marcarLeida,
    marcarTodas,
    archivar,
    restaurar,
    moverAPapelera,
    restaurarDePapelera,
    eliminarDefinitivo,
  };
}
