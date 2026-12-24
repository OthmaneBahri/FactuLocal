import './styles.css';
import { cleanOrdersCsv, computeSummary, filterOrders } from '../../core/csvCleaner';
import { exportOrdersToCsv } from '../../core/csvExporter';
import type {
  CsvFormatPreset,
  ExportViewMode,
  NormalizedOrder,
  OrderCategory,
  OrderFilters,
} from '../../core/types';
import { loadSavedCategories, saveCategories } from './storage';

const SAMPLE_CSV = [
  'Order Date,Order ID,Product Name,Quantity,Total Owed,Currency,Order Status,Payment Instrument Type',
  '2026-01-12T08:42:15Z,402-1048291-5521001,"Écran 27"" IPS 4K — Bureau",1,"349,90 €",EUR,Closed,Visa - 4242',
  '2026-01-24T19:15:00Z,402-1048291-5521002,"Câble HDMI 2.1 2m",2,"19,80 €",EUR,Closed,Visa - 4242',
  '2026-02-05T11:05:33Z,402-2093841-1182003,"Souris sans fil ergonomique (annulée)",1,"79,99 €",EUR,Cancelled,Mastercard - 8812',
  '2026-02-18T16:30:00Z,402-2093841-1182004,"Hub USB-C Aluminium (remboursé)",1,"45,00 €",EUR,Refunded,Visa - 4242',
  '2026-03-04T09:12:44Z,402-3319482-7741005,"SSD NVMe 2 To",1,"169,50 €",EUR,Closed,Gift Certificate/Card and Visa - 4242',
  '2026-03-19T21:04:10Z,402-3319482-7741006,"Café en grains bio 1kg",1,"22,90 €",EUR,Closed,Mastercard - 8812',
  '2026-04-02T14:55:01Z,402-4410293-9901007,"Chaise de bureau ergonomique",1,"1 199,00 €",EUR,Closed,Carte cadeau + CB',
  '2026-04-11T07:20:00Z,402-4410293-9901008,"=TEST_INJECTION_SECURITE(A1)",1,"12,50 €",EUR,Closed,Visa - 4242',
].join('\n');

const PAGE_SIZE = 100;
const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 Mo

let allOrders: NormalizedOrder[] = [];
let savedCategories: Record<string, OrderCategory> = {};
let currentPage = 1;
let currentFileName = '';

const filters: OrderFilters = {
  year: 'all',
  month: 'all',
  dateFrom: '',
  dateTo: '',
  status: 'all',
  category: 'all',
  search: '',
};

function mustGet<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément DOM introuvable : #${id}`);
  return el as T;
}

