import assert from 'node:assert/strict';
import test from 'node:test';
import { calcularDevolucion, ErrorDevolucion } from './devoluciones.js';

const recepcion = {
  unidades: 20,
  kilos: 100,
  total_cajas: 5,
  peso_neto_1: 90,
  precio_por_kilo: 7.5,
};

test('sin devoluciones fija los valores originales como definitivos', () => {
  assert.deepEqual(calcularDevolucion(recepcion, { modo: 'SIN_DEVOLUCIONES' }), {
    estado_devolucion: 'SIN_DEVOLUCIONES',
    unidades_devueltas: 0,
    kilos_devueltos: 0,
    cajas_devueltas: 0,
    peso_neto_devolucion: 0,
    peso_neto_1: 90,
    peso_neto_2: 0,
    peso_neto_final: 90,
    monto_final: 675,
    unidades_finales: 20,
  });
});

test('con devoluciones calcula tara, peso neto y unidades finales', () => {
  assert.deepEqual(
    calcularDevolucion(recepcion, {
      modo: 'CON_DEVOLUCIONES',
      unidades_devueltas: 5,
      kilos_devueltos: 12,
      cajas_devueltas: 1,
    }),
    {
      estado_devolucion: 'CON_DEVOLUCIONES',
      unidades_devueltas: 5,
      kilos_devueltos: 12,
      cajas_devueltas: 1,
      peso_neto_devolucion: 10,
      peso_neto_1: 90,
      peso_neto_2: 10,
      peso_neto_final: 80,
      monto_final: 600,
      unidades_finales: 15,
    }
  );
});

test('redondea el peso neto y el pago final a dos decimales', () => {
  const resultado = calcularDevolucion({
    ...recepcion,
    peso_neto_1: 89.99,
    precio_por_kilo: 7.23,
  }, {
    modo: 'CON_DEVOLUCIONES',
    unidades_devueltas: 1,
    kilos_devueltos: 3.11,
    cajas_devueltas: 1,
  });

  assert.equal(resultado.peso_neto_2, 1.11);
  assert.equal(resultado.peso_neto_final, 88.88);
  assert.equal(resultado.monto_final, 642.60);
});

test('rechaza devoluciones que producen peso neto negativo o exceden el recibo', () => {
  assert.throws(
    () => calcularDevolucion(recepcion, {
      modo: 'CON_DEVOLUCIONES',
      unidades_devueltas: 5,
      kilos_devueltos: 2,
      cajas_devueltas: 1,
    }),
    ErrorDevolucion
  );
  assert.throws(
    () => calcularDevolucion(recepcion, {
      modo: 'CON_DEVOLUCIONES',
      unidades_devueltas: 21,
      kilos_devueltos: 12,
      cajas_devueltas: 1,
    }),
    ErrorDevolucion
  );
});
