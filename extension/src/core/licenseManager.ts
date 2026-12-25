import type { InvoiceQueueItem } from './downloadQueue';
import { DEFAULT_LICENSE_PUBLIC_KEY_SPKI_BASE64 } from './licensePublicKey';
import { isValidCalendarDate } from './parsers';
import type { NormalizedOrder } from './types';

export type LicenseTier = 'free' | 'annual' | 'lifetime';

export interface SignedLicensePayload {
  v: 1;
  tier: 'annual' | 'lifetime';
  id: string;
  issuedAt: string;
  expiresAt: string | null;
}

export interface LicenseState {
  tier: LicenseTier;
  isPaid: boolean;
  licenseId: string | null;
  expiresAt: string | null;
  statusMessage: string;
}

export const LICENSE_QUOTAS = {
  FREE_CSV_MAX_DAYS: 30,
  FREE_CSV_MAX_ROWS: 50,
  FREE_PDF_MAX_COUNT: 5,
  ANNUAL_PRICE_EUR: 12,
  LIFETIME_PRICE_EUR: 19,
} as const;

const KEY_PREFIX = 'FLOC-';
const MAX_KEY_LENGTH = 1024;
const LICENSE_ID_RE = /^[A-Za-z0-9._-]{3,64}$/;
const ED25519_SIG_B64URL_LEN = 86;

export function createFreeLicenseState(
  statusMessage = 'Version gratuite active (30 derniers jours / 50 lignes CSV max · 5 PDF test).'
): LicenseState {
  return {
    tier: 'free',
    isPaid: false,
    licenseId: null,
    expiresAt: null,
    statusMessage,
  };
}

export function isValidIsoCalendarDate(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return year >= 2024 && isValidCalendarDate(year, month, day);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function base64UrlToBytes(b64url: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(b64url)) return null;
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const mod = padded.length % 4;
  if (mod === 1) return null;
  const full = mod === 0 ? padded : padded + '='.repeat(4 - mod);
  try {
    return base64ToBytes(full);
  } catch {
    return null;
  }
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function toIsoDayUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isValidPayload(raw: unknown): raw is SignedLicensePayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (obj.v !== 1) return false;
  if (obj.tier !== 'annual' && obj.tier !== 'lifetime') return false;
  if (typeof obj.id !== 'string' || !LICENSE_ID_RE.test(obj.id)) return false;
  if (!isValidIsoCalendarDate(obj.issuedAt)) return false;

  if (obj.tier === 'lifetime') {
    return obj.expiresAt === null;
  }
  return isValidIsoCalendarDate(obj.expiresAt) && obj.expiresAt >= obj.issuedAt;
}

export interface VerifyLicenseOptions {
  publicKeySpkiBase64?: string;
  now?: Date;
}

/**
 * Vérifie localement (100 % hors-ligne, zéro réseau) la signature cryptographique Ed25519
 * d'une clé de licence au format `FLOC-<payloadBase64Url>.<signatureBase64Url>`.
 */
export async function verifySignedLicenseKey(
  rawKey: string,
  options: VerifyLicenseOptions = {}
): Promise<LicenseState> {
  const trimmed = rawKey.trim();
  if (!trimmed) {
    return createFreeLicenseState();
  }
  if (trimmed.length > MAX_KEY_LENGTH || !trimmed.startsWith(KEY_PREFIX)) {
    return createFreeLicenseState('Format de clé invalide (doit commencer par FLOC-).');
  }

  const body = trimmed.slice(KEY_PREFIX.length);
  const parts = body.split('.');
  if (parts.length !== 2) {
    return createFreeLicenseState('Format de clé invalide.');
  }

  const [payloadB64, sigB64] = parts;
  const payloadBytes = base64UrlToBytes(payloadB64);
  const sigBytes = base64UrlToBytes(sigB64);
  if (
    !payloadBytes ||
    !sigBytes ||
    sigB64.length !== ED25519_SIG_B64URL_LEN ||
    sigBytes.byteLength !== 64
  ) {
    return createFreeLicenseState('Signature cryptographique malformée.');
  }

  const spkiB64 =
    options.publicKeySpkiBase64 ?? DEFAULT_LICENSE_PUBLIC_KEY_SPKI_BASE64;

  let signatureValid = false;
  try {
    const publicKey = await crypto.subtle.importKey(
      'spki',
      base64ToBytes(spkiB64),
      { name: 'Ed25519' },
      false,
      ['verify']
    );
    const dataToVerify = new TextEncoder().encode(payloadB64);
    signatureValid = await crypto.subtle.verify(
      { name: 'Ed25519' },
      publicKey,
      sigBytes,
      dataToVerify
    );
  } catch {
    return createFreeLicenseState('Impossible de vérifier la signature cryptographique.');
  }

  if (!signatureValid) {
    return createFreeLicenseState('Clé de licence refusée : signature invalide.');
  }

  let parsedPayload: unknown;
  try {
    const jsonText = new TextDecoder('utf-8', { fatal: true }).decode(payloadBytes);
    parsedPayload = JSON.parse(jsonText);
  } catch {
    return createFreeLicenseState('Contenu de la licence illisible.');
  }

  if (!isValidPayload(parsedPayload)) {
    return createFreeLicenseState('Structure ou date de licence invalide.');
  }

  const todayIso = toIsoDayUtc(options.now ?? new Date());
  if (parsedPayload.tier === 'annual') {
    if (!parsedPayload.expiresAt || parsedPayload.expiresAt < todayIso) {
      return createFreeLicenseState(
        `Pass annuel expiré le ${parsedPayload.expiresAt ?? '—'} (aucun renouvellement automatique).`
      );
    }
    return {
      tier: 'annual',
      isPaid: true,
      licenseId: parsedPayload.id,
      expiresAt: parsedPayload.expiresAt,
      statusMessage: `Pass annuel actif jusqu'au ${parsedPayload.expiresAt} (sans renouvellement auto).`,
    };
  }

  return {
    tier: 'lifetime',
    isPaid: true,
    licenseId: parsedPayload.id,
    expiresAt: null,
    statusMessage: 'Licence à vie V1 active — export annuel illimité et index PDF/CSV débloqués.',
  };
}

