// Encrypts chateau-content.html with the guest password and writes the blob into the site's index.html.
// Usage: node encrypt.mjs <password> <path/to/index.html>
// Keep this folder OFF your web host: chateau-content.html is the unencrypted page.
import { readFileSync, writeFileSync } from 'node:fs';
import { webcrypto as crypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const [password, indexPath] = process.argv.slice(2);
if (!password || !indexPath) { console.error('Usage: node encrypt.mjs <password> <index.html>'); process.exit(1); }
const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, 'chateau-content.html'), 'utf8');

const iter = 250000;
const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.trim().toLowerCase()), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(html)));
const b64 = u => Buffer.from(u).toString('base64');
const blob = JSON.stringify({ iter, salt: b64(salt), iv: b64(iv), ct: b64(ct) });

let index = readFileSync(indexPath, 'utf8');
const re = /(<script type="application\/json" id="chateau-data">)[\s\S]*?(<\/script>)/;
if (!re.test(index)) { console.error('No #chateau-data script tag found in index.html'); process.exit(1); }
index = index.replace(re, `$1${blob}$2`);
writeFileSync(indexPath, index);
console.log('Encrypted', html.length, 'chars into', indexPath);
