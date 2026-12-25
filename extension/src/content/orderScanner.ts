import type { ScannedOrder } from '../core/downloadQueue';
import { parseHumanOrderDate } from '../core/orderDateHuman';
import { detectCurrency, parseAmount } from '../core/parsers';
import { isAllowedInvoiceUrl } from '../core/pdfValidator';
import {
  getSelectorConfigForUrl,
  SUPPORTED_HOSTS,
  type DomainSelectorConfig,
} from './selectors.config';

export type ScanFailureReason =
  | 'unsupported_domain'
  | 'captcha_detected'
  | 'login_required';

export type ScanPageResult =
  | {
      ok: true;
      domain: string;
      pageUrl: string;
      orders: ScannedOrder[];
    }
  | {
      ok: false;
      reason: ScanFailureReason;
      message: string;
    };

function queryFirstText(root: ParentNode, selectors: readonly string[]): string {
  for (const selector of selectors) {
    try {
      const el = root.querySelector(selector);
      const text = el?.textContent?.replace(/\s+/g, ' ').trim();
      if (text) return text;
    } catch {
      // Sélecteur non supporté dans cet environnement : passer au suivant
    }
  }
  return '';
}

function findHeaderElement(card: Element, config: DomainSelectorConfig): Element {
  for (const selector of config.orderHeaderSelectors) {
    try {
      const el = card.querySelector(selector);
      if (el) return el;
    } catch {
      // Continuer avec le sélecteur suivant
    }
  }
  return card.firstElementChild ?? card;
}

function hasAnySelector(doc: Document, selectors: readonly string[]): boolean {
  return selectors.some((sel) => doc.querySelector(sel) !== null);
}

function getVisibleTextWithoutScripts(doc: Document): string {
  const body = doc.body;
  if (!body) return '';
  const clone = body.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('script, style, noscript, template').forEach((n) => n.remove());
  return clone.textContent ?? '';
}

function collectOrderCards(doc: Document, config: DomainSelectorConfig): Element[] {
  for (const selector of config.orderCardSelectors) {
    const nodes = Array.from(doc.querySelectorAll(selector));
    if (nodes.length > 0) return nodes;
  }
  return [];
}

function detectSecurityGate(
  doc: Document,
  pageUrl: string,
  config: DomainSelectorConfig,
  hasOrderCards: boolean
): { reason: 'captcha_detected' | 'login_required'; message: string } | null {
  if (
    config.loginUrlPatterns.some((re) => re.test(pageUrl)) ||
    hasAnySelector(doc, config.loginSelectors)
  ) {
    return {
      reason: 'login_required',
      message:
        'Page de connexion détectée : connectez-vous à votre compte dans l’onglet, puis relancez le scan.',
    };
  }

  if (hasAnySelector(doc, config.captchaSelectors)) {
    return {
      reason: 'captcha_detected',
      message:
        'Vérification humaine (CAPTCHA) détectée sur la page. Complétez-la manuellement avant de reprendre.',
    };
  }

  if (!hasOrderCards) {
    const visibleText = `${doc.title ?? ''} ${getVisibleTextWithoutScripts(doc)}`;
    if (config.captchaTextPatterns.some((re) => re.test(visibleText))) {
      return {
        reason: 'captcha_detected',
        message:
          'Vérification humaine (CAPTCHA) détectée sur la page. Complétez-la manuellement avant de reprendre.',
      };
    }
  }

  return null;
}

// Groupes de milliers stricts (3 chiffres) pour éviter de fusionner une année "2026" avec "42,90 €"
const STRICT_NUMBER_RE =
  '[-−(]?(?:\\d{1,3}(?:[\\s\\u00A0\\u202F.,\']\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)\\)?-?';
const CURRENCY_AMOUNT_RE = new RegExp(
  `(?:(?:US|CA|AU|NZ)\\$|\\b(?:EUR|USD|GBP|CHF|CAD)\\b|[€$£])\\s*${STRICT_NUMBER_RE}|${STRICT_NUMBER_RE}\\s*(?:\\b(?:EUR|USD|GBP|CHF|CAD)\\b|[€$£])`,
  'i'
);

function extractAmountFromLabel(
  raw: string,
  allowPlainNumber = false
): { amount: number | null; matchedRaw: string } {
  const direct = parseAmount(raw);
  if (direct !== null) return { amount: direct, matchedRaw: raw };

  const currencyMatch = raw.match(CURRENCY_AMOUNT_RE);
  if (currencyMatch) {
    const parsed = parseAmount(currencyMatch[0]);
    if (parsed !== null) return { amount: parsed, matchedRaw: currencyMatch[0] };
  }

  // N'autoriser un nombre sans devise que sur un champ déjà isolé (ex. "Total 89.50")
  if (allowPlainNumber) {
    const plainMatch = raw.match(new RegExp(`^\\s*(?:total\\s*:?\\s*)?(${STRICT_NUMBER_RE})\\s*$`, 'i'));
    if (plainMatch) {
      const parsed = parseAmount(plainMatch[1]);
      if (parsed !== null) return { amount: parsed, matchedRaw: plainMatch[1] };
    }
  }

  return { amount: null, matchedRaw: '' };
}

