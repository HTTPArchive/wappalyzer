const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { test } = require('@jest/globals');

/** A stand-in for the extension APIs: every property is a callable no-op. */
const stub = () =>
  new Proxy(function () {}, {
    get: (target, key) => (key === 'then' ? undefined : stub()),
    apply: () => stub()
  });

/**
 * Loads the service worker scripts and returns what `Driver.analyzeJs` reads
 * from a page with the given globals.
 */
async function readChains(pageGlobals, chains) {
  let injected;

  const chrome = new Proxy(
    {
      scripting: {
        executeScript: ({ args, func }) => {
          injected = { args, func };

          return Promise.resolve([{ result: [] }]);
        }
      }
    },
    { get: (target, key) => target[key] || stub() }
  );

  // The bundled technologies never load, the test sets its own
  const fetch = () => new Promise(() => {});
  const worker = vm.createContext({ chrome, console, fetch, URL, setTimeout });

  for (const file of ['wappalyzer.js', 'utils.js', 'index.js']) {
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'),
      worker
    );
  }

  worker.js = Object.fromEntries(chains.map((chain) => [chain, '']));

  await vm.runInContext(
    `Wappalyzer.setTechnologies({ Test: { cats: [], js } });
     Driver.onDetect = async () => {};
     Driver.analyzeJs('https://example.com', [], '', '', { tab: { id: 1 } });`,
    worker
  );

  const page = vm.createContext({ ...pageGlobals, args: injected.args });
  page.window = page;

  const result = vm.runInContext(`(${injected.func})(...args)`, page);

  return Object.fromEntries(result.map(({ chain, value }) => [chain, value]));
}

test('reads js chains through functions', async () => {
  const jQuery = Object.assign(() => {}, { fn: { jquery: '3.7.1' } });

  assert.deepStrictEqual(
    await readChains({ jQuery, app: { version: '1.0' } }, [
      'jQuery.fn.jquery',
      'jQuery.fn.missing',
      'app.version',
      'app.version.length'
    ]),
    { 'jQuery.fn.jquery': '3.7.1', 'app.version': '1.0' }
  );
});

test('a property that throws does not stop the other js chains', async () => {
  const locked = {
    get data() {
      throw new Error('restricted');
    }
  };

  assert.deepStrictEqual(
    await readChains({ locked, app: { version: '1.0' } }, [
      'locked.data',
      'app.version'
    ]),
    { 'app.version': '1.0' }
  );
});
