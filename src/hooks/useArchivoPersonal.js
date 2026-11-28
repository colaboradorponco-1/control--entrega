import { useCallback, useEffect, useState } from 'react';
import { archivoPersonalRepository } from '../repositories/archivoPersonalRepository';

export function useArchivoPersonal(tipo) {
  const [ids, setIds] = useState(new Set());
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(true);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const resultado = await archivoPersonalRepository.listarIds(tipo);
      setIds(resultado);
      setError('');
      return resultado;
    } catch (err) {
      setError(err.message || 'No se pudo cargar el archivo personal.');
      throw err;
    } finally {
      setCargando(false);
    }
  }, [tipo]);

  useEffect(() => {
    let vigente = true;
    setCargando(true);
    archivoPersonalRepository.listarIds(tipo)
      .then((resultado) => {
        if (vigente) {
          setIds(resultado);
          setError('');
        }
      })
      .catch((err) => {
        if (vigente) setError(err.message || 'No se pudo cargar el archivo personal.');
      })
      .finally(() => {
        if (vigente) setCargando(false);
      });
    return () => { vigente = false; };
  }, [tipo]);

  const archivar = useCallback(async (registroId) => {
    const id = String(registroId);
    await archivoPersonalRepository.archivar(tipo, id);
    setIds((actuales) => new Set([...actuales, id]));
  }, [tipo]);

  const restaurar = useCallback(async (registroId) => {
    const id = String(registroId);
    await archivoPersonalRepository.restaurar(tipo, id);
    setIds((actuales) => {
      const nuevos = new Set(actuales);
      nuevos.delete(id);
      return nuevos;
    });
  }, [tipo]);

  return {
    ids,
    oculto: (registroId) => ids.has(String(registroId)),
    archivar,
    restaurar,
    cargar,
    cargando,
    error,
  };
}
