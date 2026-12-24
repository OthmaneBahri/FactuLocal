import '../cleaner/styles.css';
import { SUPPORTED_HOSTS } from '../../content/selectors.config';
import type { ScanPageResult } from '../../content/orderScanner';
import {
  buildInvoiceQueueItems,
  exportInvoiceIndexCsv,
  filterScannedOrdersByPeriod,
  runSequentialDownloadQueue,
  type InvoiceQueueItem,
  type QueueRunStatus,
  type ScannedOrder,
  type SingleDownloadOutcome,
} from '../../core/downloadQueue';
import {
  extractPdfUrlsFromInvoiceHtml,
  hasPdfMagicBytes,
  isAllowedInvoiceUrl,
  MAX_PDF_BYTES,
  validatePdfHeadersPrecheck,
  validatePdfHttpResponse,
} from '../../core/pdfValidator';
import { loadQueueSession, saveQueueSession } from './sessionStorage';

const FETCH_TIMEOUT_MS = 20_000;
const DOWNLOAD_COMPLETE_TIMEOUT_MS = 30_000;

const DEMO_ORDERS: ScannedOrder[] = [
  {
    orderId: '402-1048291-5521001',
    dateIso: '2026-01-12',
    dateFr: '12/01/2026',
    annee: 2026,
    mois: '01',
    amount: 349.9,
    currency: 'EUR',
    invoiceUrl: 'demo://invoice-1',
  },
  {
    orderId: '402-3319482-7741005',
    dateIso: '2026-03-04',
    dateFr: '04/03/2026',
    annee: 2026,
    mois: '03',
    amount: 169.5,
    currency: 'EUR',
    invoiceUrl: 'demo://invoice-2',
    invoiceLabel: 'Facture 1/2',
  },
  {
    orderId: '402-3319482-7741005',
    dateIso: '2026-03-04',
    dateFr: '04/03/2026',
    annee: 2026,
    mois: '03',
    amount: 169.5,
    currency: 'EUR',
    invoiceUrl: 'demo://invoice-3',
    invoiceLabel: 'Facture 2/2',
  },
  {
    orderId: '402-9988776-1122334',
    dateIso: '2026-03-19',
    dateFr: '19/03/2026',
    annee: 2026,
    mois: '03',
    amount: 9.99,
    currency: 'EUR',
    invoiceUrl: null,
  },
];

let rawScannedOrders: ScannedOrder[] = [];
let queueItems: InvoiceQueueItem[] = [];
let queueStatus: QueueRunStatus = 'idle';
let sourceLabel = '';
let isDemoMode = false;
let pauseRequested = false;
let cancelRequested = false;
let securityAlertText = '';
let activeRunController: AbortController | null = null;

function mustGet<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément DOM introuvable : #${id}`);
  return el as T;
}

const dom = {
  btnOpenCleaner: mustGet<HTMLButtonElement>('btn-open-cleaner'),
  alertBanner: mustGet<HTMLElement>('alert-banner'),
  btnLoadDemo: mustGet<HTMLButtonElement>('btn-load-demo'),
  yearSelect: mustGet<HTMLSelectElement>('sp-year'),
  monthSelect: mustGet<HTMLSelectElement>('sp-month'),
  btnScanPage: mustGet<HTMLButtonElement>('btn-scan-page'),
  queuePanel: mustGet<HTMLElement>('queue-panel'),
  sourceLabel: mustGet<HTMLElement>('source-label'),
  statusPill: mustGet<HTMLElement>('queue-status-pill'),
  progressLabel: mustGet<HTMLElement>('progress-label'),
  missingPdfLabel: mustGet<HTMLElement>('missing-pdf-label'),
  progressBar: mustGet<HTMLElement>('progress-bar'),
  btnStart: mustGet<HTMLButtonElement>('btn-start-queue'),
  btnPause: mustGet<HTMLButtonElement>('btn-pause-queue'),
  btnCancel: mustGet<HTMLButtonElement>('btn-cancel-queue'),
  btnExportIndex: mustGet<HTMLButtonElement>('btn-export-index'),
  invoiceList: mustGet<HTMLUListElement>('invoice-list'),
};

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showAlert(
  kind: 'info' | 'warning' | 'error' | 'success' | 'none',
  message = ''
): void {
  if (kind === 'none' || !message) {
    dom.alertBanner.classList.add('hidden');
    dom.alertBanner.textContent = '';
    return;
  }

  const palette: Record<'info' | 'warning' | 'error' | 'success', string> = {
    info: 'rounded-xl border border-blue-200 bg-blue-50 text-blue-900 px-3 py-2.5 text-xs leading-relaxed',
    warning:
      'rounded-xl border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2.5 text-xs leading-relaxed',
    error:
      'rounded-xl border border-rose-200 bg-rose-50 text-rose-900 px-3 py-2.5 text-xs leading-relaxed',
    success:
      'rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 px-3 py-2.5 text-xs leading-relaxed',
  };

  dom.alertBanner.className = palette[kind];
  dom.alertBanner.textContent = message;
}

