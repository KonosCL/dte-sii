'use strict';

/**
 * MontoItem de una línea de exportación con descuento o recargo porcentual.
 *
 * DescuentoMonto y RecargoMonto son enteros (MntImpType del XSD), pero MontoItem admite
 * hasta 4 decimales. Restar o sumar el entero redondeado deja MontoItem corrido: el SII
 * rechazó un set de certificación (23-12-2026) porque 555 × 146 con 5% quedó en 76978
 * en vez de 76978.5, y el encabezado no cuadró.
 *
 * Estos casos cubren moneda extranjera (decimales) y PESO CL (entero al final).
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

test('555 × 146 con 5% en FRANCO SZ: DescuentoMonto entero, MontoItem 76978.5', () => {
  const det = linea({ cantidad: 555, precio: 146, moneda: 'FRANCO SZ', extra: { descuentoPct: 5 } });
  assert.equal(det.DescuentoPct, 5);
  assert.equal(det.DescuentoMonto, 4052);
  assert.equal(det.MontoItem, 76978.5);
  assert.ok(desvioLinea(det) <= 0.5, `desvío ${desvioLinea(det)} fuera de ±0.5`);
});

test('1 × 46 con recargo 10% en FRANCO SZ: RecargoMonto entero, MontoItem 50.6', () => {
  const det = linea({ cantidad: 1, precio: 46, moneda: 'FRANCO SZ', extra: { recargoPct: 10 } });
  assert.equal(det.RecargoPct, 10);
  assert.equal(det.RecargoMonto, 5);
  assert.equal(det.MontoItem, 50.6);
  assert.ok(desvioLinea(det) <= 0.5, `desvío ${desvioLinea(det)} fuera de ±0.5`);
});

test('1 × 4 con 5% en DOLAR USA: DescuentoMonto omitido (redondea a 0), MontoItem 3.8', () => {
  const det = linea({ cantidad: 1, precio: 4, moneda: 'DOLAR USA', extra: { descuentoPct: 5 } });
  assert.equal(det.DescuentoPct, 5);
  assert.equal(det.DescuentoMonto, undefined);
  assert.equal(det.MontoItem, 3.8);
  assert.ok(desvioLinea(det) <= 0.5, `desvío ${desvioLinea(det)} fuera de ±0.5`);
});

test('1 × 5 con 10% en PESO CL: redondearMonto a entero una sola vez al final', () => {
  const det = linea({ cantidad: 1, precio: 5, moneda: 'PESO CL', extra: { descuentoPct: 10 } });
  assert.equal(det.DescuentoPct, 10);
  assert.equal(det.DescuentoMonto, 1, '0.5 redondea a 1 en MntImpType');
  assert.equal(det.MontoItem, 5, '5 − 0.5 = 4.5, redondeado a entero una sola vez');
  // En pesos MontoItem y DescuentoMonto son ambos enteros: el desvío puede llegar a 1,
  // que sigue dentro de la tolerancia ±1 del validador DTE del SII.
  assert.ok(desvioLinea(det) <= 1, `desvío ${desvioLinea(det)} fuera de ±1`);
});
