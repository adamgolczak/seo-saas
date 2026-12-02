// Site secrets at rest: AES-256-GCM with a key from SITE_SECRET_KEYS
// ("id:base64key,id2:base64key"; the first is used to encrypt, all decrypt),
// so keys can be rotated (SCHEMA.md site_credentials, R27).
// Stored layout: 12-byte IV | 16-byte tag | ciphertext.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { getConfig } from "../config.js";

export function parseKeyring(value) {
  const keys = new Map();
  let current = null;
  for (const part of (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const i = part.indexOf(":");
    if (i < 1) throw new Error("SITE_SECRET_KEYS entries must look like id:base64key");
    const id = part.slice(0, i);
    const key = Buffer.from(part.slice(i + 1), "base64");
    if (key.length !== 32) throw new Error(`SITE_SECRET_KEYS key ${id} must be 32 bytes`);
    if (keys.has(id)) throw new Error(`SITE_SECRET_KEYS has key ${id} twice`);
    keys.set(id, key);
    current ??= id;
  }
  return { keys, current };
}

function keyring() {
  const ring = getConfig().siteSecretKeyring;
  if (!ring.current) throw new Error("SITE_SECRET_KEYS is not set");
  return ring;
}

/** A new site secret: 32 random bytes as base64url (43 chars). */
export function newSiteSecret() {
  return randomBytes(32).toString("base64url");
}

export function encryptSecret(secret, ring = keyring()) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", ring.keys.get(ring.current), iv);
  const enc = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return { ciphertext: Buffer.concat([iv, cipher.getAuthTag(), enc]), keyId: ring.current };
}

export function decryptSecret(ciphertext, keyId, ring = keyring()) {
  const key = ring.keys.get(keyId);
  if (!key) throw new Error(`site secret key ${keyId} is not in SITE_SECRET_KEYS`);
  const buf = Buffer.from(ciphertext);
  const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
}
