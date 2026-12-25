import { describe, expect, it } from 'vitest';
import {
  isAuthorizedExtensionPageSender,
  isSafeRelativeDownloadPath,
} from '../src/background/security';

describe('serviceWorker security', () => {
  const extId = 'abcdefghijklmnop';
  const extOrigin = `chrome-extension://${extId}/`;

  it('autorise uniquement une page interne de l extension et bloque les Content Scripts', () => {
    expect(
      isAuthorizedExtensionPageSender(
        { id: extId, url: `${extOrigin}sidepanel.html` },
        extId,
        extOrigin
      )
    ).toBe(true);

    // Onglet interne cleaner.html top-level autorisé
    expect(
      isAuthorizedExtensionPageSender(
        { id: extId, tab: { url: `${extOrigin}cleaner.html` }, frameId: 0, url: `${extOrigin}cleaner.html` },
        extId,
        extOrigin
      )
    ).toBe(true);

    // Content Script sur amazon.fr : même sender.id mais url https:// -> bloqué
    expect(
      isAuthorizedExtensionPageSender(
        { id: extId, tab: { url: 'https://www.amazon.fr/your-orders/orders' }, url: 'https://www.amazon.fr/your-orders/orders' },
        extId,
        extOrigin
      )
    ).toBe(false);

    // Autre extension
    expect(
      isAuthorizedExtensionPageSender(
        { id: 'autre-id', url: 'chrome-extension://autre-id/sidepanel.html' },
        extId,
        extOrigin
      )
    ).toBe(false);
  });

  it('valide uniquement le format strict FactuLocale_<Année>/<nom>.pdf et rejette noms réservés Windows', () => {
    expect(
      isSafeRelativeDownloadPath(
        'FactuLocale_2026/2026-03-14_402-1234567-1234567_49.90.pdf'
      )
    ).toBe(true);
    expect(
      isSafeRelativeDownloadPath('FactuLocale_SansDate/0000-00-00_CMD1_-45.00_2.pdf')
    ).toBe(true);

    expect(isSafeRelativeDownloadPath('FactuLocale_2026/CON.pdf')).toBe(false);
    expect(isSafeRelativeDownloadPath('FactuLocale_2026/NUL.pdf')).toBe(false);
    expect(isSafeRelativeDownloadPath('a/b/c//x.pdf')).toBe(false);
    expect(isSafeRelativeDownloadPath('../secret.pdf')).toBe(false);
    expect(isSafeRelativeDownloadPath('FactuLocale_2026/test.exe')).toBe(false);
    expect(isSafeRelativeDownloadPath(null)).toBe(false);
    expect(isSafeRelativeDownloadPath(123)).toBe(false);
  });
});
