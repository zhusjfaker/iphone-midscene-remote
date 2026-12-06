import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { describeWdaError, probeWda, wdaHttpJson } from '../dist/wdaTransport.js';

async function fixture(handler, run) {
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

test('IPv4 ready response is accepted', () => fixture((req, res) => {
  assert.equal(req.url, '/status');
  assert.equal(req.socket.remoteFamily, 'IPv4');
  res.end('{"value":{"ready":true}}');
}, async (base) => probeWda(base)));

test('HTTP 200 alone is not ready', () => fixture((_req, res) => res.end('{"value":{"ready":false}}'),
  async (base) => assert.rejects(probeWda(base), /尚未 ready/)));

test('bad HTTP response retains its status code', () => fixture((_req, res) => {
  res.statusCode = 503;
  res.end('not available');
}, async (base) => assert.rejects(probeWda(base), /HTTP 503/)));

test('malformed JSON is rejected', () => fixture((_req, res) => res.end('<html>'),
  async (base) => assert.rejects(probeWda(base), /有效 JSON/)));

test('timeout includes the original diagnostic and covers a stalled body', () => fixture((_req, res) => {
  res.writeHead(200);
  res.write('{"value":');
}, async (base) => assert.rejects(wdaHttpJson(base, '/status', 100), error => {
  assert.match(describeWdaError(error), /^ETIMEDOUT:/);
  return true;
})));

test('no IPv6 or implicit hostname fallback', async () => {
  await assert.rejects(probeWda('http://[::1]:8100'), /IPv4/);
  await assert.rejects(probeWda('http://localhost:8100'), /IPv4/);
});
