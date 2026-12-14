import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { planillaRepository } from '../../repositories/planillaRepository';
import { useAutoDismiss } from '../../hooks/useAutoDismiss';

const numero = (valor, decimales = 0) => Number(valor || 0).toLocaleString('es-BO', {
  minimumFractionDigits: decimales,
  maximumFractionDigits: decimales,
});

export default function InventarioPorAvicola({
  fecha,
  stockGlobal: _stockGlobal,
  oscuro,
}) {
  const [fechaInicio, setFechaInicio] = useState(null);
  const [movimientos, setMovimientos] = useState([]);
  const [proveedores, setProveedores] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');
  useAutoDismiss(error, setError, '');
  useAutoDismiss(mensaje, setMensaje, '');

  const card = oscuro ? 'border-slate-800 bg-slate-900' : 'border-gray-200 bg-white';
  const texto = oscuro ? 'text-slate-200' : 'text-gray-800';
  const muted = oscuro ? 'text-slate-400' : 'text-gray-500';

  const cargar = useCallback(async () => {
    try {
      setCargando(true);
      setError('');
      const [inicio, filas, listaProveedores] = await Promise.all([
        planillaRepository.obtenerFechaInicioInventarioAvicola(),
        planillaRepository.listarInventarioPorAvicola({ desde: fecha, hasta: fecha }),
        planillaRepository.listarProveedores(),
      ]);
      setFechaInicio(inicio);
      setMovimientos(filas);
      setProveedores(listaProveedores);
      if (inicio && fecha < inicio) {
        setMensaje(`El control por avícola comienza el ${inicio}. El stock global anterior a esa fecha queda sin asignar.`);
      }
      else setMensaje('');
      return true;
    } catch (err) {
      setError(err.message || 'No se pudo cargar el inventario por avícola.');
      return false;
    } finally {
      setCargando(false);
    }
  }, [fecha]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const filasDelDia = useMemo(
    () => movimientos.filter((fila) => fila.fecha === fecha),
    [fecha, movimientos],
  );
  const proveedoresPorId = useMemo(
    () => new Map(proveedores.map((proveedor) => [String(proveedor.id), proveedor])),
    [proveedores],
  );
  const filasActivas = useMemo(
    () => filasDelDia.filter((fila) => proveedoresPorId.get(String(fila.proveedor_id))?.activo !== false),
    [filasDelDia, proveedoresPorId],
  );
  const totales = useMemo(() => filasActivas.reduce((suma, fila) => ({
    unidades_ayer: suma.unidades_ayer + Number(fila.unidades_ayer || 0),
    unidades_entrantes: suma.unidades_entrantes + Number(fila.unidades_entrantes || 0),
    unidades_salientes: suma.unidades_salientes + Number(fila.unidades_salientes || 0),
    unidades_hoy: suma.unidades_hoy + Number(fila.unidades_hoy || 0),
    kilos_ayer: suma.kilos_ayer + Number(fila.kilos_ayer || 0),
    kilos_entrantes: suma.kilos_entrantes + Number(fila.kilos_entrantes || 0),
    kilos_salientes: suma.kilos_salientes + Number(fila.kilos_salientes || 0),
    kilos_hoy: suma.kilos_hoy + Number(fila.kilos_hoy || 0),
  }), {
    unidades_ayer: 0,
    unidades_entrantes: 0,
    unidades_salientes: 0,
    unidades_hoy: 0,
    kilos_ayer: 0,
    kilos_entrantes: 0,
    kilos_salientes: 0,
    kilos_hoy: 0,
  }), [filasActivas]);

  return (
    <section className={`mt-4 rounded-xl border p-4 ${card}`}>
      <div className="mb-3">
        <h3 className={`text-sm font-bold ${texto}`}>Inventario por avícola</h3>
        <p className={`mt-1 text-xs ${muted}`}>
          Saldos actuales de planta por avícola. Las sucursales continúan viendo solo el total global.
        </p>
      </div>

      <p className={`mb-3 text-xs ${muted}`}>
        Solo se incluyen las avícolas activas. Los proveedores inactivos no suman en este cuadro.
      </p>
      {error && <p role="alert" className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">{error}</p>}
      {mensaje && <p role="status" className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700">{mensaje}</p>}

      {cargando ? (
        <p className={`flex items-center gap-2 py-4 text-sm ${muted}`}><Loader2 size={16} className="animate-spin" /> Cargando saldos...</p>
      ) : fechaInicio ? (
        fecha < fechaInicio ? (
          <p className={`py-3 text-sm ${muted}`}>No hay detalle por avícola antes de la fecha de inicio.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-xs">
              <thead className={oscuro ? 'bg-slate-950 text-slate-300' : 'bg-gray-50 text-gray-600'}>
                <tr>
                  <th className="px-2 py-2 text-left">Avícola</th>
                  <th className="px-2 py-2 text-right">Ayer (pollos / kg)</th>
                  <th className="px-2 py-2 text-right">Entró (pollos / kg)</th>
                  <th className="px-2 py-2 text-right">Salió (pollos / kg)</th>
                  <th className="px-2 py-2 text-right">Queda (pollos / kg)</th>
                </tr>
              </thead>
              <tbody className={texto}>
                {filasActivas.map((fila) => (
                  <tr key={fila.proveedor_id} className="border-t border-inherit">
                    <td className="px-2 py-2 font-semibold">{fila.proveedor_nombre}</td>
                    <td className="px-2 py-2 text-right">{numero(fila.unidades_ayer)} / {numero(fila.kilos_ayer, 2)}</td>
                    <td className="px-2 py-2 text-right text-emerald-500">{numero(fila.unidades_entrantes)} / {numero(fila.kilos_entrantes, 2)}</td>
                    <td className="px-2 py-2 text-right text-amber-500">{numero(fila.unidades_salientes)} / {numero(fila.kilos_salientes, 2)}</td>
                    <td className="px-2 py-2 text-right font-bold">{numero(fila.unidades_hoy)} / {numero(fila.kilos_hoy, 2)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-inherit font-black">
                  <td className="px-2 py-2">TOTAL ACTUAL DE AVÍCOLAS ACTIVAS</td>
                  <td className="px-2 py-2 text-right">{numero(totales.unidades_ayer)} / {numero(totales.kilos_ayer, 2)}</td>
                  <td className="px-2 py-2 text-right">{numero(totales.unidades_entrantes)} / {numero(totales.kilos_entrantes, 2)}</td>
                  <td className="px-2 py-2 text-right">{numero(totales.unidades_salientes)} / {numero(totales.kilos_salientes, 2)}</td>
                  <td className="px-2 py-2 text-right">{numero(totales.unidades_hoy)} / {numero(totales.kilos_hoy, 2)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )
      ) : (
        <p className={`py-3 text-sm ${muted}`}>
          El detalle se activa automáticamente con los ingresos registrados al aplicar la migración de inventario por avícola.
        </p>
      )}
    </section>
  );
}