export interface CsvQuotaEvaluation {
  eligibleOrders: NormalizedOrder[];
  totalInputCount: number;
  excludedByDateCount: number;
  excludedByRowLimitCount: number;
  isLimited: boolean;
  cutoffDateIso: string | null;
}

/**
 * Applique les quotas du palier gratuit sur l'export CSV :
 * - Gratuit : 30 derniers jours, triés du plus récent au plus ancien, plafonnés à 50 lignes max.
 * - Pass annuel / Licence à vie : illimité.
 */
export function evaluateCsvExportQuota(
  orders: NormalizedOrder[],
  license: LicenseState,
  now: Date = new Date()
): CsvQuotaEvaluation {
  if (license.isPaid) {
    return {
      eligibleOrders: orders,
      totalInputCount: orders.length,
      excludedByDateCount: 0,
      excludedByRowLimitCount: 0,
      isLimited: false,
      cutoffDateIso: null,
    };
  }

  const cutoffDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
  cutoffDate.setUTCDate(cutoffDate.getUTCDate() - LICENSE_QUOTAS.FREE_CSV_MAX_DAYS);
  const cutoffIso = toIsoDayUtc(cutoffDate);

  const within30Days = orders.filter(
    (order) => Boolean(order.dateIso) && order.dateIso >= cutoffIso
  );
  const excludedByDateCount = orders.length - within30Days.length;

  const sortedRecentFirst = [...within30Days].sort((a, b) =>
    b.dateIso.localeCompare(a.dateIso)
  );
  const eligibleOrders = sortedRecentFirst.slice(0, LICENSE_QUOTAS.FREE_CSV_MAX_ROWS);
  const excludedByRowLimitCount = Math.max(
    0,
    within30Days.length - LICENSE_QUOTAS.FREE_CSV_MAX_ROWS
  );

  return {
    eligibleOrders,
    totalInputCount: orders.length,
    excludedByDateCount,
    excludedByRowLimitCount,
    isLimited: excludedByDateCount > 0 || excludedByRowLimitCount > 0,
    cutoffDateIso: cutoffIso,
  };
}

export interface PdfQuotaEvaluation {
  remainingAllowance: number;
  usedCount: number;
  maxFreeCount: number;
  downloadableTotal: number;
  lockedCount: number;
  canExportIndexCsv: boolean;
}

/**
 * Applique les quotas du palier gratuit sur le Collecteur PDF avec compteur persistant :
 * - Gratuit : 5 factures PDF max au total + index_factures.csv réservé au Pass/Licence.
 * - Pass annuel / Licence à vie : illimité + index_factures.csv débloqué.
 */
export function evaluatePdfQueueQuota(
  items: InvoiceQueueItem[],
  license: LicenseState,
  freeUsedCount = 0
): PdfQuotaEvaluation {
  const downloadableTotal = items.filter((i) => i.status !== 'no_pdf').length;
  const safeUsed = Number.isInteger(freeUsedCount) && freeUsedCount > 0 ? freeUsedCount : 0;

  if (license.isPaid) {
    return {
      remainingAllowance: downloadableTotal,
      usedCount: safeUsed,
      maxFreeCount: LICENSE_QUOTAS.FREE_PDF_MAX_COUNT,
      downloadableTotal,
      lockedCount: 0,
      canExportIndexCsv: true,
    };
  }

  const remainingGlobal = Math.max(0, LICENSE_QUOTAS.FREE_PDF_MAX_COUNT - safeUsed);
  const pendingCount = items.filter(
    (i) => i.status === 'pending' || i.status === 'error' || i.status === 'stopped_security'
  ).length;
  const remainingAllowance = Math.min(pendingCount, remainingGlobal);

  return {
    remainingAllowance,
    usedCount: safeUsed,
    maxFreeCount: LICENSE_QUOTAS.FREE_PDF_MAX_COUNT,
    downloadableTotal,
    lockedCount: Math.max(0, pendingCount - remainingAllowance),
    canExportIndexCsv: false,
  };
}
