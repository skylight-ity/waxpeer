const { test, mock, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { WebSocketServer } = require('ws');
const { TradeWebsocket } = require('../dist/Sockets/tradeSocket.js');

let server, url, client, connections;

beforeEach(async () => {
  mock.method(console, 'log', () => {});
  connections = [];
  server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  server.on('connection', (socket) => {
    const connection = { socket, at: performance.now() };
    connections.push(connection);
    socket.once('message', (raw) => {
      connection.auth = JSON.parse(raw);
      server.emit('auth', connection);
    });
  });
  await once(server, 'listening');
  url = `ws://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  client?.disconnectWss();
  for (const socket of server.clients) socket.terminate();
  await new Promise((resolve) => server.close(resolve));
  mock.restoreAll();
  mock.timers.reset();
});

const nextAuth = async () => (await once(server, 'auth'))[0];
const connect = (...credentials) => {
  const [apiKey, waxApi, accessToken] = credentials;
  client = new TradeWebsocket(apiKey, '76561199000000001', 'link', waxApi, accessToken, url);
};
const dropAndReconnect = async (connection) => {
  const at = performance.now();
  connection.socket.close();
  const next = await nextAuth();
  return { next, seconds: Math.round((next.at - at) / 1000) };
};
const quiet = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

for (const [name, credentials] of [
  ['a Waxpeer API key', [null, 'WAX', undefined]],
  ['an access token', [null, null, 'TOKEN']],
  ['a Steam API key', ['STEAM', null, undefined]],
]) {
  test(`reconnects with only ${name}`, async () => {
    connect(...credentials);
    const { next } = await dropAndReconnect(await nextAuth());
    assert.equal(next.auth.steamid, '76561199000000001');
    assert.equal(next.auth.waxApi, credentials[1] ?? undefined);
    assert.equal(next.auth.accessToken, credentials[2]);
  });
}

test('the wait grows while connections are short and starts over after a stable one', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  connect('STEAM');
  let step = await dropAndReconnect(await nextAuth());
  assert.equal(step.seconds, 1);
  step = await dropAndReconnect(step.next);
  assert.equal(step.seconds, 2);
  mock.timers.tick(60_000);
  step = await dropAndReconnect(step.next);
  assert.equal(step.seconds, 1);
});

test('the wait stops growing at 30 seconds', async () => {
  const delays = [];
  const real = setTimeout;
  mock.method(globalThis, 'setTimeout', (fn, ms, ...rest) => {
    if (fn.toString().includes('connectWss')) delays.push(ms);
    return real(fn, fn.toString().includes('connectWss') ? 0 : ms, ...rest);
  });
  connect('STEAM');
  let connection = await nextAuth();
  for (let i = 0; i < 33; i++) connection = (await dropAndReconnect(connection)).next;
  assert.deepEqual(delays.slice(0, 3), [1000, 2000, 3000]);
  assert.deepEqual(delays.slice(-4), [30000, 30000, 30000, 30000]);
});

test('asks for the access token before every connection', async () => {
  let n = 0;
  connect(null, null, async () => `TOKEN_${++n}`);
  const first = await nextAuth();
  assert.equal(first.auth.accessToken, 'TOKEN_1');
  const { next } = await dropAndReconnect(first);
  assert.equal(next.auth.accessToken, 'TOKEN_2');
});

test('tries again when the access token function fails', async () => {
  let n = 0;
  connect(null, null, async () => {
    if (++n === 1) throw new Error('Steam is down');
    return 'TOKEN';
  });
  assert.equal((await nextAuth()).auth.accessToken, 'TOKEN');
  assert.equal(n, 2);
});

test('disconnectWss stops a pending reconnect', async () => {
  connect('STEAM');
  const { socket } = await nextAuth();
  socket.close();
  await once(socket, 'close');
  client.disconnectWss();
  await quiet(1500);
  assert.equal(connections.length, 1);
});

test('disconnectWss stops a connection that waits for its access token', async () => {
  let release;
  connect(null, null, () => new Promise((resolve) => (release = resolve)));
  client.disconnectWss();
  release('TOKEN');
  await quiet(300);
  assert.equal(connections.length, 0);
});

test('connectWss replaces the open connection with exactly one', async () => {
  connect('STEAM');
  await nextAuth();
  client.connectWss();
  await nextAuth();
  await quiet(1500);
  assert.equal(connections.length, 2);
  assert.equal(server.clients.size, 1);
  assert.equal(client.socketOpen(), true);
});

const answer = async (listener) => {
  connect('STEAM');
  const { socket } = await nextAuth();
  client.on('send-trade', listener);
  socket.send(JSON.stringify({ messageId: 'job-1', name: 'send-trade', data: { waxid: 'sale-1' } }));
  return JSON.parse((await once(socket, 'message'))[0]);
};

test('answers a job with the offer id', async () => {
  const frame = await answer((job, reply) => assert.equal(reply.sent(`offer for ${job.waxid}`), true));
  assert.deepEqual(frame, { messageId: 'job-1', data: { status: 200, value: { tradeofferid: 'offer for sale-1' } } });
});

test('answers a job with the reason of a failure', async () => {
  const frame = await answer((job, reply) => assert.equal(reply.failed('Steam said no (26)'), true));
  assert.deepEqual(frame, { messageId: 'job-1', data: { status: 400, value: 'Steam said no (26)', error: true } });
});

test('an answer after the connection is gone returns false', async () => {
  connect('STEAM');
  const { socket } = await nextAuth();
  const job = once(client, 'send-trade');
  socket.send(JSON.stringify({ messageId: 'job-1', name: 'send-trade', data: {} }));
  const [, reply] = await job;
  const reconnected = nextAuth();
  socket.terminate();
  const next = await reconnected;
  let frames = 0;
  next.socket.on('message', () => frames++);
  assert.equal(reply.sent('1'), false);
  await quiet(200);
  assert.equal(frames, 0);
});

const shortSilence = () => {
  const real = setTimeout;
  mock.method(globalThis, 'setTimeout', (fn, ms, ...rest) => {
    const silence = fn.toString().includes('terminate');
    if (silence) assert.equal(ms, 60_000);
    return real(fn, silence ? 400 : ms, ...rest);
  });
};

test('reconnects when the server goes silent without a close', async () => {
  shortSilence();
  connect('STEAM');
  const { socket } = await nextAuth();
  socket._socket.pause();
  await nextAuth();
  assert.equal(connections.length, 2);
});

test('keeps a connection that receives pings', async () => {
  shortSilence();
  connect('STEAM');
  const { socket } = await nextAuth();
  const pings = setInterval(() => socket.send(JSON.stringify({ name: 'ping', data: { msg: '1' } })), 100);
  await quiet(1500);
  clearInterval(pings);
  assert.equal(connections.length, 1);
  assert.equal(client.socketOpen(), true);
});
