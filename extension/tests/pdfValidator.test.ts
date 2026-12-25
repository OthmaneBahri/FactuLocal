import { describe, expect, it } from 'vitest';
import {
  extractPdfUrlsFromInvoiceHtml,
  hasPdfMagicBytes,
  isAllowedInvoiceUrl,
  isLoginOrCaptchaUrl,
  MAX_PDF_BYTES,
  validatePdfHeadersPrecheck,
  validatePdfHttpResponse,
} from '../src/core/pdfValidator';

const HOSTS = ['www.amazon.fr', 'www.amazon.com'] as const;
const VALID_PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
const LOGIN_HTML_BYTES = new TextEncoder().encode(
  '<!doctype html><html><body><form name="signIn"><input id="ap_email"/></form></body></html>'
);
const POPOVER_HTML_BYTES = new TextEncoder().encode(
  '<!doctype html><html><body><ul><li>Facture 1</li></ul></body></html>'
);

describe('pdfValidator', () => {
  it('valide uniquement les URLs HTTPS standard sans port ni identifiants des domaines autorisés', () => {
    expect(isAllowedInvoiceUrl('https://www.amazon.fr/documents/download/123', HOSTS)).toBe(true);
    expect(isAllowedInvoiceUrl('http://www.amazon.fr/documents/download/123', HOSTS)).toBe(false);
    expect(isAllowedInvoiceUrl('https://www.amazon.fr:8443/documents/download/123', HOSTS)).toBe(false);
    expect(isAllowedInvoiceUrl('https://user:pass@www.amazon.fr/documents/download/123', HOSTS)).toBe(false);
    expect(isAllowedInvoiceUrl('https://evil.example/invoice.pdf', HOSTS)).toBe(false);
    expect(isAllowedInvoiceUrl('javascript:alert(1)', HOSTS)).toBe(false);
  });

  it('détecte les URLs de login/CAPTCHA et vérifie les magic bytes %PDF-', () => {
    expect(isLoginOrCaptchaUrl('https://www.amazon.fr/ap/signin?openid=1')).toBe(true);
    expect(isLoginOrCaptchaUrl('https://www.amazon.fr/errors/validateCaptcha')).toBe(true);
    expect(hasPdfMagicBytes(VALID_PDF_BYTES)).toBe(true);
    expect(hasPdfMagicBytes(LOGIN_HTML_BYTES)).toBe(false);
  });

  it('accepte une réponse PDF authentique', () => {
    const res = validatePdfHttpResponse({
      status: 200,
      finalUrl: 'https://www.amazon.fr/documents/download/abc/invoice.pdf',
      contentType: 'application/pdf',
      bodyBytes: VALID_PDF_BYTES,
      allowedHosts: HOSTS,
    });
    expect(res).toEqual({ ok: true });
  });

  it('distingue une page HTML login/CAPTCHA (arrêt sécurité) d un simple HTML popover (not_pdf non fatal)', () => {
    const loginRes = validatePdfHttpResponse({
      status: 200,
      finalUrl: 'https://www.amazon.fr/documents/download/abc/invoice.pdf',
      contentType: 'text/html; charset=UTF-8',
      bodyBytes: LOGIN_HTML_BYTES,
      allowedHosts: HOSTS,
    });
    expect(loginRes.ok).toBe(false);
    if (!loginRes.ok) expect(loginRes.reason).toBe('captcha_or_login');

    const popoverRes = validatePdfHttpResponse({
      status: 200,
      finalUrl: 'https://www.amazon.fr/gp/shared-cs/ajax/invoice/1',
      contentType: 'text/html; charset=UTF-8',
      bodyBytes: POPOVER_HTML_BYTES,
      allowedHosts: HOSTS,
    });
    expect(popoverRes.ok).toBe(false);
    if (!popoverRes.ok) expect(popoverRes.reason).toBe('not_pdf');
  });

  it('bloque HTTP 429/503, redirection login, fichier > 20 Mo et faux PDF', () => {
    const rl = validatePdfHeadersPrecheck({
      status: 429,
      finalUrl: 'https://www.amazon.fr/documents/download/1',
      contentType: 'application/pdf',
      allowedHosts: HOSTS,
    });
    expect(rl.ok).toBe(false);
    if (!rl.ok) expect(rl.reason).toBe('rate_limited');

    const huge = validatePdfHeadersPrecheck({
      status: 200,
      finalUrl: 'https://www.amazon.fr/documents/download/1',
      contentType: 'application/pdf',
      contentLengthHeader: String(MAX_PDF_BYTES + 1),
      allowedHosts: HOSTS,
    });
    expect(huge.ok).toBe(false);
    if (!huge.ok) expect(huge.reason).toBe('too_large');

    const redir = validatePdfHttpResponse({
      status: 200,
      finalUrl: 'https://www.amazon.fr/ap/signin',
      contentType: 'text/html',
      bodyBytes: LOGIN_HTML_BYTES,
      allowedHosts: HOSTS,
    });
    expect(redir.ok).toBe(false);
    if (!redir.ok) expect(redir.reason).toBe('captcha_or_login');

    const fakePdf = validatePdfHttpResponse({
      status: 200,
      finalUrl: 'https://www.amazon.fr/documents/download/1',
      contentType: 'application/pdf',
      bodyBytes: POPOVER_HTML_BYTES,
      allowedHosts: HOSTS,
    });
    expect(fakePdf.ok).toBe(false);
    if (!fakePdf.ok) expect(fakePdf.reason).toBe('not_pdf');
  });

  it('extrait uniquement les vrais liens PDF autorisés depuis un popover HTML Amazon', () => {
    const popoverHtml = `
      <ul>
        <li><a href="/documents/download/uuid-1/invoice.pdf?download=1&amp;ref=1">Facture 1</a></li>
        <li><a href="/gp/css/summary/print.html?orderID=404-123">Récapitulatif imprimable</a></li>
        <li><a href="https://evil.example/fake.pdf">Externe bloqué</a></li>
      </ul>
    `;
    const urls = extractPdfUrlsFromInvoiceHtml(
      popoverHtml,
      'https://www.amazon.fr/gp/shared-cs/ajax/invoice/invoice.html',
      HOSTS
    );
    expect(urls).toEqual([
      'https://www.amazon.fr/documents/download/uuid-1/invoice.pdf?download=1&ref=1',
    ]);
  });
});
