import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import ErrorBoundaryCarga from './components/ErrorBoundaryCarga.jsx'

const CLAVE_REINTENTO_CARGA = 'app-preload-reload-at';
const ESPERA_REINTENTO_CARGA = 60_000;

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();

  try {
    const ultimoIntento = Number(sessionStorage.getItem(CLAVE_REINTENTO_CARGA) || 0);
    if (Date.now() - ultimoIntento < ESPERA_REINTENTO_CARGA) return;
    sessionStorage.setItem(CLAVE_REINTENTO_CARGA, String(Date.now()));
    window.location.reload();
  } catch (error) {
    console.error('No se pudo recuperar automáticamente la carga del sistema:', error);
  }
});

const CLAVE_RECUPERACION_MODULO = 'app:recuperacion-modulo-obsoleto';

if (sessionStorage.getItem(CLAVE_RECUPERACION_MODULO)) {
  window.setTimeout(() => sessionStorage.removeItem(CLAVE_RECUPERACION_MODULO), 15000);
}

function mostrarErrorDeActualizacion() {
  const root = document.getElementById('root');
  if (!root) return;

  const pantalla = document.createElement('main');
  pantalla.className = 'flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-950 px-6 text-center text-white';

  const mensaje = document.createElement('p');
  mensaje.textContent = 'No se pudo actualizar la aplicación. Comprueba tu conexión e inténtalo de nuevo.';

  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = 'rounded-xl bg-amber-400 px-5 py-3 font-semibold text-slate-950';
  boton.textContent = 'Intentar de nuevo';
  boton.addEventListener('click', () => {
    sessionStorage.removeItem(CLAVE_RECUPERACION_MODULO);
    window.location.reload();
  });

  pantalla.append(mensaje, boton);
  root.replaceChildren(pantalla);
}

async function recuperarModuloObsoleto(error) {
  const mensaje = error?.message || '';
  if (!/dynamically imported module|module script|chunk/i.test(mensaje)) return;

  if (sessionStorage.getItem(CLAVE_RECUPERACION_MODULO)) {
    mostrarErrorDeActualizacion();
    return;
  }

  sessionStorage.setItem(CLAVE_RECUPERACION_MODULO, '1');
  console.error('Falló la carga de un módulo; se actualizará la aplicación:', error);

  try {
    if ('serviceWorker' in navigator) {
      const registros = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registros.map((registro) => registro.unregister()));
    }
    if ('caches' in window) {
      const nombres = await caches.keys();
      await Promise.all(nombres.map((nombre) => caches.delete(nombre)));
    }
  } catch (errorLimpieza) {
    console.error('No se pudo limpiar la caché de la aplicación:', errorLimpieza);
  }

  window.location.reload();
}

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  void recuperarModuloObsoleto(event.payload);
});

window.addEventListener('unhandledrejection', (event) => {
  void recuperarModuloObsoleto(event.reason);
});

window.addEventListener('error', (event) => {
  void recuperarModuloObsoleto(event.error);
});

async function limpiarCacheObsoleto() {
  try {
    const clave = 'recuperacion-modulos-obsoletos-20261203';
    if (localStorage.getItem('app-cache-version') === clave) return;
    if ('serviceWorker' in navigator) {
      const registros = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registros.map((registro) => registro.unregister()));
    }
    if ('caches' in window) {
      const nombres = await caches.keys();
      await Promise.all(nombres.map((nombre) => caches.delete(nombre)));
    }
    localStorage.setItem('app-cache-version', clave);
    window.location.reload();
  } catch (error) {
    console.error('No se pudo limpiar la caché obsoleta:', error);
  }
}

void limpiarCacheObsoleto();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundaryCarga>
      <App />
    </ErrorBoundaryCarga>
  </StrictMode>,
)