function persistState(): Promise<void> {
  return saveQueueSession({
    status: queueStatus,
    items: queueItems,
    rawOrders: rawScannedOrders,
    sourceLabel,
    yearFilter: dom.yearSelect.value,
    monthFilter: dom.monthSelect.value,
    securityMessage: securityAlertText,
    updatedAt: Date.now(),
  });
}

function itemBadge(item: InvoiceQueueItem): HTMLElement {
  switch (item.status) {
    case 'done':
      return createEl(
        'span',
        'shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700',
        'Téléchargé'
      );
    case 'downloading':
      return createEl(
        'span',
        'shrink-0 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700',
        'En cours…'
      );
    case 'no_pdf':
      return createEl(
        'span',
        'shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500',
        'Sans PDF'
      );
    case 'stopped_security':
      return createEl(
        'span',
        'shrink-0 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700',
        'Arrêt sécurité'
      );
    case 'error':
      return createEl(
        'span',
        'shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800',
        'Erreur'
      );
    default:
      return createEl(
        'span',
        'shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600',
        'En attente'
      );
  }
}

function renderQueue(): void {
  if (queueItems.length === 0) {
    dom.queuePanel.classList.add('hidden');
    return;
  }

  dom.queuePanel.classList.remove('hidden');
  dom.sourceLabel.textContent = sourceLabel || 'Commandes détectées';

  const downloadable = queueItems.filter((i) => i.status !== 'no_pdf');
  const doneCount = downloadable.filter((i) => i.status === 'done').length;
  const errorCount = downloadable.filter((i) => i.status === 'error').length;
  const noPdfCount = queueItems.length - downloadable.length;
  const remaining = downloadable.filter(
    (i) => i.status === 'pending' || i.status === 'error' || i.status === 'stopped_security'
  ).length;
  const pendingOnly = downloadable.filter(
    (i) => i.status === 'pending' || i.status === 'stopped_security'
  ).length;

  const pct =
    downloadable.length > 0 ? Math.round((doneCount / downloadable.length) * 100) : 0;

  dom.progressLabel.textContent = `${doneCount} / ${downloadable.length} PDF téléchargé(s)`;
  dom.missingPdfLabel.textContent =
    noPdfCount > 0 ? `${noPdfCount} sans PDF` : '';
  dom.progressBar.style.width = `${pct}%`;

  const statusMeta: Record<QueueRunStatus, { text: string; cls: string }> = {
    idle: { text: 'Prêt', cls: 'bg-slate-100 text-slate-700' },
    running: { text: 'En cours', cls: 'bg-blue-100 text-blue-700' },
    paused: { text: 'En pause', cls: 'bg-amber-100 text-amber-800' },
    completed:
      errorCount > 0
        ? { text: `Terminé (${errorCount} err.)`, cls: 'bg-amber-100 text-amber-800' }
        : { text: 'Terminé', cls: 'bg-emerald-100 text-emerald-800' },
    cancelled: { text: 'Arrêté', cls: 'bg-slate-200 text-slate-700' },
    stopped_security: { text: 'Arrêt sécurité', cls: 'bg-rose-100 text-rose-700' },
  };
  const pill = statusMeta[queueStatus];
  dom.statusPill.textContent = pill.text;
  dom.statusPill.className = `shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${pill.cls}`;

  const isRunning = queueStatus === 'running';
  dom.btnStart.classList.toggle('hidden', isRunning);

  if (pendingOnly === 0 && errorCount > 0) {
    dom.btnStart.textContent = `Réessayer les erreurs (${errorCount})`;
  } else if (queueStatus === 'paused' || queueStatus === 'stopped_security') {
    dom.btnStart.textContent = `Reprendre (${remaining})`;
  } else if (isDemoMode) {
    dom.btnStart.textContent = `Simuler le téléchargement (${remaining})`;
  } else {
    dom.btnStart.textContent = `Télécharger les PDF (${remaining})`;
  }
  dom.btnStart.disabled = remaining === 0;

  dom.btnPause.classList.toggle('hidden', !isRunning);
  dom.btnCancel.classList.toggle('hidden', !isRunning);
  dom.btnScanPage.disabled = isRunning;
  dom.btnLoadDemo.disabled = isRunning;
  dom.yearSelect.disabled = isRunning;
  dom.monthSelect.disabled = isRunning;
  dom.btnExportIndex.disabled = queueItems.length === 0;

  dom.invoiceList.replaceChildren();
  const frag = document.createDocumentFragment();

  for (const item of queueItems) {
    const li = createEl('li', 'py-2 space-y-0.5');
    const topRow = createEl('div', 'flex items-center justify-between gap-2');
    const title = item.invoiceLabel
      ? `${item.orderId} · ${item.invoiceLabel}`
      : item.orderId;
    topRow.appendChild(
      createEl('span', 'font-mono text-[11px] font-semibold text-slate-800 truncate', title)
    );
    topRow.appendChild(itemBadge(item));
    li.appendChild(topRow);

    const metaRow = createEl(
      'div',
      'flex items-center justify-between text-[11px] text-slate-500'
    );
    metaRow.appendChild(createEl('span', '', item.dateFr || 'Date inconnue'));
    metaRow.appendChild(
      createEl(
        'span',
        'font-medium text-slate-700',
        `${item.amount.toFixed(2).replace('.', ',')} ${item.currency}`
      )
    );
    li.appendChild(metaRow);

    const fileRow = createEl(
      'p',
      'font-mono text-[10px] text-slate-400 break-all',
      item.status === 'no_pdf' ? item.note : item.targetFilename
    );
    fileRow.title = item.status === 'no_pdf' ? item.note : item.targetFilename;
    li.appendChild(fileRow);

    if ((item.status === 'error' || item.status === 'stopped_security') && item.note) {
      li.appendChild(
        createEl(
          'p',
          item.status === 'stopped_security'
            ? 'text-[10px] text-rose-700 leading-snug'
            : 'text-[10px] text-amber-800 leading-snug',
          item.note
        )
      );
    }

    frag.appendChild(li);
  }

  dom.invoiceList.appendChild(frag);
}

