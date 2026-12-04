import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import converter from './document-converter.js';

test('PDF export renders a formatted legal document offline', async t => {
  let requests = 0;
  const assets = createServer((_req, res) => { requests++; res.end(); });
  await new Promise<void>(resolve => assets.listen(0, '127.0.0.1', resolve));
  t.after(() => assets.close());
  const address = assets.address() as AddressInfo;
  const result = await converter.convert(
    '# Example agreement\n\n**Parties**\n\n![Company logo](http://127.0.0.1:' + address.port + '/logo.png)', 'pdf');
  assert.equal(result.buffer.subarray(0, 5).toString(), '%PDF-');
  assert.equal(requests, 0);
});
