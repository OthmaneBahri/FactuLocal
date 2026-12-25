/**
 * Configuration centralisée des liens externes de FactuLocale.
 *
 * Avant publication sur le Chrome Web Store / Edge Add-ons :
 * - Remplissez `PRIVACY_URL` avec l'URL publique GitHub Pages de `site/privacy.html`.
 * - Remplissez `WAITLIST_OR_CHECKOUT_URL` avec votre formulaire gratuit de liste d'attente
 *   (Phase 1) puis votre lien Lemon Squeezy / Paddle (Phase 2).
 * - Remplissez `SUPPORT_EMAIL` avec votre adresse e-mail dédiée.
 *
 * Tant qu'un champ reste vide (`''`), l'interface n'affiche aucun lien cassé.
 */
export const PRODUCT_CONFIG = {
  WEBSITE_URL: '',
  PRIVACY_URL: '',
  WAITLIST_OR_CHECKOUT_URL: '',
  SUPPORT_EMAIL: '',
} as const;

export function isSafeExternalHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
