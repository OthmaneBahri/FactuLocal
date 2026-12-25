import { describe, expect, it } from 'vitest';
import {
  abortableSleep,
  buildInvoiceQueueItems,
  buildSafeInvoicePath,
  exportInvoiceIndexCsv,
  filterScannedOrdersByPeriod,
  formatFilenameAmount,
  runSequentialDownloadQueue,
  sanitizeFilenameSegment,
  type ScannedOrder,
} from '../src/core/downloadQueue';
import { sanitizeQueueSnapshot } from '../src/ui/sidepanel/sessionStorage';

function makeScanned(overrides: Partial<ScannedOrder> = {}): ScannedOrder {
  return {
    orderId: '402-1234567-1234567',
    dateIso: '2026-03-14',
    dateFr: '14/03/2026',
    annee: 2026,
    mois: '03',
    amount: 49.9,
    currency: 'EUR',
    invoiceUrl: 'https://www.amazon.fr/documents/download/inv1',
    ...overrides,
  };
}

describe('Sanitisation & unicité des noms de fichiers PDF', () => {
  it('rejette path traversal, caractères interdits, noms réservés Windows et notation scientifique', () => {
    expect(sanitizeFilenameSegment('../../etc/passwd', 'FALLBACK')).toBe('etc_passwd');
    expect(sanitizeFilenameSegment('CON', 'FALLBACK')).toBe('_CON');
    expect(sanitizeFilenameSegment('NUL.txt', 'FALLBACK')).toBe('_NUL.txt');
    expect(sanitizeFilenameSegment('CMD:123/456?*<>', 'FALLBACK')).toBe('CMD_123_456');
    expect(sanitizeFilenameSegment('   ', 'FALLBACK')).toBe('FALLBACK');
    expect(formatFilenameAmount(1e21)).toBe('0.00');
  });

  it('construit le format FactuLocale_AAAA/AAAA-MM-JJ_NumeroCommande_Montant.pdf', () => {
    expect(buildSafeInvoicePath(makeScanned())).toBe(
      'FactuLocale_2026/2026-03-14_402-1234567-1234567_49.90.pdf'
    );
  });

  it('gère les collisions insensibles à la casse sans compter les lignes no_pdf', () => {
    const items = buildInvoiceQueueItems([
      makeScanned({ orderId: 'CMD-ABC', invoiceUrl: null }),
      makeScanned({ orderId: 'CMD-ABC', invoiceUrl: 'https://www.amazon.fr/inv/1' }),
      makeScanned({ orderId: 'cmd-abc', invoiceUrl: 'https://www.amazon.fr/inv/2' }),
    ]);

    expect(items[0].status).toBe('no_pdf');
    expect(items[1].targetFilename).toBe('FactuLocale_2026/2026-03-14_CMD-ABC_49.90.pdf');
    expect(items[2].targetFilename).toBe('FactuLocale_2026/2026-03-14_cmd-abc_49.90_2.pdf');
  });
});

