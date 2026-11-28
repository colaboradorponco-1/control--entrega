import { useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts';

const COLORES = [
  '#f59e0b',
  '#0ea5e9',
  '#10b981',
  '#8b5cf6',
  '#f43f5e',
  '#eab308',
  '#14b8a6',
  '#a855f7',
  '#fb7185',
];

const formatoNumero = new Intl.NumberFormat('es-BO', { maximumFractionDigits: 1 });
const DATOS_VACIOS = [];

export default function GraficoTorta({
  data = DATOS_VACIOS,
  darkMode,
  emptyMessage = 'Sin datos para mostrar',
  emptyHint = 'Prueba con otro período o filtro.',
}) {
  const porciones = data.filter((item) => Number.isFinite(Number(item.kilos)) && Number(item.kilos) > 0);
  const total = porciones.reduce((suma, item) => suma + Number(item.kilos), 0);
  const [nombreSeleccionado, setNombreSeleccionado] = useState('');
  const seleccion = porciones.find((porcion) => porcion.nombre === nombreSeleccionado);
  const porcentajeSeleccion = seleccion && total
    ? (Number(seleccion.kilos) / total) * 100
    : 0;

  if (!porciones.length) {
    return (
      <div className={`flex min-h-[236px] flex-col items-center justify-center rounded-xl border border-dashed px-5 text-center ${
        darkMode ? 'border-slate-700 bg-slate-950/40' : 'border-gray-200 bg-gray-50'
      }`}>
        <div className={`mb-3 grid h-12 w-12 place-items-center rounded-full border-4 ${
          darkMode ? 'border-slate-700 border-t-slate-500' : 'border-gray-200 border-t-amber-500'
        }`} />
        <p className={`text-sm font-bold ${darkMode ? 'text-slate-200' : 'text-gray-700'}`}>{emptyMessage}</p>
        <p className={`mt-1 text-xs ${darkMode ? 'text-slate-500' : 'text-gray-500'}`}>{emptyHint}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="grid min-h-[236px] grid-cols-1 items-center gap-3 sm:grid-cols-[minmax(190px,0.9fr)_minmax(0,1.1fr)]">
        <div className="relative mx-auto h-[230px] w-full max-w-[280px]">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={porciones}
                dataKey="kilos"
                nameKey="nombre"
                cx="50%"
                cy="50%"
                innerRadius="60%"
                outerRadius="88%"
                paddingAngle={porciones.length > 1 ? 3 : 0}
                cornerRadius={porciones.length > 1 ? 5 : 0}
                stroke="none"
                strokeWidth={0}
                onClick={(_, index) => setNombreSeleccionado(porciones[index]?.nombre || '')}
              >
                {porciones.map((porcion, index) => (
                  <Cell
                    key={porcion.nombre || 'sin-nombre'}
                    fill={COLORES[index % COLORES.length]}
                    style={{ cursor: 'pointer' }}
                  />
                ))}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className={`text-[10px] font-bold uppercase tracking-[0.18em] ${
              darkMode ? 'text-slate-500' : 'text-gray-400'
            }`}>Total</span>
            <strong className={`mt-1 max-w-[125px] truncate text-2xl font-black tabular-nums ${
              darkMode ? 'text-white' : 'text-gray-900'
            }`}>
              {formatoNumero.format(total)}
            </strong>
            <span className={`text-xs font-semibold ${darkMode ? 'text-slate-400' : 'text-gray-500'}`}>kg</span>
          </div>
        </div>

        <div className="max-h-[230px] min-w-0 space-y-1 overflow-y-auto rounded-xl p-1">
          {porciones.map((porcion, index) => {
            const kilos = Number(porcion.kilos);
            const porcentaje = total ? (kilos / total) * 100 : 0;
            return (
              <button
                type="button"
                key={porcion.nombre || 'sin-nombre'}
                onClick={() => setNombreSeleccionado(porcion.nombre || '')}
                aria-pressed={nombreSeleccionado === porcion.nombre}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition ${
                  nombreSeleccionado === porcion.nombre
                    ? darkMode ? 'bg-slate-800' : 'bg-amber-50'
                    : darkMode ? 'hover:bg-slate-800' : 'hover:bg-gray-50'
                }`}
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: COLORES[index % COLORES.length] }} />
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-xs font-semibold ${darkMode ? 'text-slate-200' : 'text-gray-700'}`} title={porcion.nombre}>
                    {porcion.nombre || 'Sin nombre'}
                  </p>
                  <p className={`mt-0.5 text-[11px] tabular-nums ${darkMode ? 'text-slate-500' : 'text-gray-500'}`}>
                    {formatoNumero.format(kilos)} kg
                  </p>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-bold tabular-nums ${
                  darkMode ? 'bg-slate-800 text-slate-300' : 'bg-gray-100 text-gray-600'
                }`}>
                  {porcentaje.toLocaleString('es-BO', { maximumFractionDigits: 1 })}%
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div
        role="status"
        aria-live="polite"
        className={`min-h-9 rounded-lg px-3 py-2 text-xs ${
          darkMode ? 'bg-slate-900 text-slate-400' : 'bg-gray-50 text-gray-500'
        }`}
      >
        {seleccion
          ? `${seleccion.nombre}: ${formatoNumero.format(Number(seleccion.kilos))} kg (${porcentajeSeleccion.toLocaleString('es-BO', { maximumFractionDigits: 1 })}%)`
          : 'Toca una porción o su leyenda para ver el detalle aquí.'}
      </div>
    </div>
  );
}
