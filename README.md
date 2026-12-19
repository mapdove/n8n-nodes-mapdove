# n8n-nodes-mapdove

n8n community nodes for [MapDove](https://mapdove.com), location intelligence for site selection: run site checks,
look up places and markets, start exports, and start workflows on MapDove events.

Visit figures in MapDove are **modeled estimates**, not measurements. MapDove's data is open data (© OpenStreetMap
contributors, © Overture Maps Foundation) and census sources; see [methodology](https://mapdove.com/docs/methodology).

- [Installation](#installation)
- [Credentials](#credentials)
- [Nodes](#nodes)
- [Development](#development)
- [Publishing](#publishing)

## Installation

In n8n, open **Settings → Community nodes → Install** and enter `n8n-nodes-mapdove`. See n8n's
[community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/).

## Credentials

**MapDove API**: an API key (`ms_live_…`) from MapDove's **Settings → API keys** (paid plans). The credential test
calls `GET /api/v1/me`, which uses no API call. Leave **API URL** as `https://api.mapdove.com` unless your
organization runs its own MapDove installation (an `https://` origin; plain `http` or a path is refused).

Each action counts one API call of your plan (a site check also counts one analysis). Loading the dropdown lists
(markets, categories, scheduled exports) counts one API call per list.

## Nodes

### MapDove

| Resource | Operation | API |
|---|---|---|
| Site | Check: one site (an existing place, or coordinates in a market) for one concept, benchmarked against the market, with a deterministic verdict (proceed, caution or pass) and confidence | `POST /sdss/site-check` |
| Place | Find (by name, busiest first) | `GET /places?q=` |
| Place | Get Insights: modeled visits, visitors, dwell, trend, busiest day and hour | `GET /places/:id` |
| Place | Search (category, brand, name, sorting) | `GET /places` |
| Market | Get Overview: modeled visits by category and neighborhood, top movers | `GET /market/:city/overview` |
| Market | Get Rankings: a category's places ranked by modeled visits | `GET /rankings` |
| Export | Start: sends a scheduled export now (set it up in MapDove first); a fresh signed download link goes to your notification channels and MapDove Trigger nodes | `POST /exports/schedules/:id/send` |

A site check's output adds `checks_by_key` (each check by its key) and a plain-language `summary`. Its
`nearby_visits` check is **modeled visits to nearby places**: the sum of each nearby place's modeled daily visits,
so one person visiting several places counts more than once. It is not a count of people. Zoning, ownership
history, parcel price and lease comps are always "not covered": MapDove has no such data. MapDove has no geocoder,
so a point is given as coordinates.

A market is the city and its nearby suburbs (a market area, not the municipality); its ID is the slug, such as
`austin` or `toronto-on`.

### MapDove Trigger

Starts the workflow on the MapDove events you pick:

| Event | When |
|---|---|
| `alert.triggered` | One of your visit alerts crosses its threshold |
| `dataset.updated` | MapDove loads a new version of its data |
| `report.scheduled` | A scheduled report (weekly or monthly market or watchlist summary) is due |
| `export.ready` | A scheduled export is ready: `data.url` is a signed download link, valid 7 days (add `&download=1` to fetch the file; each download counts one export) |
| `briefing.scheduled` | The AI assistant answered a scheduled briefing (where the assistant is on) |

Activating the workflow subscribes the node's webhook URL with `POST /api/v1/hooks`, and deactivating it removes the
subscription. On activation, a stored subscription that MapDove no longer has, that is switched off, or whose events
differ from the node's is replaced by a new one. Every delivery is signed (`X-MapDove-Signature`, HMAC-SHA256 with the subscription's secret, which
the node keeps); the node refuses requests whose signature doesn't verify or is more than 5 minutes old.

- MapDove only sends to **public `https://` URLs**, so n8n must be reachable from the internet (set `WEBHOOK_URL`
  on a self-hosted n8n). A localhost or private address is refused.
- The API key's member must be a workspace owner or admin.
- Each subscription is a notification channel of your workspace and counts towards the plan's channel limit (Pro 3,
  Business 20). It shows in MapDove under **Settings → Notifications**.
- A subscription only receives events while its API key works: revoking the key silences it.

The event body is `{ id, type, created_at, workspace_id, data }`; `id` stays the same when a delivery is retried,
so use it to deduplicate. The `data` shapes are in MapDove's API reference ("Notifications").

## Development

Node 22 or later and pnpm 10:

```sh
pnpm install
pnpm lint      # n8n-node lint: the n8n ESLint rules for community nodes (strict mode)
pnpm test      # unit tests (node:test, mocked n8n context; test/*.mts, which the node lint leaves alone)
pnpm build     # n8n-node build → dist/
pnpm dev       # n8n-node dev: runs a local n8n with these nodes linked in
```

## Publishing

For maintainers. The source of truth is MapDove's main repository; this one is its public copy. A version tag
(for example `0.1.0`) starts `.github/workflows/publish.yml`, which tests, builds and publishes to npm with a
provenance statement, as n8n requires for verified community nodes.
