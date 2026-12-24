import type { OrderCategory } from '../../core/types';

const STORAGE_KEY = 'amacompta_categories_v1';

/**
 * Valide et nettoie une map de catégories lue depuis le stockage local.
 * Ne conserve que les entrées 'pro' (puisque 'perso' est la valeur par défaut),
 * ce qui évite toute corruption (null, tableau, valeur inconnue) et garde le stockage compact.
 */
export function sanitizeCategoriesMap(raw: unknown): Record<string, OrderCategory> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const clean: Record<string, OrderCategory> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === 'pro') {
      clean[key] = 'pro';
    }
  }
  return clean;
}

function hasChromeStorage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage !== 'undefined' &&
    typeof chrome.storage.local !== 'undefined'
  );
}

export async function loadSavedCategories(): Promise<Record<string, OrderCategory>> {
  try {
    if (hasChromeStorage()) {
      const result = await chrome.storage.local.get(STORAGE_KEY);
      return sanitizeCategoriesMap(result[STORAGE_KEY]);
    }
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      const local = window.localStorage.getItem(STORAGE_KEY);
      if (!local) return {};
      return sanitizeCategoriesMap(JSON.parse(local));
    }
    return {};
  } catch {
    return {};
  }
}

export async function saveCategories(
  categories: Record<string, OrderCategory>
): Promise<void> {
  const compact = sanitizeCategoriesMap(categories);
  try {
    if (hasChromeStorage()) {
      await chrome.storage.local.set({ [STORAGE_KEY]: compact });
      return;
    }
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
    }
  } catch {
    // Stockage indisponible (navigation privée ou quota) : on continue en mémoire vive.
  }
}
