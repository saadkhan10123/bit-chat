# Threat Model

Last updated: 2026-05-29

## Actors
- Network admin: can observe network metadata and traffic patterns but not client device memory.
- Firebase admins: can access stored data in Firestore and metadata in Firebase logs.
- Other users: can join rooms if they have the passphrase.
- Device compromise: attacker gains access to device storage or runtime state.

## Assumptions
- Clients run in a modern browser with Web Crypto support.
- Users choose passphrases with sufficient entropy.
- TLS protects transport from passive observers, but endpoints can still observe metadata.

## Goals
- End-to-end encrypt message payloads to hide content from Firebase and network observers.
- Minimize stored metadata (no plaintext, no IPs, no passphrases).
- Keep session identifiers ephemeral by default.

## Out of Scope
- Traffic obfuscation (Tor, proxies).
- Forward secrecy via ratcheting.
- Malware-resistant clients.
