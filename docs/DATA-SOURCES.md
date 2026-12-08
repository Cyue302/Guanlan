# Third-party market data / 第三方行情接口

Configure providers in Settings → Data sources. This is a read-only HTTP GET/JSON interface; no user-supplied JavaScript, SQL or plugins execute.

## Bars

Each source defines `name`, `baseURL`, `path`, `auth`, `enabled`, `timeoutMs`, `maxBars`, `supportsRange`, `timeframes`, `timeframeMap`, `query`, and `mappings`. Supported formats are `standard-v1` and `binance-klines-v1`.

```json
{
  "name": "My feed",
  "baseURL": "https://feed.example.com",
  "path": "/v1/bars",
  "format": "standard-v1",
  "auth": {"type": "none"},
  "enabled": true,
  "timeoutMs": 12000,
  "maxBars": 1000,
  "supportsRange": true,
  "timeframes": ["1h", "1d"],
  "timeframeMap": {"1h": "60", "1d": "D"},
  "query": {"symbol":"symbol","timeframe":"interval","limit":"limit","from":"from","to":"to"},
  "mappings": [{"assetId":"btc","symbol":"BTC-USD"}]
}
```

Authentication is `none`, `bearer` or `header` with `headerName`. Secrets belong in headers and are never returned by configuration GET requests. A changed origin requires replacement/cleared credentials. Remote services require HTTPS; explicitly enabled local/private HTTP is for trusted local setups. Redirects are rejected. The default maximum JSON response is 4 MB. Save and validate before enabling a source.

Timeframe wire values: `1m/3m/5m/15m/30m/1h/4h/1d/3d/1w/1mo/3mo/6mo/1y`. Request bounds use Unix seconds, `from` inclusive and `to` exclusive. A provider must not return a different interval under a requested label.

Standard response:

```json
{
  "symbol":"BTC-USD",
  "timeframe":"1h",
  "bars":[{"time":1700000000,"open":100,"high":102,"low":99,"close":101,"volume":null}],
  "quote":{"price":101,"time":1700000100,"change":1,"changePercent":1},
  "delay":{"status":"delayed","seconds":60},
  "metadata":{"timezone":"Etc/UTC","session":"24x7","volumeKind":"real","volumeUnit":"BTC"}
}
```

This is a schema example, not shipped market data. OHLC must be finite and internally consistent. Time is seconds; milliseconds are rejected. Missing volume is `null`, not zero. Quotes need a verifiable timestamp. Without a quote the last actual bar may be used and is labeled with bar time; it is not described as a tick. Provider delay/volume declarations remain declarations, not independent guarantees.

The Binance preset uses `/api/v3/klines`, `interval` and native arrays, validates actual bar duration and converts milliseconds. Official Binance metadata is only applied to its recognized market-data hosts.

## Remote search

Optional `search` configuration:

```json
{
  "enabled":true,
  "path":"/v1/search",
  "mode":"query",
  "auth":"none",
  "queryParam":"q",
  "limitParam":"limit",
  "resultsPath":"results",
  "fields":{"symbol":"symbol","name":"name","exchange":"exchange","type":"type","currency":"currency"},
  "defaults":{"exchange":"","type":"stock","currency":"USD","decimals":2},
  "testQuery":"AAPL"
}
```

The settings UI emits the supported schema; use it as the configuration editor. `query` mode sends the search term, while `catalog` mode fetches a remote array and filters by symbol/name locally. Dot paths can refer to nested fields and array indices. Symbol is required. Optional fixed parameters and field filters do not execute code. A separate search host receives no inherited secret; inherited authentication is allowed only for the same origin.

Results carry a source-scoped identity and can load bars without adding a mapping for every result. Keep one explicit mapping for bar validation. Search results are limited to 50 displayed items; catalog loading is capped at 20,000 items. No POST/GraphQL or exhaustive paging is implemented. Other devices need the same source configuration; credentials are not copied by a symbol.

## Price basis

Requests include `adjustment=source|raw|split|back` and, when needed, `adjustmentBaseDate=YYYY-MM-DD`. `quote.price` always means the **actual** quote, including when chart bars are backward adjusted.

Declare `metadata.priceBasis`:

```json
{
  "mode":"split",
  "timezone":"America/New_York",
  "complete":true,
  "checkedDate":"2026-12-08",
  "events":[{"date":"2022-08-25","numerator":3,"denominator":1,"source":"Provider","url":"https://example.com/event"}]
}
```

The sample date must be replaced by the current exchange-local date. Events use the effective trading date and the ratio “denominator shares become numerator shares”. `complete` covers known instrument history, not only the current requested bar window. Future, conflicting or stale events are rejected. This validates the provider's contract, not independent truth of every event.

`mode=back` also requires `anchorDate` and positive `quoteScale` (actual price × scale = plotted price), consistent with the full event history and requested anchor. Non-share assets use `mode=not_applicable`, `events=[]` and the same validation fields. If no basis is declared, source-basis charting may remain available with an explicit unknown basis, but reliable adjustment, comparison and alerts require a verified declaration. Do not label equity data as not applicable to bypass checks.

Alerts use actual quotes from the provider's native bar interface. Providers that only offer forward/backward-adjusted bars do not need to implement an additional unadjusted-bar interface just for alerts.

## Guanlan configuration routes

These routes require the active Guanlan account session. Mutations require JSON and same-origin authorization; they are not anonymous public APIs.

| Route | Methods | Purpose |
| --- | --- | --- |
| `/api/data-sources` | GET, POST | List public configuration; create source |
| `/api/data-sources/:id` | GET, PUT, DELETE | Inspect/update/remove configuration |
| `/api/data-sources/:id/test` | POST | Request real bars and configured search results |
| `/api/market/catalog` | GET | Enabled and verified providers/assets |
| `/api/market/search` | GET | Search with `q`, `source`, category and limit |
| `/api/market/bars` | GET | Bars with asset, timeframe, source, bounds and adjustment |

A configuration change invalidates its cached validation/results. Cancelling a test aborts the request. Upstream responses and errors do not echo authentication secrets. Source files are encrypted inside the owning account's vault; they are not global plaintext credentials.
