import { EventEmitter } from 'events';
import WebSocket from 'ws';
import { TradeReply } from '../types/sockets';

const { version } = require('../../package.json');

// The server keeps a dropped seller online for 45 seconds, so the wait must stay shorter.
const MAX_RECONNECT_DELAY = 30e3;
// A socket the server closes right after auth also counts as opened, so opening alone must not reset the wait.
const STABLE_CONNECTION = 60e3;
// The server pings every 10 seconds, so a minute without a frame means the connection is dead even if no close came.
const SILENCE_TIMEOUT = 60e3;

export type AccessToken = string | (() => string | Promise<string>);

export class TradeWebsocket extends EventEmitter {
  private apiKey?: string;
  private steamid: string;
  private tradelink: string;
  private waxApi?: string;
  private accessToken?: AccessToken;
  private url: string;
  private w = {
    ws: null,
    tries: 0,
    int: null,
    timer: null,
    attempt: 0,
  };
  private allowReconnect = true;
  private readonly readyStatesMap = {
    CONNECTING: 0,
    OPEN: 1,
    CLOSING: 2,
    CLOSED: 3,
  };

  /**
   * Represents a TradeSocket object.
   * @constructor
   * @param {string} [apiKey] - The Steam API key.
   * @param {string} steamid - The Steam ID.
   * @param {string} tradelink - The trade link.
   * @param {string} [waxApi] - The Waxpeer API.
   * @param {string | function} [accessToken] - The access token as string NOT encoded, or a function that returns it. The function is called before every connection, so it can return a refreshed token.
   * @param {string} [url] - The trade socket server.
   * @throws {Error} If Steam API or Waxpeer API or access token is not provided.
   */
  constructor(
    apiKey: string,
    steamid: string,
    tradelink: string,
    waxApi?: string,
    accessToken?: AccessToken,
    url = 'wss://wssex.waxpeer.com',
  ) {
    super();
    this.apiKey = apiKey;
    this.steamid = steamid;
    this.tradelink = tradelink;
    this.waxApi = waxApi;
    this.accessToken = accessToken;
    this.url = url;
    if (!this.apiKey && !this.waxApi && !this.accessToken)
      throw new Error('Steam API or Waxpeer API or access token is required');
    this.connectWss();
  }
  socketOpen() {
    return this.w.ws?.readyState === this.readyStatesMap.OPEN;
  }
  async connectWss() {
    this.allowReconnect = true;
    clearTimeout(this.w.timer);
    const attempt = ++this.w.attempt;
    if (this.w.ws && this.w.ws.readyState !== this.readyStatesMap.CLOSED) this.w.ws.terminate();
    let accessToken: string;
    try {
      accessToken = typeof this.accessToken === 'function' ? await this.accessToken() : this.accessToken;
    } catch (e) {
      console.log('TradeWebsocket access token error', e);
      if (attempt === this.w.attempt) this.scheduleReconnect();
      return;
    }
    if (attempt !== this.w.attempt) return;
    let openedAt = 0;
    const ws = new WebSocket(this.url);
    this.w.ws = ws;
    const silence = setTimeout(() => ws.terminate(), SILENCE_TIMEOUT);
    this.w.ws.on('error', (e) => {
      console.log('TradeWebsocket error', e);
    });
    this.w.ws.on('close', (e) => {
      clearTimeout(silence);
      console.log(`TradeWebsocket closed`, this.steamid);
      if (attempt !== this.w.attempt) return;
      if (openedAt && Date.now() - openedAt >= STABLE_CONNECTION) this.w.tries = 0;
      this.scheduleReconnect();
    });
    this.w.ws.on('open', (e) => {
      openedAt = Date.now();
      console.log(`TradeWebsocket opened`, this.steamid);
      if (this.steamid) {
        clearInterval(this.w.int);
        let authObject: {
          name: string;
          steamid: string;
          tradeurl: string;
          source: string;
          info: { version: string };
          apiKey?: string;
          waxApi?: string;
          accessToken?: string;
        } = {
          name: 'auth',
          steamid: this.steamid,
          tradeurl: this.tradelink,
          source: 'npm_waxpeer',
          info: { version },
        };
        if (this.apiKey) authObject.apiKey = this.apiKey;
        if (this.waxApi) authObject.waxApi = this.waxApi;
        if (accessToken) authObject.accessToken = accessToken;
        this.w.ws.send(JSON.stringify(authObject));
        this.w.int = setInterval(() => {
          if (this.w?.ws && this.w.ws.readyState === this.readyStatesMap.OPEN)
            this.w.ws.send(JSON.stringify({ name: 'ping' }));
        }, 25000);
      } else {
        this.w.ws.close();
      }
    });

    this.w.ws.on('message', (e) => {
      silence.refresh();
      try {
        let jMsg = JSON.parse(e);
        if (jMsg.name === 'pong') return;
        if (jMsg.name === 'send-trade') {
          this.emit('send-trade', jMsg.data, this.createReply(ws, jMsg.messageId));
        }
        if (jMsg.name === 'cancelTrade') {
          this.emit('cancelTrade', jMsg.data);
        }
        if (jMsg.name === 'accept_withdraw') {
          this.emit('accept_withdraw', jMsg.data);
        }
        if (jMsg.name === 'user_change') {
          this.emit('user_change', jMsg.data);
        }
      } catch (e) {
        console.log(e);
      }
    });
  }
  private createReply(ws: WebSocket, messageId?: string): TradeReply {
    const send = (data: object) => {
      if (!messageId || ws.readyState !== this.readyStatesMap.OPEN) return false;
      ws.send(JSON.stringify({ messageId, data }));
      return true;
    };
    return {
      sent: (tradeofferid) => send({ status: 200, value: { tradeofferid: String(tradeofferid) } }),
      failed: (reason) => send({ status: 400, value: String(reason), error: true }),
    };
  }
  private scheduleReconnect() {
    if (!this.steamid || !this.allowReconnect) return;
    this.w.tries += 1;
    clearTimeout(this.w.timer);
    this.w.timer = setTimeout(() => this.connectWss(), Math.min(this.w.tries * 1e3, MAX_RECONNECT_DELAY));
  }
  disconnectWss() {
    this.allowReconnect = false;
    this.w.attempt += 1;
    clearTimeout(this.w.timer);
    clearInterval(this.w.int);
    this.w.ws?.close();
  }
}
