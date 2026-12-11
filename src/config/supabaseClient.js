import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Faltan VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY. Configura el entorno de Supabase.');
}

let supabaseHost;

try {
  supabaseHost = new URL(supabaseUrl).hostname.toLowerCase();
} catch {
  throw new Error('VITE_SUPABASE_URL no contiene una URL válida.');
}

const hostsLocales = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const appLocal = import.meta.env.DEV || hostsLocales.has(window.location.hostname.toLowerCase());
const supabaseLocal = hostsLocales.has(supabaseHost);

if (appLocal !== supabaseLocal) {
  throw new Error(
    appLocal
      ? 'Conexión bloqueada: la app local no puede usar Supabase remoto. Configura el endpoint local en .env.development.local.'
      : 'Conexión bloqueada: la app publicada no puede usar un endpoint local de Supabase.'
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    // localStorage conserva la sesión al cerrar y volver a abrir la app.
    // Las pestañas del mismo navegador compartirán la misma cuenta.
    storage: window.localStorage,
  },
});