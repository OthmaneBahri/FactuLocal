import Papa from 'papaparse';
import {
  detectCurrency,
  parseAmount,
  parseOrderDate,
  roundCurrency,
  SLASH_DATE_RE,
  stripAccents,
} from './parsers';
import type {
  CleanResult,
  CleanSummary,
  NormalizedOrder,
  OrderCategory,
  OrderFilters,
  OrderStatus,
} from './types';

export { detectCurrency, parseAmount, parseOrderDate };

type RawRow = Record<string, string | undefined>;

const HEADER_ALIASES = {
  date: [
    'order date',
    'date de commande',
    'date commande',
    'date',
    'orderdate',
    'purchase date',
    'date d achat',
    'date achat',
    'ship date',
  ],
  orderId: [
    'order id',
    'numero de commande',
    'n de commande',
    'no commande',
    'commande',
    'orderid',
    'order number',
    'id commande',
  ],
  productName: [
    'product name',
    'nom du produit',
    'article',
    'produit',
    'title',
    'titre',
    'description',
    'item name',
    'libelle',
  ],
  quantity: ['quantity', 'quantite', 'qty', 'qte'],
  totalOwed: [
    'total owed',
    'montant total',
    'total ttc',
    'total',
    'montant',
    'amount',
    'item total',
    'prix total',
    'order total',
  ],
  unitPrice: ['unit price', 'prix unitaire'],
  subtotal: ['shipment item subtotal', 'sous total', 'subtotal', 'prix ht'],
  tax: ['shipment item subtotal tax', 'tva', 'tax', 'taxes'],
  shipping: ['shipping charge', 'frais de port', 'livraison', 'shipping'],
  discounts: ['total discounts', 'remise', 'remises', 'discount', 'discounts'],
  currency: ['currency', 'devise'],
  status: [
    'order status',
    'statut',
    'status',
    'etat',
    'shipment status',
    'etat commande',
    'statut commande',
  ],
  paymentMethod: [
    'payment instrument type',
    'moyen de paiement',
    'mode de paiement',
    'paiement',
    'payment method',
    'payment',
  ],
} as const;

