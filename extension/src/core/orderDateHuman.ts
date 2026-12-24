import { isValidCalendarDate, parseOrderDate, stripAccents } from './parsers';

const MONTH_MAP: Record<string, number> = {
  janvier: 1,
  janv: 1,
  jan: 1,
  fevrier: 2,
  fevr: 2,
  fev: 2,
  mars: 3,
  mar: 3,
  avril: 4,
  avr: 4,
  mai: 5,
  juin: 6,
  juillet: 7,
  juil: 7,
  aout: 8,
  septembre: 9,
  sept: 9,
  sep: 9,
  octobre: 10,
  oct: 10,
  novembre: 11,
  nov: 11,
  decembre: 12,
  dec: 12,
  january: 1,
  february: 2,
  feb: 2,
  march: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

/**
 * Parse une date lisible issue d'une page de commandes, y compris avec libellé préfixé
 * ("Commande effectuée le 14 mars 2026", "Order placed March 14, 2026", "14/03/2026").
 */
export function parseHumanOrderDate(
  raw: string,
  preferMdy = false
): {
  dateFr: string;
  dateIso: string;
  annee: number | null;
  mois: string;
} {
  const cleaned = raw.replace(/[\u00A0\u202F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return { dateFr: '', dateIso: '', annee: null, mois: '' };
  }

  // 1. Format structuré exact ou embarqué (ISO / JJ/MM/AAAA / MM/DD/YYYY)
  const structured = parseOrderDate(cleaned, preferMdy);
  if (structured.dateIso) {
    return structured;
  }

  const embeddedIso = cleaned.match(/\b(\d{4}[-/]\d{1,2}[-/]\d{1,2})\b/);
  if (embeddedIso) {
    const parsed = parseOrderDate(embeddedIso[1], preferMdy);
    if (parsed.dateIso) return parsed;
  }

  const embeddedSlash = cleaned.match(/\b(\d{1,2}[-/]\d{1,2}[-/]\d{2,4})\b/);
  if (embeddedSlash) {
    const parsed = parseOrderDate(embeddedSlash[1], preferMdy);
    if (parsed.dateIso) return parsed;
  }

  const norm = stripAccents(cleaned)
    .toLowerCase()
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let year: number | null = null;
  let month: number | null = null;
  let day: number | null = null;

  // 2. Format "14 mars 2026", "Commande effectuée le 1er avril 2026", "14 March 2026"
  const dmyText = norm.match(
    /\b(\d{1,2})(?:er|st|nd|rd|th)?\s+([a-z]+)\.?\s+(\d{4})\b/
  );
  if (dmyText && MONTH_MAP[dmyText[2]]) {
    day = Number(dmyText[1]);
    month = MONTH_MAP[dmyText[2]];
    year = Number(dmyText[3]);
  } else {
    // 3. Format anglais "Order placed March 14 2026" ou "Feb. 5 2026"
    const mdyText = norm.match(
      /\b([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s+(\d{4})\b/
    );
    if (mdyText && MONTH_MAP[mdyText[1]]) {
      month = MONTH_MAP[mdyText[1]];
      day = Number(mdyText[2]);
      year = Number(mdyText[3]);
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
