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

async function limpiarCacheObsoleto() {
  try {
    const clave = 'mapa-entregas-retirado-20261104';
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
