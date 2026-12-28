# Optional remote admin napplet/PWA: browser Nostr/Blossom runtime

The admin board remains local-first and always available. `admin/src/lib/nostr-runtime.js`
is the optional remote-client runtime that lets a schema-driven napplet/PWA use
a NIP-07 extension or NIP-46 bunker signer and ContextVM (kind-25910 requests
inside NIP-44/NIP-59 gift wraps, discovered through kind-11316/11317) without
hardcoding relays/Blossom servers or exposing an admin port.

## Boundaries

- **No nsec in the browser.** `assertNoBrowserSecret` fails closed if a caller
  passes `nsec`, a private key field, or a key-getter. Signing and the
  sender-side NIP-44 envelope go through the NIP-07/NIP-46 signer. The real
  `createNip59Codec` generates a one-time gift-wrap key locally, signs its
  kind-1059 wrapper, and discards the key; the runtime never receives the
  user's nsec. A host may still inject a custom `tollgateContextVMCodec`.
- **Napplet UI.** `admin/napplet.html` + `admin/src/napplet.tsx` are built as a
  second Vite entry; they expose local-first tool calls, relay/owner/router
  settings, discovery, and remote ContextVM calls using the real NIP-44/NIP-59
  codec when the signer exposes `nip44`.
- **Relay abstraction.** Relay URLs are runtime data; reconnect uses bounded
  exponential backoff, subscriptions are re-sent after reconnect, and events are
  verified (when a verifier is supplied) then deduped with a TTL set. Discovery
  uses a 48h lookback for NIP-59 gift-wrap clock skew and keys `#p` on the
  owner's hex pubkey.
- **Blossom abstraction.** Content-addressed blobs are fetched with a
  mandatory sha256 check when an expected digest is given, cached in memory, and
  uploaded with a NIP-98-signed `Authorization: Nostr …` request. Blossom is
  best-effort static asset/report storage, never a core router dependency.
- **Local-first fallback.** `createAdminTransport` calls the same-origin local
  admin API first and only falls back to ContextVM when local mode is absent or
  fails. Writes remain owner-only on the router; the browser never gains new
  privileges.

## Tests

`tests/unit/nostr-runtime.test.js` covers secret refusal, dedupe/TTL/verify,
relay reconnect/resubscribe, publish accounting, 48h discovery + replaceable
latest selection, ContextVM wrap/publish/correlate/timeout, local-first
fallback, and Blossom integrity/cache/NIP-98 upload — without a relay, Blossom
server, or router.

Hardware/labgrid remote-admin tests (relay outage/recovery, owner-only denial,
public-vs-owner read policy) live in PRTA and are opt-in.