function normalizeHeaderKey(header: string): string {
  return stripAccents(header.replace(/^\uFEFF/, ''))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function findColumn(
  normalizedHeaders: Map<string, string>,
  aliases: readonly string[]
): string | null {
  for (const alias of aliases) {
    const exact = normalizedHeaders.get(alias);
    if (exact !== undefined) return exact;
  }
  return null;
}

function getCell(row: RawRow, colName: string | null): string {
  if (!colName) return '';
  const raw = row[colName];
  return typeof raw === 'string' ? raw.trim() : '';
}

function detectDateConvention(rawDates: string[]): {
  preferMdy: boolean;
  isMixed: boolean;
} {
  let hasMdyOnly = false;
  let hasDmyOnly = false;

  for (const raw of rawDates) {
    const match = raw.trim().match(SLASH_DATE_RE);
    if (!match) continue;
    const a = Number(match[1]);
    const b = Number(match[2]);
    if (b > 12 && a <= 12) hasMdyOnly = true;
    if (a > 12 && b <= 12) hasDmyOnly = true;
  }

  return {
    preferMdy: hasMdyOnly && !hasDmyOnly,
    isMixed: hasMdyOnly && hasDmyOnly,
  };
}

export function detectOrderStatus(rawStatus: string, amount: number): OrderStatus {
  const s = stripAccents(rawStatus).toLowerCase();

  if (/\bcancel|\bannul|\bvoid\b/.test(s)) {
    return 'annulee';
  }
  if (
    /\brefund|\breturn|\bretour|\brembours|\bavoir\b|\bcredit\s*(?:memo|note|ed)\b|\bnote\s+de\s+credit\b/.test(
      s
    ) ||
    amount < 0
  ) {
    return 'retour';
  }
  return 'validee';
}

const SINGLE_INSTRUMENT_ALIASES = [
  /\bgift\s+certificate\s*[/&]\s*card\b/gi,
  /\bcarte\s*[/&]\s*cheque\s+cadeau\b/gi,
  /\bcredit\s*(?:card)?\s*\/\s*debit\s*(?:card)?\b/gi,
  /\bdebit\s*(?:card)?\s*\/\s*credit\s*(?:card)?\b/gi,
  /\bcarte\s+bancaire\s*\/\s*cb\b/gi,
  /\bcb\s*\/\s*carte\s+bancaire\b/gi,
];

const PAYMENT_INSTRUMENT_RE =
  /\b(?:visa|mastercard|amex|american express|cb|carte bancaire|carte cadeau|carte|card|gift|gift_card|cadeau|cheque cadeau|points|paypal|sepa|banque|voucher|bon d achat|wallet|apple pay|google pay)\b/i;

export function detectMixedPayment(rawPayment: string): boolean {
  const cleaned = stripAccents(rawPayment).trim();
  if (!cleaned) return false;

  let normalized = cleaned;
  for (const alias of SINGLE_INSTRUMENT_ALIASES) {
    normalized = normalized.replace(alias, 'gift_card');
  }

  const splitParts = normalized
    .split(/\s*(?:\+|&|;|\||,|\/|\band\b|\bet\b)\s*/i)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  if (splitParts.length >= 2) {
    const matchedParts = splitParts.filter((p) => PAYMENT_INSTRUMENT_RE.test(p));
    if (matchedParts.length >= 2) {
      return true;
    }
  }

  const hasVoucherOrPoints =
    /\b(?:gift|gift_card|cadeau|cheque cadeau|voucher|points|bon d achat|promotional)\b/i.test(
      normalized
    );
  const hasCardOrBank =
    /\b(?:visa|mastercard|amex|american express|cb|carte bancaire|debit|credit card|sepa|paypal|apple pay|google pay)\b/i.test(
      normalized
    );

  return hasVoucherOrPoints && hasCardOrBank;
}

export function computeSummary(orders: NormalizedOrder[]): CleanSummary {
  let validCount = 0;
  let cancelledCount = 0;
  let refundCount = 0;
  let mixedPaymentCount = 0;
  let netValidTotal = 0;
  let proTotal = 0;
  let persoTotal = 0;
  let refundTotal = 0;
  let cancelledTotal = 0;
  const currencySet = new Set<string>();

  for (const order of orders) {
    currencySet.add(order.currency);
    if (order.isMixedPayment) mixedPaymentCount++;

    if (order.status === 'annulee') {
      cancelledCount++;
      cancelledTotal += order.amount;
      continue;
    }

    if (order.status === 'retour') {
      refundCount++;
      refundTotal += order.amount;
    } else {
      validCount++;
    }

    netValidTotal += order.amount;
    if (order.category === 'pro') {
      proTotal += order.amount;
    } else {
      persoTotal += order.amount;
    }
  }

  return {
    totalRows: orders.length,
    validCount,
    cancelledCount,
    refundCount,
    mixedPaymentCount,
    netValidTotal: roundCurrency(netValidTotal),
    proTotal: roundCurrency(proTotal),
    persoTotal: roundCurrency(persoTotal),
    refundTotal: roundCurrency(refundTotal),
    cancelledTotal: roundCurrency(cancelledTotal),
    currencies: Array.from(currencySet),
  };
}

export function filterOrders(
  orders: NormalizedOrder[],
  filters: OrderFilters
): NormalizedOrder[] {
  const searchNorm = filters.search.trim().toLowerCase();

  return orders.filter((order) => {
    if (filters.year !== 'all' && String(order.annee ?? '') !== filters.year) {
      return false;
    }
    if (filters.month !== 'all' && order.mois !== filters.month) {
      return false;
    }
    if (filters.dateFrom && (!order.dateIso || order.dateIso < filters.dateFrom)) {
      return false;
    }
    if (filters.dateTo && (!order.dateIso || order.dateIso > filters.dateTo)) {
      return false;
    }
    if (filters.status === 'mixte') {
      if (!order.isMixedPayment) return false;
    } else if (filters.status !== 'all' && order.status !== filters.status) {
      return false;
    }
    if (filters.category !== 'all' && order.category !== filters.category) {
      return false;
    }
    if (searchNorm) {
      const hay = `${order.orderId} ${order.productName} ${order.paymentMethod}`.toLowerCase();
      if (!hay.includes(searchNorm)) return false;
    }
    return true;
  });
}

export function cleanOrdersCsv(
  csvText: string,
  savedCategories: Record<string, OrderCategory> = {}
): CleanResult {
  const warnings: string[] = [];
  const safeSaved: Record<string, OrderCategory> =
    savedCategories && typeof savedCategories === 'object' ? savedCategories : {};
  const stripped = csvText.replace(/^\uFEFF/, '');

  if (!stripped.trim()) {
    return {
      orders: [],
      summary: computeSummary([]),
      warnings: ['Le fichier CSV est vide.'],
      detectedDelimiter: ',',
    };
  }

  const parsed = Papa.parse<RawRow>(stripped, {
    header: true,
    skipEmptyLines: 'greedy',
    delimitersToGuess: [',', ';', '\t'],
  });

  if (parsed.errors.length > 0) {
    warnings.push(
      `${parsed.errors.length} anomalie(s) de structure CSV détectée(s) lors de la lecture.`
    );
  }

  const detectedDelimiter = parsed.meta.delimiter || ',';
  const fields = parsed.meta.fields ?? [];

  if (fields.length === 0) {
    return {
      orders: [],
      summary: computeSummary([]),
      warnings: ['Aucun en-tête de colonne détecté dans ce CSV.'],
      detectedDelimiter,
    };
  }

  const normalizedHeaders = new Map<string, string>();
  for (const field of fields) {
    normalizedHeaders.set(normalizeHeaderKey(field), field);
  }

  const cols = {
    date: findColumn(normalizedHeaders, HEADER_ALIASES.date),
    orderId: findColumn(normalizedHeaders, HEADER_ALIASES.orderId),
    productName: findColumn(normalizedHeaders, HEADER_ALIASES.productName),
    quantity: findColumn(normalizedHeaders, HEADER_ALIASES.quantity),
    totalOwed: findColumn(normalizedHeaders, HEADER_ALIASES.totalOwed),
    unitPrice: findColumn(normalizedHeaders, HEADER_ALIASES.unitPrice),
    subtotal: findColumn(normalizedHeaders, HEADER_ALIASES.subtotal),
    tax: findColumn(normalizedHeaders, HEADER_ALIASES.tax),
    shipping: findColumn(normalizedHeaders, HEADER_ALIASES.shipping),
    discounts: findColumn(normalizedHeaders, HEADER_ALIASES.discounts),
    currency: findColumn(normalizedHeaders, HEADER_ALIASES.currency),
    status: findColumn(normalizedHeaders, HEADER_ALIASES.status),
    paymentMethod: findColumn(normalizedHeaders, HEADER_ALIASES.paymentMethod),
  };

  if (!cols.date) {
    warnings.push('Colonne de date non reconnue automatiquement.');
  }
  if (!cols.totalOwed && !cols.subtotal && !cols.unitPrice) {
    warnings.push('Colonne de montant non reconnue automatiquement.');
  }

  const rawDates = cols.date
    ? parsed.data.map((r) => (r ? getCell(r, cols.date) : ''))
    : [];
  const dateConvention = detectDateConvention(rawDates);
  if (dateConvention.isMixed) {
    warnings.push('Formats de date mixtes (JJ/MM et MM/JJ) détectés : vérifiez les dates ambiguës.');
  }

  let invalidDateCount = 0;
  let invalidAmountCount = 0;
  const orders: NormalizedOrder[] = [];
  const keyOccurrences = new Map<string, number>();

  for (let i = 0; i < parsed.data.length; i++) {
    const row = parsed.data[i];
    if (!row) continue;

    const rawDate = getCell(row, cols.date);
    const rawOrderId = getCell(row, cols.orderId);
    const rawProduct = getCell(row, cols.productName);
    const rawQty = getCell(row, cols.quantity);
    const rawTotal = getCell(row, cols.totalOwed);
    const rawSubtotal = getCell(row, cols.subtotal);
    const rawUnitPrice = getCell(row, cols.unitPrice);
    const rawStatus = getCell(row, cols.status);
    const rawPayment = getCell(row, cols.paymentMethod);
    const rawCurrency = getCell(row, cols.currency);

    if (!rawDate && !rawOrderId && !rawProduct && !rawTotal && !rawSubtotal && !rawUnitPrice) {
      continue;
    }

    const parsedDate = parseOrderDate(rawDate, dateConvention.preferMdy);
    if (rawDate && !parsedDate.dateIso) {
      invalidDateCount++;
    }

    const parsedQty = Number.parseInt(rawQty, 10);
    const quantity = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1;

    let amount = parseAmount(rawTotal);
    let amountSourceRaw = rawTotal;

    if (amount === null && cols.subtotal) {
      const sub = parseAmount(rawSubtotal);
      if (sub !== null) {
        const tax = parseAmount(getCell(row, cols.tax)) ?? 0;
        const ship = parseAmount(getCell(row, cols.shipping)) ?? 0;
        const disc = parseAmount(getCell(row, cols.discounts)) ?? 0;
        const signedDiscount = sub < 0 ? Math.abs(disc) : -Math.abs(disc);
        amount = roundCurrency(sub + tax + ship + signedDiscount);
        amountSourceRaw = rawSubtotal;
      }
    }

    if (amount === null && cols.unitPrice) {
      const unit = parseAmount(rawUnitPrice);
      if (unit !== null) {
        amount = roundCurrency(unit * quantity);
        amountSourceRaw = rawUnitPrice;
      }
    }

    if (amount === null) {
      if (rawTotal || rawSubtotal || rawUnitPrice) invalidAmountCount++;
      amount = 0;
    }

    const status = detectOrderStatus(rawStatus, amount);
    if (status === 'retour' && amount > 0) {
      amount = roundCurrency(-amount);
    }

    const currency = detectCurrency(
      rawCurrency,
      amountSourceRaw || rawTotal || rawSubtotal || rawUnitPrice
    );
    const isMixedPayment = detectMixedPayment(rawPayment);

    const baseKey = `${rawOrderId || 'sans-id'}::${parsedDate.dateIso || 'sans-date'}::${rawProduct.slice(0, 60)}`;
    const seen = keyOccurrences.get(baseKey) ?? 0;
    keyOccurrences.set(baseKey, seen + 1);
    const storageKey = seen === 0 ? baseKey : `${baseKey}#${seen}`;

    const category: OrderCategory = safeSaved[storageKey] === 'pro' ? 'pro' : 'perso';

    orders.push({
      id: `row-${i + 1}`,
      storageKey,
      dateFr: parsedDate.dateFr,
      dateIso: parsedDate.dateIso,
      annee: parsedDate.annee,
      mois: parsedDate.mois,
      orderId: rawOrderId || `LIGNE-${i + 1}`,
      productName: rawProduct || '(Article sans libellé)',
      quantity,
      amount,
      currency,
      status,
      rawStatus,
      isMixedPayment,
      paymentMethod: rawPayment || 'Non précisé',
      category,
    });
  }

  if (invalidDateCount > 0) {
    warnings.push(`${invalidDateCount} ligne(s) avec une date non reconnue.`);
  }
  if (invalidAmountCount > 0) {
    warnings.push(`${invalidAmountCount} ligne(s) avec un montant non reconnu (mis à 0).`);
  }

  return {
    orders,
    summary: computeSummary(orders),
    warnings,
    detectedDelimiter,
  };
}
