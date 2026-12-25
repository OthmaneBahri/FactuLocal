import { describe, expect, it } from 'vitest';
import type { InvoiceQueueItem } from '../src/core/downloadQueue';
import {
  bytesToBase64Url,
  createFreeLicenseState,
  evaluateCsvExportQuota,
  evaluatePdfQueueQuota,
  LICENSE_QUOTAS,
  verifySignedLicenseKey,
  type SignedLicensePayload,
} from '../src/core/licenseManager';
import type { NormalizedOrder } from '../src/core/types';

async function generateTestKeypair(): Promise<{
  privateKey: CryptoKey;
  publicKeySpkiBase64: string;
}> {
  const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ]);
  const spkiBuf = await crypto.subtle.exportKey('spki', kp.publicKey);
  const publicKeySpkiBase64 = Buffer.from(spkiBuf).toString('base64');
  return { privateKey: kp.privateKey, publicKeySpkiBase64 };
}

async function signPayload(
  payload: SignedLicensePayload,
  privateKey: CryptoKey
): Promise<string> {
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadB64 = bytesToBase64Url(payloadBytes);
  const sigBuf = await crypto.subtle.sign(
    { name: 'Ed25519' },
    privateKey,
    new TextEncoder().encode(payloadB64)
  );
  const sigB64 = bytesToBase64Url(new Uint8Array(sigBuf));
  return `FLOC-${payloadB64}.${sigB64}`;
}

function makeOrder(dateIso: string, idx: number): NormalizedOrder {
  return {
    id: `row-${idx}`,
    storageKey: `CMD-${idx}`,
    dateFr: '15/12/2026',
    dateIso,
    annee: Number(dateIso.slice(0, 4)),
    mois: dateIso.slice(5, 7),
    orderId: `CMD-${idx}`,
    productName: `Produit ${idx}`,
    quantity: 1,
    amount: 20,
    currency: 'EUR',
    status: 'validee',
    rawStatus: 'Closed',
    isMixedPayment: false,
    paymentMethod: 'Visa',
    category: 'perso',
  };
}

function makeQueueItem(idx: number, hasPdf = true): InvoiceQueueItem {
  return {
    id: `inv-${idx}`,
    orderId: `402-0000000-000000${idx}`,
    dateIso: '2026-12-10',
    dateFr: '10/12/2026',
    annee: 2026,
    mois: '12',
    amount: 30,
    currency: 'EUR',
    invoiceUrl: hasPdf ? `https://www.amazon.fr/documents/download/${idx}` : null,
    targetFilename: `AmaCompta_2026/2026-12-10_CMD-${idx}_30.00.pdf`,
    status: hasPdf ? 'pending' : 'no_pdf',
    note: '',
  };
}

