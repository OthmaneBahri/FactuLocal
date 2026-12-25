import {
  createFreeLicenseState,
  verifySignedLicenseKey,
  type LicenseState,
  type LicenseTier,
} from '../../core/licenseManager';

const LICENSE_KEY_STORAGE = 'amacompta_license_key_v1';
const FREE_PDF_USED_STORAGE = 'amacompta_free_pdf_used_v1';
const DEV_TIER_STORAGE = 'amacompta_dev_override_tier_v1';

function hasChromeLocalStorage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage !== 'undefined' &&
    typeof chrome.storage.local !== 'undefined'
  );
}

async function readRawString(key: string): Promise<string> {
  try {
    if (hasChromeLocalStorage()) {
      const res = await chrome.storage.local.get(key);
      return typeof res[key] === 'string' ? res[key] : '';
    }
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      return window.localStorage.getItem(key) ?? '';
    }
    return '';
  } catch {
    return '';
  }
}

async function writeRawString(key: string, value: string | null): Promise<void> {
  try {
    if (hasChromeLocalStorage()) {
      if (value === null) {
        await chrome.storage.local.remove(key);
      } else {
        await chrome.storage.local.set({ [key]: value });
      }
      return;
    }
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      if (value === null) {
        window.localStorage.removeItem(key);
      } else {
        window.localStorage.setItem(key, value);
      }
    }
  } catch {
    // Stockage indisponible : maintien en mémoire vive.
  }
}

export async function loadCurrentLicenseState(): Promise<LicenseState> {
  if (import.meta.env.DEV) {
    const devTier = await readRawString(DEV_TIER_STORAGE);
    if (devTier === 'annual') {
      return {
        tier: 'annual',
        isPaid: true,
        licenseId: 'AMACOMPTA_DEV_TEST_MODE-ANNUAL',
        expiresAt: '2099-12-31',
        statusMessage: 'Mode test local DEV : Pass annuel simulé (absent en production).',
      };
    }
    if (devTier === 'lifetime') {
      return {
        tier: 'lifetime',
        isPaid: true,
        licenseId: 'AMACOMPTA_DEV_TEST_MODE-LIFETIME',
        expiresAt: null,
        statusMessage: 'Mode test local DEV : Licence à vie simulée (absent en production).',
      };
    }
  }

  const rawKey = await readRawString(LICENSE_KEY_STORAGE);
  if (!rawKey) return createFreeLicenseState();
  return verifySignedLicenseKey(rawKey);
}

export interface ActivateLicenseOutcome {
  ok: boolean;
  state: LicenseState;
  feedback: string;
}

/**
 * Active une clé signée Ed25519. Ne supprime JAMAIS une licence déjà active
 * si le champ est vide ou contient une faute de frappe.
 */
export async function activateLicenseKey(
  rawKey: string
): Promise<ActivateLicenseOutcome> {
  const trimmed = rawKey.trim();
  if (!trimmed) {
    const current = await loadCurrentLicenseState();
    return {
      ok: false,
      state: current,
      feedback: 'Veuillez coller une clé de licence (FLOC-...) avant de cliquer sur Activer.',
    };
  }

  const verified = await verifySignedLicenseKey(trimmed);
  if (verified.isPaid) {
    await writeRawString(LICENSE_KEY_STORAGE, trimmed);
    return {
      ok: true,
      state: verified,
      feedback: verified.statusMessage,
    };
  }

  const current = await loadCurrentLicenseState();
  return {
    ok: false,
    state: current,
    feedback: verified.statusMessage,
  };
}

export async function clearStoredLicenseKey(): Promise<LicenseState> {
  await writeRawString(LICENSE_KEY_STORAGE, null);
  if (import.meta.env.DEV) {
    await writeRawString(DEV_TIER_STORAGE, null);
  }
  return createFreeLicenseState('Clé retirée — version gratuite active.');
}

export async function setDevTestLicenseTier(tier: LicenseTier): Promise<LicenseState> {
  if (import.meta.env.DEV) {
    if (tier === 'free') {
      await writeRawString(DEV_TIER_STORAGE, null);
    } else {
      await writeRawString(DEV_TIER_STORAGE, tier);
    }
  }
  return loadCurrentLicenseState();
}

/**
 * Compteur persistant des factures PDF réellement téléchargées en version gratuite
 * (empêche le contournement du quota de 5 PDF par rescan ou changement de page).
 */
export async function loadFreePdfUsedCount(): Promise<number> {
  const raw = await readRawString(FREE_PDF_USED_STORAGE);
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export async function incrementFreePdfUsedCount(delta = 1): Promise<number> {
  const current = await loadFreePdfUsedCount();
  const next = current + Math.max(0, Math.trunc(delta));
  await writeRawString(FREE_PDF_USED_STORAGE, String(next));
  return next;
}

/**
 * Synchronise en temps réel les changements de licence ou de quota entre
 * cleaner.html et sidepanel.html (via chrome.storage.onChanged ou window.storage).
 */
export function subscribeLicenseChanges(
  onChange: (state: LicenseState, freePdfUsed: number) => void
): () => void {
  const watchedKeys = new Set([
    LICENSE_KEY_STORAGE,
    FREE_PDF_USED_STORAGE,
    ...(import.meta.env.DEV ? [DEV_TIER_STORAGE] : []),
  ]);

  const notify = (): void => {
    void Promise.all([loadCurrentLicenseState(), loadFreePdfUsedCount()]).then(
      ([state, used]) => onChange(state, used)
    );
  };

  if (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage !== 'undefined' &&
    typeof chrome.storage.onChanged !== 'undefined'
  ) {
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ): void => {
      if (areaName !== 'local') return;
      if (Object.keys(changes).some((k) => watchedKeys.has(k))) {
        notify();
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }

  if (typeof window !== 'undefined') {
    const listener = (e: StorageEvent): void => {
      if (e.key === null || watchedKeys.has(e.key)) {
        notify();
      }
    };
    window.addEventListener('storage', listener);
    return () => window.removeEventListener('storage', listener);
  }

  return () => {};
}
