export const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 Mo

export type PdfValidationFailureReason =
  | 'untrusted_url'
  | 'captcha_or_login'
  | 'rate_limited'
  | 'http_error'
  | 'too_large'
  | 'not_pdf';

export type PdfValidationResult =
  | { ok: true }
  | { ok: false; reason: PdfValidationFailureReason; message: string };

const PDF_MAGIC_BYTES = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // "%PDF-"

const SECURITY_URL_PATTERNS = [
  /\/ap\/signin/i,
  /\/ap\/mfa/i,
  /\/ap\/cvf/i,
  /validatecaptcha/i,
  /captcha/i,
  /\/errors\/503/i,
  /robot[-_]?check/i,
];

const HTML_SECURITY_MARKERS = [
  /validatecaptcha/i,
  /captchacharacters/i,
  /name=["']signIn["']/i,
  /id=["']ap_email["']/i,
  /id=["']ap_password["']/i,
  /\/ap\/signin/i,
];

/**
 * Vérifie strictement qu'une URL de facture utilise HTTPS et appartient
 * à un domaine marchand autorisé (protection anti-SSRF / redirection externe).
 */
export function isAllowedInvoiceUrl(
  rawUrl: string,
  allowedHosts: readonly string[]
): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.port !== '' || parsed.username !== '' || parsed.password !== '') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return allowedHosts.some((allowed) => host === allowed.toLowerCase());
  } catch {
    return false;
  }
}

export function isLoginOrCaptchaUrl(url: string): boolean {
  return SECURITY_URL_PATTERNS.some((pattern) => pattern.test(url));
}

export function hasPdfMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_MAGIC_BYTES.length) return false;
  for (let i = 0; i < PDF_MAGIC_BYTES.length; i++) {
    if (bytes[i] !== PDF_MAGIC_BYTES[i]) return false;
  }
  return true;
}

export function htmlContainsSecurityGate(bytes: Uint8Array): boolean {
  // 64 Ko pour couvrir le <head> volumineux des pages Amazon avant le formulaire
  const sample = new TextDecoder('utf-8', { fatal: false }).decode(
    bytes.subarray(0, 65536)
  );
  return HTML_SECURITY_MARKERS.some((re) => re.test(sample));
}

/**
 * Extrait les liens directs de factures PDF (/documents/download/... ou .pdf)
 * depuis un fragment HTML légitime de menu « Facture » (popover Amazon),
 * strictement filtrés par domaine autorisé (zéro exécution de script).
 */
export function extractPdfUrlsFromInvoiceHtml(
  htmlText: string,
  baseUrl: string,
  allowedHosts: readonly string[]
): string[] {
  const found = new Set<string>();
  const hrefRe = /href\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
  let match: RegExpExecArray | null;

  while ((match = hrefRe.exec(htmlText)) !== null) {
    const rawHref = (match[1] ?? match[2] ?? '')
      .replace(/&amp;|&#38;|&#x26;/gi, '&')
      .trim();
    if (!rawHref || rawHref.startsWith('#') || /^javascript:/i.test(rawHref)) continue;
    if (/print\.html/i.test(rawHref)) continue;

    const looksLikePdf =
      /\/documents\/download\//i.test(rawHref) || /\.pdf(?:[?#]|$)/i.test(rawHref);
    if (!looksLikePdf) continue;

    try {
      const resolved = new URL(rawHref, baseUrl).toString();
      if (isAllowedInvoiceUrl(resolved, allowedHosts)) {
        found.add(resolved);
      }
    } catch {
      // Ignorer une URL malformée
    }
  }

  return Array.from(found);
}

export interface PdfHeaderPrecheckInput {
  status: number;
  finalUrl: string;
  contentType: string;
  contentLengthHeader?: string | null;
  allowedHosts: readonly string[];
}

/**
 * Contrôle rapide des en-têtes HTTP AVANT de charger le corps en mémoire.
 */
export function validatePdfHeadersPrecheck(
  input: PdfHeaderPrecheckInput
): PdfValidationResult {
  if (input.status === 429 || input.status === 503) {
    return {
      ok: false,
      reason: 'rate_limited',
      message: `Le site demande de ralentir (HTTP ${input.status}). File arrêtée par précaution.`,
    };
  }

  if (input.status === 401 || input.status === 403) {
    return {
      ok: false,
      reason: 'captcha_or_login',
      message: `Session expirée ou accès refusé (HTTP ${input.status}). Reconnectez-vous puis reprenez.`,
    };
  }

  if (isLoginOrCaptchaUrl(input.finalUrl)) {
    return {
      ok: false,
      reason: 'captcha_or_login',
      message:
        'Redirection vers une page de connexion ou CAPTCHA détectée. Arrêt automatique.',
    };
  }

  if (!isAllowedInvoiceUrl(input.finalUrl, input.allowedHosts)) {
    return {
      ok: false,
      reason: 'untrusted_url',
      message: 'Redirection vers un domaine non autorisé bloquée par sécurité.',
    };
  }

  if (input.status < 200 || input.status >= 300) {
    return {
      ok: false,
      reason: 'http_error',
      message: `Réponse HTTP inattendue (${input.status}) pour cette facture.`,
    };
  }

  if (input.contentLengthHeader) {
    const len = Number.parseInt(input.contentLengthHeader, 10);
    if (Number.isFinite(len) && len > MAX_PDF_BYTES) {
      return {
        ok: false,
        reason: 'too_large',
        message: 'Fichier ignoré : taille supérieure à la limite locale de 20 Mo.',
      };
    }
  }

  return { ok: true };
}

export interface PdfResponseCheckInput {
  status: number;
  finalUrl: string;
  contentType: string;
  bodyBytes: Uint8Array;
  allowedHosts: readonly string[];
}

/**
 * Valide intégralement une réponse HTTP de facture avant sauvegarde :
 * distingue une vraie page login/CAPTCHA (arrêt sécurité) d'une simple page HTML
 * de récapitulatif/popover (erreur non fatale sur l'item uniquement).
 */
export function validatePdfHttpResponse(
  input: PdfResponseCheckInput
): PdfValidationResult {
  const precheck = validatePdfHeadersPrecheck(input);
  if (!precheck.ok) return precheck;

  if (input.bodyBytes.byteLength > MAX_PDF_BYTES) {
    return {
      ok: false,
      reason: 'too_large',
      message: 'Fichier ignoré : taille supérieure à la limite locale de 20 Mo.',
    };
  }

  const ct = input.contentType.toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml')) {
    if (htmlContainsSecurityGate(input.bodyBytes)) {
      return {
        ok: false,
        reason: 'captcha_or_login',
        message:
          'Page de connexion ou CAPTCHA reçue à la place du PDF. Arrêt automatique.',
      };
    }
    return {
      ok: false,
      reason: 'not_pdf',
      message:
        'Ce lien renvoie une page HTML (menu ou récapitulatif) et non un PDF direct.',
    };
  }

  if (!hasPdfMagicBytes(input.bodyBytes)) {
    return {
      ok: false,
      reason: 'not_pdf',
      message: 'Fichier rejeté : en-tête binaire %PDF- absent (fichier non PDF).',
    };
  }

  if (
    ct &&
    !ct.includes('application/pdf') &&
    !ct.includes('application/octet-stream')
  ) {
    return {
      ok: false,
      reason: 'not_pdf',
      message: `Type MIME inattendu (${input.contentType}) pour une facture PDF.`,
    };
  }

  return { ok: true };
}