/**
 * Extrait la date depuis les sélecteurs configurés, avec repli intelligent sur
 * les éléments textuels de l'en-tête de la carte (résistant aux changements CSS Amazon).
 */
function extractOrderDateFromCard(
  card: Element,
  header: Element,
  config: DomainSelectorConfig,
  preferMdy: boolean
): ReturnType<typeof parseHumanOrderDate> {
  // 1. Sélecteurs explicites de selectors.config.ts
  const rawFromSelector = queryFirstText(card, config.orderDateSelectors);
  if (rawFromSelector) {
    const parsed = parseHumanOrderDate(rawFromSelector, preferMdy);
    if (parsed.dateIso) return parsed;
  }

  // 2. Repli : inspecter les blocs texte de l'en-tête de commande uniquement
  const headerText = header.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  if (headerText) {
    // Chercher d'abord juste après "Commande effectuée le" / "Order placed"
    const afterLabel = headerText.match(
      /(?:commande\s+effectu[ée]e\s+le|order\s+placed)\s*:?\s*([^|•]{4,40})/i
    );
    if (afterLabel) {
      const parsed = parseHumanOrderDate(afterLabel[1], preferMdy);
      if (parsed.dateIso) return parsed;
    }

    // Sinon scanner les nœuds feuilles courts de l'en-tête (évite toute ambiguïté avec le numéro de commande)
    const headerWithoutOrderId = headerText.replace(config.orderIdRegex, ' ');
    const leafCandidates = Array.from(header.querySelectorAll('span, div, li, p, bdi, time'))
      .filter((el) => el.children.length === 0)
      .map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '')
      .filter((t) => t.length >= 6 && t.length <= 45);

    for (const candidate of leafCandidates) {
      if (config.orderIdRegex.test(candidate)) continue;
      const parsed = parseHumanOrderDate(candidate, preferMdy);
      if (parsed.dateIso) return parsed;
    }

    // Dernier recours : texte global de l'en-tête sans numéro de commande
    const fromHeader = parseHumanOrderDate(headerWithoutOrderId, preferMdy);
    if (fromHeader.dateIso) return fromHeader;
  }

  return { dateFr: '', dateIso: '', annee: null, mois: '' };
}

/**
 * Extrait le montant total depuis les sélecteurs configurés, avec repli intelligent
 * sur l'en-tête de commande (label "TOTAL" ou montant portant une devise).
 */
function extractOrderTotalFromCard(
  card: Element,
  header: Element,
  config: DomainSelectorConfig
): { amount: number; currency: string } {
  // 1. Sélecteurs explicites (peuvent contenir "Total 89.50" sans symbole devise)
  const rawFromSelector = queryFirstText(card, config.orderTotalSelectors);
  if (rawFromSelector) {
    const res = extractAmountFromLabel(rawFromSelector, true);
    if (res.amount !== null) {
      return {
        amount: res.amount,
        currency: detectCurrency('', res.matchedRaw || rawFromSelector, config.defaultCurrency),
      };
    }
  }

  // 2a. Nœuds feuilles courts de l'en-tête contenant explicitement une devise (évite de fusionner date + montant)
  const leafCandidates = Array.from(header.querySelectorAll('span, div, li, p, bdi'))
    .filter((el) => el.children.length === 0)
    .map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '')
    .filter((t) => t.length >= 2 && t.length <= 35);

  for (const candidate of leafCandidates) {
    if (config.orderIdRegex.test(candidate)) continue;
    const res = extractAmountFromLabel(candidate, false);
    if (res.amount !== null) {
      return {
        amount: res.amount,
        currency: detectCurrency('', res.matchedRaw || candidate, config.defaultCurrency),
      };
    }
  }

  // 2b. Repli texte global de l'en-tête uniquement sur un motif avec devise explicite
  const headerText = (header.textContent?.replace(/\s+/g, ' ').trim() ?? '').replace(
    config.orderIdRegex,
    ' '
  );
  const currencyMatch = headerText.match(CURRENCY_AMOUNT_RE);
  if (currencyMatch) {
    const parsed = parseAmount(currencyMatch[0]);
    if (parsed !== null) {
      return {
        amount: parsed,
        currency: detectCurrency('', currencyMatch[0], config.defaultCurrency),
      };
    }
  }

  return { amount: 0, currency: config.defaultCurrency };
}

