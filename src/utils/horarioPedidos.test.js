import assert from 'node:assert/strict';
import test from 'node:test';
import { fechaHoyBolivia, fechaMananaBolivia } from './horarioPedidos.js';

test('calcula la fecha requerida mínima usando el día de Bolivia', () => {
  const instante = Date.parse('2026-12-07T04:30:00.000Z');

  assert.equal(fechaHoyBolivia(instante), '2026-12-07');
  assert.equal(fechaMananaBolivia(instante), '2026-12-08');
});

test('calcula correctamente el día siguiente al cruzar el año', () => {
  const instante = Date.parse('2027-01-01T03:59:00.000Z');

  assert.equal(fechaHoyBolivia(instante), '2026-12-31');
  assert.equal(fechaMananaBolivia(instante), '2027-01-01');
});
