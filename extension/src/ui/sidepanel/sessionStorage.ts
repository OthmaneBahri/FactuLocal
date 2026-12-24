import { isSafeRelativeDownloadPath } from '../../background/security';
import { SUPPORTED_HOSTS } from '../../content/selectors.config';
import {
  buildSafeInvoicePath,
  type InvoiceItemStatus,
  type InvoiceQueueItem,
  type QueueSessionSnapshot,
  type ScannedOrder,
} from '../../core/downloadQueue';
import { isAllowedInvoiceUrl } from '../../core/pdfValidator';

const SESSION_KEY = 'amacompta_pdf_queue_session_v1';

const VALID_RUN_STATUSES = new Set([
  'idle',
  'running',
  'paused',
  'completed',
  'cancelled',
  'stopped_security',
]);

const VALID_ITEM_STATUSES = new Set<InvoiceItemStatus>([
  'pending',
  'downloading',
  'done',
  'no_pdf',
  'error',
  'stopped_security',
]);

const DEMO_URL_RE = /^demo:\/\/invoice-\d+$/;

function sanitizeInvoiceUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (DEMO_URL_RE.test(trimmed)) return trimmed;
  return isAllowedInvoiceUrl(trimmed, SUPPORTED_HOSTS) ? trimmed : null;
}

function sanitizeYear(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1990 && raw <= 2100) {
    return raw;
  }
  return null;
}

function sanitizeMonth(raw: unknown): string {
  return typeof raw === 'string' && /^(0[1-9]|1[0-2])$/.test(raw) ? raw : '';
}

function sanitizeScannedOrder(raw: unknown): ScannedOrder | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const it = raw as Record<string, unknown>;
  const orderId = typeof it.orderId === 'string' ? it.orderId : '';
  if (!orderId) return null;

  return {
    orderId,
    dateIso:
      typeof it.dateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(it.dateIso)
        ? it.dateIso
        : '',
    dateFr:
      typeof it.dateFr === 'string' && /^\d{2}\/\d{2}\/\d{4}$/.test(it.dateFr)
        ? it.dateFr
        : '',
    annee: sanitizeYear(it.annee),
    mois: sanitizeMonth(it.mois),
    amount:
      typeof it.amount === 'number' && Number.isFinite(it.amount) ? it.amount : 0,
    currency:
      typeof it.currency === 'string' && /^[A-Z]{3}$/.test(it.currency)
        ? it.currency
        : 'EUR',
    invoiceUrl: sanitizeInvoiceUrl(it.invoiceUrl),
    invoiceLabel:
      typeof it.invoiceLabel === 'string' ? it.invoiceLabel.slice(0, 40) : undefined,
  };
}

export function sanitizeQueueSnapshot(raw: unknown): QueueSessionSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.items)) return null;

  const rawStatus =
    typeof obj.status === 'string' && VALID_RUN_STATUSES.has(obj.status)
      ? (obj.status as QueueSessionSnapshot['status'])
      : 'paused';

  const restoredStatus = rawStatus === 'running' ? 'paused' : rawStatus;

  const safeItems: InvoiceQueueItem[] = [];
  for (const rawItem of obj.items) {
    const base = sanitizeScannedOrder(rawItem);
    if (!base) continue;
    const it = rawItem as Record<string, unknown>;

    const rawItemStatus =
      typeof it.status === 'string' &&
      VALID_ITEM_STATUSES.has(it.status as InvoiceItemStatus)
        ? (it.status as InvoiceItemStatus)
        : 'pending';

    let status: InvoiceItemStatus =
      rawItemStatus === 'downloading' ? 'pending' : rawItemStatus;
    if (!base.invoiceUrl && status !== 'done') {
      status = 'no_pdf';
    }

    const rawFilename = typeof it.targetFilename === 'string' ? it.targetFilename : '';
    const targetFilename = isSafeRelativeDownloadPath(rawFilename)
      ? rawFilename
      : buildSafeInvoicePath(base, 1);

    safeItems.push({
      ...base,
      id: typeof it.id === 'string' && it.id ? it.id.slice(0, 80) : `inv-${safeItems.length + 1}`,
      targetFilename,
      status,
      note: typeof it.note === 'string' ? it.note.slice(0, 200) : '',
    });
  }

  const rawOrders: ScannedOrder[] = Array.isArray(obj.rawOrders)
    ? obj.rawOrders
        .map(sanitizeScannedOrder)
        .filter((o): o is ScannedOrder => o !== null)
    : [];

  const yearFilter =
    typeof obj.yearFilter === 'string' &&
    (obj.yearFilter === 'all' || /^\d{4}$/.test(obj.yearFilter))
      ? obj.yearFilter
      : 'all';

  const monthFilter =
    typeof obj.monthFilter === 'string' &&
    (obj.monthFilter === 'all' || /^(0[1-9]|1[0-2])$/.test(obj.monthFilter))
      ? obj.monthFilter
      : 'all';

  return {
    status: restoredStatus,
    items: safeItems,
    rawOrders,
    sourceLabel: typeof obj.sourceLabel === 'string' ? obj.sourceLabel.slice(0, 120) : '',
    yearFilter,
    monthFilter,
    securityMessage:
      typeof obj.securityMessage === 'string' ? obj.securityMessage.slice(0, 300) : '',
    updatedAt:
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
        ? obj.updatedAt
        : Date.now(),
  };
}

function hasChromeSessionStorage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage !== 'undefined' &&
    typeof chrome.storage.session !== 'undefined'
  );
}

export async function loadQueueSession(): Promise<QueueSessionSnapshot | null> {
  try {
    if (hasChromeSessionStorage()) {
      const res = await chrome.storage.session.get(SESSION_KEY);
      return sanitizeQueueSnapshot(res[SESSION_KEY]);
    }
    if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
      const raw = window.sessionStorage.getItem(SESSION_KEY);
      return raw ? sanitizeQueueSnapshot(JSON.parse(raw)) : null;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveQueueSession(snapshot: QueueSessionSnapshot): Promise<void> {
  try {
    if (hasChromeSessionStorage()) {
      await chrome.storage.session.set({ [SESSION_KEY]: snapshot });
      return;
    }
    if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(snapshot));
    }
  } catch {
    // Stockage de session indisponible : la file reste active en mémoire tant que le panneau est ouvert.
  }
}