function rebuildQueueFromRawOrders(): void {
  const doneByFilename = new Map<string, InvoiceQueueItem>();
  for (const prev of queueItems) {
    if (prev.status === 'done') {
      doneByFilename.set(prev.targetFilename, prev);
    }
  }

  const filtered = filterScannedOrdersByPeriod(
    rawScannedOrders,
    dom.yearSelect.value,
    dom.monthSelect.value
  );
  queueItems = buildInvoiceQueueItems(filtered).map((item) => {
    const prevDone = doneByFilename.get(item.targetFilename);
    return prevDone ? { ...item, status: 'done', note: prevDone.note } : item;
  });
  queueStatus = 'idle';
  securityAlertText = '';

  if (rawScannedOrders.length > 0 && queueItems.length === 0) {
    showAlert(
      'info',
      'Aucune commande trouvée pour cette période sur cette page. Changez le mois/l’année ou passez à la page suivante.'
    );
  } else if (queueItems.length > 0 && !isDemoMode) {
    showAlert(
      'success',
      `${queueItems.length} entrée(s) prête(s) pour la période choisie. Vérifiez l’aperçu puis lancez le téléchargement.`
    );
  }
  renderQueue();
  void persistState();
}

function syncYearOptions(orders: ScannedOrder[], preferredYear?: string): void {
  const years = Array.from(
    new Set(orders.map((o) => o.annee).filter((y): y is number => y !== null))
  ).sort((a, b) => b - a);

  const target = preferredYear ?? dom.yearSelect.value;
  dom.yearSelect.replaceChildren();
  const optAll = createEl('option', '', 'Toutes');
  optAll.value = 'all';
  dom.yearSelect.appendChild(optAll);

  for (const year of years) {
    const opt = createEl('option', '', String(year));
    opt.value = String(year);
    dom.yearSelect.appendChild(opt);
  }
  dom.yearSelect.value = years.some((y) => String(y) === target) ? target : 'all';
}