const dom = {
  dropSection: mustGet<HTMLElement>('drop-section'),
  dropzone: mustGet<HTMLLabelElement>('dropzone'),
  fileInput: mustGet<HTMLInputElement>('csv-file-input'),
  btnLoadSample: mustGet<HTMLButtonElement>('btn-load-sample'),
  btnReset: mustGet<HTMLButtonElement>('btn-reset'),
  warningsBox: mustGet<HTMLElement>('warnings-box'),
  warningsList: mustGet<HTMLUListElement>('warnings-list'),
  workspace: mustGet<HTMLElement>('workspace'),
  fileNameLabel: mustGet<HTMLElement>('file-name-label'),
  fileMetaLabel: mustGet<HTMLElement>('file-meta-label'),
  multiCurrencyWarning: mustGet<HTMLElement>('multi-currency-warning'),
  kpiNet: mustGet<HTMLElement>('kpi-net'),
  kpiValidCount: mustGet<HTMLElement>('kpi-valid-count'),
  kpiPro: mustGet<HTMLElement>('kpi-pro'),
  kpiPerso: mustGet<HTMLElement>('kpi-perso'),
  kpiRefund: mustGet<HTMLElement>('kpi-refund'),
  kpiRefundCount: mustGet<HTMLElement>('kpi-refund-count'),
  kpiCancelledCount: mustGet<HTMLElement>('kpi-cancelled-count'),
  kpiMixedCount: mustGet<HTMLElement>('kpi-mixed-count'),
  filterYear: mustGet<HTMLSelectElement>('filter-year'),
  filterMonth: mustGet<HTMLSelectElement>('filter-month'),
  filterDateFrom: mustGet<HTMLInputElement>('filter-date-from'),
  filterDateTo: mustGet<HTMLInputElement>('filter-date-to'),
  filterStatus: mustGet<HTMLSelectElement>('filter-status'),
  filterCategory: mustGet<HTMLSelectElement>('filter-category'),
  filterSearch: mustGet<HTMLInputElement>('filter-search'),
  btnMarkPro: mustGet<HTMLButtonElement>('btn-mark-pro'),
  btnMarkPerso: mustGet<HTMLButtonElement>('btn-mark-perso'),
  btnClearFilters: mustGet<HTMLButtonElement>('btn-clear-filters'),
  exportView: mustGet<HTMLSelectElement>('export-view'),
  exportPreset: mustGet<HTMLSelectElement>('export-preset'),
  btnExport: mustGet<HTMLButtonElement>('btn-export'),
  tbody: mustGet<HTMLTableSectionElement>('orders-tbody'),
  rowsCountLabel: mustGet<HTMLElement>('rows-count-label'),
  pageIndicator: mustGet<HTMLElement>('page-indicator'),
  btnPrevPage: mustGet<HTMLButtonElement>('btn-prev-page'),
  btnNextPage: mustGet<HTMLButtonElement>('btn-next-page'),
};

function formatCurrencyDisplay(amount: number, currency: string | null): string {
  const formatted = amount.toLocaleString('fr-FR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (currency === null) {
    return `${formatted} (multi)`;
  }
  const symbol = currency === 'EUR' ? '€' : currency === 'USD' ? '$' : currency === 'GBP' ? '£' : currency;
  return `${formatted} ${symbol}`;
}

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

function resetFilters(): void {
  filters.year = 'all';
  filters.month = 'all';
  filters.dateFrom = '';
  filters.dateTo = '';
  filters.status = 'all';
  filters.category = 'all';
  filters.search = '';
  currentPage = 1;

  dom.filterYear.value = 'all';
  dom.filterMonth.value = 'all';
  dom.filterDateFrom.value = '';
  dom.filterDateTo.value = '';
  dom.filterStatus.value = 'all';
  dom.filterCategory.value = 'all';
  dom.filterSearch.value = '';
}

function populateYearFilter(): void {
  const years = Array.from(
    new Set(allOrders.map((o) => o.annee).filter((y): y is number => y !== null))
  ).sort((a, b) => b - a);

  dom.filterYear.replaceChildren();
  const optAll = createEl('option', '', 'Toutes');
  optAll.value = 'all';
  dom.filterYear.appendChild(optAll);

  for (const year of years) {
    const opt = createEl('option', '', String(year));
    opt.value = String(year);
    dom.filterYear.appendChild(opt);
  }
}

function renderWarnings(warnings: string[]): void {
  dom.warningsList.replaceChildren();
  if (warnings.length === 0) {
    dom.warningsBox.classList.add('hidden');
    return;
  }
  for (const msg of warnings) {
    dom.warningsList.appendChild(createEl('li', '', msg));
  }
  dom.warningsBox.classList.remove('hidden');
}

function renderStatusBadge(order: NormalizedOrder): HTMLElement {
  if (order.status === 'annulee') {
    return createEl(
      'span',
      'inline-flex rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-inset ring-rose-600/20',
      'Annulée'
    );
  }
  if (order.status === 'retour') {
    return createEl(
      'span',
      'inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20',
      'Retour / Remb.'
    );
  }
  return createEl(
    'span',
    'inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700',
    'Validée'
  );
}

