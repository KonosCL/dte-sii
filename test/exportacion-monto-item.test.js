'use strict';

/**
 * MontoItem de una línea de exportación con descuento o recargo porcentual.
 *
 * DescuentoMonto y RecargoMonto son enteros (MntImpType del XSD) y el validador del SII
 * exige que MontoItem === QtyItem * PrcItem - DescuentoMonto + RecargoMonto (envío
 * 266428524, 23-12-2026: enviar MontoItem=50.6 con RecargoMonto=5 rechazó la línea 1 que
 * sí pasaba con MontoItem=51). Además, cuando un descuento cae en mitad exacta (.5), el
 * SII redondea el monto neto de la línea mitad-hacia-arriba (555 × 146 = 81030, 5% =
 * 4051.5 → DescuentoMonto 4051, MontoItem 76979).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDetalleExportacion } = require('../utils/exportacion');

function linea(opts) {
  const [det] = buildDetalleExportacion(
    [{ nombre: 'ITEM EXPORTACION', cantidad: opts.cantidad, precio: opts.precio, ...opts.extra }],
    { moneda: opts.moneda }
  );
  return det;
}

function desvioLinea(det) {
  const bruto = Number(det.QtyItem) * Number(det.PrcItem);
  const dcto = Number(det.DescuentoMonto || 0);
  const recargo = Number(det.RecargoMonto || 0);
  return Math.abs(bruto - dcto + recargo - Number(det.MontoItem));
}

test('555 × 146 con 5% en FRANCO SZ: DescuentoMonto 4051, MontoItem 76979', () => {
  const det = linea({ cantidad: 555, precio: 146, moneda: 'FRANCO SZ', extra: { descuentoPct: 5 } });
  assert.equal(det.DescuentoPct, 5);
  assert.equal(det.DescuentoMonto, 4051);
  assert.equal(det.MontoItem, 76979);
  assert.equal(desvioLinea(det), 0);
});

test('322 × 122 con 5% en DOLAR USA (caso aprobado SII): DescuentoMonto 1964, MontoItem 37320', () => {
  const det = linea({ cantidad: 322, precio: 122, moneda: 'DOLAR USA', extra: { descuentoPct: 5 } });
  assert.equal(det.DescuentoPct, 5);
  assert.equal(det.DescuentoMonto, 1964);
  assert.equal(det.MontoItem, 37320);
  assert.equal(desvioLinea(det), 0);
});

test('1 × 46 con recargo 10% en FRANCO SZ (caso aprobado SII): RecargoMonto 5, MontoItem 51', () => {
  const det = linea({ cantidad: 1, precio: 46, moneda: 'FRANCO SZ', extra: { recargoPct: 10 } });
  assert.equal(det.RecargoPct, 10);
  assert.equal(det.RecargoMonto, 5);
  assert.equal(det.MontoItem, 51);
  assert.equal(desvioLinea(det), 0);
});

test('1 × 5 con 10% en PESO CL: mitad exacta 0.5 redondea descuento a 0 y MontoItem a 5', () => {
  const det = linea({ cantidad: 1, precio: 5, moneda: 'PESO CL', extra: { descuentoPct: 10 } });
  assert.equal(det.DescuentoPct, 10);
  assert.equal(det.DescuentoMonto, undefined);
  assert.equal(det.MontoItem, 5);
  assert.equal(desvioLinea(det), 0);
});