function sendBlobDownloadToWorker(
  blob: Blob,
  filename: string
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const blobUrl = URL.createObjectURL(blob);
    let settled = false;

    const finish = (res: { ok: boolean; error?: string }): void => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(blobUrl);
      resolve(res);
    };

    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename.split('/').pop() ?? filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => finish({ ok: true }), 1500);
      return;
    }

    chrome.runtime.sendMessage(
      { type: 'DOWNLOAD_BLOB_FILE', blobUrl, filename },
      (response: { ok?: boolean; downloadId?: number; error?: string } | undefined) => {
        if (chrome.runtime.lastError || !response?.ok) {
          finish({
            ok: false,
            error:
              chrome.runtime.lastError?.message ??
              response?.error ??
              'Téléchargement local refusé.',
          });
          return;
        }

        const downloadId = response.downloadId;
        if (typeof downloadId === 'number' && chrome.downloads?.onChanged) {
          const onChanged = (delta: chrome.downloads.DownloadDelta): void => {
            if (delta.id !== downloadId) return;
            const state = delta.state?.current;
            if (state === 'complete') {
              clearTimeout(timer);
              chrome.downloads.onChanged.removeListener(onChanged);
              finish({ ok: true });
            } else if (state === 'interrupted') {
              clearTimeout(timer);
              chrome.downloads.onChanged.removeListener(onChanged);
              finish({
                ok: false,
                error: delta.error?.current
                  ? `Écriture disque interrompue (${delta.error.current}).`
                  : 'Écriture disque interrompue.',
              });
            }
          };

          const timer = setTimeout(() => {
            chrome.downloads.onChanged.removeListener(onChanged);
            finish({ ok: false, error: 'Délai dépassé lors de l’écriture du PDF sur le disque.' });
          }, DOWNLOAD_COMPLETE_TIMEOUT_MS);

          chrome.downloads.onChanged.addListener(onChanged);
        } else {
          setTimeout(() => finish({ ok: true }), 2000);
        }
      }
    );
  });
}