function renderAll(): void {
  const filtered = filterOrders(allOrders, filters);
  const summary = computeSummary(filtered);
  const kpiCurrency =
    summary.currencies.length === 0
      ? 'EUR'
      : summary.currencies.length === 1
        ? summary.currencies[0]
        : null;

  dom.kpiNet.textContent = formatCurrencyDisplay(summary.netValidTotal, kpiCurrency);
  dom.kpiValidCount.textContent = `${summary.validCount} commande(s) validée(s)`;
  dom.kpiPro.textContent = formatCurrencyDisplay(summary.proTotal, kpiCurrency);
  dom.kpiPerso.textContent = formatCurrencyDisplay(summary.persoTotal, kpiCurrency);
  dom.kpiRefund.textContent = formatCurrencyDisplay(summary.refundTotal, kpiCurrency);
  dom.kpiRefundCount.textContent = `${summary.refundCount} retour(s)`;
  dom.kpiCancelledCount.textContent = `${summary.cancelledCount} annulée(s)`;
  dom.kpiMixedCount.textContent = `${summary.mixedPaymentCount} paiement(s) mixte(s)`;

  if (summary.currencies.length > 1) {
    dom.multiCurrencyWarning.textContent = `Devises multiples (${summary.currencies.join(', ')}) : vérifiez les totaux par devise.`;
    dom.multiCurrencyWarning.classList.remove('hidden');
  } else {
    dom.multiCurrencyWarning.classList.add('hidden');
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;

  const startIdx = (currentPage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);

  dom.tbody.replaceChildren();

  if (pageItems.length === 0) {
    const tr = createEl('tr', '');
    const td = createEl(
      'td',
      'px-4 py-10 text-center text-slate-400',
      'Aucune commande ne correspond aux filtres sélectionnés.'
    );
    td.colSpan = 7;
    tr.appendChild(td);
    dom.tbody.appendChild(tr);
  } else {
    const frag = document.createDocumentFragment();

    for (const order of pageItems) {
      const tr = createEl(
        'tr',
        order.status === 'annulee' ? 'bg-rose-50/30 text-slate-400' : 'hover:bg-slate-50/80'
      );

      tr.appendChild(createEl('td', 'px-4 py-3 whitespace-nowrap font-mono text-xs', order.dateFr || '—'));
      tr.appendChild(createEl('td', 'px-4 py-3 whitespace-nowrap font-mono text-xs text-slate-600', order.orderId));

      const tdProduct = createEl('td', 'px-4 py-3 max-w-md truncate', order.productName);
      tdProduct.title = order.productName;
      tr.appendChild(tdProduct);

      const amountClass =
        order.status === 'retour'
          ? 'px-4 py-3 whitespace-nowrap text-right font-semibold text-emerald-700'
          : order.status === 'annulee'
            ? 'px-4 py-3 whitespace-nowrap text-right line-through text-slate-400'
            : 'px-4 py-3 whitespace-nowrap text-right font-semibold text-slate-900';
      tr.appendChild(createEl('td', amountClass, formatCurrencyDisplay(order.amount, order.currency)));

      const tdStatus = createEl('td', 'px-4 py-3 whitespace-nowrap');
      tdStatus.appendChild(renderStatusBadge(order));
      tr.appendChild(tdStatus);

      const tdPayment = createEl('td', 'px-4 py-3 text-xs text-slate-600');
      const paymentWrap = createEl('div', 'flex items-center gap-1.5');
      const paymentSpan = createEl('span', 'truncate max-w-44', order.paymentMethod);
      paymentSpan.title = order.paymentMethod;
      paymentWrap.appendChild(paymentSpan);
      if (order.isMixedPayment) {
        paymentWrap.appendChild(
          createEl(
            'span',
            'inline-flex shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800',
            'Mixte'
          )
        );
      }
      tdPayment.appendChild(paymentWrap);
      tr.appendChild(tdPayment);

      const tdCat = createEl('td', 'px-4 py-3 whitespace-nowrap text-center');
      const isPro = order.category === 'pro';
      const toggleBtn = createEl(
        'button',
        isPro
          ? 'px-3 py-1 rounded-full text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 cursor-pointer'
          : 'px-3 py-1 rounded-full text-xs font-semibold bg-slate-200 text-slate-700 hover:bg-slate-300 cursor-pointer',
        isPro ? 'Pro' : 'Perso'
      );
      toggleBtn.type = 'button';
      toggleBtn.addEventListener('click', () => {
        const nextCat: OrderCategory = order.category === 'pro' ? 'perso' : 'pro';
        order.category = nextCat;
        if (nextCat === 'pro') {
          savedCategories[order.storageKey] = 'pro';
        } else {
          delete savedCategories[order.storageKey];
        }
        void saveCategories(savedCategories);
        renderAll();
      });
      tdCat.appendChild(toggleBtn);
      tr.appendChild(tdCat);

      frag.appendChild(tr);
    }

    dom.tbody.appendChild(frag);
  }

  dom.rowsCountLabel.textContent = `${filtered.length} ligne(s) filtrée(s) sur ${allOrders.length}`;
  dom.pageIndicator.textContent = `Page ${currentPage} / ${totalPages}`;
  dom.btnPrevPage.disabled = currentPage <= 1;
  dom.btnNextPage.disabled = currentPage >= totalPages;
  dom.btnExport.disabled = filtered.length === 0;
}

async function processCsvText(
  text: string,
  fileName: string,
  extraWarnings: string[] = []
): Promise<void> {
  savedCategories = await loadSavedCategories();
  const result = cleanOrdersCsv(text, savedCategories);

  allOrders = result.orders;
  currentFileName = fileName;

  renderWarnings([...extraWarnings, ...result.warnings]);

  if (allOrders.length === 0) {
    dom.workspace.classList.add('hidden');
    dom.dropSection.classList.remove('hidden');
    dom.btnReset.classList.add('hidden');
    return;
  }

  const delimiterLabel = result.detectedDelimiter === '\t' ? 'TAB' : result.detectedDelimiter;
  dom.fileNameLabel.textContent = fileName;
  dom.fileMetaLabel.textContent = `(${allOrders.length} lignes · séparateur « ${delimiterLabel} »)`;
  dom.dropSection.classList.add('hidden');
  dom.workspace.classList.remove('hidden');
  dom.btnReset.classList.remove('hidden');

  populateYearFilter();
  resetFilters();
  renderAll();
}

function decodeFileBuffer(buffer: ArrayBuffer): { text: string; usedLegacyEncoding: boolean } {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return { text, usedLegacyEncoding: false };
  } catch {
    const text = new TextDecoder('windows-1252').decode(buffer);
    return { text, usedLegacyEncoding: true };
  }
}

