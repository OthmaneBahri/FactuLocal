export interface DomainSelectorConfig {
  host: string;
  defaultCurrency: 'EUR' | 'USD';
  orderCardSelectors: readonly string[];
  orderHeaderSelectors: readonly string[];
  orderIdSelectors: readonly string[];
  orderIdRegex: RegExp;
  orderDateSelectors: readonly string[];
  orderTotalSelectors: readonly string[];
  invoiceLinkSelectors: readonly string[];
  captchaSelectors: readonly string[];
  captchaTextPatterns: readonly RegExp[];
  loginSelectors: readonly string[];
  loginUrlPatterns: readonly RegExp[];
}

export const SUPPORTED_HOSTS = ['www.amazon.fr', 'www.amazon.com'] as const;

const COMMON_CONFIG = {
  orderCardSelectors: [
    '.order-card',
    '.js-order-card',
    '.a-box-group.order',
    '[data-testid="order-card"]',
  ],
  // Zone d'en-tête de la carte (contient uniquement Date, Total, Destinataire, N° commande)
  orderHeaderSelectors: [
    '.order-header',
    '.order-info',
    '.a-box.a-color-offset-background',
    ':scope > .a-box:first-child',
  ],
  orderIdSelectors: [
    '.yohtmlc-order-id span[dir="ltr"]',
    '.yohtmlc-order-id bdi',
    '.yohtmlc-order-id',
    '[data-testid="order-id"]',
  ],
  orderIdRegex: /\b(?:[A-Z]\d{2}|\d{3})-\d{7}-\d{7}\b/,
  orderDateSelectors: [
    '.order-header .a-column:first-child .a-color-secondary.value',
    '.order-info .a-column:first-child .value',
    '.yohtmlc-order-date',
    '[data-testid="order-date"]',
  ],
  orderTotalSelectors: [
    '.yohtmlc-order-total .value',
    '.yohtmlc-order-total',
    '.order-header .a-column:nth-child(2) .value',
    '[data-testid="order-total"]',
  ],
  invoiceLinkSelectors: [
    'a[href*="/documents/download"]',
    'a[href$=".pdf"]',
    'a[href*=".pdf?"]',
    'a[href*="invoice"]',
    'a[href*="facture"]',
  ],
  captchaSelectors: [
    'form[action*="validateCaptcha"]',
    '#captchacharacters',
    'img[src*="captcha"]',
    '[data-testid="captcha-form"]',
  ],
  captchaTextPatterns: [
    /saisissez les caract/i,
    /enter the characters you see/i,
    /type the characters/i,
    /v[ée]rification de s[ée]curit[ée]/i,
    /not a robot/i,
  ],
  loginSelectors: [
    'form[name="signIn"]',
    '#ap_email',
    '#ap_password',
    'input[name="password"][id*="ap_"]',
  ],
  loginUrlPatterns: [/\/ap\/signin/i, /\/ap\/mfa/i, /\/ap\/cvf/i],
} as const;

export const SELECTORS_BY_HOST: Record<string, DomainSelectorConfig> = {
  'www.amazon.fr': {
    host: 'www.amazon.fr',
    defaultCurrency: 'EUR',
    ...COMMON_CONFIG,
  },
  'www.amazon.com': {
    host: 'www.amazon.com',
    defaultCurrency: 'USD',
    ...COMMON_CONFIG,
  },
};

export function getSelectorConfigForUrl(
  rawUrl: string
): DomainSelectorConfig | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    return SELECTORS_BY_HOST[parsed.hostname.toLowerCase()] ?? null;
  } catch {
    return null;
  }
}
