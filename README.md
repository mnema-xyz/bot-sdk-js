# @mnema-xyz/bot-sdk

[![npm](https://img.shields.io/npm/v/@mnema-xyz/bot-sdk)](https://www.npmjs.com/package/@mnema-xyz/bot-sdk)
[![CI](https://github.com/mnema-xyz/bot-sdk-js/actions/workflows/ci.yml/badge.svg)](https://github.com/mnema-xyz/bot-sdk-js/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

The official TypeScript SDK for [Mnema Talk](https://mnema.xyz) bots: the REST
API with its rate limits, the gateway with heartbeats, resume and reconnects,
slash commands, interactions, message components, modals and the add link.

- Node 24 or newer, ES modules, **no runtime dependencies** (Node's `fetch`,
  `WebSocket`, `FormData` and `Blob`).
- Types for every wire object; builders return the plain JSON of the bot API,
  and plain objects work wherever builders do.
- Tested on every change against a real Mnema Talk server (contract tests).
- Tested with Mnema Talk 3.2.0 and newer (the changelog entries for 3.3.0 to 3.5.0).
- Published from CI with [npm provenance](https://docs.npmjs.com/generating-provenance-statements),
  so npm shows which commit and workflow built each version.

**Docs:** [developer guide](https://mnema.xyz/developers/) ·
[quick start](https://mnema.xyz/developers/quickstart/) ·
[SDK reference](https://mnema.xyz/developers/typescript-sdk/) ·
[bot platform reference](https://github.com/mnema-xyz/talk/blob/main/doc/bots.md) ·
[Mnemo, an AI helper bot built on it](https://github.com/mnema-xyz/talk-mnemo-bot)

## Install

```sh
npm install @mnema-xyz/bot-sdk
```

Moving from the `mnema-talk-sdk-X.Y.Z.tgz` tarball that Mnema Talk's releases
up to 3.2.1 carried: replace the dependency `"mnema-talk-sdk": "<tarball URL>"`
with `"@mnema-xyz/bot-sdk": "^3.1.1"` and the imports from `'mnema-talk-sdk'`
with `'@mnema-xyz/bot-sdk'`. The API is the same.

## Quick start

Create the bot and its token first ([Getting started](https://github.com/mnema-xyz/talk/blob/main/doc/bots.md#getting-started)).

```ts
import { Client, Intents, actionRow, button, ButtonStyle } from '@mnema-xyz/bot-sdk'

const bot = new Client({
  baseUrl: 'https://talk.example.org',
  token: process.env.MNEMA_TOKEN!,
  intents: Intents.GuildMessages,
})

bot.on('messageCreate', async (m) => {
  if (m.content === '!ping') {
    await bot.rest.createMessage(m.channel_id, {
      content: 'pong',
      components: [actionRow(button({ customId: 'again', label: 'Again', style: ButtonStyle.Primary }))],
    })
  }
})
bot.on('interactionCreate', async (i) => {
  if (i.isButton() && i.customId === 'again') await i.update({ content: 'pong again' })
})
bot.on('error', (err) => console.error(err))

await bot.connect()
```

`connect()` checks the token (`GET /users/@me`), asks `GET /gateway` for the
gateway address (or derives `wss://…/api/bot/v1/gateway` from `baseUrl`),
identifies and resolves with `READY`; `client.user` is the bot from it.
`client.close()` closes the gateway for good and leaves no timers behind; a
`connect()` still under way is cancelled and rejects with "the gateway was
closed". A later `connect()` starts a new session: events sent in between are
not replayed.

### Examples

[`examples/`](examples) has three bots; each reads `MNEMA_URL` and
`MNEMA_TOKEN`:

```sh
npm install && npm run build
MNEMA_URL=https://talk.example.org MNEMA_TOKEN=mnb_... node examples/echo.ts
```

| File | Shows |
|---|---|
| [`echo.ts`](examples/echo.ts) | `MESSAGE_CREATE`, replying to `!echo <text>` |
| [`slash.ts`](examples/slash.ts) | registering `/ping` and `/roll` with options and choices, `reply`, `deferReply` + `editReply`, ephemeral answers |
| [`buttons.ts`](examples/buttons.ts) | buttons, a link button, a select, `update()`, a modal with `showModal()` and its submit |
| [`manifest.json`](examples/manifest.json) | the manifest of the slash command bot |

## Configuration

```ts
new Client({ baseUrl, token, intents, presence?, logger?, rest?, gateway? })
```

- `intents`: the sum of `Intents.Guilds` (1), `Intents.GuildMembers` (2),
  `Intents.GuildMessages` (512), `Intents.GuildMessageReactions` (1024), or a
  list of them. A bot that only answers interactions passes 0. Asking for
  more than the admin allowed closes with `4014`.
- `token`: white space around it (the line break at the end of a token file) is
  dropped.
- `presence`: `{ status: 'online' | 'idle' | 'dnd' | 'invisible', activity?: { name, type } }`,
  sent in IDENTIFY. `client.setPresence(...)` changes it later (op 3, at most
  5 a minute, extra ones dropped by the server). Activity types are
  `ActivityType.Playing` (0), `Listening` (2), `Watching` (3), `Custom` (4),
  `Competing` (5). The status `'offline'` means the same as `'invisible'`. The
  server shows the first 64 characters of the activity.
- `logger`: anything with `debug`, `info`, `warn`, `error` (for example `console`).
- `rest`: `timeoutMs`, `maxRetries`, `localRateLimits`, `onRateLimit`, `fetch`, `userAgent`.
- `allowInsecure`: allows an `http://` server that is not on this machine (a
  home server in the LAN, for example); the token then travels in clear text.
- `allowForeignGateway`: dials the address `GET /gateway` names even when its
  host is not the one of `baseUrl`; by default the address is then derived
  from `baseUrl`.
- `gateway`: `url` (a fixed address), `reconnect`, `resumeWindowMs`, `helloTimeoutMs` (30 s), `webSocketFactory`, `properties` (IDENTIFY's).

Options that no connection could be made with (intents that are missing or no
whole number, an unknown status or activity type, a token with a line break
inside) make `connect()` reject. A client that only uses `client.rest` or
`client.commands` needs the token, but no intents and no presence.

Times are in milliseconds. A time that no timer can use (0, a negative number,
NaN, more than 2147483647) means the default, for example
`Number(process.env.DELAY)` when `DELAY` is not set. `resumeWindowMs` is the
exception: 0 turns resuming off, and only NaN means the default.

### Events

`client.on(event, listener)`, `client.once(...)`, `client.off(...)`; the
listener types follow the event. A listener that throws or rejects is reported
on `error`.

| Event | Arguments | Dispatch | Intent |
|---|---|---|---|
| `ready` | `Ready` (`user`, `session_id`, `intents`, ...) | `READY` | |
| `resumed` | | `RESUMED` | |
| `messageCreate` | `Message` | `MESSAGE_CREATE` (also the bot's own messages) | `GuildMessages` |
| `messageUpdate` | `Message` | `MESSAGE_UPDATE` | `GuildMessages` |
| `messageDelete` | `{ id, channel_id, parent_id }` | `MESSAGE_DELETE` | `GuildMessages` |
| `reactionsUpdate` | `{ message_id, channel_id, reactions }` | `MESSAGE_REACTIONS_UPDATE` | `GuildMessageReactions` |
| `channelsUpdate` | | `CHANNELS_UPDATE`: fetch `rest.listChannels()` again | `Guilds` |
| `memberAdd` | `{ id, username, display_name, avatar_url }` | `GUILD_MEMBER_ADD` | `GuildMembers` |
| `interactionCreate` | `Interaction` | `INTERACTION_CREATE` | none |
| `raw` | `name, data, seq` | every dispatch | |
| `close` | `{ code, reason, reconnect }` | the gateway connection closed | |
| `error` | `Error` | fatal close codes (`GatewayError`), failing listeners, protocol errors | |
| `debug` | `string` | connection steps | |

### REST

`client.rest` (or `new RestClient({ baseUrl, token })` on its own):

| Method | Route |
|---|---|
| `getMe()` | `GET /users/@me` |
| `getGateway()` | `GET /gateway` |
| `listChannels()` | `GET /channels` |
| `listMessages(channelId, { limit, before, after, around })` | `GET /channels/{id}/messages` |
| `getMessage(channelId, messageId)` | `GET /channels/{id}/messages/{id}` |
| `createMessage(channelId, { content, embeds, components, allowed_mentions, message_reference, parent_id, lifetime_seconds })` | `POST /channels/{id}/messages` |
| `editMessage(channelId, messageId, { content?, components?, allowed_mentions? })` | `PATCH /channels/{id}/messages/{id}` |
| `deleteMessage(channelId, messageId)` | `DELETE /channels/{id}/messages/{id}` |
| `addReaction(channelId, messageId, emoji)`, `removeReaction(...)` | `PUT`, `DELETE .../reactions/{emoji}/@me` |
| `uploadFile(channelId, { file: Blob \| Buffer, name, content?, contentType?, allowed_mentions?, parent_id?, reply_to_id?, lifetime_seconds? }, { signal?, timeoutMs? })` | `POST /channels/{id}/upload` |
| `downloadAttachment(id, { maxBytes?, signal?, timeoutMs? })` | `GET /media/{id}` |
| `listMembers()`, `getMember(userId)` | `GET /members`, `GET /members/{id}` |
| `listCommands()`, `setCommands(list)`, `createCommand(cmd)`, `deleteCommand(id)` | `/commands` |
| `request(method, path, { query, body, form, signal, timeoutMs })` | any route under `/api/bot/v1` |

`lifetime_seconds` (60 to 2,592,000, at most the community's ceiling) makes the
server delete the message that long after it is stored; such a message carries
`expires_at` (RFC 3339) in the answer, in `messageCreate` and on reads, which
leave it out once that has passed. The server answers `400` when lifetimes are
off or the value is out of bounds
([timed messages](https://github.com/mnema-xyz/talk/blob/main/doc/timed-messages.md)).

`createMessage` and `editMessage` also take a string (the content). An error
answer throws a `RestError` with `status`, `code` (the bot API's JSON error code, for
example `10003` unknown channel, `50013` missing permissions), `message` (the
server's), `body`, `method` and `path`. In `path`, in `onRateLimit`'s info
and in the client's logs an interaction or webhook token is replaced by
`:token` (for example `/interactions/<id>/:token/callback`). Redirects are
not followed: a `3xx` answer throws a `RestError` with its status, so the
bot token goes to `baseUrl` only. A request that gets no answer, or only a
part of it, throws a `RequestFailedError` with `method`, `path` and the
underlying message, the token replaced there too (`cause` is kept only on
routes without a token); aborts (with the reason you gave) and timeouts are
thrown as they are. The client reads at most 16 MiB
of a JSON or error answer (the same bound as the Go SDK); a larger one is
cancelled and throws `ResponseTooLargeError` with `status` and `maxBytes`.

### Uploading files

```ts
await client.rest.uploadFile(channelId, { file, name: 'video.mp4' }, { timeoutMs: 10 * 60_000 })
```

The third argument of `uploadFile` is optional:
- `timeoutMs`: the longest one attempt may take, the answer included, in milliseconds. The default grows with the file: `rest.timeoutMs` (15 s) plus 1 s per 128 KB, which is enough for an uplink of a little more than 1 Mbit/s (a file of 50 MB gets about 7 minutes). An upload that takes longer ends with a `TimeoutError`.
- `signal`: optional `AbortSignal` to cancel the upload.

A `form` sent through `request()` gets the same time for its files and takes the same two options.

### Downloading attachments

```ts
const { contentType, size, filename, stream } = await client.rest.downloadAttachment(attachment.id, {
  maxBytes: 10 * 1024 * 1024,
})
```

`downloadAttachment` streams a message attachment by its id without following redirects:
- Needs Mnema Talk 3.3.0 or newer (bots can download attachments from that release on).
- Returns `{ contentType, size, filename, stream }`, where `stream` is a `ReadableStream<Uint8Array>`.
- `maxBytes`: aborts and throws `MaxBytesExceededError` if the server's `Content-Length` header or the bytes read while streaming exceed the limit. Left out or `Infinity` means no limit, 0 takes only an empty file. A number as text (of an environment variable) or a bigint is taken as that number; anything else that is not a number of at least 0 (`NaN`, a negative number, an empty text) throws a `TypeError` before any request.
- `timeoutMs`: how long to wait for the response headers, and then the longest the body may stay silent, in milliseconds (defaults to `rest.timeoutMs`, 15 s). A body that keeps arriving can take as long as it needs; one that stalls ends with a `TimeoutError`. Pass `signal` or `maxBytes` to bound the whole download. The Go SDK differs: its `DownloadOptions.Timeout` ends the whole request, body included, and is off by default.
- `signal`: optional `AbortSignal` to cancel the download.
- Throws `NotFoundError` (status 404) when the attachment does not exist, the message was deleted/expired, or the bot lacks permission to view the channel/DM.

### Slash commands

```ts
import { OptionType } from '@mnema-xyz/bot-sdk'

await client.commands.set([            // PUT /commands: replaces them all
  { name: 'roll', description: 'Rolls a die',
    options: [{ name: 'sides', description: 'How many sides', type: OptionType.Integer, required: true }] },
  { name: 'ban', description: 'Bans a member',
    default_member_permissions: ['ban_members'] }, // or Permissions.BanMembers / "524288"
])
await client.commands.create(cmd)      // POST: adds or updates by name
await client.commands.list()
await client.commands.delete(id)
```

Names are 1 to 32 lowercase letters, digits, `-` or `_`; at most 50 commands,
10 options each, required options first, string options may list up to 25
`choices`. The SDK checks this before sending.

#### Command permissions (`default_member_permissions`)

A command can restrict who can see and run it in a channel with `default_member_permissions`:
- `null` or omitted: available to everyone who can use commands in the channel.
- `"0"` or `[]`: available to nobody except the Owner and members with Administrator.
- An array of permission keys (e.g. `['ban_members']`), a decimal bitfield string (e.g. `"524288"`), or `Permissions` bitwise flags (e.g. `Permissions.BanMembers`).

> [!WARNING]
> Mnema's permission bits have their own values: bit constants from other chat libraries do not match them. Use `Permissions` from this SDK, pass permission keys (e.g. `['administrator']`), or compute the bits from Mnema's catalogue (`GET /api/permissions`).

## Interactions

`interactionCreate` gives an `Interaction`:

| Field | |
|---|---|
| `id`, `token`, `type` (2 command, 3 component, 5 modal submit), `channelId`, `user`, `member` | always |
| `commandName`, `commandId`, `options` (`Map<string, string \| number \| boolean>`) | commands |
| `customId`, `componentType`, `values` (`string[]`), `resolved`, `message` | components |
| `customId`, `fields` (`Map<string, string>`), `message` (when opened from a component) | modal submits |
| `raw` | the payload as it arrived |

`isCommand()`, `isComponent()`, `isButton()`, `isSelect()`, `isModalSubmit()`
tell them apart. `i.member.permissions` holds the member's channel permissions
as a decimal bitfield string (e.g. `"6"`). `i.hasPermission(Permissions.ManageMessages)`
checks whether the member has that permission (or Administrator). Answer within 15 minutes:

| Method | Callback | For |
|---|---|---|
| `reply({ content, embeds, components, allowed_mentions?, ephemeral? })` | 4 | all |
| `deferReply({ ephemeral? })` | 5, then `editReply` | all |
| `update({ content?, embeds?, components?, allowed_mentions? })` | 7 | components (and modal submits from one) |
| `deferUpdate()` | 6 | components (and modal submits from one) |
| `showModal(modal(...))` | 9 | commands and components |
| `editReply({ content?, embeds?, components?, allowed_mentions? })`, `deleteReply()` | `PATCH`, `DELETE .../messages/@original` | after the first answer |
| `followUp({ content, embeds, components, allowed_mentions?, ephemeral? })` | `POST .../followups` (up to 5 responses in total) | after the first answer |

`ephemeral: true` sets flags `64`: only the member who caused the
interaction sees it, and it is never stored. It belongs to `reply`,
`deferReply` and `followUp`; `editReply` and `update` take no `ephemeral`
(the first response decides, and the server refuses flags on an edit).
`allowed_mentions` works as on `createMessage`: without it an answer notifies
the members it names, never `@all`, `@here` or a role. `i.user` is always
set: the server sends the member with every interaction. `client.user.handle`
(from READY) is the name members mention the bot by (taken from its name,
for example `@dice`, or `@bot-...` when nothing usable is left);
`client.user.username` is its display name.

## Components and modals

```ts
import { actionRow, button, linkButton, stringSelect, userSelect, roleSelect, channelSelect,
  modal, textInput, ButtonStyle, TextInputStyle } from '@mnema-xyz/bot-sdk'

const rows = [
  actionRow(
    button({ customId: 'deploy:v2.4', label: 'Deploy', style: ButtonStyle.Success }),
    button({ customId: 'cancel', label: 'Cancel', style: ButtonStyle.Secondary }),
    linkButton({ url: 'https://talk.example.org/changes', label: 'Changelog' }),
  ),
  actionRow(stringSelect({ customId: 'env', placeholder: 'Environment',
    options: [{ label: 'Staging', value: 'staging' }, { label: 'Production', value: 'prod' }] })),
]

const form = modal({ customId: 'feedback', title: 'Feedback', components: [
  textInput({ customId: 'subject', label: 'Subject', maxLength: 80 }),
  textInput({ customId: 'body', label: 'What happened?', style: TextInputStyle.Paragraph, required: false }),
] })
```

The builders check the documented limits and throw a `ValidationError` at
once: `custom_id` 1 to 100 characters and unique in a message, 5 buttons or
one select per row, 5 rows, 25 components, button labels up to 80, select
options 1 to 25 (labels and values up to 100, values unique), placeholders
up to 150, `min_values` 0 to 25 and `max_values` 1 to 25, for a string select
at most the number of its options; a modal has a title
up to 45 and 1 to 5 text inputs (labels up to 45, lengths 0 to 4000). The
same checks run on plain objects passed to `createMessage`, `editMessage`
and the interaction answers. The full rules are in
[Message components](https://github.com/mnema-xyz/talk/blob/main/doc/bots.md#message-components) and
[Modals](https://github.com/mnema-xyz/talk/blob/main/doc/bots.md#modals).

## Rate limits

- **REST.** The server allows 50 requests per second per bot and 5 messages
  per 5 seconds per channel (posts and uploads). The client holds requests
  back before they would be refused (`localRateLimits: false` turns that
  off) and keeps a bucket per route, with the channel id as its major part.
  A `429` pauses its bucket (or, with `global: true`, every request) for
  `retry_after` seconds (the `Retry-After` header, seconds or a date, when the
  body has none) and sends the request again, up to `maxRetries` (3) times; then it throws a
  `RestError` with `retryAfter` and `global`. A 429 that asks for more than
  60 seconds is not waited for: it throws at once. `onRateLimit` is told about
  every 429. A `GET` (`downloadAttachment` too) that answers `502`, `503` or `504` is also sent again
  (up to `maxRetries` times, after 0.5 s, 1 s, 2 s, ...). Slow mode answers 429 the same way. Each attempt times out after
  `timeoutMs` (15 s, [more when it sends a file](#uploading-files)); pass
  `signal` to `request` or `uploadFile` to cancel.
- **Gateway.** Frames from the bot are at most 4096 bytes (a bigger one throws
  `FrameTooLargeError`) and 120 a minute per connection: ordinary frames wait
  in a queue past 115, keeping room for heartbeats.

## Reconnects

- Heartbeats at the interval from HELLO, the first after a random part of it.
  A heartbeat without an ACK by the next one drops the connection (close code
  `4900`, the SDK's own) and reconnects.
- After a drop the SDK opens a new connection and sends RESUME with the
  `session_id` and the last `seq` while it is within the server's 2-minute
  window (`resumeWindowMs`, 110 s by default); the server replays what was
  missed and sends `RESUMED`. An address from READY that gives no HELLO is
  tried once, then the normal one. On INVALID_SESSION it identifies again on the
  same connection.
- Reconnects back off exponentially with jitter, from 1 s up to 60 s
  (`gateway: { reconnect: { minDelayMs, maxDelayMs } }`); after `4008`
  (rate limited) it waits at least `rateLimitedDelayMs` (30 s). `4000`,
  `4003`, `4005` and `4007` start a new session.
- `4004` (bad, revoked or expired token, disabled or banned bot), `4013` and
  `4014` (intents) are fatal: the SDK stops, `connect()` rejects with a
  `GatewayError` and `error` is emitted.

## Add link

```ts
import { addBotLink, encodeManifest } from '@mnema-xyz/bot-sdk'

const link = addBotLink('https://talk.example.org', {
  manifest_version: 1,
  name: 'Dice',
  intents: [],
  permissions: ['view_channel', 'send_messages'],
  commands: [{ name: 'roll', description: 'Rolls a die' }],
})
// https://talk.example.org/admin/bots/add#manifest=<base64url JSON>
```

`encodeManifest(manifest)` gives the base64url part alone. Both check the
manifest (version 1, name 1 to 24 characters, an `https` homepage, a `data:`
avatar, valid commands). See
[Adding a bot from a manifest](https://github.com/mnema-xyz/talk/blob/main/doc/bots.md#adding-a-bot-from-a-manifest).

## Versioning and support

- [Semantic versioning](https://semver.org): a minor version adds, a major
  version may break, and every change is in the [changelog](CHANGELOG.md).
- Each version names the oldest Mnema Talk server it is tested with in its
  changelog entry; CI runs the contract tests against Mnema Talk's `main` and
  its latest release, so new server releases are covered before they ship and
  the SDK keeps working with the released server.
- Fixes, security fixes included, go into the latest version only. Report a
  vulnerability privately as [SECURITY.md](SECURITY.md) says.
- Questions and bugs: [issues](https://github.com/mnema-xyz/bot-sdk-js/issues).
  Contributions: [CONTRIBUTING.md](CONTRIBUTING.md).

## Development

```sh
npm install
npm --prefix tools/lint ci   # the linter has its own dependencies
npm run lint         # ESLint with the size limits: files 400 lines, tests 800, functions 80 (tests too), cyclomatic and cognitive complexity 15
npm run typecheck    # tsc --noEmit, strict, sources, tests and examples
npm run build        # dist/ with types
npm test             # offline: builders, REST against node:http, the gateway against a local WebSocket server
npm pack --dry-run   # dist/, README.md, LICENSE, package.json
```

Tests run the TypeScript sources directly (Node 24 strips the types).

### Contract tests

[`test/contract/`](test/contract) runs the SDK against a real server. It is
skipped (with the reason shown) unless `MNEMA_CONTRACT_URL` is set:

| Variable | |
|---|---|
| `MNEMA_CONTRACT_URL` | the server, `http://127.0.0.1:<port>` |
| `MNEMA_CONTRACT_TOKEN` | a bot token; the bot can view and send in the channel and may use `GUILDS`, `GUILD_MESSAGES` and `GUILD_MESSAGE_REACTIONS` |
| `MNEMA_CONTRACT_CHANNEL` | the channel id |
| `MNEMA_CONTRACT_MEMBER_COOKIE` | the `Cookie` header of a signed-in member who can view and send in the channel |

```sh
MNEMA_CONTRACT_URL=http://127.0.0.1:8080 MNEMA_CONTRACT_TOKEN=mnb_... \
MNEMA_CONTRACT_CHANNEL=... MNEMA_CONTRACT_MEMBER_COOKIE='...' npm run test:contract
```

CI runs them on every change twice, against Mnema Talk's `main` and its latest
release: each `contract` job checks out the server, puts this SDK where the server's
`TestSDKContract` expects it, and runs that test (it starts a real server on a
database, a bot, a channel and a signed-in member). Mnema Talk's own CI runs
the same test against a pinned commit of this repository.

They cover `getMe`, READY, a message and its `MESSAGE_CREATE`, a command the
member runs and the SDK answers, a button click the SDK `update()`s (checked
from the member's side), a modal opened on a click and submitted through the
member WebSocket's `interaction_modal`, a burst of messages that meets `429`
and is retried, and `close()`.

## License

[MIT](LICENSE). Versions up to and including 3.1.2 were published under
AGPL-3.0-only and stay under it; 3.1.3 and later are MIT. Mnema Talk itself
stays AGPL-3.0. Security reports go to [SECURITY.md](SECURITY.md).
