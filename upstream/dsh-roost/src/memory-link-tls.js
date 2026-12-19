/**
 * Pairing uses an out-of-band pin and single-use passcode. Only Node/OpenSSL
 * and Android's TLS stack handle the secure channel. No system CA is added.
 */
import { createHash, generateKeyPairSync, randomBytes, sign, X509Certificate } from 'node:crypto';

// DER encoding for one fixed self-signed TLS leaf (RFC 5280). It contains
// no address or user data and is never reused by another pairing.
function der(tag, ...parts) {
  const data = Buffer.concat(parts);
  const n = data.length;
  const length = n < 128 ? [n] : n < 256 ? [129, n] : [130, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...length]), data]);
}
const seq = (...parts) => der(0x30, ...parts);
const integer = bytes => der(2, Buffer.from(bytes));
const utc = ms => der(0x17, Buffer.from(new Date(ms).toISOString().replace(/\D/g, '').slice(2, 14) + 'Z'));

export function createLinkIdentity(now = Date.now()) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const signature = seq(der(6, Buffer.from('2a8648ce3d040302', 'hex'))); // ecdsa-with-SHA256
  const name = seq(der(0x31, seq(der(6, Buffer.from('550403', 'hex')), der(12, Buffer.from('Roost Link')))));
  const serial = randomBytes(16);
  serial[0] = (serial[0] & 0x7f) || 1;
  const body = seq(der(0xa0, integer([2])), integer(serial), signature, name,
    seq(utc(now - 86400_000), utc(now + 5 * 365 * 86400_000)), name,
    publicKey.export({ format: 'der', type: 'spki' }));
  const encoded = seq(body, signature, der(3, Buffer.of(0), sign('sha256', body, privateKey)));
  const leaf = new X509Certificate(encoded);
  if (!leaf.verify(publicKey) || !leaf.checkPrivateKey(privateKey)) throw new Error('TLS identity');
  return { key: privateKey.export({ format: 'pem', type: 'pkcs8' }), cert: leaf.toString() };
}

// Crockford base32, 100 bits for manual entry. The phone pins the entire
// certificate after pairing. A replacement PC must present a new invitation.
export function linkPin(cert) {
  const bytes = createHash('sha256').update(new X509Certificate(cert).raw).digest();
  let value = '';
  for (let i = 0; i < 100; i += 5) {
    const j = i >> 3;
    value += '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[(bytes.readUInt16BE(j) >> (11 - (i % 8))) & 31];
  }
  return value;
}
