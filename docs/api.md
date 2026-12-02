# API and gateway behavior

## Client options

| Option | Default | Meaning |
| --- | --- | --- |
| `token` | required | Authentication token |
| `apiBaseUrl` | `https://rpc-api.hieuxyz.workers.dev` | Image upload, proxy and renewal service |
| `alwaysReconnect` | `false` | Also retry a normal close (1000) |
| `properties` | Windows / Discord Client / hieuxyz©rpc | Identify OS, browser and device |
| `connectionTimeout` | `30000` ms | Per-attempt deadline through READY/RESUMED |
| `gatewayUrl` | `wss://gateway.discord.gg/` | Gateway endpoint override |
| `reconnectDelay` | `5000` ms | Initial retry delay |
| `maxReconnectDelay` | `60000` ms | Retry-delay cap |

Failed connection attempts retry with exponential backoff. A ready session resets
the backoff. The latest presence is retained during outages and sent after READY
or RESUMED. Sequence zero is valid. Close codes 4007/4009 discard the old session;
INVALID_SESSION false also starts a new session, with the protocol's randomized
1–5 second wait. Authentication/configuration errors 4004, 4010–4014 are terminal,
even when `alwaysReconnect` is enabled. `run()` rejects on a terminal initial error.

`close(true)` cancels retries, heartbeat and connection timers. It is terminal for
the client and destroys its RPC builders; create a new client to start again.
`close(false)` follows `alwaysReconnect`. Node and Bun can both run emitted code.

## RPC builders

`client.rpc` is the default builder. `createRPC()` adds a builder;
`removeRPC(instance)` removes and destroys it. Building any instance aggregates
all current activities, with the last builder's status taking precedence.

The setter, clearer and image APIs listed in the main README are available on each
builder. Additional details:

- `setType` accepts a numeric value, `ActivityType`, or a case-insensitive type name:
  playing, streaming, listening, watching, custom or competing (0 through 5).
- `setSyncId`, `setFlags`, `setSecrets`, `setInstance` set their corresponding
  activity fields. `ActivityFlags` is exported at the package entry point.
- Timestamps are Unix **milliseconds**. App IDs contain 17–20 ASCII digits.
- Activity text is limited to 128 Unicode code points; button labels to 32.
  At most two buttons are sent; button URLs are kept in matching order.
- A completely empty builder emits no activity. Explicit zero/false values count.
- `clearDetails`, `clearState`, `clearTimestamps`, `clearParty`, `clearButtons`,
  `clearSecrets`, `clearInstance`, `clearLargeImage`, `clearSmallImage` remove fields.
- `clear()` resets activity, images, app ID and platform, then schedules an update.
  It retains the selected user status and image cache. `clearCache()` frees caches.
- `buildActivity()` resolves an activity without sending it. `build()` and
  `updateRPC()` aggregate and send; await them to wait for resolution and queuing.
  The gateway does not acknowledge presence delivery.
- `largeImageUrl` / `smallImageUrl` expose resolved image URLs, or `null` before
  resolution. `destroy()` clears state/cache and stops renewal.

## Images and HTTP

Use `DiscordImage`, `ExternalImage`, `LocalImage`, `RawImage`, or
`ApplicationImage`. Strings auto-detect Discord CDN URLs, attachment/external
paths, asset names and raw keys. Signed query parameters on CDN URLs are retained;
the hostname must match Discord exactly. Use `LocalImage(path, optionalName)` for
files; plain filesystem strings are not auto-uploaded. Upload names participate
in cache keys. Resetting an image without hover text removes the old caption.

Resolved assets and application-asset maps are bounded. Matching message IDs are
evicted with assets. Uploaded attachments with a message ID can renew their signed
URL within an hour of expiry; cache checks run every ten minutes and on reuse.
HTTP requests have 30-second deadlines. Failed application lookups retry on a
later build rather than caching the failure permanently.

`ImageService(apiBaseUrl?, discordApiBaseUrl?)` permits independent service and
Discord REST endpoint overrides; the latter defaults to `https://discord.com/api/v10`.
The image service uses `/image`, `/upload` and `/renew`; application asset lookup
uses the Discord REST endpoint.

## Package builds and types

The package includes TypeScript declarations and API comments for editor
completion. Builds use the TypeScript 7 native compiler with strict optional and
indexed-access checks, and emit no JavaScript on a type error. Packing runs type,
lint and formatting checks before building. Use Bun to install/build from source;
published JavaScript runs on Node.js 22+ or Bun.

Conditional package exports select `dist/index.cjs` for `require()` and
`dist/index.mjs` for `import`, with `.d.cts` and `.d.mts` declarations respectively.
Both entry points share the same implementation and class identities, including
when an application mixes CommonJS and ES modules. Existing `dist/` subpaths
remain available with or without `.js`; ESM default imports retain the CommonJS
namespace object. `bun run build` emits both formats; `bun run build:es` also
minifies the shared modules while preserving class identity through legacy subpaths.
