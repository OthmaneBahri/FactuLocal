import { WINDOWS_RESERVED_NAMES } from '../core/downloadQueue';

const STRICT_INVOICE_PATH_RE =
  /^FactuLocale_(?:\d{4}|SansDate)\/[A-Za-z0-9][A-Za-z0-9._-]*\.pdf$/;

/**
 * Vérifie strictement qu'un message provient du Side Panel (ou d'une page interne
 * de l'extension, jamais d'un Content Script injecté sur un site tiers).
 */
export function isAuthorizedExtensionPageSender(
  sender: { id?: string; tab?: { url?: string }; frameId?: number; url?: string },
  runtimeId: string,
  extensionOrigin: string
): boolean {
  if (sender.id !== runtimeId) return false;
  if (typeof sender.url !== 'string' || !sender.url.startsWith(extensionOrigin)) {
    return false;
  }
  // Si le message provient d'un onglet (ex. cleaner.html), exiger top-level frame interne
  if (sender.tab !== undefined) {
    const tabUrl = sender.tab?.url;
    if (typeof tabUrl !== 'string' || !tabUrl.startsWith(extensionOrigin)) {
      return false;
    }
    if (sender.frameId !== undefined && sender.frameId !== 0) {
      return false;
    }
  }
  return true;
}

/**
 * Valide qu'un chemin de téléchargement PDF respecte exactement le format
 * FactuLocale_<Année|SansDate>/<nom>.pdf, sans traversal ni nom réservé Windows.
 */
export function isSafeRelativeDownloadPath(filename: unknown): filename is string {
  if (typeof filename !== 'string') return false;
  if (filename.length === 0 || filename.length > 200) return false;
  if (filename.includes('..') || filename.includes('\\') || filename.includes('//')) {
    return false;
  }
  if (!STRICT_INVOICE_PATH_RE.test(filename)) return false;

  const filePart = filename.split('/')[1] ?? '';
  const baseUpper = filePart.split('.')[0].toUpperCase();
  if (WINDOWS_RESERVED_NAMES.has(baseUpper)) return false;

  return true;
}
