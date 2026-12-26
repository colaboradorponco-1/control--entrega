import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Clock, DollarSign, Loader2, Moon, Save, Sun } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { configuracionMultasRepository } from '../../repositories/configuracionMultasRepository';
import { duenosRepository } from '../../repositories/duenosRepository';
import { multasRepository } from '../../repositories/multasRepository';
import { sucursalesRepository } from '../../repositories/sucursalesRepository';
import { useAutoDismiss } from '../../hooks/useAutoDismiss';
import CobroMultasPendientes from '../../components/CobroMultasPendientes';

const TOPE_MAXIMO_BS = 150;
const EJEMPLOS_HORA = [
  { hora: '16:15', segundos: 16 * 60 * 60 + 15 * 60 },
  { hora: '17:30', segundos: 17 * 60 * 60 + 30 * 60 },
  { hora: '20:00', segundos: 20 * 60 * 60 },
];

const calcularEjemplo = (hora, montoPorMinuto) => {
  const segundosDesdeInicio = hora.segundos - (16 * 60 * 60);
  const minutos = Math.ceil(segundosDesdeInicio / 60);
  return Math.min(minutos * Number(montoPorMinuto || 0), TOPE_MAXIMO_BS);
};

export default function ConfiguracionMultasPedidos() {
  const { perfil } = useAuth();
  const { darkMode, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [montoPorMinuto, setMontoPorMinuto] = useState('1.00');
  const [horaCierre, setHoraCierre] = useState('22:30');
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [duenos, setDuenos] = useState([]);
  const [cargandoDuenos, setCargandoDuenos] = useState(true);
  const [errorDuenos, setErrorDuenos] = useState('');
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');
  useAutoDismiss(errorDuenos, setErrorDuenos, '');
  useAutoDismiss(error, setError, '');
  useAutoDismiss(mensaje, setMensaje, '');

  const esSuperadministrador = ['superadministrador', 'superadmin'].includes(perfil?.roles?.nombre);
  const card = darkMode ? 'border-slate-800 bg-slate-900' : 'border-gray-200 bg-white';
  const input = darkMode
    ? 'border-slate-700 bg-slate-950 text-white'
    : 'border-gray-300 bg-white text-gray-900';
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';
  const strong = darkMode ? 'text-white' : 'text-gray-900';
  const ejemplos = useMemo(
    () => EJEMPLOS_HORA.map((ejemplo) => ({
      ...ejemplo,
      monto: calcularEjemplo(ejemplo, montoPorMinuto),
    })),
    [montoPorMinuto],
  );

  useEffect(() => {
    let activa = true;
    configuracionMultasRepository.obtener()
      .then((configuracion) => {
        if (!activa) return;
        setMontoPorMinuto(String(configuracion.monto_por_minuto));
        setHoraCierre(configuracion.hora_cierre);
      })
      .catch((err) => {
        if (activa) setError(err.message || 'No se pudo cargar la configuración.');
      })
      .finally(() => {
        if (activa) setCargando(false);
      });
    return () => { activa = false; };
  }, []);

  useEffect(() => {
    let activa = true;
    (async () => {
      try {
        const sucursales = await sucursalesRepository.listar();
        const resultado = await duenosRepository.listarConSucursales(sucursales);
        if (activa) setDuenos(resultado);
      } catch (err) {
        if (activa) setErrorDuenos(err.message || 'No se pudieron cargar los dueños y sus sucursales.');
      } finally {
        if (activa) setCargandoDuenos(false);
      }
    })();
    return () => { activa = false; };
  }, []);

  const guardar = async (evento) => {
    evento.preventDefault();
    if (!esSuperadministrador) {
      setError('Solo el superadministrador puede cambiar esta configuración.');
      return;
    }

    const tarifa = Number(montoPorMinuto);
    if (!Number.isFinite(tarifa) || tarifa < 0 || tarifa > 999999.99) {
      setError('Ingresa una tarifa válida entre Bs. 0 y Bs. 999999.99.');
      return;
    }
    if (!horaCierre || horaCierre < '16:01' || horaCierre > '23:59') {
      setError('La hora de cierre debe estar entre las 16:01 y las 23:59.');
      return;
    }

    try {
      setGuardando(true);
      setError('');
      setMensaje('');
      const actualizada = await configuracionMultasRepository.actualizar({
        montoPorMinuto: tarifa,
        horaCierre,
      });
      setMontoPorMinuto(String(actualizada.monto_por_minuto));
      setHoraCierre(actualizada.hora_cierre);
      setMensaje('Configuración guardada. Los pedidos nuevos usarán esta regla.');
    } catch (err) {
      setError(err.message || 'No se pudo guardar la configuración.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <main className={`min-h-screen px-4 py-6 md:px-8 md:py-10 ${darkMode ? 'bg-slate-950 text-slate-100' : 'bg-gray-100 text-gray-900'}`}>
      <div className="mx-auto max-w-7xl">
        <header className={`mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-5 ${card}`}>
          <div>
            <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-500">
              <DollarSign size={15} /> Gestión de recargos
            </p>
            <h1 className={`mt-1 text-xl font-black ${strong}`}>Deudas y configuración de multas</h1>
            <p className={`mt-1 text-sm ${muted}`}>Consulta lo pendiente por dueño y sucursal, y administra la regla del recargo.</p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => navigate('/panel')} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold ${input}`}>
              <ArrowLeft size={15} /> Panel
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className={`rounded-lg border p-2 ${input}`}
              aria-label="Cambiar tema"
            >
              {darkMode ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          </div>
        </header>

        <div className="grid items-start gap-5 2xl:grid-cols-2">
          <CobroMultasPendientes
            tipo="pedidos"
            titulo="Multas pendientes"
            descripcion="Elige un dueño para ver sus sucursales y separar sus pedidos normales y emergencias."
            cargarMultas={multasRepository.listarPedidosPendientes}
            registrarPago={multasRepository.registrarPagoPedidos}
            quitarDeuda={multasRepository.quitarDeudaPedidoCancelado}
            duenos={duenos}
            cargandoDuenos={cargandoDuenos}
            errorDuenos={errorDuenos}
            className="mt-0"
          />

          <section className={`rounded-2xl border p-4 sm:p-5 ${card}`}>
            <header className="mb-4">
              <p className="text-xs font-bold uppercase tracking-wider text-amber-500">Regla de cobro</p>
              <h2 className={`mt-1 text-lg font-black ${strong}`}>Configuración de multa</h2>
              <p className={`mt-1 text-xs ${muted}`}>Solo el superadministrador puede cambiar estos valores.</p>
            </header>
            {cargando ? (
              <p className={`flex items-center gap-2 text-sm ${muted}`}>
                <Loader2 size={16} className="animate-spin" /> Cargando configuración...
              </p>
            ) : (
              <form onSubmit={guardar} className="space-y-4">
                <div className={`rounded-xl border p-3 ${darkMode ? 'border-amber-500/20 bg-amber-500/5' : 'border-amber-200 bg-amber-50'}`}>
                  <p className="flex items-center gap-2 text-sm font-bold text-amber-600">
                    <Clock size={16} /> Recargo desde las 4:01 p. m.
                  </p>
                  <p className={`mt-1 text-xs ${muted}`}>
                    Pedidos normales y de emergencia. Máximo por pedido: Bs. 150.
                  </p>
                </div>

                <label className={`block text-sm font-semibold ${strong}`}>
                  Tarifa por minuto (Bs.)
                  <input
                    type="number"
                    min="0"
                    max="999999.99"
                    step="0.01"
                    required
                    value={montoPorMinuto}
                    onChange={(evento) => setMontoPorMinuto(evento.target.value)}
                    className={`mt-2 w-full rounded-xl border px-4 py-3 outline-none focus:border-amber-500 ${input}`}
                  />
                </label>
                <label className={`block text-sm font-semibold ${strong}`}>
                  Cierre de pedidos
                  <input
                    type="time"
                    min="16:01"
                    max="23:59"
                    required
                    value={horaCierre}
                    onChange={(evento) => setHoraCierre(evento.target.value)}
                    className={`mt-2 w-full rounded-xl border px-4 py-3 outline-none focus:border-amber-500 ${input}`}
                  />
                  <span className={`mt-1 block text-xs font-normal ${muted}`}>Cierre inicial: 10:30 p. m.</span>
                </label>

                <div>
                  <h3 className={`text-sm font-bold ${strong}`}>Simulador de recargos</h3>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {ejemplos.map((ejemplo) => (
                      <div key={ejemplo.hora} className={`rounded-xl border p-2 ${darkMode ? 'border-slate-800 bg-slate-950/60' : 'border-gray-200 bg-gray-50'}`}>
                        <p className={`text-[11px] ${muted}`}>{ejemplo.hora}</p>
                        <p className={`mt-1 text-sm font-black ${strong}`}>Bs. {ejemplo.monto.toFixed(2)}</p>
                      </div>
                    ))}
                  </div>
                </div>

                {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">{error}</p>}
                {mensaje && <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-500">{mensaje}</p>}

                <button
                  type="submit"
                  disabled={!esSuperadministrador || guardando}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {guardando ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                  Guardar configuración
                </button>
                {!esSuperadministrador && <p className={`text-center text-xs ${muted}`}>Solo el superadministrador puede guardar cambios.</p>}
              </form>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
