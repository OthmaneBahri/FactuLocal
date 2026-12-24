import { describe, expect, it } from 'vitest';
import {
  exportOrdersToCsv,
  formatNumericCell,
  sanitizeCsvTextCell,
} from '../src/core/csvExporter';
import type { NormalizedOrder } from '../src/core/types';

function makeOrder(overrides: Partial<NormalizedOrder> = {}): NormalizedOrder {
  return {
    id: 'row-1',
    storageKey: 'CMD-1::2026-03-14::Test',
    dateFr: '14/03/2026',
    dateIso: '2026-03-14',
    annee: 2026,
    mois: '03',
    orderId: '402-1234567-1234567',
    productName: 'Adaptateur USB-C',
    quantity: 1,
    amount: 29.9,
    currency: 'EUR',
    status: 'validee',
    rawStatus: 'Closed',
    isMixedPayment: false,
    paymentMethod: 'Visa - 1234',
    category: 'pro',
    ...overrides,
  };
}

describe('Anti-CSV injection (sécurité vs remboursements négatifs)', () => {
  it('neutralise toutes les formules dangereuses y compris contrôles C0 et zero-width', () => {
    expect(sanitizeCsvTextCell('=CMD|" /C calc"!A0')).toBe('\'=CMD|" /C calc"!A0');
    expect(sanitizeCsvTextCell('+1+1')).toBe("'+1+1");
    expect(sanitizeCsvTextCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvTextCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeCsvTextCell('  =HYPERLINK("http://evil")')).toBe('\'  =HYPERLINK("http://evil")');
    expect(sanitizeCsvTextCell('\t=1+1')).toBe("'\t=1+1");
    expect(sanitizeCsvTextCell('\r\n+1+1')).toBe("'\r\n+1+1");
    expect(sanitizeCsvTextCell('\u0000=1+1')).toBe("'\u0000=1+1");
    expect(sanitizeCsvTextCell('\u200B=1+1')).toBe("'\u200B=1+1");
  });

  it('ne modifie pas les textes inoffensifs', () => {
    expect(sanitizeCsvTextCell('Clavier ergonomique')).toBe('Clavier ergonomique');
    expect(sanitizeCsvTextCell('402-1234567-1234567')).toBe('402-1234567-1234567');
  });

  it('préserve les montants négatifs valides sans apostrophe et sécurise NaN', () => {
    expect(formatNumericCell(-49.9, 'fr-excel', 2)).toBe('-49,90');
    expect(formatNumericCell(-49.9, 'us-sheets', 2)).toBe('-49.90');
    expect(formatNumericCell(-0, 'fr-excel', 2)).toBe('0,00');
    expect(formatNumericCell(Number.NaN, 'fr-excel', 2)).toBe('0,00');
  });
});

describe('exportOrdersToCsv', () => {
  it('génère un CSV UTF-8 avec BOM en format Excel FR (;) et vue synthétique', () => {
    const orders = [
      makeOrder({ amount: 129.9, category: 'pro' }),
      makeOrder({
        id: 'row-2',
        orderId: '-CMD-MALICIOUS',
        productName: '=HYPERLINK("https://evil.example","Cliquez")',
        amount: -49.9,
        status: 'retour',
        category: 'perso',
      }),
    ];

    const csv = exportOrdersToCsv(orders, {
      preset: 'fr-excel',
      viewMode: 'synthetique',
    });

    expect(csv.startsWith('\uFEFF')).toBe(true);

    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      'Date;Année;Mois;Numéro de commande;Article;Catégorie;Statut;Montant;Devise'
    );
    expect(lines[1]).toBe(
      '14/03/2026;2026;03;402-1234567-1234567;Adaptateur USB-C;Pro;Validée;129,90;EUR'
    );
    expect(lines[2]).toContain("'-CMD-MALICIOUS;");
    expect(lines[2]).toContain('"\'=HYPERLINK(""https://evil.example"",""Cliquez"")"');
    expect(lines[2]).toContain(';-49,90;EUR');
  });

  it('génère une vue détaillée en format Google Sheets / US (,) et protège paymentMethod', () => {
    const order = makeOrder({
      annee: null,
      quantity: 2,
      amount: 59.5,
      isMixedPayment: true,
      paymentMethod: '=EVIL_PAYMENT',
    });

    const csv = exportOrdersToCsv([order], {
      preset: 'us-sheets',
      viewMode: 'detaillee',
    });

    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines[0]).toBe(
      'Date,Année,Mois,Numéro de commande,Article,Quantité,Montant,Devise,Statut,Paiement mixte,Moyen de paiement,Catégorie'
    );
    expect(lines[1]).toBe(
      "14/03/2026,,03,402-1234567-1234567,Adaptateur USB-C,2,59.50,EUR,Validée,Oui,'=EVIL_PAYMENT,Pro"
    );
  });

  it('gère un tableau vide proprement (en-têtes seuls + BOM)', () => {
    const csv = exportOrdersToCsv([], { preset: 'fr-excel', viewMode: 'synthetique' });
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.slice(1).trimEnd().split('\r\n')).toHaveLength(1);
  });
});
