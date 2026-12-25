import { formatNumericCell, sanitizeCsvTextCell } from './csvExporter';

export interface ScannedOrder {
  orderId: string;
  dateIso: string; // AAAA-MM-JJ ou ''
  dateFr: string; // JJ/MM/AAAA ou ''
  annee: number | null;
  mois: string; // '01'..'12' ou ''
  amount: number;
  currency: string;
  invoiceUrl: string | null;
  invoiceLabel?: string;
}

export type InvoiceItemStatus =
  | 'pending'
  | 'downloading'
  | 'done'
  | 'no_pdf'
  | 'error'
  | 'stopped_security';

export interface InvoiceQueueItem extends ScannedOrder {
  id: string;
  targetFilename: string;
  /** Fichiers PDF additionnels téléchargés depuis un popover multi-factures */
  extraSavedFilenames?: string[];
  status: InvoiceItemStatus;
  note: string;
}

export type QueueRunStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'stopped_security';

export interface QueueSessionSnapshot {
  status: QueueRunStatus;
  items: InvoiceQueueItem[];
  rawOrders: ScannedOrder[];
  sourceLabel: string;
  yearFilter: string;
  monthFilter: string;
  securityMessage: string;
  updatedAt: number;
}

export const WINDOWS_RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

const MAX_SEGMENT_LENGTH = 64;
const MAX_SAFE_AMOUNT = 1e12;

export function sanitizeFilenameSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\.\.+/g, '_')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, MAX_SEGMENT_LENGTH);

  if (!cleaned) return fallback;

  const baseUpper = cleaned.split('.')[0].toUpperCase();
  if (WINDOWS_RESERVED_NAMES.has(baseUpper)) {
    return `_${cleaned}`;
  }
  return cleaned;
}

export function formatFilenameAmount(amount: number): string {
  const finite =
    Number.isFinite(amount) && Math.abs(amount) <= MAX_SAFE_AMOUNT ? amount : 0;
  const safe = Math.round(finite * 100) / 100;
  return (Object.is(safe, -0) ? 0 : safe).toFixed(2);
}

/**
 * Construit le chemin relatif sûr :
 * FactuLocale_<Année>/AAAA-MM-JJ_NumeroCommande_Montant.pdf (avec suffixe optionnel _2, _3...).
 */
export function buildSafeInvoicePath(
  order: Pick<ScannedOrder, 'dateIso' | 'annee' | 'orderId' | 'amount'>,
  duplicateIndex = 1
): string {
  const yearFolder =
    order.annee !== null &&
    Number.isInteger(order.annee) &&
    order.annee >= 1990 &&
    order.annee <= 2100
      ? String(order.annee)
      : 'SansDate';

  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(order.dateIso)
    ? order.dateIso
    : '0000-00-00';

  const safeOrderId = sanitizeFilenameSegment(order.orderId, 'SANS_NUMERO');
  const safeAmount = formatFilenameAmount(order.amount);
  const suffix = duplicateIndex > 1 ? `_${duplicateIndex}` : '';

  return `FactuLocale_${yearFolder}/${safeDate}_${safeOrderId}_${safeAmount}${suffix}.pdf`;
}

/**
 * Transforme une liste de commandes scannées en file de téléchargement avec
 * noms de fichiers déterministes, insensibles à la casse (Windows/macOS) et
 * sans décalage dû aux lignes 'no_pdf'.
 */
export function buildInvoiceQueueItems(orders: ScannedOrder[]): InvoiceQueueItem[] {
  const usedPathsLower = new Set<string>();

  return orders.map((order, idx) => {
    const hasUrl = Boolean(order.invoiceUrl && order.invoiceUrl.trim());
    let targetFilename = buildSafeInvoicePath(order, 1);

    if (hasUrl) {
      let attempt = 1;
      while (usedPathsLower.has(targetFilename.toLowerCase())) {
        attempt++;
        targetFilename = buildSafeInvoicePath(order, attempt);
      }
      usedPathsLower.add(targetFilename.toLowerCase());
    }

    return {
      ...order,
      id: `inv-${idx + 1}-${sanitizeFilenameSegment(order.orderId, String(idx + 1))}`,
      targetFilename,
      status: hasUrl ? 'pending' : 'no_pdf',
      note: hasUrl ? '' : 'Aucun lien de facture PDF trouvé sur la page',
    };
  });
}

export function filterScannedOrdersByPeriod(
  orders: ScannedOrder[],
  year: string,
  month: string
): ScannedOrder[] {
  return orders.filter((order) => {
    if (year !== 'all' && String(order.annee ?? '') !== year) {
      return false;
    }
    if (month !== 'all' && order.mois !== month) {
      return false;
    }
    return true;
  });
}

export type SingleDownloadOutcome =
  | { ok: true; note?: string }
  | { ok: false; fatalSecurity: boolean; message: string };