function addResolvedInvoiceUrl(
  rawHref: string,
  pageUrl: string,
  urls: Set<string>
): void {
  const href = rawHref.trim();
  if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return;
  if (/print\.html|\/gp\/help\//i.test(href)) return;

  try {
    const resolved = new URL(href, pageUrl).toString();
    if (isAllowedInvoiceUrl(resolved, SUPPORTED_HOSTS)) {
      urls.add(resolved);
    }
  } catch {
    // Ignorer une URL malformée
  }
}

function extractInvoiceUrls(
  card: Element,
  pageUrl: string,
  config: DomainSelectorConfig
): string[] {
  const urls = new Set<string>();

  for (const selector of config.invoiceLinkSelectors) {
    const links = Array.from(card.querySelectorAll<HTMLAnchorElement>(selector));
    for (const link of links) {
      const href = link.getAttribute('href');
      if (href) addResolvedInvoiceUrl(href, pageUrl, urls);
    }
  }

  // Support des boutons AUI Amazon (`data-a-popover='{"url":"/gp/shared-cs/ajax/invoice/..."}'`)
  const popovers = Array.from(card.querySelectorAll<HTMLElement>('[data-a-popover]'));
  for (const el of popovers) {
    const rawAttr = el.getAttribute('data-a-popover');
    if (!rawAttr || !/invoice|facture|pop|documents\/download/i.test(rawAttr)) continue;
    try {
      const parsed = JSON.parse(rawAttr) as { url?: unknown };
      if (typeof parsed?.url === 'string') {
        addResolvedInvoiceUrl(parsed.url, pageUrl, urls);
      }
    } catch {
      // JSON popover malformé ignoré
    }
  }

  return Array.from(urls);
}

/**
 * Analyse la page de commandes en lecture seule (zéro soumission, zéro mot de passe).
 */
export function scanOrdersFromDocument(
  doc: Document,
  pageUrl: string
): ScanPageResult {
  const config = getSelectorConfigForUrl(pageUrl);
  if (!config) {
    return {
      ok: false,
      reason: 'unsupported_domain',
      message:
        'Ouvrez votre page de commandes (amazon.fr ou amazon.com) pour scanner vos factures.',
    };
  }

  const cards = collectOrderCards(doc, config);
  const gate = detectSecurityGate(doc, pageUrl, config, cards.length > 0);
  if (gate) {
    return { ok: false, reason: gate.reason, message: gate.message };
  }

  const preferMdy = config.defaultCurrency === 'USD';
  const orders: ScannedOrder[] = [];

  for (const card of cards) {
    const rawIdBlock =
      queryFirstText(card, config.orderIdSelectors) || (card.textContent ?? '');
    const idMatch = rawIdBlock.match(config.orderIdRegex);
    const orderId = idMatch ? idMatch[0] : '';
    if (!orderId) continue;

    const header = findHeaderElement(card, config);
    const parsedDate = extractOrderDateFromCard(card, header, config, preferMdy);
    const { amount: parsedAmount, currency } = extractOrderTotalFromCard(
      card,
      header,
      config
    );

    const invoiceUrls = extractInvoiceUrls(card, pageUrl, config);

    if (invoiceUrls.length === 0) {
      orders.push({
        orderId,
        dateIso: parsedDate.dateIso,
        dateFr: parsedDate.dateFr,
        annee: parsedDate.annee,
        mois: parsedDate.mois,
        amount: parsedAmount,
        currency,
        invoiceUrl: null,
      });
    } else {
      invoiceUrls.forEach((url, idx) => {
        orders.push({
          orderId,
          dateIso: parsedDate.dateIso,
          dateFr: parsedDate.dateFr,
          annee: parsedDate.annee,
          mois: parsedDate.mois,
          amount: parsedAmount,
          currency,
          invoiceUrl: url,
          invoiceLabel:
            invoiceUrls.length > 1
              ? `Facture ${idx + 1}/${invoiceUrls.length}`
              : undefined,
        });
      });
    }
  }

  return {
    ok: true,
    domain: config.host,
    pageUrl,
    orders,
  };
}

if (
  typeof chrome !== 'undefined' &&
  typeof chrome.runtime !== 'undefined' &&
  typeof chrome.runtime.onMessage !== 'undefined'
) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message && message.type === 'SCAN_ORDERS_PAGE') {
      const result = scanOrdersFromDocument(document, window.location.href);
      sendResponse(result);
      return false;
    }
    return false;
  });
}
