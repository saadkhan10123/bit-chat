# Metadata Policy

Last updated: 2026-05-29

## Stored
- Room ID (derived from passphrase, non-reversible).
- Encrypted message payloads and nonces.
- Message timestamps (Firestore `createdAt`).
- Session alias (optional, per room).

## Not Stored
- Passphrases or room keys.
- Plaintext messages.
- IP addresses or user agent strings.
- Long-lived user identifiers by default.

## Session Behavior
- Session IDs live in memory only by default.
- Optional local persistence can be enabled via `NEXT_PUBLIC_ALLOW_SESSION_PERSIST`.
