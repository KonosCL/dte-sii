'use strict';

/**
 * pe_generar1 responde HTTP 200 con «no est&aacute; autorizado por la empresa
 * para ingresar a esta opci&oacute;n» cuando el certificado no puede generar
 * el set. generarSetPruebas() lo leía como noInscrito porque el detector
 * pedía solo `no est&aacute;`, sin la palabra inscrito, y el llamador lo
 * reportaba como SIN_POSTULACION.
 *
 * Los HTML son sintéticos (RUT y razón social inventados): este repo es público.
 * El caso adversarial no es la frase cómoda en una línea. Es la misma frase
 * con la entidad y un salto de línea, y una página que dice «no está» por
 * otro motivo (ni inscrito ni autorizado).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SiiCertificacion = require('../SiiCertificacion');
const SetsProvider = require('../cert/SetsProvider');

const RUTA = {
  generar: '/cvc_cgi/dte/pe_generar',
  generar1: '/cvc_cgi/dte/pe_generar1',
};

const RECHAZO_PERMISO_ENTIDADES = [
  'GENERACION DE NUEVO SET DE PRUEBAS',
  'No ha sido posible completar su solicitud. Esto debido a que usted no est&aacute;',
  'autorizado por la empresa para ingresar a esta opci&oacute;n.',
].join('\n');

const RECHAZO_PERMISO_TILDE =
  'No ha sido posible completar su solicitud. Esto debido a que usted no está autorizado por la empresa para ingresar a esta opción.';

const NO_INSCRITO_ENTIDADES =
  'El contribuyente no est&aacute; inscrito en el sistema de facturacion electronica.';

const NO_INSCRITO_TILDE =
  'El contribuyente no está inscrito en el sistema de facturacion electronica.';

function pagina(texto) {
  return `<html><head><title>Postulacion</title></head><body><p>${texto}</p></body></html>`;
}

function formularioEmpresa() {
  return `<html><body>
    <form action="/cvc_cgi/dte/pe_generar1" method="POST">
      <input type="submit" name="ACEPTAR" value="Confirmar Empresa">
    </form>
  </body></html>`;
}

function tablaSets() {
  return `<html><body>
    <table>
      <tr><td><font>Set Obtenido</font></td><td><font>Estado</font></td></tr>
      <tr><td><font>SET BASICO</font></td><td><font>Solicitado</font></td></tr>
    </table>
  </body></html>`;
}

/**
 * @param {{ generar?: string[], generar1?: string }} paginas
 *   `generar` se consume en orden (el reintento de sesión pide pe_generar otra vez).
 */
function certCon(paginas) {
  const debugDir = fs.mkdtempSync(path.join(os.tmpdir(), 'generar-set-'));
  const cert = new SiiCertificacion({
    pfxPath: path.join(debugDir, 'no-existe.pfx'),
    pfxPassword: '',
    rutEmpresa: '76543210',
    dvEmpresa: 'K',
    debugDir,
  });
  const llamadas = [];
  const cuerposGenerar = [...(paginas.generar || [formularioEmpresa()])];
  cert.session.ensureSession = async (targetPath) => {
    llamadas.push(['GET', targetPath]);
    assert.equal(targetPath, RUTA.generar);
    const body = cuerposGenerar.length > 1 ? cuerposGenerar.shift() : cuerposGenerar[0];
    return { body };
  };
  cert.session.submitForm = async (targetPath, fields, referer) => {
    llamadas.push(['POST', targetPath, fields, referer]);
    if (targetPath === '/cvc_cgi/dte/pe_generar2') {
      return { body: 'CASO-1 Factura de ejemplo de EMPRESA EJEMPLO SPA' };
    }
    return { body: paginas.generar1 || '' };
  };
  cert.session.reset = () => {
    llamadas.push(['RESET']);
  };
  cert._llamadas = llamadas;
  return cert;
}

function assertConfirmoEmpresa(cert) {
  const post = cert._llamadas.find((c) => c[0] === 'POST');
  assert.ok(post, 'confirma la empresa en pe_generar1');
  assert.equal(post[1], RUTA.generar1);
  assert.equal(post[2].RUT_EMP, '76543210');
  assert.equal(post[2].DV_EMP, 'K');
  assert.equal(post[2].CODIGO, '8');
  assert.equal(post[2].ACEPTAR, 'Confirmar Empresa');
  assert.equal(post[3], 'https://maullin.sii.cl/cvc_cgi/dte/pe_generar');
}

test('pe_generar1 con «no est&aacute; autorizado» es sinPermiso y no noInscrito', async () => {
  const cert = certCon({ generar1: pagina(RECHAZO_PERMISO_ENTIDADES) });
  const result = await cert.generarSetPruebas();

  assert.equal(result.success, true);
  assert.equal(result.sinPermiso, true);
  assert.equal(result.noInscrito, false);
  assert.match(result.textoPortal, /no está autorizado por la empresa para ingresar a esta opción/i);
  assert.equal(result.textoPortal.includes('&aacute;'), false);
  assert.equal(result.textoPortal.includes('<'), false);
  assert.equal(cert._llamadas.some((c) => c[0] === 'RESET'), false);
  assertConfirmoEmpresa(cert);
  assert.deepEqual(cert._llamadas.map((c) => c[0]), ['GET', 'POST']);
});

test('el mismo rechazo con tilde real tampoco es noInscrito', async () => {
  const cert = certCon({ generar1: pagina(RECHAZO_PERMISO_TILDE) });
  const result = await cert.generarSetPruebas();

  assert.equal(result.sinPermiso, true);
  assert.equal(result.noInscrito, false);
  assert.match(result.textoPortal, /no está autorizado por la empresa para ingresar/);
});

