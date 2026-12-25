import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extRoot = path.resolve(__dirname, '..');
const distDir = path.join(extRoot, 'dist');
const releaseDir = path.resolve(extRoot, '..', 'release');

const allowPlaceholderKey = process.argv.includes('--allow-placeholder-key');

const REQUIRED_FILES = [
  'manifest.json',
  'cleaner.html',
  'sidepanel.html',
  'serviceWorker.js',
  'content/orderScanner.js',
  'icons/icon16.png',
  'icons/icon48.png',
  'icons/icon128.png',
];

const PLACEHOLDER_PUBLIC_KEY =
  'MCowBQYDK2VwAyEADLx9r0NC+7/HieCImyYjVHNcY9J1LFHdsNGRPOUTkaM=';

const FORBIDDEN_PROD_STRINGS = [
  'AMACOMPTA_DEV_TEST_MODE',
  'amacompta_dev_override_tier_v1',
  'setDevTestLicenseTier',
  'dev_override',
  'dev-license-controls',
  'Simuler Pass 12',
  'Simuler À Vie 19',
];

function collectFiles(dir, base = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === '.DS_Store' ||
      entry.name === '.secrets' ||
      entry.name.endsWith('.map')
    ) {
      continue;
    }
    const rel = base ? `${base}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(abs, rel));
    } else {
      out.push({ rel, abs });
    }
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date) {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const dosDate =
    ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime =
    (date.getHours() << 11) |
    (date.getMinutes() << 5) |
    Math.floor(date.getSeconds() / 2);
  return { dosDate, dosTime };
}

/**
 * Crée une archive ZIP conforme (chemins POSIX '/', horodatage MS-DOS valide,
 * méthode STORE sur fichiers déjà compressés comme les PNG) sans dépendance externe.
 */
function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { rel, data, mtime } of entries) {
    const nameBuf = Buffer.from(rel, 'utf8');
    const crc = crc32(data);
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const useStore = deflated.length >= data.length;
    const method = useStore ? 0 : 8;
    const payload = useStore ? data : deflated;
    const { dosDate, dosTime } = toDosDateTime(mtime);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

if (!fs.existsSync(distDir)) {
  console.error('Erreur : dossier dist/ introuvable. Lancez `npm run build` d’abord.');
  process.exit(1);
}

for (const req of REQUIRED_FILES) {
  if (!fs.existsSync(path.join(distDir, req))) {
    console.error(`Erreur build:zip : fichier requis absent dans dist/ -> ${req}`);
    process.exit(1);
  }
}

const files = collectFiles(distDir);
const entries = [];
let hasPlaceholderKey = false;

for (const file of files) {
  const data = fs.readFileSync(file.abs);
  const stat = fs.statSync(file.abs);

  if (/\.(js|html|css|json)$/i.test(file.rel)) {
    const text = data.toString('utf8');
    for (const forbidden of FORBIDDEN_PROD_STRINGS) {
      if (text.includes(forbidden)) {
        console.error(
          `ERREUR SÉCURITÉ : marqueur DEV "${forbidden}" trouvé dans dist/${file.rel} !`
        );
        process.exit(1);
      }
    }
    if (text.includes(PLACEHOLDER_PUBLIC_KEY)) {
      hasPlaceholderKey = true;
    }
  }
  entries.push({ rel: file.rel, data, mtime: stat.mtime });
}

if (hasPlaceholderKey && !allowPlaceholderKey) {
  console.error(
    'ERREUR RELEASE : la clé publique Ed25519 placeholder est encore dans dist/ !\n' +
      'Avant publication Store, lancez `node scripts/generate-license-key.mjs init` et remplacez DEFAULT_LICENSE_PUBLIC_KEY_SPKI_BASE64.\n' +
      '(Pour un ZIP de test local uniquement, passez `--allow-placeholder-key`.)'
  );
  process.exit(1);
}

const manifest = JSON.parse(
  fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf8')
);
const version = manifest.version;
if (typeof version !== 'string' || !/^\d+(?:\.\d+){0,3}$/.test(version)) {
  console.error(`ERREUR : manifest.version invalide (${String(version)}).`);
  process.exit(1);
}

fs.mkdirSync(releaseDir, { recursive: true });
const outZip = path.join(releaseDir, `factulocale-v${version}.zip`);
const zipBuf = buildZipBuffer(entries);
fs.writeFileSync(outZip, zipBuf);

console.log(
  `Archive générée : ${outZip} (${entries.length} fichiers, ${(
    zipBuf.length / 1024
  ).toFixed(1)} Ko, zéro marqueur DEV${hasPlaceholderKey ? ', MODE TEST clé placeholder' : ', clé prod OK'}).`
);
