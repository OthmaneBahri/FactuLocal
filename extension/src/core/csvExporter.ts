import type { CsvFormatPreset, ExportOptions, NormalizedOrder, OrderStatus } from './types';

const UTF8_BOM = '\uFEFF';
const FORMULA_TRIGGER = /^[=+\-@|\u2212]/;
// Contrôles C0 (\x00-\x1F), DEL (\x7F) et caractères zero-width / BOM invisibles
const LEADING_CONTROL = /^[\u0000-\u001F\u007F]/;
const LEADING_INVISIBLE = /^[\s\u0000-\u001F\u007F\u200B-\u200D\u2060\uFEFF]+/;
const PURE_SIGNED_NUMBER = /^-?\d+([.,]\d+)?$/;

/**
 * Neutralise les formules dangereuses (CSV Injection) sur les cellules texte libres :
 * préfixe d'une apostrophe toute chaîne commençant (après espaces, contrôles C0 ou
 * caractères invisibles) par =, +, -, @ ou par un caractère de contrôle.
 */
export function sanitizeCsvTextCell(value: string): string {
  if (!value) return '';
  const trimmedStart = value.replace(LEADING_INVISIBLE, '');
  if (LEADING_CONTROL.test(value) || FORMULA_TRIGGER.test(trimmedStart)) {
    return `'${value}`;
  }
  return value;
}

/**
 * Formate une cellule numérique validée sans apostrophe afin de préserver
 * les calculs Excel/Google Sheets (=SOMME) y compris sur les remboursements négatifs.
 */
export function formatNumericCell(
  value: number,
  preset: CsvFormatPreset,
  decimals = 2
): string {
  const safeNumber = Number.isFinite(value) ? value : 0;
  const fixed = decimals > 0 ? safeNumber.toFixed(decimals) : String(Math.trunc(safeNumber));
  const normalized = fixed === '-0.00' || fixed === '-0' ? (decimals > 0 ? '0.00' : '0') : fixed;
  const formatted = preset === 'fr-excel' ? normalized.replace('.', ',') : normalized;

  if (!PURE_SIGNED_NUMBER.test(formatted)) {
    return sanitizeCsvTextCell(formatted);
  }
  return formatted;
}

function escapeCsvCell(value: string, delimiter: string): string {
  const mustQuote =
    value.includes(delimiter) ||
    value.includes('"') ||
    value.includes('\n') ||
    value.includes('\r');
  if (!mustQuote) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

function formatStatusLabel(status: OrderStatus): string {
  switch (status) {
    case 'validee':
      return 'Validée';
    case 'annulee':
      return 'Annulée';
    case 'retour':
      return 'Retour / Remboursement';
  }
}

function formatCategoryLabel(category: NormalizedOrder['category']): string {
  return category === 'pro' ? 'Pro' : 'Perso';
}

/**
 * Génère le contenu CSV complet (avec BOM UTF-8 pour Excel) en vue synthétique
 * ou détaillée, protégé contre l'injection de formules CSV.
 */
export function exportOrdersToCsv(
  orders: NormalizedOrder[],
  options: ExportOptions
): string {
  const delimiter = options.preset === 'fr-excel' ? ';' : ',';
  const lines: string[] = [];

  if (options.viewMode === 'synthetique') {
    const headers = [
      'Date',
      'Année',
      'Mois',
      'Numéro de commande',
      'Article',
      'Catégorie',
      'Statut',
      'Montant',
      'Devise',
    ];
    lines.push(headers.map((h) => escapeCsvCell(h, delimiter)).join(delimiter));

    for (const order of orders) {
      const cells = [
        sanitizeCsvTextCell(order.dateFr),
        order.annee !== null ? formatNumericCell(order.annee, options.preset, 0) : '',
        sanitizeCsvTextCell(order.mois),
        sanitizeCsvTextCell(order.orderId),
        sanitizeCsvTextCell(order.productName),
        formatCategoryLabel(order.category),
        formatStatusLabel(order.status),
        formatNumericCell(order.amount, options.preset, 2),
        sanitizeCsvTextCell(order.currency),
      ];
      lines.push(cells.map((c) => escapeCsvCell(c, delimiter)).join(delimiter));
    }
  } else {
    const headers = [
      'Date',
      'Année',
      'Mois',
      'Numéro de commande',
      'Article',
      'Quantité',
      'Montant',
      'Devise',
      'Statut',
      'Paiement mixte',
      'Moyen de paiement',
      'Catégorie',
    ];
    lines.push(headers.map((h) => escapeCsvCell(h, delimiter)).join(delimiter));

    for (const order of orders) {
      const cells = [
        sanitizeCsvTextCell(order.dateFr),
        order.annee !== null ? formatNumericCell(order.annee, options.preset, 0) : '',
        sanitizeCsvTextCell(order.mois),
        sanitizeCsvTextCell(order.orderId),
        sanitizeCsvTextCell(order.productName),
        formatNumericCell(order.quantity, options.preset, 0),
        formatNumericCell(order.amount, options.preset, 2),
        sanitizeCsvTextCell(order.currency),
        formatStatusLabel(order.status),
        order.isMixedPayment ? 'Oui' : 'Non',
        sanitizeCsvTextCell(order.paymentMethod),
        formatCategoryLabel(order.category),
      ];
      lines.push(cells.map((c) => escapeCsvCell(c, delimiter)).join(delimiter));
    }
  }

  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`;
}
