/**
 * e2e.js: end-to-end encryption for LAN Chat (owner: Ali).
 *
 * Idea in one line: every phone has a key pair; two phones combine their keys
 * (Diffie–Hellman) to get the SAME secret without ever sending it, and use
 * that secret to lock/unlock messages with AES-GCM. The server only relays
 * public keys and scrambled text, so it can never read a message.
 *
 *   X25519 (Diffie–Hellman)  -> shared secret (32 bytes), same on both phones
 *   HKDF-SHA256              -> turns that secret into a clean 256-bit AES key
 *   AES-256-GCM              -> encrypts the text AND detects any tampering
 *
 * Why the noble libraries and not the browser's crypto.subtle?
 *   crypto.subtle only exists on "secure" pages (https or localhost). Our phones
 *   open http://192.168.x.x, so it is undefined there. noble is plain
 *   JavaScript, so it works anywhere. crypto.getRandomValues() (used for
 *   random keys and IVs) IS allowed on http, so randomness stays strong.
 *
 * This file knows nothing about WebSocket, SSE or React. The chat code calls:
 *   session.encryptMessage(msg)  right before sending
 *   session.decryptMessage(msg)  right after receiving
 * so it works the same over both of our protocols.
 */

import { gcm } from '@noble/ciphers/aes.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Label mixed into the key derivation, so keys made here can't be reused by another app/version. */
const HKDF_INFO = textEncoder.encode('lan_chat e2e v1');
/** AES-GCM uses a 12-byte IV (nonce). It must never repeat for the same key, so it is random per message. */
const IV_LENGTH = 12;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Cryptographically strong random bytes (works on http pages too). */
export function randomBytes(length) {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

/** Bytes -> base64 text, because JSON can only carry text. */
export function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** base64 text -> bytes. */
export function fromBase64(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Fallback storage for places without localStorage (tests, Node).
 * Same getItem/setItem shape as localStorage.
 */
export function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

/**
 * "Associated data": message fields that are NOT secret but must not be changed.
 * AES-GCM signs them together with the text, so if anyone (e.g. the server)
 * changes who it is from/to, or swaps the id, decryption fails.
 */
function associatedData(msg) {
  // JSON.stringify of an array (not join('|')) so a "|" inside a name can't
  // make two different messages look the same.
  return textEncoder.encode(
    JSON.stringify([msg.type, msg.id, msg.from, msg.to, msg.group ?? null]),
  );
}

/** Short human-readable fingerprint of a public key, e.g. "3f9a 21c0 7be4 d512". */
export function fingerprint(publicKey) {
  const hex = Array.from(sha256(publicKey).subarray(0, 8), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  return hex.match(/.{4}/g).join(' ');
}

// ---------------------------------------------------------------------------
// The session: one per logged-in user on a phone
// ---------------------------------------------------------------------------

export class E2ESession {
  /**
   * @param {string} username  this phone's user, e.g. "ali"
   * @param {object} storage   localStorage in the browser; memoryStorage() in tests
   */
  constructor(username, storage = globalThis.localStorage ?? memoryStorage()) {
    this.username = username;
    this.storage = storage;
    this.prefix = `lanchat.e2e.${username}.`;

    // Our private key is created once and SAVED. If a phone made a new key
    // after a refresh / airplane mode, it could no longer read the messages
    // that waited on the server while it was offline.
    const saved = storage.getItem(this.prefix + 'privateKey');
    if (saved) {
      this.privateKey = fromBase64(saved);
    } else {
      this.privateKey = randomBytes(32); // X25519 accepts any 32 random bytes
      storage.setItem(this.prefix + 'privateKey', toBase64(this.privateKey));
    }
    this.publicKey = x25519.getPublicKey(this.privateKey);

    /** name -> { publicKey, aesKey } */
    this.peers = new Map();
    // Re-load the public keys of people we already talked to,
    // so we can decrypt their waiting messages right after a refresh.
    const savedPeers = JSON.parse(storage.getItem(this.prefix + 'peers') ?? '{}');
    for (const [name, pubkey] of Object.entries(savedPeers)) {
      this.#addPeer(name, fromBase64(pubkey));
    }
  }

  /** The message every phone sends after joining, so others can talk to it securely. */
  keyMessage() {
    return { type: 'key', from: this.username, pubkey: toBase64(this.publicKey) };
  }

  /**
   * Handle someone's {type:"key"} message.
   * @returns {{ isNew: boolean, changed: boolean }}
   *   changed = true means this person's key is DIFFERENT from the one we saved.
   *   That happens if they cleared their browser, or if someone in the middle
   *   is faking their key. The UI should show a warning + the fingerprint.
   */
  handleKeyMessage(msg) {
    if (msg.from === this.username) return { isNew: false, changed: false };
    const publicKey = fromBase64(msg.pubkey);
    if (publicKey.length !== 32) throw new Error(`bad public key from ${msg.from}`);

    const old = this.peers.get(msg.from);
    if (old && bytesEqual(old.publicKey, publicKey)) return { isNew: false, changed: false };

    this.#addPeer(msg.from, publicKey);
    this.#savePeers();
    return { isNew: !old, changed: Boolean(old) };
  }

  /** Do we have a key for this person yet? (If not, wait for their "key" message.) */
  hasKeyFor(name) {
    return this.peers.has(name);
  }

  /** Our fingerprint, or a peer's. Two people compare these out loud to rule out a fake key. */
  fingerprint(name = this.username) {
    if (name === this.username) return fingerprint(this.publicKey);
    const peer = this.peers.get(name);
    return peer ? fingerprint(peer.publicKey) : null;
  }

  /**
   * Lock a chat message. Takes the normal agreed message
   *   {type:"message", id, from, to, text:"hi"}
   * and returns the same message with `text` replaced by ciphertext, plus `iv`.
   */
  encryptMessage(msg) {
    const peer = this.peers.get(msg.to);
    if (!peer) throw new Error(`no key for ${msg.to} yet`);

    const iv = randomBytes(IV_LENGTH); // fresh for every message
    const ciphertext = gcm(peer.aesKey, iv, associatedData(msg)).encrypt(
      textEncoder.encode(msg.text),
    );
    return { ...msg, text: toBase64(ciphertext), iv: toBase64(iv) };
  }

  /**
   * Unlock a received message. Returns a copy with the readable `text`.
   * Throws if the message was changed on the way, or was not for us.
   */
  decryptMessage(msg) {
    if (!msg.iv) return msg; // not encrypted (e.g. plain mode for the comparison test)
    if (msg.to !== this.username) throw new Error('message is not addressed to me');
    const peer = this.peers.get(msg.from);
    if (!peer) throw new Error(`no key for ${msg.from} yet`);

    const plaintext = gcm(peer.aesKey, fromBase64(msg.iv), associatedData(msg)).decrypt(
      fromBase64(msg.text),
    ); // noble throws here if the tag check fails (tampering / wrong key)
    const { iv, ...rest } = msg;
    return { ...rest, text: textDecoder.decode(plaintext) };
  }

  // --- private ---------------------------------------------------------------

  #addPeer(name, publicKey) {
    // Diffie–Hellman: my private key + their public key = the same secret they
    // get from their private key + my public key.
    const shared = x25519.getSharedSecret(this.privateKey, publicKey);
    const aesKey = hkdf(sha256, shared, undefined, HKDF_INFO, 32);
    this.peers.set(name, { publicKey, aesKey });
  }

  #savePeers() {
    const out = {};
    for (const [name, peer] of this.peers) out[name] = toBase64(peer.publicKey);
    this.storage.setItem(this.prefix + 'peers', JSON.stringify(out));
  }
}
