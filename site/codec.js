// mdmark codec: #v1.<mode>.<payload>  (ブラウザ/Node 両対応 ESM)
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
export const ITER = 600000;
export const MAX_DOCUMENT_BYTES = 1024 * 1024;
// Leave room for DEFLATE overhead and the v1 encryption envelope.
const MAX_PAYLOAD_CHARS = Math.ceil(2 * MAX_DOCUMENT_BYTES * 4 / 3);

const sizeError = () => new CodecError('size', '本文の上限は UTF-8 で 1 MiB です');

export class CodecError extends Error {
  constructor(code, msg) { super(msg); this.code = code; }
}

export function b64uEncode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64uDecode(str) {
  if (str.length % 4 === 1 || !/^[A-Za-z0-9_-]*$/.test(str)) throw new CodecError('format', 'payloadの形式が不正です');
  const b = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

async function pipe(bytes, stream) {
  const w = stream.writable.getWriter();
  w.write(bytes).catch(() => {});
  w.close().catch(() => {});
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}
const deflate = (b) => pipe(b, new CompressionStream('deflate-raw'));
async function inflate(bytes) {
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_DOCUMENT_BYTES) {
        await reader.cancel().catch(() => {});
        throw sizeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function deriveKey(pass, salt, iter = ITER) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export function documentBytes(text) {
  if (text.length > MAX_DOCUMENT_BYTES) throw sizeError();
  const bytes = enc.encode(text);
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) throw sizeError();
  return bytes;
}

/** 本文 → "v1.p.xxx" / "v1.e.xxx" */
export async function encode(text, passphrase) {
  const packed = await deflate(documentBytes(text));
  if (!passphrase) return 'v1.p.' + b64uEncode(packed);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, packed));
  const out = new Uint8Array(28 + ct.length);
  out.set(salt, 0); out.set(iv, 16); out.set(ct, 28);
  return 'v1.e.' + b64uEncode(out);
}

/** "#v1.p.xxx" 等を解析（復号はしない） */
export function parse(hash) {
  const h = hash.replace(/^#/, '');
  if (!h) return { empty: true };
  if (h.length > MAX_PAYLOAD_CHARS + 'v1.e.'.length) {
    throw new CodecError('size', 'URLに含まれるデータが大きすぎます');
  }
  const m = /^v([^.]+)\.([pe])\.(.*)$/.exec(h);
  if (!m) throw new CodecError('format', 'URLの形式が不正です');
  if (m[1] !== '1') throw new CodecError('version', `未対応のバージョンです (v${m[1]})`);
  return { empty: false, encrypted: m[2] === 'e', payload: m[3] };
}

export async function decode(hash, passphrase) {
  const p = parse(hash);
  if (p.empty) return '';
  try {
    let bytes = b64uDecode(p.payload);
    if (p.encrypted) {
      if (bytes.length < 28 + 16) throw new CodecError('format', 'payloadが短すぎます');
      if (!passphrase) throw new CodecError('passphrase', 'パスフレーズが必要です');
      const key = await deriveKey(passphrase, bytes.subarray(0, 16));
      try {
        bytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(16, 28) }, key, bytes.subarray(28)));
      } catch { throw new CodecError('passphrase', 'パスフレーズが違うか、データが壊れています'); }
    }
    return dec.decode(await inflate(bytes));
  } catch (e) {
    if (e instanceof CodecError) throw e;
    throw new CodecError('format', 'データを展開できません（壊れている可能性があります）');
  }
}
