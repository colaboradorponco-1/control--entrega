import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('ALERTA: Las variables de entorno VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY están vacías en el archivo .env');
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