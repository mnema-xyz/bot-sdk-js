# Changelog

All notable changes to `@mnema-xyz/bot-sdk`. Versions follow
[semver](https://semver.org).

## 3.8.0 (2026-12-25)

Tested with Mnema Talk 3.3.39 and newer.

Bots that could not come online:

- `connect()` no longer waits forever when the options can never lead to a connection. Intents that are missing or no whole number, a presence the server would refuse, `properties` or an IDENTIFY that cannot be sent now make `connect()` reject; a client that is only used for REST calls does not need them. A gateway address the SDK refuses (plain text to another host, no `ws://` or `wss://` URL) rejects `connect()` and stops the bot; one that was online before keeps trying.
- A heartbeat the server asks for (op 1) no longer ends a healthy connection with `4900` when a regular heartbeat is due at the same moment.
- A `resume_gateway_url` that gives no HELLO is tried once. Before, the bot dialled it again for up to 110 seconds.
- After `close()`, and after a fatal close code, the next `connect()` starts with the shortest wait again. Before, it went on with the wait the last outage had reached (up to a minute). `setPresence()` and `send()` on a closed bot no longer collect frames in memory.
- A token with white space around it (the line break of a token file) works for the gateway too. The error for a token no header can carry (a line break inside) no longer quotes the token, nor does one from a `fetch` or `webSocketFactory` of your own that quotes the header.
- An activity text of several thousand characters could be set, but kept the bot offline after its next new session. It is now cut to 256 characters (the server shows 64). A number as the text is sent as text; before, the server closed the connection each time.
- The presence status `offline` is accepted and means `invisible`, as in Mnema Talk and the Go SDK.

Add link and components:

- `encodeManifest` and `addBotLink` accept `default_member_permissions` as a `Permissions` constant or a number. Before, the first threw a `TypeError` and the second made a manifest the server refuses.
- Behaviour change: the builders and the checks before sending refuse four more components the server answers with `400`: a button with an empty label and no emoji, a string select with `max_values` above the number of its options or more default options than `max_values`, a text input without a `style`, and one whose `value` is longer than its `max_length`.

REST:

- Added `lifetime_seconds` to `uploadFile`, as `createMessage` has it.
- `downloadAttachment` tries a `502`, `503` or `504` again like every other `GET`, so such an error now arrives after the retries (3.5 s with the defaults).
- Behaviour change: `downloadAttachment` throws a `TypeError` before any request when `maxBytes` is not a number of at least 0; a number as text and a bigint still count as that number. Before, `NaN` (for example `Number()` of an unset variable) meant no limit at all.
- An abort throws the reason given to `abort(reason)` also while the request is under way; before, a reason of your own came back inside a `RequestFailedError`.
- An answer that breaks off throws a `RequestFailedError` instead of Node's `TypeError: terminated`.
- A `Retry-After` header with a date is understood, and the header counts when the body says `retry_after: 0`.
- Types: `width` and `height` of an attachment, `auto_delete_hours`, `auto_delete_scope` and `auto_delete_follows_default` of a channel, `attachments_removed` of a quoted message, `talk_id` and `call` of an embed; `tags` of a message is a list of the new `ForumTag`.

## 3.7.0 (2026-12-23)

Tested with Mnema Talk 3.3.32 and newer.

- `connect()` after `close()` on a bot that had been online now resolves. Before, within the server's 2 minutes the SDK resumed the old session, which sends no `READY`, so the bot was online and `connect()` never settled. `close()` now drops the session: the next `connect()` identifies, events sent in between are not replayed, and `gateway.session` is undefined after `close()`.
- Behaviour change: an upload gets time according to its size. Before, `uploadFile` ended after `rest.timeoutMs` (15 s) even while the file was still being sent, so a large file on a slow line failed every time. One attempt may now take `rest.timeoutMs` plus 1 s per 128 KB of the file; a `form` sent through `request()` gets the same.
- `uploadFile` takes a third, optional argument with `timeoutMs` (replaces that default) and `signal` (cancels the upload); `request()` takes `timeoutMs` too.
- `client.close()` during `client.connect()` now stops it. Before, a bot closed while its token was being checked went online all the same and kept the process alive. The request under way is cancelled, `connect()` rejects with "the gateway was closed" (as it did when the close came a moment later), and a bot stopped that early can be started again.
- Behaviour change: a time that no timer can use (0, a negative number, NaN, Infinity or more than 2147483647) now means the default in `reconnect.minDelayMs`, `reconnect.maxDelayMs`, `reconnect.rateLimitedDelayMs`, `rest.timeoutMs` and the `timeoutMs` of a single call, as it already did in `helloTimeoutMs`. Before, a `minDelayMs` or `maxDelayMs` of 0, a negative number or NaN let the bot connect again without a pause, and so did a `rateLimitedDelayMs` of NaN, Infinity or more than 2147483647 after close code 4008; a `rateLimitedDelayMs` of 0 or below only dropped that longer wait and kept the normal backoff. Such a `timeoutMs` failed every request.
- `resumeWindowMs: NaN` means the default too (it turned resuming off, so events were missed after every short drop); 0 still turns resuming off. A fraction in `rest.timeoutMs` no longer fails every request.

## 3.6.5 (2026-12-22)

- Fixes a regression in 3.6.4: after the `downloadAttachment` timeout was limited to the wait for the response, a download whose body stalled could hang forever when no `signal` was passed. The body now has an inactivity limit: the same `timeoutMs` (default 15 s), restarted by every chunk that arrives, so a slow download that keeps moving still finishes, however long it takes, and one that goes silent ends with a `TimeoutError`.
- There is no whole-body deadline any more (3.6.3 and earlier cut every download off after `timeoutMs`). A caller who wants a limit on the whole download passes a `signal` (for example `AbortSignal.timeout(60_000)`) and, for size, `maxBytes`.
- A `maxBytes` that is exceeded while streaming now also cancels the connection (before, it was left open).
- `helloTimeoutMs` set to 0, a negative number, NaN, Infinity or more than 2147483647 now means the default of 30 seconds instead of dropping every connection.

## 3.6.4 (2026-12-22)

- The gateway gives up on a connection that does not send HELLO within 30 seconds and connects again with the usual backoff, instead of waiting forever for a server that accepts the connection but never answers. The limit is the new gateway option `helloTimeoutMs` (default 30000), the same as in the Go SDK.
- The bot's status and activity are sent again after a resumed connection (RESUMED). The server resets the status when a connection ends, so a bot that set one lost it at the first reconnect.
- Behaviour change: the `timeoutMs` of `downloadAttachment` (default 15 s) now only bounds the wait for the response, error answers included. Before, it also cut off the body, so an attachment that took longer than that to arrive failed. The body now streams for as long as it needs; to bound it, pass a `signal` or `maxBytes`.
- Publishing: a run that finds the version already on npm but without its GitHub release now creates the release.

## 3.6.3 (2026-12-18)

- The bot token is held in a `#private` field of the REST core and the gateway options, so `console.log`, `util.inspect` and `JSON.stringify` of a `Client`, `RestClient` or `Gateway` no longer print it (R10-02).

## 3.6.2 (2026-12-17)

Security fixes from an audit.

- An id used as a request path segment that is `.` or `..` now throws a
  `TypeError` instead of being sent (the URL parser would collapse it into a
  different route).
- The publish pipeline is split: dependencies are installed and the package is
  built in a job with no publish identity, and the publish job only runs
  `npm publish --ignore-scripts` on the resulting tarball, so install scripts
  no longer run with the publish identity.

## 3.6.1 (2026-12-17)

- Documented that the 4 MiB inbound frame cap applies after a frame is received
  (Node's built-in WebSocket has no `maxPayload` option); a bot can pass a
  `WebSocketFactory` built on a library that has one.
- The publish job now runs in the GitHub environment `npm`.

## 3.6.0 (2026-12-17)

Security hardening from an audit. Tested with Mnema Talk 3.2.0 and newer.

- Behaviour change: `Client` and `RestClient` refuse an `http://` base URL for a
  host that is not loopback (`localhost`, `127.x`, `::1`) unless
  `allowInsecure: true` is set.
- Behaviour change: the address `GET /gateway` names is dialled with the bot
  token only when it is a ws/wss address on the host and port of `baseUrl`
  (wss for an https base); otherwise the address is derived from `baseUrl`.
  `allowForeignGateway: true` opts out.
- An inbound gateway frame over 4 MiB drops the connection (close code 1009).

## 3.5.0 (2026-11-20)

Tested with Mnema Talk 3.2.0 and newer.

- Behaviour change: `RestError.path` and `RateLimitInfo.path` (`onRateLimit`)
  now carry an interaction or webhook token as `:token`
  (`/interactions/<id>/:token/callback`), as do the client's debug and
  rate-limit logs; the request still goes to the real route. Routes under
  `/webhooks/{id}/{token}` sent through `request()` share one rate-limit
  bucket per route, as interaction routes do.
- REST requests no longer follow redirects: a `3xx` answer throws a
  `RestError` with its status (downloads already did not follow them).
- A request that gets no answer throws the new `RequestFailedError` naming the
  method and the redacted route, with the token replaced in the underlying
  message as well; aborts and timeouts are thrown unchanged.
- JSON and error answers are read up to 16 MiB (the same bound as the Go SDK);
  a larger one is cancelled and throws the new `ResponseTooLargeError` with the
  answer's `status`.

## 3.4.0 (2026-11-19)

Tested with Mnema Talk 3.2.0 and newer.

- Added `lifetime_seconds` to `CreateMessageData` and `expires_at` to `Message`
  (timed messages), with a contract test for the answer, the event and a read.
- Docs and doc comments point at mnema-xyz/talk and describe the bot API's own
  JSON, codes and permission bits without comparisons to other products. CI's
  contract job checks out mnema-xyz/talk directly.

## 3.3.0 (2026-11-15)

Tested with Mnema Talk 3.2.0 and newer.

- Added `default_member_permissions` to `CommandInput` and `Command` to restrict
  slash command visibility and execution by member permissions.
- Added `permissions` to `InteractionMember` carrying the invoking member's channel permissions.
- Added `Permissions` constants and `hasPermission` helper (standalone and on `Interaction`).
- Documented that Mnema's permission bits are distinct from Discord's bit values.

## 3.2.0 (2026-11-15)

Tested with Mnema Talk 3.1.1 and newer.

- Added `client.rest.downloadAttachment(id, options?)` to stream message attachments
  without following redirects, with `maxBytes`, `timeoutMs`, and `signal` options.
- Added typed `MaxBytesExceededError` and `NotFoundError`.
- Added optional `size`, `content_type`, and `filename` fields to `Attachment`.

## 3.1.3 (2026-11-13)

Tested with Mnema Talk 3.1.1 and newer.

- Relicensed from AGPL-3.0-only to MIT. 3.1.2 and earlier stay
  AGPL-3.0-only. The code is unchanged.

## 3.1.2 (2026-11-13)

Tested with Mnema Talk 3.1.1 and newer.

- The package page links to the renamed repository
  ([mnema-xyz/bot-sdk-js](https://github.com/mnema-xyz/bot-sdk-js)) and the
  developer docs on mnema.xyz.
- The first version published from CI with npm provenance (trusted
  publishing); 3.1.1 was published by hand.

## 3.1.1 (2026-11-13)

Tested with Mnema Talk 3.1.1 and newer.


The first version published to npm, as `@mnema-xyz/bot-sdk`. The code is the
SDK of Mnema Talk 3.1.1 (`sdk/typescript`, attached to its releases as
`mnema-talk-sdk-3.1.1.tgz`), now in its own repository with its history. The
API is unchanged; the package name and the imports change to
`@mnema-xyz/bot-sdk`. The User-Agent and the gateway's IDENTIFY properties
still say `mnema-talk-sdk`.
