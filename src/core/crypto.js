const CryptoService = (() => {
  const PBKDF2_ITERATIONS = 100000;
  const SALT_BYTES = 16;

  function toHex(bytes) {
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }

  function fromHex(hex) {
    const clean = String(hex || '').trim();
    const out = new Uint8Array(Math.floor(clean.length / 2));
    for (let i = 0; i < out.length; i += 1) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
    }
    return out;
  }

  function encodeUtf8(text) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(String(text ?? ''));
    }
    const str = unescape(encodeURIComponent(String(text ?? '')));
    const bytes = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i += 1) bytes[i] = str.charCodeAt(i);
    return bytes;
  }

  // Fallback sincrono apenas caso window.crypto.subtle esteja indisponivel em origem HTTP legada.
  function sha256BytesFallback(bytes) {
    const K = new Uint32Array([
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ]);
    const H = new Uint32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ]);
    const msgLen = bytes.length;
    const bitLenHi = Math.floor((msgLen * 8) / 0x100000000);
    const bitLenLo = (msgLen * 8) >>> 0;
    const padLen = ((msgLen + 9) % 64 === 0) ? 0 : (64 - ((msgLen + 9) % 64));
    const padded = new Uint8Array(msgLen + 9 + padLen);
    padded.set(bytes, 0);
    padded[msgLen] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, bitLenHi, false);
    view.setUint32(padded.length - 4, bitLenLo, false);

    const W = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i += 1) W[i] = view.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i += 1) {
        const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i += 1) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
      H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
      H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    for (let i = 0; i < 8; i += 1) outView.setUint32(i * 4, H[i], false);
    return out;
  }

  function hmacSha256Fallback(keyBytes, dataBytes) {
    const block = new Uint8Array(64);
    const k = keyBytes.length > 64 ? sha256BytesFallback(keyBytes) : keyBytes;
    block.set(k, 0);
    const iKeyPad = new Uint8Array(64);
    const oKeyPad = new Uint8Array(64);
    for (let i = 0; i < 64; i += 1) {
      iKeyPad[i] = block[i] ^ 0x36;
      oKeyPad[i] = block[i] ^ 0x5c;
    }
    const inner = new Uint8Array(64 + dataBytes.length);
    inner.set(iKeyPad, 0);
    inner.set(dataBytes, 64);
    const innerHash = sha256BytesFallback(inner);
    const outer = new Uint8Array(64 + innerHash.length);
    outer.set(oKeyPad, 0);
    outer.set(innerHash, 64);
    return sha256BytesFallback(outer);
  }

  function pbkdf2Fallback(pinBytes, saltBytes, iterations) {
    const block1Input = new Uint8Array(saltBytes.length + 4);
    block1Input.set(saltBytes, 0);
    block1Input[saltBytes.length + 3] = 1;
    let u = hmacSha256Fallback(pinBytes, block1Input);
    const t = new Uint8Array(u);
    for (let i = 1; i < iterations; i += 1) {
      u = hmacSha256Fallback(pinBytes, u);
      for (let j = 0; j < t.length; j += 1) t[j] ^= u[j];
    }
    return toHex(t);
  }

  function generateSaltHex(len = SALT_BYTES) {
    const bytes = new Uint8Array(len);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < len; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    return toHex(bytes);
  }

  function randomId(prefix = 'id') {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID()}`;
    }
    return `${prefix}_${Date.now()}_${generateSaltHex(6)}`;
  }

  async function sha256Hex(text) {
    const bytes = encodeUtf8(text);
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
      const buf = await crypto.subtle.digest('SHA-256', bytes);
      return toHex(new Uint8Array(buf));
    }
    return toHex(sha256BytesFallback(bytes));
  }

  async function derivePinHash(pin, saltHex, iterations = PBKDF2_ITERATIONS) {
    const pinBytes = encodeUtf8(String(pin ?? ''));
    const saltBytes = fromHex(saltHex);
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.importKey === 'function') {
      const baseKey = await crypto.subtle.importKey('raw', pinBytes, 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
        baseKey,
        256
      );
      return toHex(new Uint8Array(bits));
    }
    return pbkdf2Fallback(pinBytes, saltBytes, Math.min(iterations, 25000));
  }

  function constantTimeEqual(a, b) {
    const sa = String(a || '');
    const sb = String(b || '');
    if (sa.length !== sb.length || !sa.length) return false;
    let diff = 0;
    for (let i = 0; i < sa.length; i += 1) {
      diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
    }
    return diff === 0;
  }

  async function createPinCredential(pin) {
    const cleanPin = String(pin ?? '').trim();
    const salt = generateSaltHex(SALT_BYTES);
    const iter = PBKDF2_ITERATIONS;
    const hash = await derivePinHash(cleanPin, salt, iter);
    return {
      pinSalt: salt,
      pinHash: hash,
      pinIter: iter,
      pinAlgo: 'PBKDF2-SHA256',
      hasPin: true
    };
  }

  async function verifyPin(pinInput, userRecord) {
    if (!userRecord) return { ok: false, upgraded: false };
    const clean = String(pinInput ?? '').trim();
    if (!clean) return { ok: false, upgraded: false };

    if (userRecord.pinHash && userRecord.pinSalt) {
      const iter = Number(userRecord.pinIter) || PBKDF2_ITERATIONS;
      const derived = await derivePinHash(clean, userRecord.pinSalt, iter);
      return {
        ok: constantTimeEqual(derived, userRecord.pinHash),
        upgraded: false
      };
    }

    // Suporte temporário somente durante migração de backups/usuários legados que ainda tinham campo pin textual.
    if (typeof userRecord.pin === 'string' && userRecord.pin.length > 0) {
      if (constantTimeEqual(clean, userRecord.pin)) {
        return { ok: true, upgraded: true };
      }
    }

    return { ok: false, upgraded: false };
  }

  async function upgradeUserRecord(user) {
    if (!user || typeof user !== 'object') return false;
    let changed = false;
    if (typeof user.pin === 'string' && user.pin.trim()) {
      const cred = await createPinCredential(user.pin.trim());
      Object.assign(user, cred);
      delete user.pin;
      changed = true;
    } else if ('pin' in user) {
      delete user.pin;
      changed = true;
    }
    if (typeof user.hasPin !== 'boolean') {
      user.hasPin = Boolean(user.pinHash && user.pinSalt);
      changed = true;
    }
    return changed;
  }

  function sanitizeUserForExport(user) {
    const copy = { ...user };
    delete copy.pin;
    return copy;
  }

  function sortDeep(value) {
    if (Array.isArray(value)) return value.map(sortDeep);
    if (value && typeof value === 'object') {
      const sorted = {};
      for (const k of Object.keys(value).sort()) {
        if (value[k] !== undefined) sorted[k] = sortDeep(value[k]);
      }
      return sorted;
    }
    return value;
  }

  function canonicalJson(value) {
    return JSON.stringify(sortDeep(value));
  }

  return {
    PBKDF2_ITERATIONS,
    sha256Hex,
    generateSaltHex,
    randomId,
    derivePinHash,
    createPinCredential,
    verifyPin,
    upgradeUserRecord,
    sanitizeUserForExport,
    canonicalJson
  };
})();
