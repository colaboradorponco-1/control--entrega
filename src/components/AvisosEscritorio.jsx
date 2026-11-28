import { useEffect, useState } from 'react';
import { BellRing, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { supabase } from '../config/supabaseClient';

/**
 * Avisos en el escritorio del sistema.
 *
 * Escucha los INSERT de public.notificaciones en vivo y abre una
 * notificacion del sistema por cada aviso nuevo. No carga la lista
 * ni hace polling: solo un canal de realtime, para no gastar
 * consultas ni duplicar lo que ya hace useAvisos.
 *
 * El permiso se pide con un boton explicito (como hace Chrome), no
 * al entrar: pedirlo al vuelo solo confunde al usuario.
 */

// Ids ya mostrados en esta sesion: si dos pantallas abren el mismo
// aviso, la notificacion del escritorio sale una sola vez.
const avisosMostrados = new Set();

const CLAVE_DESCARTE = 'avisos-escritorio-oculto';

export default function AvisosEscritorio() {
  const { usuario } = useAuth();
  const { darkMode } = useTheme();
  const [soporta, setSoporta] = useState(true);
  const [permiso, setPermiso] = useState('default');
  const [descartado, setDescartado] = useState(false);

  useEffect(() => {
    if (!('Notification' in window)) {
      setSoporta(false);
      return;
    }
    setPermiso(Notification.permission);
    try {
      setDescartado(localStorage.getItem(CLAVE_DESCARTE) === '1');
    } catch {
      setDescartado(false);
    }
  }, []);

  // Los avisos que llegan en vivo abren la notificacion del escritorio.
  useEffect(() => {
    if (!usuario?.id) return undefined;

    const canal = supabase
      .channel(`avisos-escritorio-${usuario.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notificaciones',
          filter: `destinatario_usuario_id=eq.${usuario.id}`,
        },
        (cambio) => {
          const aviso = cambio?.new;
          if (!aviso?.id || avisosMostrados.has(aviso.id)) return;
          avisosMostrados.add(aviso.id);

          if (!('Notification' in window) || Notification.permission !== 'granted') return;

          const cuerpo = [aviso.mensaje, aviso.sucursal_nombre]
            .filter(Boolean)
            .join(' · ');

          try {
            const notificacion = new Notification(aviso.titulo || 'Nuevo aviso', {
              body: cuerpo || 'Tenes un aviso nuevo en la bandeja.',
              icon: '/logo-512.png',
              badge: '/logo-512.png',
              tag: `aviso-${aviso.id}`,
            });
            notificacion.onclick = () => {
              window.focus();
              window.location.href = '/notificaciones';
              notificacion.close();
            };
          } catch {
            // Si el navegador no deja mostrar la notificacion, no pasa nada:
            // el aviso sigue estando en la campana.
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(canal);
    };
  }, [usuario?.id]);

  const activar = async () => {
    if (!('Notification' in window)) return;
    try {
      const resultado = await Notification.requestPermission();
      setPermiso(resultado);
    } catch {
      setPermiso('denied');
    }
  };

  const descartar = () => {
    setDescartado(true);
    try {
      localStorage.setItem(CLAVE_DESCARTE, '1');
    } catch {
      // si no se puede guardar, igual se oculta en esta pantalla
    }
  };

  if (!soporta || !usuario?.id || permiso !== 'default' || descartado) return null;

  const pastilla = darkMode
    ? 'border-slate-700 bg-slate-900 text-slate-200'
    : 'border-gray-200 bg-white text-gray-800';

  return (
    <div className={`fixed bottom-4 right-4 z-40 flex items-center gap-2 rounded-2xl border px-3 py-2 shadow-lg ${pastilla}`}>
      <button
        type="button"
        onClick={activar}
        className="flex items-center gap-2 rounded-xl bg-amber-500/15 px-3 py-2 text-xs font-bold text-amber-600 transition hover:bg-amber-500/25"
        title="Recibir avisos aunque la app esteMinimizada"
      >
        <BellRing size={15} /> Activar notificaciones
      </button>
      <button
        type="button"
        onClick={descartar}
        className="rounded-lg p-1 text-gray-400 transition hover:bg-black/10 hover:text-gray-600"
        title="Ahora no"
        aria-label="Cerrar"
      >
        <X size={14} />
      </button>
    </div>
  );
}