describe('LicenseManager — Vérification Ed25519 100 % hors-ligne', () => {
  it('valide une Licence à vie signée et un Pass annuel non expiré', async () => {
    const { privateKey, publicKeySpkiBase64 } = await generateTestKeypair();
    const now = new Date('2026-12-24T12:00:00Z');

    const lifetimeKey = await signPayload(
      {
        v: 1,
        tier: 'lifetime',
        id: 'AMAC-LIFE-001',
        issuedAt: '2026-12-01',
        expiresAt: null,
      },
      privateKey
    );
    const lifeState = await verifySignedLicenseKey(lifetimeKey, {
      publicKeySpkiBase64,
      now,
    });
    expect(lifeState.isPaid).toBe(true);
    expect(lifeState.tier).toBe('lifetime');
    expect(lifeState.licenseId).toBe('AMAC-LIFE-001');

    const annualKey = await signPayload(
      {
        v: 1,
        tier: 'annual',
        id: 'AMAC-ANN-002',
        issuedAt: '2026-12-01',
        expiresAt: '2027-12-01',
      },
      privateKey
    );
    const annualState = await verifySignedLicenseKey(annualKey, {
      publicKeySpkiBase64,
      now,
    });
    expect(annualState.isPaid).toBe(true);
    expect(annualState.tier).toBe('annual');
    expect(annualState.expiresAt).toBe('2027-12-01');
  });

  it('rejette un Pass annuel expiré, une clé falsifiée et une autre clé publique', async () => {
    const { privateKey, publicKeySpkiBase64 } = await generateTestKeypair();
    const other = await generateTestKeypair();
    const now = new Date('2026-12-24T12:00:00Z');

    // Pass expiré
    const expiredKey = await signPayload(
      {
        v: 1,
        tier: 'annual',
        id: 'AMAC-EXP-001',
        issuedAt: '2025-01-01',
        expiresAt: '2026-01-01',
      },
      privateKey
    );
    const expiredState = await verifySignedLicenseKey(expiredKey, {
      publicKeySpkiBase64,
      now,
    });
    expect(expiredState.isPaid).toBe(false);
    expect(expiredState.tier).toBe('free');
    expect(expiredState.statusMessage).toContain('expiré');

    // Date calendaire impossible (2026-99-99) rejetée même si signée
    const invalidDateKey = await signPayload(
      {
        v: 1,
        tier: 'annual',
        id: 'AMAC-BAD-DATE',
        issuedAt: '2026-12-01',
        expiresAt: '2026-99-99',
      },
      privateKey
    );
    const invalidDateState = await verifySignedLicenseKey(invalidDateKey, {
      publicKeySpkiBase64,
      now,
    });
    expect(invalidDateState.isPaid).toBe(false);

    // Falsification d'un seul caractère dans le payload
    const validKey = await signPayload(
      {
        v: 1,
        tier: 'lifetime',
        id: 'AMAC-LIFE-002',
        issuedAt: '2026-12-01',
        expiresAt: null,
      },
      privateKey
    );
    const [p, s] = validKey.slice(5).split('.');
    const tampered = `FLOC-${p.slice(0, -1)}${p.endsWith('A') ? 'B' : 'A'}.${s}`;
    const tamperedState = await verifySignedLicenseKey(tampered, {
      publicKeySpkiBase64,
      now,
    });
    expect(tamperedState.isPaid).toBe(false);

    // Signée par un attaquant avec une autre clé privée
    const forgedKey = await signPayload(
      {
        v: 1,
        tier: 'lifetime',
        id: 'AMAC-FORGED',
        issuedAt: '2026-12-01',
        expiresAt: null,
      },
      other.privateKey
    );
    const forgedState = await verifySignedLicenseKey(forgedKey, {
      publicKeySpkiBase64,
      now,
    });
    expect(forgedState.isPaid).toBe(false);
  });
});

describe('Quotas gratuits vs payants (CSV & PDF)', () => {
  it('applique la limite gratuite CSV : 30 derniers jours triés du plus récent au plus ancien et 50 lignes max', () => {
    const free = createFreeLicenseState();
    const now = new Date('2026-12-24T12:00:00Z');

    const orders: NormalizedOrder[] = [
      makeOrder('2026-05-01', 0),
      makeOrder('2026-10-15', 1),
      ...Array.from({ length: 55 }, (_, i) => makeOrder('2026-12-01', i + 2)),
      makeOrder('2026-12-23', 999), // Plus récente : doit être gardée dans les 50
    ];

    const freeEval = evaluateCsvExportQuota(orders, free, now);
    expect(freeEval.excludedByDateCount).toBe(2);
    expect(freeEval.excludedByRowLimitCount).toBe(6);
    expect(freeEval.eligibleOrders).toHaveLength(LICENSE_QUOTAS.FREE_CSV_MAX_ROWS);
    expect(freeEval.eligibleOrders[0].orderId).toBe('CMD-999');
    expect(freeEval.isLimited).toBe(true);

    const paid = { ...free, tier: 'lifetime' as const, isPaid: true };
    const paidEval = evaluateCsvExportQuota(orders, paid, now);
    expect(paidEval.eligibleOrders).toHaveLength(58);
    expect(paidEval.isLimited).toBe(false);
  });

  it('applique le compteur persistant de 5 PDF gratuits et verrouille index_factures.csv', () => {
    const free = createFreeLicenseState();
    const items = [
      ...Array.from({ length: 8 }, (_, i) => makeQueueItem(i + 1, true)),
      makeQueueItem(9, false),
    ];

    const freeEval0 = evaluatePdfQueueQuota(items, free, 0);
    expect(freeEval0.downloadableTotal).toBe(8);
    expect(freeEval0.remainingAllowance).toBe(5);
    expect(freeEval0.lockedCount).toBe(3);
    expect(freeEval0.canExportIndexCsv).toBe(false);

    // Après 3 PDF déjà utilisés sur une page précédente, il ne reste que 2 PDF gratuits
    const freeEval3 = evaluatePdfQueueQuota(items, free, 3);
    expect(freeEval3.remainingAllowance).toBe(2);
    expect(freeEval3.lockedCount).toBe(6);

    const paid = { ...free, tier: 'annual' as const, isPaid: true };
    const paidEval = evaluatePdfQueueQuota(items, paid, 5);
    expect(paidEval.remainingAllowance).toBe(8);
    expect(paidEval.lockedCount).toBe(0);
    expect(paidEval.canExportIndexCsv).toBe(true);
  });
});
