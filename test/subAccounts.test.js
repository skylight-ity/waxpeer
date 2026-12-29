const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { Waxpeer } = require('../dist/index.js');

let server, api, last;

before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    last = `${req.method} ${req.url} ${body}`.trim();
    res.setHeader('content-type', 'application/json');
    res.end('{"success":true}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  api = new Waxpeer('KEY', `http://127.0.0.1:${server.address().port}`);
});

after(() => server.close());

for (const [name, call, expected] of [
  ['getSubAccounts', () => api.getSubAccounts({ limit: 2, after: 'a' }), 'GET /v1/sub-accounts?api=KEY&limit=2&after=a'],
  [
    'linkSubAccounts',
    () => api.linkSubAccounts([{ steam_id: '1', api_key: 'BOT' }]),
    'POST /v1/sub-accounts?api=KEY {"accounts":[{"steam_id":"1","api_key":"BOT"}]}',
  ],
  [
    'updateSubAccounts',
    () => api.updateSubAccounts({ all: true }, { auto_collect: true, keep_balance: 5000 }),
    'PATCH /v1/sub-accounts?api=KEY {"all":true,"auto_collect":true,"keep_balance":5000}',
  ],
  ['unlinkSubAccounts', () => api.unlinkSubAccounts(['1']), 'DELETE /v1/sub-accounts?api=KEY {"steam_ids":["1"]}'],
  [
    'collectSubAccounts',
    () => api.collectSubAccounts({ steam_ids: ['1'] }),
    'POST /v1/sub-accounts/collect?api=KEY {"steam_ids":["1"]}',
  ],
  ['getMainAccount', () => api.getMainAccount(), 'GET /v1/main-account?api=KEY'],
  ['leaveMainAccount', () => api.leaveMainAccount(), 'DELETE /v1/main-account?api=KEY'],
]) {
  test(name, async () => {
    assert.deepEqual(await call(), { success: true });
    assert.equal(last, expected);
  });
}
