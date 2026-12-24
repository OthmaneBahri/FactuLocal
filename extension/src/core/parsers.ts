export function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function roundCurrency(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function isValidCalendarDate(
  year: number,
  month: number,
  day: number
): boolean {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

export const SLASH_DATE_RE =
  /^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/;

/**
 * Parse une date ISO UTC (2026-03-14T09:45:12Z), ISO courte (2026-03-14),
 * européenne (14/03/2026) ou US (03/14/2026, 03/14/26) sans décalage de fuseau horaire.
 */
export function parseOrderDate(
  raw: string,
  preferMdy = false
): {
  dateFr: string;
  dateIso: string;
  annee: number | null;
  mois: string;
} {
  const cleaned = raw.trim();
  if (!cleaned) {
    return { dateFr: '', dateIso: '', annee: null, mois: '' };
  }

  let year: number | null = null;
  let month: number | null = null;
  let day: number | null = null;

  const isoMatch = cleaned.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i
  );
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const dmyMatch = cleaned.match(SLASH_DATE_RE);
    if (dmyMatch) {
      const a = Number(dmyMatch[1]);
      const b = Number(dmyMatch[2]);
      const rawYear = Number(dmyMatch[3]);
      year =
        dmyMatch[3].length === 2
          ? rawYear >= 90
            ? 1900 + rawYear
            : 2000 + rawYear
          : rawYear;

      if (b > 12 && a <= 12) {
        month = a;
        day = b;
      } else if (a > 12 && b <= 12) {
        day = a;
        month = b;
      } else if (preferMdy) {
        month = a;
        day = b;
      } else {
        day = a;
        month = b;
      }
    }
  }

  if (
    year === null ||
    month === null ||
    day === null ||
    !isValidCalendarDate(year, month, day)
  ) {
    return { dateFr: '', dateIso: '', annee: null, mois: '' };
  }

  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  const yyyy = String(year);

  return {
    dateFr: `${dd}/${mm}/${yyyy}`,
    dateIso: `${yyyy}-${mm}-${dd}`,
    annee: year,
    mois: mm,
  };
}

/**
 * Normalise un montant texte FR ou US (espaces insécables, devises US$/€/EUR,
 * milliers, signe moins Unicode/final ou parenthèses comptables) en nombre à 2 décimales.
 */
export function parseAmount(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || /^not\s*applicable$|^n\/a$|^-$|^--$/i.test(trimmed)) {
    return null;
  }

  let negative = false;
  let working = trimmed
    .replace(/\u2212/g, '-')
    .replace(/\b(?:US|CA|AU|NZ)\$/gi, '')
    .replace(/\b(?:EUR|USD|GBP|CHF|CAD)\b/gi, '')
    .replace(/[€$£\s\u00A0\u202F']/g, '');

  if (working.startsWith('(') && working.endsWith(')')) {
    negative = true;
    working = working.slice(1, -1);
  }

  if (working.startsWith('-')) {
    negative = true;
    working = working.slice(1);
  } else if (working.startsWith('+')) {
    working = working.slice(1);
  }

  if (working.endsWith('-')) {
    negative = true;
    working = working.slice(0, -1);
  }

  if (!working || !/^[0-9.,]+$/.test(working)) {
    return null;
  }

  const hasComma = working.includes(',');
  const hasDot = working.includes('.');

  if (hasComma && hasDot) {
    if (working.lastIndexOf(',') > working.lastIndexOf('.')) {
      working = working.replace(/\./g, '').replace(',', '.');
    } else {
      working = working.replace(/,/g, '');
    }
  } else if (hasComma) {
    const commaParts = working.split(',');
    if (commaParts.length > 2) {
      working = working.replace(/,/g, '');
    } else {
      const [intPart, fracPart] = commaParts;
      if (/^[1-9]\d{0,2}$/.test(intPart) && fracPart.length === 3) {
        working = `${intPart}${fracPart}`;
      } else {
        working = `${intPart}.${fracPart}`;
      }
    }
  } else if (hasDot) {
    const dotParts = working.split('.');
    if (dotParts.length > 2) {
      working = working.replace(/\./g, '');
    }
  }

  const parsed = Number(working);
  if (!Number.isFinite(parsed)) {
    return null;
  }

  return roundCurrency(negative ? -parsed : parsed);
}

export function detectCurrency(
  rawCurrency: string,
  rawAmount: string,
  defaultCurrency = 'EUR'
): string {
  const explicit = rawCurrency.trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(explicit)) return explicit;
  if (rawAmount.includes('€') || /\bEUR\b/i.test(rawAmount)) return 'EUR';
  if (/\bCA\$/i.test(rawAmount) || /\bCAD\b/i.test(rawAmount)) return 'CAD';
  if (rawAmount.includes('$') || /\bUSD\b/i.test(rawAmount)) return 'USD';
  if (rawAmount.includes('£') || /\bGBP\b/i.test(rawAmount)) return 'GBP';
  if (/\bCHF\b/i.test(rawAmount)) return 'CHF';
  return defaultCurrency;
}
