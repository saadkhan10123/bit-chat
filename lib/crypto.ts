import { argon2idAsync } from "@noble/hashes/argon2.js";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, randomBytes } from "@noble/hashes/utils.js";
import type { EncryptedPayload } from "./types";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toBytes(text: string): Uint8Array {
  return textEncoder.encode(text);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function base64UrlEncode(bytes: Uint8Array): string {
  return bytesToBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(input: string): Uint8Array {
  const padLength = (4 - (input.length % 4)) % 4;
  const base64 = `${input}${"=".repeat(padLength)}`
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  return base64ToBytes(base64);
}

function deriveSalt(passphrase: string): Uint8Array {
  return sha256(concatBytes(toBytes("bitchat-salt:"), toBytes(passphrase)));
}

export async function deriveRoomKey(passphrase: string): Promise<Uint8Array> {
  const salt = deriveSalt(passphrase);
  return argon2idAsync(passphrase, salt, {
    t: 2,
    m: 64 * 1024,
    p: 1,
    dkLen: 32,
  });
}

export function deriveRoomId(roomKey: Uint8Array): string {
  const digest = sha256(concatBytes(roomKey, toBytes("room-id")));
  return base64UrlEncode(digest);
}

export function encryptMessage(
  roomKey: Uint8Array,
  message: string
): EncryptedPayload {
  const nonce = randomBytes(24);
  const cipher = xchacha20poly1305(roomKey, nonce);
  const ciphertext = cipher.encrypt(toBytes(message));

  return {
    v: 1,
    n: base64UrlEncode(nonce),
    c: base64UrlEncode(ciphertext),
  };
}

export function decryptMessage(
  roomKey: Uint8Array,
  payload: EncryptedPayload
): string {
  const nonce = base64UrlDecode(payload.n);
  const ciphertext = base64UrlDecode(payload.c);
  const cipher = xchacha20poly1305(roomKey, nonce);
  const plaintext = cipher.decrypt(ciphertext);

  return textDecoder.decode(plaintext);
}

export function encryptFile(
  roomKey: Uint8Array,
  fileBytes: Uint8Array
): EncryptedPayload {
  const nonce = randomBytes(24);
  const cipher = xchacha20poly1305(roomKey, nonce);
  const ciphertext = cipher.encrypt(fileBytes);

  return {
    v: 1,
    n: base64UrlEncode(nonce),
    c: base64UrlEncode(ciphertext),
  };
}

export function decryptFile(
  roomKey: Uint8Array,
  payload: EncryptedPayload
): Uint8Array {
  const nonce = base64UrlDecode(payload.n);
  const ciphertext = base64UrlDecode(payload.c);
  const cipher = xchacha20poly1305(roomKey, nonce);
  return cipher.decrypt(ciphertext);
}
