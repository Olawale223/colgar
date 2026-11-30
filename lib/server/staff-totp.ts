const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(value: string) {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) return null;
  return Uint8Array.from(value.match(/.{2}/g) ?? [], (byte) => Number.parseInt(byte, 16));
}

function encodeBase32(bytes: Uint8Array) {
  let output = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  return output;
}

function decodeBase32(value: string) {
  const normalized = value.toUpperCase().replace(/=+$/, "");
  if (!normalized || !/^[A-Z2-7]+$/.test(normalized)) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const character of normalized) {
    buffer = (buffer << 5) | BASE32_ALPHABET.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bytes.push((buffer >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

async function encryptionKey(secret: string) {
  if (secret.length < 32) throw new Error("ADMIN_MFA_ENCRYPTION_KEY must contain at least 32 characters.");
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export function generateTotpSecret() {
  return encodeBase32(crypto.getRandomValues(new Uint8Array(20)));
}

export function totpEnrollmentUri(email: string, secret: string) {
  const label = encodeURIComponent(`Colgar Foundation:${email}`);
  const parameters = new URLSearchParams({
    secret,
    issuer: "Colgar Foundation",
    algorithm: "SHA1",
    digits: "6",
    period: "30"
  });
  return `otpauth://totp/${label}?${parameters.toString()}`;
}

export async function encryptTotpSecret(secret: string, encryptionSecret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(encryptionSecret);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(secret)
  ));
  return `v1$${bytesToHex(iv)}$${bytesToHex(ciphertext)}`;
}

export async function decryptTotpSecret(encrypted: string, encryptionSecret: string) {
  const [version, ivHex, ciphertextHex, extra] = encrypted.split("$");
  const iv = hexToBytes(ivHex ?? "");
  const ciphertext = hexToBytes(ciphertextHex ?? "");
  if (version !== "v1" || extra !== undefined || !iv || iv.length !== 12 || !ciphertext) {
    throw new Error("The stored authenticator secret is not valid.");
  }
  const key = await encryptionKey(encryptionSecret);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return new TextDecoder().decode(plaintext);
}

export async function verifyTotpCode(secret: string, code: string, now = Date.now()) {
  const keyBytes = decodeBase32(secret);
  if (!keyBytes || !/^\d{6}$/.test(code)) return null;
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const currentCounter = Math.floor(now / 30_000);

  for (let offset = -1; offset <= 1; offset += 1) {
    const counter = currentCounter + offset;
    if (counter < 0) continue;
    const message = new Uint8Array(8);
    const view = new DataView(message.buffer);
    view.setUint32(0, Math.floor(counter / 0x1_0000_0000));
    view.setUint32(4, counter >>> 0);
    const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
    const truncationOffset = hmac[hmac.length - 1] & 0x0f;
    const binary = ((hmac[truncationOffset] & 0x7f) * 0x1000000)
      + (hmac[truncationOffset + 1] * 0x10000)
      + (hmac[truncationOffset + 2] * 0x100)
      + hmac[truncationOffset + 3];
    const expected = String(binary % 1_000_000).padStart(6, "0");
    let difference = 0;
    for (let index = 0; index < expected.length; index += 1) {
      difference |= expected.charCodeAt(index) ^ code.charCodeAt(index);
    }
    if (difference === 0) return counter;
  }
  return null;
}
