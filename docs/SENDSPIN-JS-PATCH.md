# The Sendspin SDK patch

> **Status, 2026-12-21: applied to 6.1.0.** The patch was re-recorded against
> `@sendspin/sendspin-js` 6.1.0 after the merge of upstream 2.17.405. It is
> smaller than the 5.0.0 patch (673 lines against 1,282) because 6.1.0 does
> natively much of what the old patch added; see
> [Dropped from the 5.0.0 patch](#dropped-from-the-500-patch). The 5.0.0 patch
> is `patches/@sendspin__sendspin-js@5.0.0.patch` at commit 34f1625a.

The web player is `@sendspin/sendspin-js` 6.1.0. The fork does not carry a
copy of the library; it patches the installed package at install time with
[pnpm's patch mechanism](https://pnpm.io/cli/patch). The diff lives in
`patches/@sendspin__sendspin-js@6.1.0.patch`, is registered under
`patchedDependencies` in `pnpm-workspace.yaml`, and `pnpm install` applies it
on every machine and in CI, so the built frontend and the app wheel carry it
without a separate step. The upstream project is not sent these changes
(house rule: no contributions to repositories outside trooperthorn).

The patch adds five things. Each `.js` change has its matching `.d.ts`
change, so the repository type-checks against the patched package.

## What it changes

**FLAC through WebCodecs** (`dist/audio/decoder.js`, `decoder.d.ts`).
Upstream decodes Opus with the browser's `AudioDecoder` and FLAC by
prepending the stream header to every chunk and calling `decodeAudioData` on
an `OfflineAudioContext`, a whole-file API run once per chunk on the main
thread. Chromium's `AudioDecoder` also takes `codec: "flac"` with a
`description` of the `fLaC` marker plus the STREAMINFO block, which is
exactly the `codec_header` the server sends in `stream/start`, and the server
sends one FLAC frame per chunk, which is the unit the WebCodecs FLAC
registration expects. The patch routes FLAC through the same native path as
Opus: `nativeDecoderWanted`, `disableNativeDecoder` and `webCodecsConfig`
generalise the Opus-only code, the decoder is reconfigured when the codec or
header changes, and any failure (no `AudioDecoder`, `isConfigSupported`
false, a configure error) falls back to the upstream `decodeAudioData` path
for that codec only. FLAC without a `codec_header` always takes the upstream
path. Log lines from decoder setup carry `[NativeFlac]` beside the existing
`[NativeOpus]`.

**`latencyHint` for the AudioContext** (`dist/audio/scheduler.js`,
`scheduler.d.ts`, `dist/index.js`, `dist/types.d.ts`). Upstream creates the
context with only a sample rate, so the browser uses `interactive`, the
smallest output buffer the device allows. A new `latencyHint` option on
`SendspinPlayerConfig` is passed through to the scheduler and on to the
`AudioContext`; unset, the context is created exactly as upstream creates
it. The fork passes `playback` on phones, where a larger, power-friendly
buffer survives the WebView being throttled; the SDK's output-latency tracker
measures and compensates the added latency, so sync is unaffected.

**A chosen subset of roles** (`dist/core/protocol-handler.js`,
`protocol-handler.d.ts`, `dist/core/core.js`, `dist/index.js`,
`dist/types.d.ts`). Upstream always advertises `player@v1`, `controller@v1`
and `metadata@v1`. A new `supportedRoles` option on `SendspinCoreConfig`
replaces that list in `client/hello`; unset, the three upstream roles are
sent. Application roles (`applicationRoles`, upstream's own mechanism for
`_`-prefixed roles) are still appended after it. Without `player@v1` the
hello carries no `player@v1_support`, so Music Assistant does not treat the
client as an audio destination. Nothing else needed changing for such a
client: 6.1.0 already builds `client/state` and accepts commands and streams
by the roles the server activated, and the server activates only roles the
hello listed. A client without the player role sends its first `client/state`
at activation, without waiting for clock sync.

**The `artwork@v1` role** (`dist/core/protocol-handler.js`,
`dist/core/core.js`, `core.d.ts`, `dist/internal-types.d.ts`,
`dist/types.d.ts`). Upstream has no artwork role, and its application-role
mechanism cannot carry one, since it is limited to `_`-prefixed role names
and binary message types 192-255. The patch implements the wire that
aiosendspin 14 speaks:

- `supportedRoles` may list `artwork@v1`, which then requires
  `artworkChannels`, one to four `{ source, format, width, height }` entries
  whose array index is the channel number. The hello carries no
  `artwork@v1_support`.
- While the server has the role active, every `client/state` carries
  `artwork: { channels }`. The server starts the artwork stream when it
  receives it.
- `stream/start` with an `artwork` object calls `onArtworkStreamStart` with
  that object. The server sends it again when the channels change.
- Binary messages of types 8-11 (channels 0-3) that arrive during an artwork
  stream are passed to `onArtworkFrame` as received, type byte included.
  Outside a stream they are dropped.
- `stream/end` naming `artwork` (or naming no roles), the server revoking the
  role, and the connection closing each call `onArtworkStreamEnd` once.

The three callbacks are setters on `SendspinCore`, beside `onStreamStart`.
`SendspinPlayer` does not expose them.

The SDK does not interpret the artwork messages. An image arrives as a
14-byte announce (type, flags `0x02`, big-endian `timestamp_us`,
`total_size`), then part messages (type, flags `0`, data) until `total_size`
bytes have arrived; flags `0x01` cancels the channel's transfer and any
scheduled image, and `total_size` 0 clears the channel. Reassembly is in the
frontend, in `SendspinArtworkFramer` (`src/plugins/sendspin-artwork.ts`) in
its `announce-parts` mode. The 5.0.0 patch also had a `legacy` wire mode
(channels in `client/hello`, one 9-byte-header message per image) for
aiosendspin 9.1.1 and an `artworkWireMode` option to choose it. aiosendspin
14 marks that wire deprecated, so neither is in this patch. The framer class
still has its `legacy` mode; nothing constructs it.

**`setAvailable(boolean)`** (`dist/core/protocol-handler.js`,
`dist/core/core.js`, `dist/index.js`, and declarations). Upstream always
reports `available: true` in `client/state`. `setAvailable(false)` on
`SendspinCore` or `SendspinPlayer` reports `available: false`, for a client
whose output is in use by something else; `setAvailable(true)` reports it
ready again. For a player the first `client/state` is still held until the
clock syncs. Nothing in the frontend calls it yet.

## Dropped from the 5.0.0 patch

6.1.0 does these itself, so the patch no longer carries them:

- **Output delay wire.** `output_delay_ms` and `set_output_delay` in
  `client/state`, no command list in the hello. The receive-only
  `set_static_delay` fallback for older servers is gone; 6.1.0 ignores that
  command.
- **Role activation and revocation.** `server/activate.active_roles` decides
  what `client/state` carries; a revoked role's server state is discarded and
  revoking the player role ends its stream.
- **`leaveGroup()`** and **`setPreferredFormat()` / `preferredFormat`**. The
  5.0.0 patch also took `preferredFormat` as a constructor option; in 6.1.0
  call `setPreferredFormat` after construction.
- **Clock-synchronized readiness.** The 5.0.0 patch sent `available: false`
  until the first clock-sync burst. 6.1.0 instead sends no `client/state` for
  a player until then.
- **Scheduled metadata.** A future `server/state.metadata.timestamp` is held
  as the one pending update; metadata that arrives before the clock syncs is
  held until it does. A metadata object replaces the previous one whole.
- **Controller command checks.** 6.1.0 refuses a command the server has not
  listed. It clamps a seek to `seek_max_ms` and rounds it, where the 5.0.0
  patch threw `RangeError`.

Two things the 5.0.0 patch did are in neither 6.1.0 nor this patch, because
nothing in the frontend depends on them: `server/state` objects for a role
that is not active are stored rather than ignored, and a first
`server/activate` without `active_roles` is handled by 6.1.0's own
authorization rules rather than taken as "no roles".

## The display view

The frontend's `#/sendspin-display` view (`src/plugins/sendspin-display.ts`)
is a `SendspinCore` with `supportedRoles: ["metadata@v1", "artwork@v1"]`. It
keeps a separate persisted identity from the browser audio player, pairs it
to the signed-in account, and joins a compatible Sendspin player through
Music Assistant's HTTP command API. It declares album and artist artwork as
two channels, displays each image at its server timestamp, revokes old image
URLs on replacement or stream end, and uses the metadata artwork URL as a
fallback. An image that completes before the first clock-sync burst has
finished is shown at once, since its timestamp cannot be placed on the local
clock yet.

The Sendspin discovery and source settings panels require an `api_version: 1`
response from their read-only app endpoints. A frontend wheel released before
its matching app image keeps those panels hidden and suppresses the expected
missing-command error; the controls appear once the app advertises them.
The display view also checks `sendspin/display_capabilities` before it creates
a client, so an older app cannot register a browser display without private
pairing support. The view offers a manual recheck after the app is updated.

## Changing or refreshing it

```bash
pnpm patch @sendspin/sendspin-js@6.1.0 --edit-dir ~/workspace/sendspin-js-patch
# edit the files under ~/workspace/sendspin-js-patch/dist
pnpm patch-commit ~/workspace/sendspin-js-patch
```

The edit directory must sit outside the repository and must not exist yet.
When the library is upgraded, the patch has to be re-recorded against the new
version (pnpm refuses to apply a patch whose file names or context no longer
match), so a bump is the moment to check whether upstream has taken any of
these changes.

## Tests

The SDK tests run the real patched package. Those that need a client use
`tests/fixtures/sendspinCore.ts`, a `SendspinCore` with no socket whose
outgoing control messages are captured.

- `tests/plugins/sendspin_native_flac.test.ts` drives the decoder with a fake
  `AudioDecoder`: a FLAC chunk configures it with the header as the
  description, FLAC without a header and FLAC the browser refuses take the
  `decodeAudioData` path, and Opus is configured as before.
- `tests/components/SendspinPlayer.test.ts` checks that a phone passes
  `latencyHint: "playback"`.
- `tests/plugins/sendspin_controller_contract.test.ts` covers a
  controller-only hello, `setAvailable`, `leaveGroup` and 6.1.0's command
  checks on that client.
- `tests/plugins/sendspin_artwork_sdk.test.ts` covers the artwork hello and
  `client/state`, the channel-count check, and the routing of announce, part
  and cancel messages by stream, role and connection state.
- `tests/plugins/sendspin_player_wire.test.ts` checks that a client with
  default roles still sends upstream's hello and state: the three roles, the
  output-delay fields, the held first state, preferred format, and role
  revocation.
- `tests/plugins/sendspin_scheduled_metadata.test.ts` runs 6.1.0's metadata
  timing on a metadata-only client.
- `tests/plugins/sendspin_display_session.test.ts` and
  `sendspin_artwork_framing.test.ts` cover the display session and the
  framer, with frames in the current wire.
