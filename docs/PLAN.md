# BitChat Plan

Last updated: 2026-05-29

## Goals
- Next.js chat app with Firebase backend.
- Passphrase-based room keys.
- Per-session IDs with optional alias (unique per room).
- End-to-end encryption; minimize metadata exposure.

## Decisions
- Room key model: passphrase-based.
- Alias uniqueness: Allowed (non-unique display names with deduplicated rosters to prevent orphaned session lockouts).
- Network admin threat model: basic metadata minimization now; add detailed obfuscation plan later for approval.

## Progress
- [x] Phase 1: Define requirements and threat model.
- [x] Phase 2: Crypto design (KDF, room ID, message encryption).
- [x] Phase 3: Firebase data model and security rules.
- [x] Phase 4: Next.js project scaffolding and config.
- [x] Phase 5: Real-time messaging flow.
- [x] Phase 6: Alias generation and uniqueness per room.
- [x] Phase 7: Privacy and metadata minimization hardening.
- [ ] Phase 8: Testing plan.
- [ ] Phase 9: Deployment plan.

## Step-by-Step Plan

### Phase 1: Requirements and Threat Model
1. Document threat model (network admin, Firebase admins, other users, device compromise).
2. Define metadata policy: what is stored (timestamps, alias), what is not (plaintext, IP).
3. Define session behavior: per-session ID lifetime and storage (memory only by default).

### Phase 2: Crypto Design
1. Passphrase to room key via Argon2id with per-room salt.
2. Room ID = H(roomKey || "room-id") to avoid passphrase leakage.
3. Message encryption with XChaCha20-Poly1305 (nonce per message).
4. Versioned payload format for future upgrades.

### Phase 3: Firebase Data Model and Rules
1. Firestore collection structure:
   - rooms/{roomId}/members/{sessionId}
   - rooms/{roomId}/messages/{messageId}
2. Store only encrypted payload + nonce + createdAt.
3. Security rules: read/write only to known room paths, rate limits (if using Functions later).

### Phase 4: Next.js Scaffolding
1. Create Next.js app (TypeScript, App Router).
2. Configure Firebase client SDK.
3. Add crypto utilities and room key derivation helpers.

### Phase 5: Messaging Flow
1. Join room: derive room key from passphrase + salt.
2. Subscribe to messages (ordered by createdAt), decrypt locally.
3. Send message: encrypt in client, write ciphertext + nonce.
4. Pagination for older messages.

### Phase 6: Alias Generation and Uniqueness
1. Optional alias input; if empty, generate random alias (word list + number).
2. Ensure uniqueness per room by checking current members.
3. If conflict, regenerate until unique.

### Phase 7: Privacy and Metadata Minimization
1. Avoid analytics, logging, or crash reporting that could include metadata.
2. Avoid storing session IDs or passphrases in persistent storage by default.
3. Add opt-in local persistence if needed later.

### Phase 8: Testing
1. Unit tests for KDF, encrypt/decrypt, alias generation.
2. Integration tests for multi-client join/send/receive.

### Phase 9: Deployment
1. Deploy Next.js on Vercel (or Firebase Hosting).
2. Configure Firestore rules and limits.

## Future Work (Needs Approval)
- Network obfuscation guidance: Tor Browser usage, proxy integration limits, and tradeoffs.
- Optional forward secrecy (ratchet) for stronger protection against key compromise.
