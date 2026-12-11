import { useCallback, useEffect, useRef, useState } from 'react';
import { configuracionMultasRepository } from '../repositories/configuracionMultasRepository';

export function useConfiguracionMultas() {
  const [configuracion, setConfiguracion] = useState(null);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(true);
  const [ahoraServidor, setAhoraServidor] = useState(() => Date.now());
  const desfaseServidor = useRef(0);

  const cargar = useCallback(async (silencioso = false) => {
    try {
      if (!silencioso) setCargando(true);
      const resultado = await configuracionMultasRepository.obtener();
      const desfase = Date.parse(resultado.server_now) - Date.now();
      setConfiguracion(resultado);
      desfaseServidor.current = desfase;
      setAhoraServidor(Date.now() + desfase);
      setError('');
    } catch (err) {
      setError(err.message || 'No se pudo consultar el horario de pedidos.');
    } finally {
      if (!silencioso) setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
    const reloj = window.setInterval(() => {
      setAhoraServidor(Date.now() + desfaseServidor.current);
    }, 1000);
    const refresco = window.setInterval(() => cargar(true), 60000);
    return () => {
      window.clearInterval(reloj);
      window.clearInterval(refresco);
    };
  }, [cargar]);

  return { configuracion, error, cargando, ahoraServidor, recargar: cargar };
}