test('una página con las dos frases queda en sinPermiso y noInscrito false', async () => {
  const cert = certCon({
    generar1: pagina(`${RECHAZO_PERMISO_ENTIDADES} ${NO_INSCRITO_ENTIDADES}`),
  });
  const result = await cert.generarSetPruebas();

  assert.equal(result.sinPermiso, true);
  assert.equal(result.noInscrito, false);
});

test('«no est&aacute;» sin inscrito ni autorizado no es ningún rechazo', async () => {
  const cert = certCon({
    generar1: pagina('El set no est&aacute; disponible en este momento.'),
  });
  const result = await cert.generarSetPruebas();

  assert.equal(result.sinPermiso, false);
  assert.equal(result.noInscrito, false);
  assert.equal(result.textoPortal, undefined);
});

test('pe_generar con «no est&aacute; inscrito» reintenta la sesión y el resultado es noInscrito', async () => {
  const cert = certCon({
    generar: [pagina(NO_INSCRITO_ENTIDADES), pagina(NO_INSCRITO_TILDE)],
  });
  const result = await cert.generarSetPruebas();

  assert.deepEqual(
    cert._llamadas.map((c) => c[0]),
    ['GET', 'RESET', 'GET'],
    'el reintento limpia la sesión y vuelve a pe_generar; no confirma empresa'
  );
  assert.equal(result.success, true);
  assert.equal(result.noInscrito, true);
  assert.equal(result.sinPermiso, false);
  assert.equal(result.textoPortal, undefined);
});

test('«no está inscrito» en pe_generar1 es noInscrito y no sinPermiso', async () => {
  const cert = certCon({ generar1: pagina(NO_INSCRITO_TILDE) });
  const result = await cert.generarSetPruebas();

  assert.equal(result.noInscrito, true);
  assert.equal(result.sinPermiso, false);
  assert.equal(cert._llamadas.some((c) => c[0] === 'RESET'), false);
  assertConfirmoEmpresa(cert);
});

test('«no est&aacute; inscrito» en pe_generar1 también es noInscrito', async () => {
  const cert = certCon({ generar1: pagina(NO_INSCRITO_ENTIDADES) });
  const result = await cert.generarSetPruebas();

  assert.equal(result.noInscrito, true);
  assert.equal(result.sinPermiso, false);
});

test('variantes que el detector viejo ya cubría, más el femenino', async () => {
  const variantes = [
    'La empresa no esta inscrito en postulacion.',
    'La empresa no est\xE1 inscrito en postulacion.',
    'La empresa no est&#225; inscrito en postulacion.',
    'La empresa no está inscrita en postulacion.',
  ];
  for (const texto of variantes) {
    const cert = certCon({ generar1: pagina(texto) });
    const result = await cert.generarSetPruebas();
    assert.equal(result.noInscrito, true, texto);
    assert.equal(result.sinPermiso, false, texto);
  }
});

test('una tabla de sets válida no es rechazo', async () => {
  const cert = certCon({ generar1: tablaSets() });
  const result = await cert.generarSetPruebas();

  assert.equal(result.success, true);
  assert.equal(result.noInscrito, false);
  assert.equal(result.sinPermiso, false);
  assert.equal(result.textoPortal, undefined);
  assert.deepEqual(result.estadoSets, [{ nombre: 'SET BASICO', estado: 'Solicitado' }]);
  assertConfirmoEmpresa(cert);
});

test('con descargar, una tabla válida sigue a pe_generar2 con el mismo formulario', async () => {
  const cert = certCon({ generar1: tablaSets() });
  const result = await cert.generarSetPruebas({ descargar: true });

  assert.equal(result.noInscrito, false);
  assert.equal(result.sinPermiso, false);
  assert.equal(result.setDescargado.success, true);
  assert.equal(result.setDescargado.casos[0].numero, 1);
  const post2 = cert._llamadas.find((c) => c[1] === '/cvc_cgi/dte/pe_generar2');
  assert.ok(post2, 'pe_generar2 se envía cuando la página sí es el set');
  assert.equal(post2[2].RUT_EMP, '76543210');
  assert.equal(post2[2].DV_EMP, 'K');
  assert.equal(post2[2].SET01, 'S');
  assert.equal(post2[3], 'https://maullin.sii.cl/cvc_cgi/dte/pe_generar1');
});

test('con descargar, un rechazo de permiso no sigue a pe_generar2', async () => {
  const cert = certCon({ generar1: pagina(RECHAZO_PERMISO_ENTIDADES) });
  const result = await cert.generarSetPruebas({ descargar: true });

  assert.equal(result.sinPermiso, true);
  assert.equal(result.noInscrito, false);
  assert.equal(result.setDescargado, undefined);
  assert.equal(cert._llamadas.filter((c) => c[1] === '/cvc_cgi/dte/pe_generar2').length, 0);
});

test('SetsProvider.obtenerSets propaga sinPermiso y no lo trata como no inscrito', async () => {
  const debugDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sets-provider-'));
  const provider = new SetsProvider({
    pfxPath: path.join(debugDir, 'no-existe.pfx'),
    pfxPassword: 'x',
    rutEmpresa: '76543210',
    dvEmpresa: 'K',
    logger: { log() {}, error() {} },
  });
  provider.initSession = async () => true;
  provider._siiCert = {
    generarSetPruebas: async () => ({
      success: true,
      sinPermiso: true,
      noInscrito: false,
      textoPortal: 'usted no está autorizado por la empresa para ingresar a esta opción.',
      rawHtml: '<html></html>',
    }),
  };

  const result = await provider.obtenerSets({ descargar: false });

  assert.equal(result.success, false);
  assert.match(result.error, /no está autorizado por la empresa/);
  assert.equal(/no está inscrito/i.test(result.error), false);
});
