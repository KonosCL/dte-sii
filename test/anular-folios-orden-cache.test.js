const test = require('node:test');
const assert = require('node:assert/strict');
const FolioService = require('../FolioService');

test('anularFolios toma los rangos mas recientes (slice(0, maxRangos)) y omite rangos cuyos folios ya estan en cache', async () => {
  const fsvc = new FolioService({
    rutEmisor: '76391794-0',
    ambiente: 'certificacion',
    cafDir: '/tmp/test-caf-anular-' + Date.now(),
    stateDir: '/tmp/test-state-anular-' + Date.now(),
  });
  const cache = new Set(['1-1', '2-2', '3-3']);
  fsvc._cargarAnulados = async () => cache;
  fsvc._guardarAnulados = async () => {};
  fsvc._sleep = async () => {};
  const consultados = [];
  fsvc.consultarFolios = async () => ({
    ok: true,
    ranges: [
      { fecha: '18-09-2026', cantidad: 1, folioDesde: 50, folioHasta: 50 },
      { fecha: '17-09-2026', cantidad: 1, folioDesde: 49, folioHasta: 49 },
      { fecha: '13-01-2015', cantidad: 3, folioDesde: 1, folioHasta: 3 },
    ],
  });
  fsvc.session = {
    getBaseHost: () => 'maullin.sii.cl',
    submitForm: async (url, fields) => {
      if (url === '/cvc_cgi/dte/af_anular3') {
        consultados.push(fields.FOLIO_INI + '-' + fields.FOLIO_FIN);
        return { body: '<form><input name="RUT_EMP" value="76391794"><input name="DV_EMP" value="0"><input name="COD_DOCTO" value="56"></form>' };
      }
      if (url === '/cvc_cgi/dte/af_anular') return { body: 'Se ha autorizado la anulacion de folios.' };
      return { body: '' };
    },
  };
  const res = await fsvc.anularFolios({ tipoDte: 56, maxRangos: 1 });
  assert.equal(res.totalAnulados, 2);
  assert.deepEqual(consultados, ['50-50', '49-49']);
});