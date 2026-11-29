import { Buffer } from 'buffer';
import { sha256 } from '@noble/hashes/sha2.js';
import { scrypt } from '@noble/hashes/scrypt.js';
import { hmac } from '@noble/hashes/hmac.js';

export function randomBytes(length: number) {
  const bytes=Buffer.from(crypto.getRandomValues(new Uint8Array(length)));
  const nativeToString=bytes.toString.bind(bytes);
  bytes.toString=((encoding?:string)=>encoding==='base64url' ? nativeToString('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'') : nativeToString(encoding as any)) as typeof bytes.toString;
  return bytes;
}
export function randomUUID() { return crypto.randomUUID(); }
export function scryptSync(password: string, salt: string, length: number) {
  return Buffer.from(scrypt(password, salt, { N: 16384, r: 8, p: 1, dkLen: length }));
}
export function timingSafeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i]! ^ b[i]!;
  return difference === 0;
}
function digestor(key?: string) {
  const parts: Uint8Array[] = [];
  return {
    update(value: string | Uint8Array) { parts.push(typeof value === 'string' ? new TextEncoder().encode(value) : value); return this; },
    digest(encoding?: 'hex' | 'base64') {
      const bytes = Buffer.concat(parts);
      const result = Buffer.from(key === undefined ? sha256(bytes) : hmac(sha256, new TextEncoder().encode(key), bytes));
      return encoding ? result.toString(encoding) : result;
    },
  };
}
export function createHash(algorithm: string) {
  if (algorithm !== 'sha256') throw new Error('模拟版只支持 SHA-256');
  return digestor();
}
export function createHmac(algorithm: string, key: string) {
  if (algorithm !== 'sha256') throw new Error('模拟版只支持 SHA-256');
  return digestor(key);
}