async function handleFile(file: File): Promise<void> {
  const validExt = /\.(csv|tsv|txt)$/i.test(file.name);
  const validMime = !file.type || /^text\/|csv|excel|tab-separated/i.test(file.type);

  if (!validExt && !validMime) {
    renderWarnings(['Format non pris en charge : veuillez importer un fichier CSV (.csv).']);
    return;
  }
  if (file.size > MAX_FILE_BYTES) {
    renderWarnings(['Fichier trop volumineux (limite locale : 25 Mo).']);
    return;
  }

  try {
    const buffer = await file.arrayBuffer();
    const { text, usedLegacyEncoding } = decodeFileBuffer(buffer);
    const extra = usedLegacyEncoding
      ? ['Encodage Windows-1252 détecté automatiquement (converti proprement en UTF-8).']
      : [];
    await processCsvText(text, file.name, extra);
  } catch {
    renderWarnings(['Impossible de lire ce fichier localement.']);
  }
}

function bulkSetCategory(category: OrderCategory): void {
  const filtered = filterOrders(allOrders, filters);
  for (const order of filtered) {
    order.category = category;
    if (category === 'pro') {
      savedCategories[order.storageKey] = 'pro';
    } else {
      delete savedCategories[order.storageKey];
    }
  }
  void saveCategories(savedCategories);
  renderAll();
}

