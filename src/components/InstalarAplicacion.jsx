import { useEffect, useState } from 'react';
import { Download, Share2, X } from 'lucide-react';
import { useAutoDismiss } from '../hooks/useAutoDismiss';

export default function InstalarAplicacion({ darkMode }) {
  const [eventoInstalacion, setEventoInstalacion] = useState(null);
  const [mostrarInstrucciones, setMostrarInstrucciones] = useState(false);
  const [instalada, setInstalada] = useState(false);
  const [esIOS, setEsIOS] = useState(false);
  const [errorInstalacion, setErrorInstalacion] = useState('');
  useAutoDismiss(errorInstalacion, setErrorInstalacion, '');

  useEffect(() => {
    const navegador = window.navigator;
    const enModoAplicacion =
      window.matchMedia('(display-mode: standalone)').matches ||
      navegador.standalone === true;
    const esDispositivoIOS =
      /iPad|iPhone|iPod/.test(navegador.userAgent) ||
      (navegador.platform === 'MacIntel' && navegador.maxTouchPoints > 1);

    setInstalada(enModoAplicacion);
    setEsIOS(esDispositivoIOS);

    const alPoderInstalar = (evento) => {
      evento.preventDefault();
      setEventoInstalacion(evento);
    };
    const alInstalar = () => {
      setInstalada(true);
      setEventoInstalacion(null);
    };

    window.addEventListener('beforeinstallprompt', alPoderInstalar);
    window.addEventListener('appinstalled', alInstalar);
    return () => {
      window.removeEventListener('beforeinstallprompt', alPoderInstalar);
      window.removeEventListener('appinstalled', alInstalar);
    };
  }, []);

  const instalar = async () => {
    setErrorInstalacion('');
    if (!eventoInstalacion) {
      setMostrarInstrucciones(true);
      return;
    }

    try {
      await eventoInstalacion.prompt();
      const { outcome } = await eventoInstalacion.userChoice;
      setEventoInstalacion(null);
      if (outcome === 'accepted') setInstalada(true);
    } catch (error) {
      console.error('No se pudo abrir la instalación de la aplicación:', error);
      setErrorInstalacion('No se pudo abrir la instalación automática. Sigue las instrucciones para instalarla desde el navegador.');
      setMostrarInstrucciones(true);
    }
  };

  if (instalada) return null;

  const clasesModal = darkMode
    ? 'border-slate-700 bg-slate-900 text-white'
    : 'border-gray-200 bg-white text-gray-900';

  return (
    <>
      <button
        type="button"
        onClick={instalar}
        className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold transition ${
          darkMode
            ? 'border-slate-700 text-slate-200 hover:border-amber-500 hover:text-amber-300'
            : 'border-gray-300 text-gray-700 hover:border-amber-500 hover:text-amber-700'
        }`}
      >
        <Download size={17} />
        Instalar aplicación
      </button>

      {mostrarInstrucciones && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onMouseDown={(evento) => {
            if (evento.target === evento.currentTarget) setMostrarInstrucciones(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="titulo-instalacion"
            className={`w-full max-w-sm rounded-2xl border p-5 shadow-2xl ${clasesModal}`}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="titulo-instalacion" className="text-lg font-bold">
                  Instalar Control Pollo
                </h3>
                <p className={`mt-2 text-sm ${darkMode ? 'text-slate-300' : 'text-gray-600'}`}>
                  {esIOS ? (
                    <>
                      Abre esta página en Safari, toca <Share2 size={15} className="mx-1 inline" />{' '}
                      <strong>Compartir</strong> y elige <strong>Añadir a pantalla de inicio</strong>.
                    </>
                  ) : (
                    <>
                      Abre el menú del navegador y selecciona <strong>Instalar aplicación</strong>{' '}
                      o <strong>Añadir a pantalla principal</strong>.
                    </>
                  )}
                </p>
                {errorInstalacion && (
                  <p className="mt-3 text-sm text-red-500">{errorInstalacion}</p>
                )}
                <p className={`mt-3 text-xs ${darkMode ? 'text-slate-400' : 'text-gray-500'}`}>
                  La instalación requiere que el sitio esté publicado con HTTPS. Para usar pedidos y datos se necesita conexión a internet.
                </p>
              </div>
              <button
                type="button"
                aria-label="Cerrar instrucciones"
                onClick={() => setMostrarInstrucciones(false)}
                className={`rounded-lg p-1.5 ${darkMode ? 'text-slate-400 hover:bg-slate-800' : 'text-gray-500 hover:bg-gray-100'}`}
              >
                <X size={18} />
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
