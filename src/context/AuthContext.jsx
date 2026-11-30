import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../config/supabaseClient';
import {
  authRepository,
  consumirLogoutSolicitado,
  limpiarLogoutSolicitado,
} from '../repositories/AuthRepository';

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [usuario, setUsuario] = useState(null);
  const [perfil, setPerfil] = useState(null);
  const [perfilError, setPerfilError] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [sesionExpirada, setSesionExpirada] = useState(false);
  const usuarioAnterior = useRef(null);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const usuarioActual = session?.user ?? null;
      const habiaSesion = Boolean(usuarioAnterior.current);
      usuarioAnterior.current = usuarioActual;
      setUsuario(usuarioActual);

      if (usuarioActual) {
        limpiarLogoutSolicitado();
        setSesionExpirada(false);
      } else {
        setPerfil(null);
        setPerfilError(null);
        setCargando(false);

        if (event === 'SIGNED_OUT') {
          const cierreManual = consumirLogoutSolicitado();
          setSesionExpirada(habiaSesion && !cierreManual);
        }
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const usuarioId = usuario?.id ?? null;

  // Vuelve a pedir el perfil: se usa despues de editar el nombre o
  // el avatar para que la pantalla se actualice al toque.
  const recargarPerfil = useCallback(async () => {
    if (!usuarioId) return null;
    const perfilData = await authRepository.obtenerPerfilUsuario(usuarioId);
    setPerfil(perfilData);
    setPerfilError(null);
    return perfilData;
  }, [usuarioId]);

  useEffect(() => {
    // Cada vez que cambia el usuario que inicio sesion se tira el perfil
    // anterior y se pide el nuevo. Asi, al entrar con otra cuenta, nunca
    // queda a la vista el panel del usuario anterior.
    if (!usuarioId) return undefined;

    let activa = true;
    setPerfil(null);
    setPerfilError(null);
    setCargando(true);

    authRepository
      .obtenerPerfilUsuario(usuarioId)
      .then((perfilData) => {
        if (activa) setPerfil(perfilData);
      })
      .catch((err) => {
        console.error('Error al obtener perfil:', err);
        if (activa) {
          setPerfil(null);
          setPerfilError(err.message || 'No se pudo cargar el perfil.');
        }
      })
      .finally(() => {
        if (activa) setCargando(false);
      });

    return () => { activa = false; };
  }, [usuarioId]);

  const valor = useMemo(
    () => ({ usuario, perfil, perfilError, cargando, sesionExpirada, recargarPerfil }),
    [usuario, perfil, perfilError, cargando, sesionExpirada, recargarPerfil]
  );

  return (
    <AuthContext.Provider value={valor}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