async function readBoundedResponseBytes(
  response: Response,
  expectPdfEarly: boolean
): Promise<{ ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; reason: 'too_large' | 'not_pdf' }> {
  if (!response.body) {
    const buf = await response.arrayBuffer();
    if (buf.byteLength > MAX_PDF_BYTES) return { ok: false, reason: 'too_large' };
    return { ok: true, bytes: new Uint8Array(buf) };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let checkedHeader = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      total += value.byteLength;
      if (total > MAX_PDF_BYTES) {
        await reader.cancel();
        return { ok: false, reason: 'too_large' };
      }
      chunks.push(value);

      if (expectPdfEarly && !checkedHeader && total >= 5) {
        checkedHeader = true;
        const head = new Uint8Array(5);
        let offset = 0;
        for (const c of chunks) {
          const take = Math.min(5 - offset, c.byteLength);
          head.set(c.subarray(0, take), offset);
          offset += take;
          if (offset >= 5) break;
        }
        if (!hasPdfMagicBytes(head)) {
          await reader.cancel();
          return { ok: false, reason: 'not_pdf' };
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(new ArrayBuffer(total));
  let pos = 0;
  for (const c of chunks) {
    combined.set(c, pos);
    pos += c.byteLength;
  }
  return { ok: true, bytes: combined };
}

async function fetchAndValidatePdf(
  url: string,
  runSignal?: AbortSignal,
  allowPopoverHop = true
): Promise<
  | { ok: true; pdfBytes: Uint8Array<ArrayBuffer>; extraUrls?: string[] }
  | { ok: false; fatalSecurity: boolean; message: string }
> {
  if (!isAllowedInvoiceUrl(url, SUPPORTED_HOSTS)) {
    return {
      ok: false,
      fatalSecurity: true,
      message: 'URL de facture hors domaine autorisé bloquée.',
    };
  }

  const fetchController = new AbortController();
  const timeoutId = setTimeout(() => fetchController.abort(), FETCH_TIMEOUT_MS);
  const onRunAbort = (): void => fetchController.abort();
  runSignal?.addEventListener('abort', onRunAbort, { once: true });

  let response: Response;
  try {
    response = await fetch(url, {
      credentials: 'include',
      redirect: 'follow',
      signal: fetchController.signal,
    });
  } catch (err) {
    clearTimeout(timeoutId);
    runSignal?.removeEventListener('abort', onRunAbort);
    if (runSignal?.aborted) {
      throw err;
    }
    return {
      ok: false,
      fatalSecurity: false,
      message: 'Délai réseau dépassé (20 s) ou erreur de connexion.',
    };
  }

  const contentType = response.headers.get('content-type') ?? '';
  const finalUrl = response.url || url;

  const precheck = validatePdfHeadersPrecheck({
    status: response.status,
    finalUrl,
    contentType,
    contentLengthHeader: response.headers.get('content-length'),
    allowedHosts: SUPPORTED_HOSTS,
  });

  if (!precheck.ok) {
    clearTimeout(timeoutId);
    runSignal?.removeEventListener('abort', onRunAbort);
    void response.body?.cancel();
    const isFatal =
      precheck.reason === 'captcha_or_login' ||
      precheck.reason === 'rate_limited' ||
      precheck.reason === 'untrusted_url';
    return { ok: false, fatalSecurity: isFatal, message: precheck.message };
  }

  const isHtmlContentType = /text\/html|application\/xhtml/i.test(contentType);
  let bodyResult:
    | { ok: true; bytes: Uint8Array<ArrayBuffer> }
    | { ok: false; reason: 'too_large' | 'not_pdf' };
  try {
    bodyResult = await readBoundedResponseBytes(response, !isHtmlContentType);
  } finally {
    clearTimeout(timeoutId);
    runSignal?.removeEventListener('abort', onRunAbort);
  }

  if (!bodyResult.ok) {
    return {
      ok: false,
      fatalSecurity: false,
      message:
        bodyResult.reason === 'too_large'
          ? 'Fichier ignoré : taille supérieure à la limite locale de 20 Mo.'
          : 'Fichier rejeté : en-tête binaire %PDF- absent (fichier non PDF).',
    };
  }

  const check = validatePdfHttpResponse({
    status: response.status,
    finalUrl,
    contentType,
    bodyBytes: bodyResult.bytes,
    allowedHosts: SUPPORTED_HOSTS,
  });

  if (!check.ok) {
    // 1 saut max : si le lien est le menu popover HTML "Facture" d'Amazon, extraire le vrai lien PDF
    if (allowPopoverHop && isHtmlContentType && check.reason === 'not_pdf') {
      const htmlText = new TextDecoder('utf-8', { fatal: false }).decode(bodyResult.bytes);
      const pdfLinks = extractPdfUrlsFromInvoiceHtml(htmlText, finalUrl, SUPPORTED_HOSTS);
      if (pdfLinks.length > 0) {
        const resolved = await fetchAndValidatePdf(pdfLinks[0], runSignal, false);
        if (resolved.ok && pdfLinks.length > 1) {
          return { ...resolved, extraUrls: pdfLinks.slice(1) };
        }
        return resolved;
      }
    }

    const isFatal =
      check.reason === 'captcha_or_login' ||
      check.reason === 'rate_limited' ||
      check.reason === 'untrusted_url';
    return { ok: false, fatalSecurity: isFatal, message: check.message };
  }

  return { ok: true, pdfBytes: bodyResult.bytes };
}

async function downloadRealInvoice(
  item: InvoiceQueueItem,
  runSignal?: AbortSignal
): Promise<SingleDownloadOutcome> {
  if (!item.invoiceUrl) {
    return { ok: false, fatalSecurity: false, message: 'URL de facture absente.' };
  }

  if (isDemoMode && item.invoiceUrl.startsWith('demo://')) {
    return { ok: true, note: 'Simulé (mode démo local)' };
  }

  const fetched = await fetchAndValidatePdf(item.invoiceUrl, runSignal, true);
  if (!fetched.ok) {
    return fetched;
  }

  const pdfBlob = new Blob([fetched.pdfBytes], { type: 'application/pdf' });
  const saved = await sendBlobDownloadToWorker(pdfBlob, item.targetFilename);
  if (!saved.ok) {
    return {
      ok: false,
      fatalSecurity: false,
      message: saved.error ?? 'Échec lors de l’enregistrement local.',
    };
  }

  // Si la commande contenait plusieurs PDF dans son menu Facture, les enregistrer aussi (_2.pdf, _3.pdf...)
  let extraSaved = 0;
  if (fetched.extraUrls && fetched.extraUrls.length > 0) {
    for (let i = 0; i < fetched.extraUrls.length; i++) {
      if (runSignal?.aborted) break;
      const extraFetched = await fetchAndValidatePdf(fetched.extraUrls[i], runSignal, false);
      if (!extraFetched.ok) continue;
      const extraFilename = item.targetFilename.replace(/\.pdf$/i, `_${i + 2}.pdf`);
      const extraBlob = new Blob([extraFetched.pdfBytes], { type: 'application/pdf' });
      const extraRes = await sendBlobDownloadToWorker(extraBlob, extraFilename);
      if (extraRes.ok) extraSaved++;
    }
  }

  return {
    ok: true,
    note:
      extraSaved > 0
        ? `Enregistré (+${extraSaved} facture(s) supplémentaire(s))`
        : 'Enregistré dans Téléchargements',
  };
}

async function scanActiveTab(): Promise<void> {
  if (queueStatus === 'running') return;
  showAlert('info', 'Analyse locale de la page de commandes en cours...');

  if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
    showAlert(
      'warning',
      'Le scan d’onglet nécessite l’extension chargée dans Chrome ou Edge. Utilisez « Aperçu démo » pour tester l’interface ici.'
    );
    return;
  }

  try {
    const [activeTab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });

    if (!activeTab?.id) {
      showAlert('warning', 'Aucun onglet actif trouvé dans cette fenêtre.');
      return;
    }

    if (!activeTab.url) {
      showAlert(
        'warning',
        'Cet onglet n’est pas sur amazon.fr ou amazon.com. Ouvrez votre page « Vos commandes » puis relancez le scan.'
      );
      return;
    }

    const result = (await chrome.tabs.sendMessage(activeTab.id, {
      type: 'SCAN_ORDERS_PAGE',
    })) as ScanPageResult | undefined;

    if (!result) {
      showAlert(
        'warning',
        'Ouvrez votre page « Vos commandes » sur amazon.fr ou amazon.com (ou rechargez l’onglet avec F5), puis relancez le scan.'
      );
      return;
    }

    if (!result.ok) {
      const alertKind =
        result.reason === 'captcha_detected' || result.reason === 'login_required'
          ? 'error'
          : 'warning';
      showAlert(alertKind, result.message);
      return;
    }

    isDemoMode = false;
    rawScannedOrders = result.orders;
    sourceLabel = `${result.domain} (${result.orders.length} détectées)`;
    syncYearOptions(rawScannedOrders);
    rebuildQueueFromRawOrders();

    if (result.orders.length === 0) {
      showAlert(
        'warning',
        'Aucune carte de commande trouvée sur cette page. Vérifiez que vous êtes bien sur l’historique de commandes.'
      );
    }
  } catch {
    showAlert(
      'warning',
      'Lecteur non actif sur cet onglet : ouvrez « Vos commandes » (amazon.fr ou amazon.com) et rechargez la page (F5).'
    );
  }
}

async function startOrResumeQueue(): Promise<void> {
  if (queueItems.length === 0 || queueStatus === 'running') return;

  for (const item of queueItems) {
    if (item.status === 'stopped_security' || item.status === 'error') {
      item.status = 'pending';
      item.note = '';
    }
  }

  pauseRequested = false;
  cancelRequested = false;
  activeRunController = new AbortController();
  queueStatus = 'running';
  securityAlertText = '';
  showAlert('none');
  renderQueue();

  const result = await runSequentialDownloadQueue(queueItems, {
    minDelayMs: isDemoMode ? 250 : 1500,
    maxDelayMs: isDemoMode ? 450 : 3000,
    signal: activeRunController.signal,
    isPaused: () => pauseRequested,
    isCancelled: () => cancelRequested,
    downloadItem: downloadRealInvoice,
    onStateChange: async (_items, status, secMsg) => {
      queueStatus = status;
      securityAlertText = secMsg;
      renderQueue();
      await persistState();
    },
  });

  activeRunController = null;
  queueStatus = result.status;
  securityAlertText = result.securityMessage;
  renderQueue();
  await persistState();

  const errorCount = queueItems.filter((i) => i.status === 'error').length;

  if (result.status === 'stopped_security') {
    showAlert(
      'error',
      `Arrêt de sécurité : ${result.securityMessage} Les factures déjà téléchargées sont conservées.`
    );
  } else if (result.status === 'completed' && errorCount > 0) {
    showAlert(
      'warning',
      `Collecte terminée avec ${errorCount} erreur(s). Consultez le détail ci-dessous ou cliquez sur Réessayer.`
    );
  } else if (result.status === 'completed') {
    showAlert(
      'success',
      'Collecte terminée ! Vous pouvez maintenant exporter index_factures.csv pour votre comptabilité.'
    );
  } else if (result.status === 'paused') {
    showAlert('info', 'File mise en pause. Vous pourrez reprendre sans doublon.');
  }
}

function exportIndexCsv(): void {
  if (queueItems.length === 0) return;
  const csv = exportInvoiceIndexCsv(queueItems);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'index_factures.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

// Événements
dom.btnOpenCleaner.addEventListener('click', () => {
  if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
    chrome.runtime.sendMessage({ type: 'OPEN_CLEANER_TAB' });
  } else {
    window.open('./cleaner.html', '_blank', 'noopener');
  }
});

dom.btnLoadDemo.addEventListener('click', () => {
  if (queueStatus === 'running') return;
  isDemoMode = true;
  rawScannedOrders = DEMO_ORDERS.map((o) => ({ ...o }));
  sourceLabel = 'Mode démo local (4 entrées)';
  syncYearOptions(rawScannedOrders);
  rebuildQueueFromRawOrders();
  showAlert(
    'info',
    'Aperçu démo chargé (aucune requête réseau). Testez le filtrage par période, la simulation de file douce et l’export index_factures.csv.'
  );
});

dom.btnScanPage.addEventListener('click', () => {
  void scanActiveTab();
});

dom.yearSelect.addEventListener('change', () => {
  if (rawScannedOrders.length > 0) {
    rebuildQueueFromRawOrders();
  } else if (queueItems.length > 0) {
    showAlert('info', 'Relancez un scan de la page pour changer la période.');
  }
});

dom.monthSelect.addEventListener('change', () => {
  if (rawScannedOrders.length > 0) {
    rebuildQueueFromRawOrders();
  } else if (queueItems.length > 0) {
    showAlert('info', 'Relancez un scan de la page pour changer la période.');
  }
});

dom.btnStart.addEventListener('click', () => {
  void startOrResumeQueue();
});

dom.btnPause.addEventListener('click', () => {
  pauseRequested = true;
  activeRunController?.abort();
  showAlert('info', 'Mise en pause immédiate...');
});

dom.btnCancel.addEventListener('click', () => {
  cancelRequested = true;
  activeRunController?.abort();
  showAlert('warning', 'Arrêt de la file demandé.');
});

dom.btnExportIndex.addEventListener('click', exportIndexCsv);

async function init(): Promise<void> {
  const restored = await loadQueueSession();
  if (restored && restored.items.length > 0) {
    queueItems = restored.items;
    rawScannedOrders = restored.rawOrders;
    queueStatus = restored.status;
    sourceLabel = restored.sourceLabel;
    securityAlertText = restored.securityMessage;
    isDemoMode = restored.items.some((i) => i.invoiceUrl?.startsWith('demo://'));

    syncYearOptions(
      rawScannedOrders.length > 0 ? rawScannedOrders : queueItems,
      restored.yearFilter
    );
    dom.monthSelect.value = restored.monthFilter;

    if (restored.securityMessage) {
      showAlert('error', restored.securityMessage);
    } else if (restored.status === 'paused') {
      showAlert(
        'info',
        'Session restaurée en pause. Cliquez sur Reprendre pour continuer sans retélécharger les PDF déjà obtenus.'
      );
    }
    renderQueue();
  }
}

void init();
