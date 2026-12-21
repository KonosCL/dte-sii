'use strict';

/**
 * pe_avance6 («Ver avance») rechaza por permisos a un usuario que pe_avance2
 * («Declarar avance») sí deja pasar. verAvance() se quedaba con pe_avance6 y
 * la certificación abortaba. Los HTML son sintéticos (RUT y razón social
 * inventados): este repo es público.
 *
 * El caso adversarial no es la frase cómoda en una línea. Es la misma frase
 * con la entidad `est&aacute;` y un salto de línea (así la manda el portal) y,
 * cuando las dos páginas rechazan, un pe_avance2 que además trae un
 * `paso <b>SET DE PRUEBAS</b>` de señuelo: si el rechazo de pe_avance2 no se
 * detecta, el fallback se lo traga y reporta una etapa que no corresponde.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SiiCertificacion = require('../SiiCertificacion');

const RUTA = {
  avance1: '/cvc_cgi/dte/pe_avance1',
  avance2: '/cvc_cgi/dte/pe_avance2',
  avance5: '/cvc_cgi/dte/pe_avance5',
  avance6: '/cvc_cgi/dte/pe_avance6',
};

const RECHAZO_LITERAL =
  'No ha sido posible completar su solicitud. Esto debido a que usted no está autorizado por la empresa para ingresar a esta opción.';

const RECHAZO_SIN_TILDE =
  'No ha sido posible completar su solicitud. Esto debido a que usted no esta autorizado por la empresa para ingresar a esta opcion.';

const RECHAZO_ENTIDADES = [
  'No ha sido posible completar su solicitud. Esto debido a que usted no est&aacute;',
  'autorizado por la empresa para ingresar a esta opci&oacute;n.',
].join('\n');

function paginaAvance({ fuente, paso, filas }) {
  const rows = filas.map(([nombre, estado]) =>
    `<tr><td><font>${nombre}</font></td><td><font><b>${estado}</b></font></td></tr>`
  ).join('\n');
  return `<html><body>
    <!--${fuente}-->
    <p>La empresa EMPRESA EJEMPLO SPA Rut 76543210-K se encuentra en el paso <b>${paso}</b> del proceso de certificacion.</p>
    <table>${rows}</table>
  </body></html>`;
}

function paginaRechazo(fuente, texto, { conSenuelo = false } = {}) {
  const senuelo = conSenuelo
    ? `<p>se encuentra en el paso <b>SET DE PRUEBAS</b></p>
       <tr><td><font>SET BASICO</font></td><td><font><b>REVISADO CONFORME</b></font></td></tr>`
    : '';
  return `<html><body><!--${fuente}--><p>${texto}</p>${senuelo}</body></html>`;
}

function certCon(paginas) {
  const debugDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ver-avance-'));
  const cert = new SiiCertificacion({
    pfxPath: path.join(debugDir, 'no-existe.pfx'),
    pfxPassword: '',
    rutEmpresa: '76543210',
    dvEmpresa: 'K',
    debugDir,
  });
  const llamadas = [];
  cert.session.ensureSession = async (targetPath) => {
    llamadas.push(['GET', targetPath]);
    return { body: '<html></html>' };
  };
  cert.session.submitForm = async (targetPath, fields, referer) => {
    llamadas.push(['POST', targetPath, fields, referer]);
    return { body: paginas[targetPath] || '' };
  };
  cert._llamadas = llamadas;
  return cert;
}

function flujo(avance2, avance6) {
  return certCon({
    [RUTA.avance2]: avance2,
    [RUTA.avance6]: avance6,
  });
}

function assertRecorridoCompleto(cert) {
  const recorrido = [
    ['GET', RUTA.avance1],
    ['POST', RUTA.avance2],
    ['GET', RUTA.avance5],
    ['POST', RUTA.avance6],
  ];
  const vistos = cert._llamadas.map(([metodo, ruta]) => [metodo, ruta]);
  assert.ok(vistos.length >= 4, 'cada consulta recorre los cuatro pasos');
  let i = 0;
  while (i + 4 <= vistos.length) {
    assert.deepEqual(
      vistos.slice(i, i + 4),
      recorrido,
      'se guarda pe_avance2 y recién después se pide pe_avance6; no se salta ninguno'
    );
    i += 4;
  }
  // verAvanceParsed, si la etapa que quedó es SIMULACION, vuelve a pe_avance2
  // con consultarEstadoSets. Eso va después del recorrido, no en vez de pe_avance6.
  if (i < vistos.length) {
    assert.deepEqual(vistos.slice(i), [
      ['GET', RUTA.avance1],
      ['POST', RUTA.avance2],
    ], 'el único request extra es consultarEstadoSets');
  }
  for (const llamada of cert._llamadas) {
    if (llamada[0] !== 'POST') continue;
    const fields = llamada[2];
    assert.equal(fields.RUT_EMP, '76543210');
    assert.equal(fields.DV_EMP, 'K');
    assert.equal(fields.ACEPTAR, 'Continuar');
  }
  const post2 = cert._llamadas.find((l) => l[1] === RUTA.avance2);
  const post6 = cert._llamadas.find((l) => l[1] === RUTA.avance6);
  assert.equal(post2[3], 'https://maullin.sii.cl/cvc_cgi/dte/pe_avance1');
  assert.equal(post6[3], 'https://maullin.sii.cl/cvc_cgi/dte/pe_avance5');
}

test('pe_avance6 con avance real se sigue usando, aunque pe_avance2 diga otra etapa', async () => {
  const cert = flujo(
    paginaAvance({ fuente: 'pe_avance2', paso: 'SET DE PRUEBAS', filas: [['SET BASICO', 'EN REVISION']] }),
    paginaAvance({ fuente: 'pe_avance6', paso: 'SIMULACION', filas: [['SET BASICO', 'REVISADO CONFORME']] }),
  );

  const parsed = await cert.verAvanceParsed();

  assert.equal(parsed.success, true);
  assert.equal(parsed.fuente, 'pe_avance6');
  assert.equal(parsed.aviso, undefined);
  assert.equal(parsed.etapaActual, 'SIMULACION');
  assert.equal(parsed.estados.setBasico.estado, 'REVISADO CONFORME');
  assert.equal(parsed.estados.setBasico.esConforme, true);
  assert.match(parsed.rawHtml, /<!--pe_avance6-->/);
  assert.doesNotMatch(parsed.rawHtml, /<!--pe_avance2-->/);
  // La etapa SIMULACION es la de pe_avance6: verAvanceParsed vuelve a pe_avance2
  // vía consultarEstadoSets. Si nos hubiéramos quedado con SET DE PRUEBAS, no.
  assert.equal(cert._llamadas.length, 6);
  assertRecorridoCompleto(cert);
});

test('pe_avance6 no autorizado y pe_avance2 con SET DE PRUEBAS: se usa pe_avance2', async () => {
  const cert = flujo(
    paginaAvance({
      fuente: 'pe_avance2',
      paso: 'SET DE PRUEBAS',
      filas: [
        ['SET BASICO', 'REVISADO CONFORME'],
        ['LIBRO DE VENTAS', 'EN REVISION'],
      ],
    }),
    paginaRechazo('pe_avance6', RECHAZO_LITERAL),
  );

  const crudo = await cert.verAvance();
  assert.equal(crudo.success, true);
  assert.equal(crudo.fuente, 'pe_avance2');
  assert.match(crudo.aviso, /pe_avance6/);
  assert.match(crudo.aviso, /pe_avance2/);
  assert.match(crudo.rawHtml, /<!--pe_avance2-->/);
  assert.doesNotMatch(crudo.rawHtml, /no está autorizado/);
  assert.ok(
    crudo.avance.etapas.some((e) => e.nombre.includes('SET BASICO') && e.estado.includes('REVISADO CONFORME')),
    'verAvance() parsea la tabla de pe_avance2, no la página de error'
  );

  const parsed = await cert.verAvanceParsed();
  assert.equal(parsed.success, true);
  assert.equal(parsed.fuente, 'pe_avance2');
  assert.equal(parsed.etapaActual, 'SET DE PRUEBAS');
  assert.equal(parsed.estados.setBasico.estado, 'REVISADO CONFORME');
  assert.equal(parsed.estados.setBasico.esConforme, true);
  assert.equal(parsed.estados.libroVentas.estado, 'EN REVISION');
  assert.equal(parsed.estados.libroVentas.enRevision, true);
  assert.equal(parsed.estados.libroVentas.esConforme, false);
  assertRecorridoCompleto(cert);
});

test('el rechazo con est&aacute; y salto de línea también cae a pe_avance2', async () => {
  const cert = flujo(
    paginaAvance({ fuente: 'pe_avance2', paso: 'SET DE PRUEBAS', filas: [['SET BASICO', 'REVISADO CONFORME']] }),
    paginaRechazo('pe_avance6', RECHAZO_ENTIDADES),
  );

  const parsed = await cert.verAvanceParsed();
  assert.equal(parsed.fuente, 'pe_avance2');
  assert.equal(parsed.etapaActual, 'SET DE PRUEBAS');
  assert.equal(parsed.estados.setBasico.esConforme, true);
});

test('«NO ESTÁ AUTORIZADO» sin la frase «para ingresar» también cae a pe_avance2', async () => {
  const cert = flujo(
    paginaAvance({ fuente: 'pe_avance2', paso: 'SET DE PRUEBAS', filas: [['SET BASICO', 'POR REALIZAR']] }),
    paginaRechazo('pe_avance6', 'NO ESTÁ AUTORIZADO'),
  );

  const parsed = await cert.verAvanceParsed();
  assert.equal(parsed.fuente, 'pe_avance2');
  assert.equal(parsed.etapaActual, 'SET DE PRUEBAS');
  assert.equal(parsed.estados.setBasico.porRealizar, true);
  assert.equal(parsed.estados.setBasico.esConforme, false);
});

test('si pe_avance2 y pe_avance6 rechazan, se conserva el rechazo de pe_avance6', async () => {
  const cert = flujo(
    paginaRechazo('pe_avance2', RECHAZO_SIN_TILDE, { conSenuelo: true }),
    paginaRechazo('pe_avance6', RECHAZO_LITERAL),
  );

  const parsed = await cert.verAvanceParsed();

  // El método no convierte el HTML de rechazo en success:false: así era, y
  // cambiarlo sería otro contrato. Lo que no puede pasar es reportar la etapa
  // del señuelo que trae la página que también rechazó.
  assert.equal(parsed.success, true);
  assert.equal(parsed.fuente, 'pe_avance6');
  assert.equal(parsed.aviso, undefined);
  assert.equal(parsed.etapaActual, null);
  assert.deepEqual(parsed.estados, {});
  assert.match(parsed.rawHtml, /<!--pe_avance6-->/);
  assert.match(parsed.rawHtml, /no está autorizado por la empresa para ingresar/);
  assert.doesNotMatch(parsed.rawHtml, /<!--pe_avance2-->/);
  assertRecorridoCompleto(cert);
});

test('pe_avance2 sin avance no se usa aunque pe_avance6 rechace por permisos', async () => {
  const cert = flujo(
    '<html><body><!--pe_avance2--><p>No ha sido posible completar su solicitud. Error de sistema.</p></body></html>',
    paginaRechazo('pe_avance6', RECHAZO_LITERAL),
  );

  const parsed = await cert.verAvanceParsed();
  assert.equal(parsed.fuente, 'pe_avance6');
  assert.equal(parsed.etapaActual, null);
  assert.equal(parsed.aviso, undefined);
  assert.match(parsed.rawHtml, /<!--pe_avance6-->/);
});

test('un error de red sigue siendo success false y no se disfraza de avance', async () => {
  const cert = flujo('<html></html>', '<html></html>');
  cert.session.submitForm = async (targetPath) => {
    if (targetPath === RUTA.avance2) throw new Error('socket hang up');
    return { body: '' };
  };

  const crudo = await cert.verAvance();
  assert.equal(crudo.success, false);
  assert.match(crudo.error, /socket hang up/);
  assert.equal(crudo.rawHtml, undefined);

  const parsed = await cert.verAvanceParsed();
  assert.equal(parsed.success, false);
  assert.match(parsed.error, /socket hang up/);
});