export interface QueueExecutionOptions {
  minDelayMs?: number;
  maxDelayMs?: number;
  signal?: AbortSignal;
  isPaused: () => boolean;
  isCancelled: () => boolean;
  downloadItem: (item: InvoiceQueueItem, signal?: AbortSignal) => Promise<SingleDownloadOutcome>;
  onStateChange?: (
    items: InvoiceQueueItem[],
    status: QueueRunStatus,
    securityMessage: string
  ) => Promise<void> | void;
  randomFn?: () => number;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function computeHumanDelayMs(
  minDelayMs: number,
  maxDelayMs: number,
  randomFn: () => number = Math.random
): number {
  const min = Math.max(0, Math.min(minDelayMs, maxDelayMs));
  const max = Math.max(min, maxDelayMs);
  return Math.round(min + randomFn() * (max - min));
}

/**
 * Exécute la file strictement en séquence (1 PDF à la fois) avec délai humain
 * immédiatement interruptible par Pause/Arrêter, reprise idempotente et arrêt sécurité.
 */
export async function runSequentialDownloadQueue(
  items: InvoiceQueueItem[],
  options: QueueExecutionOptions
): Promise<{ status: QueueRunStatus; securityMessage: string }> {
  const minDelayMs = options.minDelayMs ?? 1500;
  const maxDelayMs = options.maxDelayMs ?? 3000;
  const randomFn = options.randomFn ?? Math.random;
  const sleepFn = options.sleepFn ?? abortableSleep;

  let processedAnyDownload = false;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];

    if (item.status === 'done' || item.status === 'no_pdf') {
      continue;
    }

    if (options.isCancelled()) {
      await options.onStateChange?.(items, 'cancelled', '');
      return { status: 'cancelled', securityMessage: '' };
    }

    if (options.isPaused()) {
      await options.onStateChange?.(items, 'paused', '');
      return { status: 'paused', securityMessage: '' };
    }

    if (processedAnyDownload) {
      const delay = computeHumanDelayMs(minDelayMs, maxDelayMs, randomFn);
      await sleepFn(delay, options.signal);

      if (options.isCancelled()) {
        await options.onStateChange?.(items, 'cancelled', '');
        return { status: 'cancelled', securityMessage: '' };
      }
      if (options.isPaused()) {
        await options.onStateChange?.(items, 'paused', '');
        return { status: 'paused', securityMessage: '' };
      }
    }

    item.status = 'downloading';
    item.note = 'Téléchargement en cours...';
    await options.onStateChange?.(items, 'running', '');

    processedAnyDownload = true;

    let outcome: SingleDownloadOutcome;
    try {
      outcome = await options.downloadItem(item, options.signal);
    } catch (err) {
      if (options.isCancelled()) {
        item.status = 'pending';
        item.note = 'Annulé par l’utilisateur';
        await options.onStateChange?.(items, 'cancelled', '');
        return { status: 'cancelled', securityMessage: '' };
      }
      if (options.isPaused()) {
        item.status = 'pending';
        item.note = 'Mis en pause';
        await options.onStateChange?.(items, 'paused', '');
        return { status: 'paused', securityMessage: '' };
      }
      outcome = {
        ok: false,
        fatalSecurity: false,
        message:
          err instanceof Error
            ? err.message
            : 'Erreur inattendue lors du téléchargement.',
      };
    }

    if (outcome.ok) {
      item.status = 'done';
      item.note = outcome.note ?? 'Téléchargé';
      await options.onStateChange?.(items, 'running', '');
    } else if (outcome.fatalSecurity) {
      item.status = 'stopped_security';
      item.note = outcome.message;
      await options.onStateChange?.(items, 'stopped_security', outcome.message);
      return { status: 'stopped_security', securityMessage: outcome.message };
    } else {
      item.status = 'error';
      item.note = outcome.message;
      await options.onStateChange?.(items, 'running', '');
    }
  }

  await options.onStateChange?.(items, 'completed', '');
  return { status: 'completed', securityMessage: '' };
}

function escapeSemicolonCell(value: string): string {
  if (
    value.includes(';') ||
    value.includes('"') ||
    value.includes('\n') ||
    value.includes('\r')
  ) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatQueueStatusLabel(status: InvoiceItemStatus): string {
  switch (status) {
    case 'done':
      return 'Téléchargé';
    case 'pending':
      return 'En attente';
    case 'downloading':
      return 'En cours';
    case 'no_pdf':
      return 'Sans PDF';
    case 'error':
      return 'Erreur';
    case 'stopped_security':
      return 'Arrêt sécurité';
    default:
      return 'En attente';
  }
}

export function exportInvoiceIndexCsv(items: InvoiceQueueItem[]): string {
  const headers = [
    'Date',
    'Année',
    'Mois',
    'Numéro de commande',
    'Montant',
    'Devise',
    'Statut',
    'Fichier PDF',
    'Note',
  ];

  const lines: string[] = [headers.map(escapeSemicolonCell).join(';')];

  for (const item of items) {
    const savedFiles =
      item.status === 'done'
        ? [item.targetFilename, ...(item.extraSavedFilenames ?? [])]
        : [''];

    for (const pdfColumn of savedFiles) {
      const cells = [
        sanitizeCsvTextCell(item.dateFr),
        item.annee !== null ? formatNumericCell(item.annee, 'fr-excel', 0) : '',
        sanitizeCsvTextCell(item.mois),
        sanitizeCsvTextCell(item.orderId),
        formatNumericCell(item.amount, 'fr-excel', 2),
        sanitizeCsvTextCell(item.currency),
        formatQueueStatusLabel(item.status),
        sanitizeCsvTextCell(pdfColumn),
        sanitizeCsvTextCell(item.note),
      ];
      lines.push(cells.map(escapeSemicolonCell).join(';'));
    }
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