function triggerExport(): void {
  const filtered = filterOrders(allOrders, filters);
  if (filtered.length === 0) return;

  const preset = dom.exportPreset.value as CsvFormatPreset;
  const viewMode = dom.exportView.value as ExportViewMode;
  const csvContent = exportOrdersToCsv(filtered, { preset, viewMode });

  const baseName = currentFileName.replace(/\.csv$/i, '') || 'amacompta';
  const safeBase = baseName.replace(/[^A-Za-z0-9._-]/g, '_');
  const exportName = `${safeBase}_propre_${viewMode}.csv`;

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = exportName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Événements d'import
dom.fileInput.addEventListener('change', () => {
  const file = dom.fileInput.files?.[0];
  if (file) void handleFile(file);
  dom.fileInput.value = '';
});

dom.dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dom.dropzone.classList.add('border-blue-500', 'bg-blue-50/50');
});

dom.dropzone.addEventListener('dragleave', () => {
  dom.dropzone.classList.remove('border-blue-500', 'bg-blue-50/50');
});

dom.dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dom.dropzone.classList.remove('border-blue-500', 'bg-blue-50/50');
  const file = e.dataTransfer?.files?.[0];
  if (file) void handleFile(file);
});

dom.btnLoadSample.addEventListener('click', () => {
  void processCsvText(SAMPLE_CSV, 'commandes_exemple.csv').catch(() => {
    renderWarnings(['Erreur inattendue lors du chargement de l’exemple.']);
  });
});

dom.btnReset.addEventListener('click', () => {
  allOrders = [];
  currentFileName = '';
  resetFilters();
  dom.workspace.classList.add('hidden');
  dom.dropSection.classList.remove('hidden');
  dom.btnReset.classList.add('hidden');
  renderWarnings([]);
});

// Événements filtres
function resetPageAndRender(): void {
  currentPage = 1;
  renderAll();
}

dom.filterYear.addEventListener('change', () => {
  filters.year = dom.filterYear.value;
  resetPageAndRender();
});
dom.filterMonth.addEventListener('change', () => {
  filters.month = dom.filterMonth.value;
  resetPageAndRender();
});
dom.filterDateFrom.addEventListener('change', () => {
  filters.dateFrom = dom.filterDateFrom.value;
  resetPageAndRender();
});
dom.filterDateTo.addEventListener('change', () => {
  filters.dateTo = dom.filterDateTo.value;
  resetPageAndRender();
});
dom.filterStatus.addEventListener('change', () => {
  filters.status = dom.filterStatus.value as OrderFilters['status'];
  resetPageAndRender();
});
dom.filterCategory.addEventListener('change', () => {
  filters.category = dom.filterCategory.value as OrderFilters['category'];
  resetPageAndRender();
});
dom.filterSearch.addEventListener('input', () => {
  filters.search = dom.filterSearch.value;
  resetPageAndRender();
});
dom.btnClearFilters.addEventListener('click', () => {
  resetFilters();
  renderAll();
});

// Actions en lot, pagination, export
dom.btnMarkPro.addEventListener('click', () => bulkSetCategory('pro'));
dom.btnMarkPerso.addEventListener('click', () => bulkSetCategory('perso'));
dom.btnExport.addEventListener('click', triggerExport);

dom.btnPrevPage.addEventListener('click', () => {
  if (currentPage > 1) {
    currentPage--;
    renderAll();
  }
});
dom.btnNextPage.addEventListener('click', () => {
  currentPage++;
  renderAll();
});
