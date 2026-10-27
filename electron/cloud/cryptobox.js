// electron/cloud/cryptobox.js
// Client-side backup encryption: AES-256-GCM.
//
// Key management (see CLOUD_IMPLEMENTATION/DECISIONS.md D-005):
// - 32-byte key generated once, stored as raw bytes at
//   <clientDir>/.cloud-backup-key — NOT in the settings table, NOT in
//   backups (a backup must never contain its own key), NOT in logs.
// - Upload encryption is gated behind settings.cloud_backup_encryption='true'
//   so the dev/test project can run plaintext while the owner's escrow
//   policy is decided. Production enable = approved rollout only.
// - Escrow/rotation: pending owner decision Q1. The key file design keeps
//   a single wrapping point so escrow (e.g., vault-sealed copy in
//   Supabase Vault) can be added without changing payload format.
//
// Payload format: 'HBDENC1' (7B magic) | iv(12B) | ciphertext | tag(16B)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAGIC = Buffer.from('HBDENC1');
const KEY_FILE = '.cloud-backup-key';

function getDbFileDir() {
  const { getDbFilePath } = require('../../database/db');
  return path.dirname(getDbFilePath());
}

function keyPath() { return path.join(getDbFileDir(), KEY_FILE); }

// Load or lazily generate the local backup key.
function getKey() {
  const kp = keyPath();
  if (fs.existsSync(kp)) {
    const k = fs.readFileSync(kp);
    if (k.length !== 32) throw new Error('corrupt backup key file');
    return k;
  }
  const k = crypto.randomBytes(32);
  // Mode 0600 is advisory on Windows but keeps POSIX restores tight.
  fs.writeFileSync(kp, k, { mode: 0o600 });
  return k;
}

function isEnabled() {
  try {
    const { getDb } = require('../../database/db');
    const st = getDb().prepare("SELECT value FROM settings WHERE key='cloud_backup_encryption'");
    const row = st.step() ? st.getAsObject() : null;
    st.free();
    return row && row.value === 'true';
  } catch (_) { return false; }
}

function encrypt(plaintext) {
  const key = getKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, iv, ct, tag]);
}

// Decrypt an archive for a local restore drill. Throws on bad tag.
function decrypt(payload) {
  if (payload.length < MAGIC.length + 12 + 16) throw new Error('encrypted payload too short');
  if (!payload.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('not an HBDENC1 payload');
  const key = getKey();
  const iv = payload.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = payload.subarray(payload.length - 16);
  const ct = payload.subarray(MAGIC.length + 12, payload.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

function isEncryptedBuffer(payload) {
  return payload.length >= MAGIC.length && payload.subarray(0, MAGIC.length).equals(MAGIC);
}

module.exports = { encrypt, decrypt, isEnabled, isEncryptedBuffer, keyPath, MAGIC };