describe('File séquentielle douce, interruption immédiate et sessionStorage', () => {
  it('interrompt immédiatement abortableSleep sur signal AbortController', async () => {
    const ctrl = new AbortController();
    const t0 = Date.now();
    setTimeout(() => ctrl.abort(), 20);
    await abortableSleep(5000, ctrl.signal);
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it('télécharge en séquence avec reprise idempotente et continue sur erreur non fatale', async () => {
    const items = buildInvoiceQueueItems([
      makeScanned({ orderId: '402-0000001-0000001' }),
      makeScanned({ orderId: '402-0000002-0000002' }),
      makeScanned({ orderId: '402-0000003-0000003' }),
    ]);
    items[0].status = 'done';

    const downloaded: string[] = [];
    const res = await runSequentialDownloadQueue(items, {
      minDelayMs: 0,
      maxDelayMs: 0,
      isPaused: () => false,
      isCancelled: () => false,
      sleepFn: async () => {},
      downloadItem: async (item) => {
        downloaded.push(item.orderId);
        if (item.orderId === '402-0000002-0000002') {
          return { ok: false, fatalSecurity: false, message: 'HTTP 500' };
        }
        return { ok: true };
      },
    });

    expect(res.status).toBe('completed');
    expect(downloaded).toEqual(['402-0000002-0000002', '402-0000003-0000003']);
    expect(items[1].status).toBe('error');
    expect(items[2].status).toBe('done');
  });

  it('s arrête immédiatement sur événement sécurité (CAPTCHA)', async () => {
    const items = buildInvoiceQueueItems([
      makeScanned({ orderId: '402-1111111-1111111' }),
      makeScanned({ orderId: '402-2222222-2222222' }),
      makeScanned({ orderId: '402-3333333-3333333' }),
    ]);

    const sleeps: number[] = [];
    let calls = 0;

    const res = await runSequentialDownloadQueue(items, {
      minDelayMs: 1500,
      maxDelayMs: 3000,
      isPaused: () => false,
      isCancelled: () => false,
      randomFn: () => 0.5,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      downloadItem: async () => {
        calls++;
        if (calls === 1) return { ok: true };
        return { ok: false, fatalSecurity: true, message: 'CAPTCHA détecté' };
      },
    });

    expect(sleeps).toEqual([2250]);
    expect(res.status).toBe('stopped_security');
    expect(items[0].status).toBe('done');
    expect(items[1].status).toBe('stopped_security');
    expect(items[2].status).toBe('pending');
  });

  it('filtre par période et génère index_factures.csv protégé contre la CSV injection', () => {
    const orders = [
      makeScanned({ orderId: '=EVIL-CMD', annee: 2026, mois: '03', amount: -45 }),
      makeScanned({ orderId: '402-5555555-5555555', annee: 2025, mois: '11', amount: 80 }),
    ];

    const filtered = filterScannedOrdersByPeriod(orders, '2026', '03');
    expect(filtered).toHaveLength(1);

    const items = buildInvoiceQueueItems(filtered);
    items[0].status = 'done';
    items[0].note = '+1+1';
    items[0].extraSavedFilenames = [
      'FactuLocale_2026/2026-03-14_EVIL-CMD_-45.00_2.pdf',
    ];

    const csv = exportInvoiceIndexCsv(items);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain("'=EVIL-CMD;");
    expect(csv).toContain(';-45,00;EUR;');
    expect(csv).toContain("'+1+1");
    expect(csv).toContain('FactuLocale_2026/2026-03-14_EVIL-CMD_-45.00_2.pdf');
  });

  it('assainit une session corrompue (status inconnu, javascript:, ../, NaN) sans planter l export CSV', () => {
    const restored = sanitizeQueueSnapshot({
      status: 'running',
      sourceLabel: 'www.amazon.fr',
      yearFilter: '2026',
      monthFilter: '03',
      securityMessage: '',
      items: [
        {
          id: 'inv-1',
          orderId: '402-1234567-1234567',
          dateIso: '2026-03-14',
          dateFr: '14/03/2026',
          annee: Number.NaN,
          mois: '99',
          amount: 49.9,
          currency: 'EUR',
          invoiceUrl: 'javascript:alert(1)',
          targetFilename: '../../evil.pdf',
          status: 'CORRUPTED_STATUS',
          note: '',
        },
      ],
    });

    expect(restored?.status).toBe('paused');
    expect(restored?.items[0].invoiceUrl).toBeNull();
    expect(restored?.items[0].status).toBe('no_pdf');
    expect(restored?.items[0].annee).toBeNull();
    expect(restored?.items[0].mois).toBe('');
    expect(restored?.items[0].targetFilename).toMatch(/^FactuLocale_SansDate\//);
    expect(() => exportInvoiceIndexCsv(restored!.items)).not.toThrow();
  });
});
