/**
 * Outil CLI hors-ligne (côté éditeur uniquement — jamais inclus dans dist/) :
 * 1. `node scripts/generate-license-key.mjs init` (ajouter `--force` pour régénérer)
 * 2. `node scripts/generate-license-key.mjs sign --tier lifetime --id FLOC-2026-0001`
 *    `node scripts/generate-license-key.mjs sign --tier annual --id FLOC-2026-0002 --expires 2027-12-31`
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const secretsDir = path.resolve(__dirname, '..', '.secrets');
const privPath = path.join(secretsDir, 'ed25519-private.pkcs8.b64');
const pubPath = path.join(secretsDir, 'ed25519-public.spki.b64');

const LICENSE_ID_RE = /^[A-Za-z0-9._-]{3,64}$/;

function toBase64Url(bytes) {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return undefined;
  const val = process.argv[idx + 1];
  if (!val || val.startsWith('--')) return undefined;
  return val;
}

function isValidCalendarIso(str) {
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2024 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === mo - 1 &&
    dt.getUTCDate() === d
  );
}

const cmd = process.argv[2];

if (cmd === 'init') {
  const force = process.argv.includes('--force');
  if (fs.existsSync(privPath) && !force) {
    console.error(
      'ERREUR : une clé privée existe déjà dans extension/.secrets/. Passez `--force` uniquement si vous êtes certain de vouloir la remplacer.'
    );
    process.exit(1);
  }

  const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ]);
  const privB64 = Buffer.from(
    await crypto.subtle.exportKey('pkcs8', kp.privateKey)
  ).toString('base64');
  const pubB64 = Buffer.from(
    await crypto.subtle.exportKey('spki', kp.publicKey)
  ).toString('base64');

  fs.mkdirSync(secretsDir, { recursive: true });
  fs.writeFileSync(privPath, privB64, { mode: 0o600 });
  fs.writeFileSync(pubPath, pubB64);

  console.log(
    'Paire de clés Ed25519 générée dans extension/.secrets/.\n' +
      'IMPORTANT (Windows) : déplacez/sauvegardez la clé privée dans un coffre-fort chiffré (Bitwarden/1Password) hors du dépôt Git.'
  );
  console.log('\nCopiez cette clé publique dans src/core/licensePublicKey.ts :');
  console.log(pubB64);
  process.exit(0);
}

if (cmd === 'sign') {
  const tier = getArg('--tier');
  const id = getArg('--id') || `FLOC-${Date.now()}`;
  const expires = getArg('--expires');
  const todayIso = new Date().toISOString().slice(0, 10);

  if (tier !== 'annual' && tier !== 'lifetime') {
    console.error('Usage : --tier annual|lifetime [--id ...] [--expires AAAA-MM-JJ]');
    process.exit(1);
  }
  if (!LICENSE_ID_RE.test(id)) {
    console.error('Erreur : --id doit contenir 3 à 64 caractères [A-Za-z0-9._-].');
    process.exit(1);
  }
  if (tier === 'lifetime' && expires !== undefined) {
    console.error('Erreur : --expires est interdit pour --tier lifetime.');
    process.exit(1);
  }
  if (tier === 'annual') {
    if (!expires || !isValidCalendarIso(expires)) {
      console.error('Erreur : un Pass annuel exige une date calendaire valide --expires AAAA-MM-JJ.');
      process.exit(1);
    }
    if (expires < todayIso) {
      console.error(`Erreur : --expires (${expires}) est déjà dépassée (aujourd’hui : ${todayIso}).`);
      process.exit(1);
    }
  }
  if (!fs.existsSync(privPath) || !fs.existsSync(pubPath)) {
    console.error('Clés introuvables. Lancez d’abord `node scripts/generate-license-key.mjs init`.');
    process.exit(1);
  }

  const privBytes = Buffer.from(fs.readFileSync(privPath, 'utf8').trim(), 'base64');
  const pubBytes = Buffer.from(fs.readFileSync(pubPath, 'utf8').trim(), 'base64');
  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    privBytes,
    { name: 'Ed25519' },
    false,
    ['sign']
  );
  const publicKey = await crypto.subtle.importKey(
    'spki',
    pubBytes,
    { name: 'Ed25519' },
    false,
    ['verify']
  );

  const payload = {
    v: 1,
    tier,
    id,
    issuedAt: todayIso,
    expiresAt: tier === 'annual' ? expires : null,
  };

  const payloadB64 = toBase64Url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const dataBytes = Buffer.from(payloadB64, 'utf8');
  const sigBuf = await crypto.subtle.sign({ name: 'Ed25519' }, privateKey, dataBytes);
  const verified = await crypto.subtle.verify({ name: 'Ed25519' }, publicKey, sigBuf, dataBytes);
  if (!verified) {
    console.error('ERREUR : échec de la vérification round-trip de la signature.');
    process.exit(1);
  }

  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  console.log(`FLOC-${payloadB64}.${sigB64}`);
  process.exit(0);
}

console.error('Commande inconnue. Commandes disponibles :');
console.error('  node scripts/generate-license-key.mjs init [--force]');
console.error('  node scripts/generate-license-key.mjs sign --tier lifetime --id FLOC-2026-0001');
console.error('  node scripts/generate-license-key.mjs sign --tier annual --id FLOC-2026-0002 --expires 2027-12-31');
process.exit(1);
