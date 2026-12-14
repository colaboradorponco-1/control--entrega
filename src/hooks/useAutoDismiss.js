import { useEffect } from 'react';

export const DURACION_BANNER_MS = 7000;

export function useAutoDismiss(valor, setValor, valorVacio = null) {
  useEffect(() => {
    if (valor === valorVacio || valor == null || valor === '') return undefined;

    const temporizador = window.setTimeout(
      () => setValor(valorVacio),
      DURACION_BANNER_MS
    );
    return () => window.clearTimeout(temporizador);
  }, [valor, setValor, valorVacio]);
}
