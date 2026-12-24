import { WINDOWS_RESERVED_NAMES } from '../core/downloadQueue';

const STRICT_INVOICE_PATH_RE =
  /^AmaCompta_(?:\d{4}|SansDate)\/[A-Za-z0-9][A-Za-z0-9._-]*\.pdf$/;

/**
 * Vérifie strictement qu'un message provient d'une page interne de l'extension
 * (sidepanel.html / cleaner.html) et JAMAIS d'un Content Script injecté dans un onglet web.
 */
export function isAuthorizedExtensionPageSender(
  sender: { id?: string; tab?: unknown; url?: string },
  runtimeId: string,
  extensionOrigin: string
): boolean {
  return (
    sender.id === runtimeId &&
    sender.tab === undefined &&
    typeof sender.url === 'string' &&
    sender.url.startsWith(extensionOrigin)
  );
}

/**
 * Valide qu'un chemin de téléchargement PDF respecte exactement le format
 * AmaCompta_<Année|SansDate>/<nom>.pdf, sans traversal ni nom réservé Windows.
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
