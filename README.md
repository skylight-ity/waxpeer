[Waxpeer](https://waxpeer.com) API wrapper for Node.js

Full API documentation [here](https://api.waxpeer.com/docs)

Trade websocket documentation [here](https://docs.waxpeer.com/?method=websocket)

# Breaking changes due to Steam API update

Now in order to go online and sell items safely you need to implement the following logic:

1. Make sure that you have enabled the collection of user data on the website under the "Sell items" tab (by default it is enabled).
2. Going online now requires a valid Steam access token because the API key functionality has been limited. You need to send it once an hour or immediately after an refresh (the token is active only 24 hours after refreshing in Steam), otherwise it will expire and all your items will be disabled from sale, and active trades will be considered stalled and may be canceled. Take the token from the `steamLoginSecure` cookie on steamcommunity.com: its value is `{steamid64}%7C%7C{token}`, and the token is the part after `%7C%7C`. Its `aud` claim includes `web:community`. Do not send the token from `store.steampowered.com/pointssummary/ajaxgetasyncconfig` (`aud: web:store`): Steam does not accept it on steamcommunity.com, so we cannot use it to cancel your stale trade offers.
3. We categorically recommend not to make a mobile confirmation for a created trade until you send its trade id using the callback method.
4. Online may be delayed until the access token is verified or a valid token is received. Therefore, please note that in the trade socket there is a new `user_change` event, in which `can_p2p` indicates whether you are online or not when it is changed by p2p controller.
5. If you do not want to use this package, but will be implementing your own trade socket connection, make sure you specify the `source` parameter on the authentification event (`auth`) without which the account will not be able to get online (example: "source": "myAwesomeProject").

## Installation

```sh
$ npm install waxpeer
```

## Initialization with the new requirements

```typescript
import { Waxpeer, TradeWebsocket, WebsiteWebsocket } from 'waxpeer';
import type { TradeReply, TradeWebsocketCreateTradeData, UserOnlineChangePayload } from 'waxpeer'; //types of the socket events

//API wrapper
const WP = new Waxpeer(WAXPEER_API);

const tokenUpd = await WP.UserSteamToken(
  btoa(
    'eyAidHlwIjogIkpXVCIsICJhbGciOiAiRWREU0EiIH0.eyAiaXfsd23123123.2B9wKjf2323-S3i3ctdCg', //your Steam access token, which must be valid for more than an hour (the token is active only 24 hours after refreshing in Steam) and belong to the account from which you are trying to go online.
    ),
  );
if (!tokenUpd?.success) //most likely you need to refresh access token and try again with a new token
//Trade websocket
const TS = new TradeWebsocket(STEAM_API, STEAM_ID, TRADELINK, WAX_API, ACCESS_TOKEN); //auto connect after init. At least one of [STEAM_API, WAX_API, ACCESS_TOKEN] is required!
// const TS = new TradeWebsocket(null, STEAM_ID, TRADELINK, WAX_API); //example with waxApi to be able sell from limited account BUT not Rust game
// const TS = new TradeWebsocket(null, STEAM_ID, TRADELINK, null, ACCESS_TOKEN); //example with waxApi to be able sell from limited account BUT not Rust game
// const TS = new TradeWebsocket(null, STEAM_ID, TRADELINK, WAX_API, async () => getFreshAccessToken()); //the function is called before every connection. Use it for long-running bots: a Steam access token lives about 24 hours, and the server disconnects a bot whose token has expired

TS.disconnectWss(); //disconnect
TS.connectWss(); //connect
TS.on('user_change', ({can_p2p}: UserOnlineChangePayload) => { //new online change event
  console.log(can_p2p); //example: true
});
const offers = new Map<string, string | null>(); //waxid -> Steam offer id. Keep it in a file or a database, so that a restart does not lose it
TS.on('send-trade', async (message: TradeWebsocketCreateTradeData, reply: TradeReply) => {
  //the same job can come again: never create a second Steam offer for one waxid
  if (offers.has(message.waxid)) {
    const known = offers.get(message.waxid);
    if (known) reply.sent(known);
    return;
  }
  offers.set(message.waxid, null);
  let tradeid: string;
  try {
    tradeid = await createSteamOffer(message); //your code: create the offer in Steam and return its id
  } catch (e) {
    //Steam refused, so there is no offer: tell us why. After a timeout the offer may exist, so do not call it then
    if (isSteamRefusal(e)) {
      offers.delete(message.waxid);
      reply.failed(e.message);
    }
    return;
  }
  offers.set(message.waxid, tradeid);
  reply.sent(tradeid); //answer within a few seconds
  const callback = await WP.steamTrade(tradeid, message.waxid).catch(() => null);
  if (!callback?.success) return; //update your Steam access token and cancel the offer, without mobile confirmation
  //now you can do the mobile confirmation
});

//Website websocket
const WS = new WebsiteWebsocket(WAXPEER_API, ['csgo']); //auto connect after init
WS.disconnectWss(); //disconnect
WS.connectWss(); //connect
```

### Fetch your user data

```typescript
const user = await WP.getProfile();
console.log(user);
```

### Fetch your trades and transactions history

```typescript
const history = WP.myHistory(0, '2022-11-11', '2022-12-12', 'DESC');
console.log(history);
```

### Change your tradelink

```typescript
let data = await WP.changeTradeLink('https://steamcommunity.com/tradeoffer/new/?partner=900267897&token=P2YkRJOk');
console.log(data);
```

### Save new Steam API key

```typescript
let data = await WP.setMyKeys('11EDA9771EB4A200B579A530009CC000');
console.log(data);
```

### Buy items using item_id and send to specific tradelink

```typescript
const purchase = await WP.buyItemWithId(17441538677, 798500, 'oFvyi0Ma', '378049039');
console.log(purchase);
```

### Buy item by name and send to specific tradelink

```typescript
const purchase = await WP.buyItemWithName(
  'AK-47 | Redline (Field-Tested)',
  15000,
  'oFvyi0Ma',
  '378049039',
  null,
  'csgo',
);
console.log(purchase);
```

### Fetch all unique items and their min price and count

```typescript
const items = await WP.getPrices('csgo');
console.log(items);
```

### Fetch all dopplers phases by filters

```typescript
const items = await WP.getPricesDopplers('any');
console.log(items);
```

### Fetch all listings by names

```typescript
const items = await WP.massInfo(['AK-47 | Redline (Field-Tested)', 'csgo']);
console.log(items);
```

### Search available items by name(s)

```typescript
const items = await WP.searchItems(['AK-47 | Redline (Field-Tested)', 'csgo']);
console.log(items);
```

### Checking the status of many steam trades by project_id identifier

```typescript
const items = await WP.customTradeRequest(['my_id_1', 'my_id_2']);
console.log(items);
```

### Checking the status of many steam trades by Waxpeer ids

```typescript
const items = await WP.tradeRequestStatus(['12345', '23456']);
console.log(items);
```

### Fetches available item(s) based on the item_id(s) passed in query

```typescript
const items = await WP.checkItemAvailability(['17441538677', '17441538678']);
console.log(items);
```

### Check tradelink validity

```typescript
const data = await WP.validateTradeLink('https://steamcommunity.com/tradeoffer/new/?partner=900267897&token=P2YkRJOk');
console.log(data);
```

### Get recent purchases by filters

```typescript
const data = await WP.getHistory('153912146', 'ssR242yo');
console.log(data);
```

### Fetch trades that need to be sent

```typescript
const data = await WP.readyToTransferP2P('11EDA9771EB4A200B579A530009CC000');
console.log(data);
```

### Force p2p status check. Recommended for usage with poor network connections

```typescript
const data = await WP.checkWssUser('765611983383140000');
console.log(data);
```

### Edit price for listed items

```typescript
const data = await WP.editItems([{ item_id: 1, price: 1 }], 'csgo');
console.log(data);
```

### Fetch my inventory

```typescript
const data = await WP.fetchInventory('csgo');
console.log(data);
```

### Get items that you can list for sale

```typescript
const data = await WP.getMyInventory(0, 'csgo');
console.log(data);
```

### Get listed steam items

```typescript
const data = await WP.myListedItems('csgo');
console.log(data);
```

### List steam items from inventory

```typescript
const data = await WP.listItemsSteam([{ item_id: 1, price: 1 }], 'csgo');
console.log(data);
```

### Remove item(s) by item id(s)

```typescript
const data = await WP.removeItems([1, 2, 3, 4]);
console.log(data);
```

### Remove all listings

```typescript
const data = await WP.removeAll('csgo');
console.log(data);
```

### Buy order trigger history

```typescript
const data = await WP.buyOrderHistory(0, 'csgo');
console.log(data);
```

### Active buy orders. Sorted by price DESC, if a filter by name is specified

```typescript
const data = await WP.buyOrders(0, 'AK-47 | Redline (Field-Tested)', '1', 'csgo');
console.log(data);
```

### Create a buy order to auto purchase items. Currently independent of the p2p status of the user

```typescript
const data = await WP.createBuyOrder('AK-47 | Redline (Field-Tested)', 5, 15000, 'csgo');
console.log(data);
```

### Edit buy order

```typescript
const data = await WP.editBuyOrder(123, 5, 1000);
console.log(data);
```

### Remove buy order(s)

```typescript
const data = await WP.removeBuyOrder([1, 2, 3]);
console.log(data);
```

### Remove all buy orders by filters

```typescript
const data = await WP.removeAllOrders('csgo');
console.log(data);
```

### Fetches items based on the game you pass as a query

```typescript
const data = await WP.getItemsList(0, null, 'knife', 'DESC');
console.log(data);
```

### Fetches recommended item price and other info

```typescript
const data = await WP.getSteamItems(730);
const page = await WP.getSteamItems(570, '0', { limit: 1000, skip: 0 }); // paged, ordered by name
console.log(data);
```

### Merchant. Check if user is in system

```typescript
const data = await WP.getMerchantUser('76561198000000000', 'my_merchant');
console.log(data);
```

### Merchant. Insert a user into a system

```typescript
const data = await WP.postMerchantUser(
  'my_merchant',
  'https://steamcommunity.com/tradeoffer/new/?partner=900267897&token=P2YkRJOk',
  '76561198000000000',
);
console.log(data);
```

### Merchant. Fetch user inventory

```typescript
const data = await WP.MerchantInventoryUpdate('76561198000000000', 'my_merchant');
console.log(data);
```

### Merchant. Get items that you can list for the user

```typescript
const data = await WP.MerchantInventory('76561198000000000', 'my_merchant', 730);
console.log(data);
```

### Merchant. List steam items from inventory

```typescript
const data = await WP.MerchantListItemsSteam('my_merchant', '76561198000000000', [{ item_id: 1, price: 1 }]);
console.log(data);
```

### Merchant. Returns history of deposits

```typescript
const data = await WP.MerchantDepositsHistory(
  'my_merchant',
  '76561198000000000',
  'aaabe17b-dddd-4444-affd-dcad3fa6fbbe',
);
console.log(data);
```

### Buy orders (v2)

The v1 buy order methods above are deprecated. Use the v2 ones:

```typescript
await WP.createBuyOrderV2({ name: 'AK-47 | Redline (Field-Tested)', game: 'csgo', price: 13000, amount: 1 });
await WP.editBuyOrderV2(id, 13500, 2);
await WP.buyOrdersV2({ name: ['AK-47 | Redline (Field-Tested)'] }); // or { own: 1 }
await WP.removeBuyOrdersV2([id]);
await WP.removeAllOrdersV2('csgo');
await WP.buyOrderHistoryV2({ kind: 'filled', limit: 50 });
```

### Market (v2) and snapshots

```typescript
await WP.getItemsListV2({ game: 'csgo', limit: 100, order_by: 'price', order: 'desc' }); // pass next_cursor as cursor for the next page
await WP.searchItemsV2(['AK-47 | Redline (Field-Tested)', 'AWP | Asiimov (Field-Tested)'], { game: 'csgo' });
await WP.checkItemsAvailability(['27165625733', '27165625734']); // up to 1000 item_ids
await WP.getPricesSnapshot({ game: 'rust' }); // every listed item, large response
await WP.getBuyOrdersSnapshot('csgo');
```

### Buy several items to one tradelink

```typescript
await WP.buyItems({
  tradelink: 'https://steamcommunity.com/tradeoffer/new/?partner=XXXXXXXXX&token=XXXXXXXX',
  items: [{ item_id: '27165625733', price: 15000, project_id: 'order-1001' }], // a unique project_id makes a retry safe
});
```

### Account

```typescript
await WP.myHistoryV2({ skip: 0, sort: 'DESC' });
await WP.updateAccount({ tradelink: 'https://steamcommunity.com/tradeoffer/new/?partner=XXXXXXXXX&token=XXXXXXXX' });
await WP.forceCheckTrade(id);
await WP.transferMoney('7656119XXXXXXXXXX', 1000, 'transfer-1001'); // retry with the same key returns the first result
```

### Main account and bots

Link your bots to one main account and move their money to it. The main account is enabled on request, and its API key must work only from your trusted IP addresses. Until then these methods throw `Request failed with status code 403`.

```typescript
//with the API key of the main account
await WP.linkSubAccounts([{ steam_id: '7656119XXXXXXXXXX', api_key: BOT_WAXPEER_API }]); // up to 100 bots, check `success` of each one
await WP.getSubAccounts({ limit: 100 }); // send `next` as `after` to get the next page
await WP.updateSubAccounts({ all: true }, { auto_collect: true, keep_balance: 5000 }); // leave $5 on every bot
await WP.collectSubAccounts({ steam_ids: ['7656119XXXXXXXXXX'] }); // collect now
await WP.unlinkSubAccounts(['7656119XXXXXXXXXX']);
//with the API key of a bot
await WP.getMainAccount();
await WP.leaveMainAccount();
```

### Steam top-up and Tron payments

```typescript
await WP.validateSteamTopup('steam_login', 5000);
await WP.getSteamTopupFee();
await WP.steamTopup('steam_login', 5000, 'topup-1001'); // same custom_id returns the existing top-up
await WP.getSteamTopup({ custom_id: 'topup-1001' });
await WP.getTrxPrice();
await WP.getTronEnergyCost('TXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX');
await WP.rentTronEnergy('TXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX', 'rent-1001'); // optional idempotency key
```

### Merchant (v2)

```typescript
await WP.merchantCreateDeposit({ merchant: 'my_merchant', deposit_id: 'dep-1', steam_id: '7656119XXXXXXXXXX', game: 'csgo' });
await WP.merchantSteamInventory({ merchant: 'my_merchant', game: 'csgo', steam_id: '7656119XXXXXXXXXX', trade_url_token: 'XXXXXXXX' });
await WP.merchantCreateSteamOffer({ merchant: 'my_merchant', deposit_id: 'dep-1', steam_id: '7656119XXXXXXXXXX', trade_url_token: 'XXXXXXXX', game: 'csgo', items: ['27165625733'] });
await WP.merchantDeposit({ merchant: 'my_merchant', deposit_id: 'dep-1' });
await WP.merchantDeposits({ merchant: 'my_merchant', start: '2026-11-01', end: '2026-11-24' });
await WP.merchantWebhook({ merchant: 'my_merchant', deposit_id: 'dep-1' });
await WP.merchantResendWebhook({ merchant: 'my_merchant', deposit_id: 'dep-1' });
await WP.merchantWebhooks({ merchant: 'my_merchant', status: 'failed' });
```

Merchant v2 methods answer with `status` and `error_message` instead of `success` and `msg`.

### Trade websocket events that you need to implement

```typescript
TS.on('send-trade', (message: TradeWebsocketCreateTradeData, reply: TradeReply) => {
  console.log(message);
  //reply.sent(tradeid) when the Steam offer is created, reply.failed('text from Steam') when Steam refused it
});
TS.on('cancelTrade', (message: TradeWebsocketCancelTradeData) => {
  console.log(message);
});
TS.on('accept_withdraw', (message: TradeWebsocketAcceptWithdrawData) => {
  console.log(message);
});
TS.on('user_change', ({ can_p2p }: UserOnlineChangePayload) => {
  console.log(can_p2p); //example: true
});
```

### Website websocket events

```typescript
//manual sub events [csgo,rust,tf2,dota2]
WS.on('new', (message: IInventoryEmit) => {
  console.log(message); //waxpeer new item event
});
WS.on('update', (message: IInventoryEmit) => {
  console.log(message); //waxpeer item removed event
});
WS.on('removed', (message: IInventoryEmit) => {
  console.log(message); //waxpeer item removed event
});

//auto sub after auth
WS.on('change_user', (message: ChangeUserEvent) => {
  if (message.name === 'wallet') console.log(message); // user change event
});
WS.on('steamTrade', (message: SteamTrade) => {
  console.log(message); //waxpeer trade event
});
```

### API error handling

Most request errors come back as a normal response with `success: false` and `msg`. A rejected request (wrong API key, HTTP 4xx/5xx, timeout, network) throws the axios error message string.

```typescript
try {
  const res = await WP.changeTradeLink(tradelink);
  if (!res.success) console.log(res.msg);
} catch (e) {
  console.log(e); // e.g. 'Request failed with status code 403' for a wrong API key
}
```
