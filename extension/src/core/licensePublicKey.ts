/**
 * Clé publique Ed25519 de production (format SPKI Base64) pour FactuLocale.
 * Vérifie les clés de licence `FLOC-...` 100 % hors-ligne (zéro requête serveur).
 * La clé privée correspondante est stockée localement dans `extension/.secrets/`
 * (exclu de Git et de `extension/dist/`).
 */
export const DEFAULT_LICENSE_PUBLIC_KEY_SPKI_BASE64 =
  'MCowBQYDK2VwAyEAYuOHW3swzp5xRe6c1PBGnFtWsMQvRXrE2AjnE/Nhb0s=';
