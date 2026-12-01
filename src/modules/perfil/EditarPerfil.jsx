import { useEffect, useRef, useState } from 'react';
import {
  Camera, Check, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Mail, Save, Trash2, User, X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { authRepository } from '../../repositories/AuthRepository';
import AvatarUsuario, { ESTILOS_AVATAR, urlAvatarSvg } from '../../components/AvatarUsuario';
import {
  MENSAJE_POLITICA_PASSWORD,
  passwordCumplePolitica,
} from '../../utils/passwordPolicy';

const MAX_FOTO_MB = 3;

// Semilla nueva para que el avatar generado cambie de cara.
const semillaNueva = () => Math.random().toString(36).slice(2, 10);

export default function EditarPerfil({ abierto, onCerrar }) {
  const { perfil, usuario, recargarPerfil } = useAuth();
  const { darkMode } = useTheme();

  const [nombre, setNombre] = useState('');
  const [correoActualConfirmacion, setCorreoActualConfirmacion] = useState('');
  const [correoNuevo, setCorreoNuevo] = useState('');
  const [claveNueva, setClaveNueva] = useState('');
  const [claveRepetida, setClaveRepetida] = useState('');
  const [mostrarClaves, setMostrarClaves] = useState({ nueva: false, repetir: false });
  const [estiloElegido, setEstiloElegido] = useState('');
  const [semilla, setSemilla] = useState('');
  const [mensaje, setMensaje] = useState(null);
  const [confirmacion, setConfirmacion] = useState(null);
  const [trabajando, setTrabajando] = useState('');
  const inputFoto = useRef(null);

  useEffect(() => {
    if (!abierto) return;
    setNombre(perfil?.nombre_completo || '');
    setCorreoActualConfirmacion('');
    setCorreoNuevo('');
    setClaveNueva('');
    setClaveRepetida('');
    setMostrarClaves({ nueva: false, repetir: false });
    setEstiloElegido(perfil?.avatar_estilo || 'funEmoji');
    setSemilla(perfil?.avatar_semilla || 'usuario');
    setMensaje(null);
    setConfirmacion(null);
  }, [abierto, perfil?.nombre_completo, perfil?.avatar_estilo, perfil?.avatar_semilla, usuario?.email]);

  useEffect(() => {
    if (!mensaje) return undefined;
    const t = setTimeout(() => setMensaje(null), 6000);
    return () => clearTimeout(t);
  }, [mensaje]);

  if (!abierto) return null;

  const card = darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-gray-200';
  const input = darkMode
    ? 'bg-slate-950/60 border-slate-800 text-white placeholder-slate-500 focus:border-amber-500 focus:ring-amber-500/20'
    : 'bg-gray-50 border-gray-300 text-gray-900 placeholder-gray-400 focus:border-amber-500 focus:ring-amber-500/20';
  const label = darkMode ? 'text-slate-300' : 'text-gray-600';
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';
  const strong = darkMode ? 'text-white' : 'text-gray-900';
  const campo = `min-h-11 w-full rounded-xl border px-4 py-2.5 text-sm outline-none transition focus:ring-2 ${input}`;
  const botonPrimario = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-70';
  const botonSecundario = `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold transition ${
    darkMode
      ? 'border-slate-700 text-slate-200 hover:bg-slate-800'
      : 'border-gray-300 text-gray-700 hover:bg-gray-100'
  }`;

  const avisar = (tipo, texto) => setMensaje({ tipo, texto });

  const guardarNombre = async () => {
    const limpio = nombre.trim();
    if (limpio.length < 3) {
      avisar('error', 'El nombre necesita al menos 3 letras.');
      return;
    }
    setTrabajando('nombre');
    try {
      await authRepository.actualizarMiPerfil({ nombre: limpio });
      await recargarPerfil();
      avisar('exito', 'Nombre guardado.');
    } catch (err) {
      avisar('error', err.message || 'No se pudo guardar el nombre.');
    } finally {
      setTrabajando('');
    }
  };

  const elegirAvatar = async (clave) => {
    const nuevaSemilla = semillaNueva();
    setEstiloElegido(clave);
    setSemilla(nuevaSemilla);
    setTrabajando('avatar');
    try {
      await authRepository.actualizarMiPerfil({
        avatar_estilo: clave,
        avatar_semilla: nuevaSemilla,
        foto_url: '',
      });
      await recargarPerfil();
      avisar('exito', 'Avatar actualizado.');
    } catch (err) {
      avisar('error', err.message || 'No se pudo cambiar el avatar.');
    } finally {
      setTrabajando('');
    }
  };

  const subirFoto = async (evento) => {
    const archivo = evento.target.files?.[0];
    evento.target.value = '';
    if (!archivo) return;

    if (!archivo.type.startsWith('image/')) {
      avisar('error', 'El archivo tiene que ser una imagen.');
      return;
    }
    if (archivo.size > MAX_FOTO_MB * 1024 * 1024) {
      avisar('error', `La foto no puede pesar más de ${MAX_FOTO_MB} MB.`);
      return;
    }

    setTrabajando('foto');
    try {
      const ruta = await authRepository.subirAvatar(archivo);
      await authRepository.actualizarMiPerfil({ foto_url: ruta });
      await recargarPerfil();
      avisar('exito', 'Foto de perfil actualizada.');
    } catch (err) {
      avisar('error', err.message || 'No se pudo subir la foto.');
    } finally {
      setTrabajando('');
    }
  };

  const quitarFoto = async () => {
    setTrabajando('foto');
    try {
      await authRepository.actualizarMiPerfil({ foto_url: '' });
      await recargarPerfil();
      avisar('exito', 'Foto quitada. Vuelve tu avatar.');
    } catch (err) {
      avisar('error', err.message || 'No se pudo quitar la foto.');
    } finally {
      setTrabajando('');
    }
  };

  const cambiarCorreo = async () => {
    const actual = correoActualConfirmacion.trim().toLowerCase();
    const correoCuenta = usuario?.email?.trim().toLowerCase();
    const nuevo = correoNuevo.trim();
    if (!actual) {
      avisar('error', 'Escribe tu correo actual para confirmar el cambio.');
      return;
    }
    if (actual !== correoCuenta) {
      avisar('error', 'El correo actual no coincide con el de esta cuenta.');
      return;
    }
    if (!nuevo) {
      avisar('error', 'Escribe el correo nuevo.');
      return;
    }
    if (nuevo.toLowerCase() === correoCuenta) {
      avisar('error', 'Ese es el mismo correo que ya tenés.');
      return;
    }
    if (!/^\S+@\S+\.\S+$/.test(nuevo)) {
      avisar('error', 'Ese correo no parece válido.');
      return;
    }

    setTrabajando('correo');
    try {
      await authRepository.cambiarEmail(nuevo);
      setCorreoActualConfirmacion('');
      setCorreoNuevo('');
      setConfirmacion({
        titulo: 'Solicitud de cambio enviada',
        texto: `Enviamos un enlace de confirmación a ${nuevo}. Abre ese correo y confirma el cambio; hasta entonces seguirás ingresando con tu correo actual.`,
      });
    } catch (err) {
      avisar('error', err.message || 'No se pudo cambiar el correo.');
    } finally {
      setTrabajando('');
    }
  };

  const cambiarClave = async () => {
    if (!passwordCumplePolitica(claveNueva)) {
      avisar('error', MENSAJE_POLITICA_PASSWORD);
      return;
    }
    if (!claveRepetida) {
      avisar('error', 'Repite la contraseña nueva para confirmarla.');
      return;
    }
    if (claveNueva !== claveRepetida) {
      avisar('error', 'Las dos contraseñas no son iguales.');
      return;
    }

    setTrabajando('clave');
    try {
      await authRepository.cambiarPassword(claveNueva);
      setClaveNueva('');
      setClaveRepetida('');
      setMostrarClaves({ nueva: false, repetir: false });
      setConfirmacion({
        titulo: 'Contraseña actualizada',
        texto: 'Tu contraseña se cambió correctamente. Usa la nueva la próxima vez que inicies sesión.',
      });
    } catch (err) {
      avisar('error', err.message || 'No se pudo cambiar la contraseña.');
    } finally {
      setTrabajando('');
    }
  };

  const cerrar = () => {
    setClaveNueva('');
    setClaveRepetida('');
    setMostrarClaves({ nueva: false, repetir: false });
    onCerrar();
  };

  return (
    <>
    <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-black/70 p-3 backdrop-blur-sm sm:p-4">
      <div className={`max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl overflow-y-auto rounded-2xl border p-4 shadow-2xl sm:max-h-[calc(100dvh-2rem)] sm:p-6 ${card}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-2.5 text-amber-500">
              <User size={17} />
            </span>
            <div>
              <h2 className={`text-lg font-black ${strong}`}>Editar perfil</h2>
              <p className={`mt-0.5 text-xs ${muted}`}>
                Tu foto, tu avatar y tu acceso. El rol y la sucursal los maneja el administrador.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={cerrar}
            className={`rounded-xl border p-2 ${darkMode ? 'border-slate-800 text-slate-400' : 'border-gray-300 text-gray-500'}`}
            aria-label="Cerrar"
          >
            <X size={16} />
          </button>
        </div>

        {mensaje && (
          <div
            className={`mt-4 rounded-xl border px-3 py-2 text-xs font-semibold ${
              mensaje.tipo === 'error'
                ? 'border-red-500/30 bg-red-500/10 text-red-400'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
            }`}
          >
            {mensaje.texto}
          </div>
        )}

        {/* Avatar y foto */}
        <section className="mt-5">
          <h3 className={`text-xs font-bold uppercase tracking-wider ${label}`}>Tu avatar</h3>
          <div className="mt-3 flex flex-wrap items-center gap-4">
            <div className="flex flex-col items-center gap-2">
              <AvatarUsuario perfil={perfil} size={72} />
              <span className={`text-[11px] ${muted}`}>Así te ven</span>
            </div>
            <div className="flex flex-1 flex-wrap gap-2">
              <button
                type="button"
                onClick={() => inputFoto.current?.click()}
                disabled={trabajando === 'foto'}
                className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-500 transition hover:bg-amber-500/20 disabled:opacity-60"
              >
                {trabajando === 'foto'
                  ? <Loader2 size={14} className="animate-spin" />
                  : <Camera size={14} />}
                Subir foto
              </button>
              {perfil?.foto_url && (
                <button
                  type="button"
                  onClick={quitarFoto}
                  disabled={trabajando === 'foto'}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition disabled:opacity-60 ${
                    darkMode
                      ? 'border-slate-800 text-slate-400 hover:bg-slate-800'
                      : 'border-gray-300 text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  <Trash2 size={14} /> Quitar foto
                </button>
              )}
            </div>
            <input
              ref={inputFoto}
              type="file"
              accept="image/*"
              onChange={subirFoto}
              className="hidden"
            />
          </div>

          <p className={`mt-4 text-xs font-semibold ${label}`}>Elegí un avatar de la galería</p>
          <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8">
            {ESTILOS_AVATAR.map((opcion) => {
              const activo = estiloElegido === opcion.clave && !perfil?.foto_url;
              return (
                <button
                  key={opcion.clave}
                  type="button"
                  title={opcion.label}
                  onClick={() => elegirAvatar(opcion.clave)}
                  disabled={trabajando === 'avatar'}
                  className={`relative overflow-hidden rounded-xl border transition disabled:opacity-60 ${
                    activo
                      ? 'border-amber-500 ring-2 ring-amber-500/40'
                      : darkMode
                        ? 'border-slate-800 hover:border-slate-600'
                        : 'border-gray-200 hover:border-gray-400'
                  }`}
                >
                  <img
                    src={urlAvatarSvg(opcion.clave, semilla, 64)}
                    alt={opcion.label}
                    className="block h-10 w-10"
                  />
                  {activo && (
                    <span className="absolute right-0.5 top-0.5 rounded-full bg-amber-500 p-0.5 text-white">
                      <Check size={10} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Nombre */}
        <section className="mt-6 border-t border-slate-200/40 pt-5">
          <h3 className={`text-xs font-bold uppercase tracking-wider ${label}`}>Nombre</h3>
          <div className="mt-2 grid grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <input
              type="text"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              maxLength={120}
              className={campo}
            />
            <button
              type="button"
              onClick={guardarNombre}
              disabled={trabajando === 'nombre'}
              className={`${botonPrimario} w-full sm:w-auto`}
            >
              {trabajando === 'nombre'
                ? <Loader2 size={16} className="animate-spin" />
                : <Save size={16} />}
              Guardar
            </button>
          </div>
        </section>

        {/* Correo */}
        <section className="mt-6 border-t border-slate-200/40 pt-5">
          <h3 className={`text-xs font-bold uppercase tracking-wider ${label}`}>Correo de acceso</h3>
          <p className={`mt-1 text-[11px] ${muted}`}>
            Tu correo actual es <span className="font-semibold">{usuario?.email}</span>. Escribe ese
            correo y el nuevo. Confirma los enlaces que te lleguen para completar el cambio.
          </p>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="correo-actual" className={`mb-1 block text-xs font-semibold ${label}`}>Correo actual</label>
              <div className="relative">
                <Mail size={16} className={`absolute left-3.5 top-1/2 -translate-y-1/2 ${muted}`} />
                <input
                  id="correo-actual"
                  type="email"
                  value={correoActualConfirmacion}
                  onChange={(e) => setCorreoActualConfirmacion(e.target.value)}
                  autoComplete="email"
                  className={`${campo} pl-10`}
                />
              </div>
            </div>
            <div className="min-w-0">
              <label htmlFor="correo-nuevo" className={`mb-1 block text-xs font-semibold ${label}`}>Correo nuevo</label>
              <div className="relative">
                <Mail size={16} className={`absolute left-3.5 top-1/2 -translate-y-1/2 ${muted}`} />
                <input
                  id="correo-nuevo"
                  type="email"
                  value={correoNuevo}
                  onChange={(e) => setCorreoNuevo(e.target.value)}
                  autoComplete="email"
                  className={`${campo} pl-10`}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={cambiarCorreo}
              disabled={trabajando === 'correo'}
              className={`${botonPrimario} w-full sm:col-span-2 sm:w-fit`}
            >
              {trabajando === 'correo'
                ? <Loader2 size={16} className="animate-spin" />
                : <Mail size={16} />}
              Guardar correo
            </button>
          </div>
        </section>

        {/* Contraseña */}
        <section className="mt-6 border-t border-slate-200/40 pt-5">
          <h3 className={`text-xs font-bold uppercase tracking-wider ${label}`}>Contraseña</h3>
          <p className={`mt-1 text-[11px] ${muted}`}>
            Escribe la nueva contraseña y repítela para confirmar. {MENSAJE_POLITICA_PASSWORD}
            {' '}Cambiarla saca la sesión de los otros dispositivos.
          </p>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="clave-nueva" className={`mb-1 block text-xs font-semibold ${label}`}>Contraseña nueva</label>
              <div className="relative">
                <KeyRound size={16} className={`absolute left-3.5 top-1/2 -translate-y-1/2 ${muted}`} />
                <input
                  id="clave-nueva"
                  type={mostrarClaves.nueva ? 'text' : 'password'}
                  value={claveNueva}
                  onChange={(e) => setClaveNueva(e.target.value)}
                  autoComplete="new-password"
                  className={`${campo} pl-10 pr-12`}
                />
                <button
                  type="button"
                  onClick={() => setMostrarClaves((actual) => ({ ...actual, nueva: !actual.nueva }))}
                  className={`absolute right-3 top-1/2 -translate-y-1/2 ${muted}`}
                  aria-label={mostrarClaves.nueva ? 'Ocultar contraseña nueva' : 'Mostrar contraseña nueva'}
                >
                  {mostrarClaves.nueva ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>
            <div className="min-w-0">
              <label htmlFor="clave-repetida" className={`mb-1 block text-xs font-semibold ${label}`}>Repite la contraseña nueva</label>
              <div className="relative">
                <KeyRound size={16} className={`absolute left-3.5 top-1/2 -translate-y-1/2 ${muted}`} />
                <input
                  id="clave-repetida"
                  type={mostrarClaves.repetir ? 'text' : 'password'}
                  value={claveRepetida}
                  onChange={(e) => setClaveRepetida(e.target.value)}
                  autoComplete="new-password"
                  className={`${campo} pl-10 pr-12`}
                />
                <button
                  type="button"
                  onClick={() => setMostrarClaves((actual) => ({ ...actual, repetir: !actual.repetir }))}
                  className={`absolute right-3 top-1/2 -translate-y-1/2 ${muted}`}
                  aria-label={mostrarClaves.repetir ? 'Ocultar repetición de contraseña' : 'Mostrar repetición de contraseña'}
                >
                  {mostrarClaves.repetir ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>
            {claveRepetida && (
              <p className={`text-xs font-semibold sm:col-span-2 ${
                claveNueva === claveRepetida ? 'text-emerald-500' : 'text-red-500'
              }`}>
                {claveNueva === claveRepetida ? 'Las contraseñas coinciden.' : 'Las contraseñas no coinciden.'}
              </p>
            )}
            <button
              type="button"
              onClick={cambiarClave}
              disabled={trabajando === 'clave'}
              className={`${botonPrimario} w-full sm:col-span-2 sm:w-fit`}
            >
              {trabajando === 'clave'
                ? <Loader2 size={16} className="animate-spin" />
                : <KeyRound size={16} />}
              Guardar contraseña
            </button>
          </div>
        </section>

        <div className="mt-6 flex justify-end border-t border-slate-200/40 pt-4">
          <button
            type="button"
            onClick={cerrar}
            className={botonSecundario}
          >
            Listo
          </button>
        </div>
      </div>
    </div>
    {confirmacion && (
      <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="perfil-confirmacion-titulo"
          className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl ${card}`}
        >
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-500">
            <CheckCircle2 size={26} />
          </span>
          <h3 id="perfil-confirmacion-titulo" className={`mt-4 text-center text-lg font-bold ${strong}`}>
            {confirmacion.titulo}
          </h3>
          <p className={`mt-2 text-center text-sm leading-6 ${muted}`}>{confirmacion.texto}</p>
          <button
            type="button"
            onClick={() => setConfirmacion(null)}
            className={`${botonPrimario} mt-5 w-full`}
          >
            Entendido
          </button>
        </div>
      </div>
    )}
    </>
  );
}
