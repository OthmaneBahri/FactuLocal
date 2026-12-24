import { describe, expect, it } from 'vitest';
import {
  cleanOrdersCsv,
  detectMixedPayment,
  detectOrderStatus,
  filterOrders,
  parseAmount,
  parseOrderDate,
} from '../src/core/csvCleaner';
import type { OrderFilters } from '../src/core/types';

describe('parseOrderDate', () => {
  it('convertit une date ISO UTC et avec fuseau horaire sans décalage', () => {
    expect(parseOrderDate('2026-03-14T00:05:12Z')).toEqual({
      dateFr: '14/03/2026',
      dateIso: '2026-03-14',
      annee: 2026,
      mois: '03',
    });
    expect(parseOrderDate('2026-03-14T23:55:00+02:00').dateFr).toBe('14/03/2026');
    expect(parseOrderDate('2026-03-14T01:00:00-05:00').dateFr).toBe('14/03/2026');
  });

  it('gère les formats ISO courts, européens JJ/MM/AAAA, US MM/DD/YY et années bissextiles', () => {
    expect(parseOrderDate('2025-11-02').dateFr).toBe('02/11/2025');
    expect(parseOrderDate('05/07/2026')).toEqual({
      dateFr: '05/07/2026',
      dateIso: '2026-07-05',
      annee: 2026,
      mois: '07',
    });
    expect(parseOrderDate('03/14/26').dateFr).toBe('14/03/2026');
    expect(parseOrderDate('03/05/2026', true).dateFr).toBe('05/03/2026');
    expect(parseOrderDate('2024-02-29').dateFr).toBe('29/02/2024');
  });

  it('rejette les dates impossibles et suffixes invalides', () => {
    expect(parseOrderDate('2026-02-29').annee).toBeNull();
    expect(parseOrderDate('2026-02-30').annee).toBeNull();
    expect(parseOrderDate('2026-03-14 invalide').annee).toBeNull();
    expect(parseOrderDate('invalide').dateFr).toBe('');
  });
});

describe('parseAmount', () => {
  it('normalise les montants FR avec espaces insécables, milliers et symbole €', () => {
    expect(parseAmount('1\u00A0234,56 €')).toBe(1234.56);
    expect(parseAmount('2\u202F499,90 EUR')).toBe(2499.9);
    expect(parseAmount('1.234.567,89 €')).toBe(1234567.89);
    expect(parseAmount('49,90')).toBe(49.9);
    expect(parseAmount('0,125')).toBe(0.13);
    expect(Object.is(parseAmount('-0,00 €'), 0)).toBe(true);
  });

  it('normalise les montants US/CA avec virgule de milliers et devises', () => {
    expect(parseAmount('$1,234.56')).toBe(1234.56);
    expect(parseAmount('1,234,567.89')).toBe(1234567.89);
    expect(parseAmount('US$19.99')).toBe(19.99);
    expect(parseAmount('CA$29.50')).toBe(29.5);
    expect(parseAmount('1,250')).toBe(1250);
    expect(parseAmount('89.99 USD')).toBe(89.99);
  });

  it('gère les montants négatifs, moins Unicode/final et parenthèses comptables avec devise', () => {
    expect(parseAmount('-49,90 €')).toBe(-49.9);
    expect(parseAmount('−19,50')).toBe(-19.5);
    expect(parseAmount('49,90-')).toBe(-49.9);
    expect(parseAmount('(35.00)')).toBe(-35);
    expect(parseAmount('€(49,90)')).toBe(-49.9);
    expect(parseAmount('$(49.90)')).toBe(-49.9);
    expect(parseAmount('(49,90) €')).toBe(-49.9);
    expect(parseAmount('(-49.90)')).toBe(-49.9);
  });

  it('retourne null sur Not Applicable ou chaîne non numérique', () => {
    expect(parseAmount('Not Applicable')).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });
});

describe('detectOrderStatus', () => {
  it('distingue correctement validée, annulée et retour sans faux positif sur Credit Card', () => {
    expect(detectOrderStatus('Paid by Credit Card', 120)).toBe('validee');
    expect(detectOrderStatus('Closed', 45)).toBe('validee');
    expect(detectOrderStatus('Cancelled', -20)).toBe('annulee');
    expect(detectOrderStatus('Annulée', 50)).toBe('annulee');
    expect(detectOrderStatus('Credit Memo', 30)).toBe('retour');
    expect(detectOrderStatus('Closed', -15)).toBe('retour');
  });
});

describe('detectMixedPayment', () => {
  it('détecte les paiements mixtes (carte cadeau + CB, points + CB, pipe)', () => {
    expect(detectMixedPayment('Gift Certificate/Card and Visa - 4242')).toBe(true);
    expect(detectMixedPayment('Carte cadeau + Mastercard')).toBe(true);
    expect(detectMixedPayment('Points fidélité + CB')).toBe(true);
    expect(detectMixedPayment('Visa, PayPal')).toBe(true);
    expect(detectMixedPayment('Visa - 1234 | Mastercard - 5678')).toBe(true);
  });

  it('ne crée pas de faux positif sur un moyen unique ou nom de banque avec &', () => {
    expect(detectMixedPayment('Visa - 4242')).toBe(false);
    expect(detectMixedPayment('Gift Certificate/Card')).toBe(false);
    expect(detectMixedPayment('Gift Certificate & Card')).toBe(false);
    expect(detectMixedPayment('Carte/Chèque cadeau')).toBe(false);
    expect(detectMixedPayment('Credit Card / Debit Card')).toBe(false);
    expect(detectMixedPayment('Carte bancaire / CB')).toBe(false);
    expect(detectMixedPayment('Crédit Mutuel & CIC')).toBe(false);
    expect(detectMixedPayment('Mastercard')).toBe(false);
  });
});

describe('cleanOrdersCsv', () => {
  it('nettoie un CSV complet avec BOM, annulations, retours et paiements mixtes', () => {
    const csv = [
      '\uFEFFOrder Date,Order ID,Product Name,Quantity,Total Owed,Currency,Order Status,Payment Instrument Type',
      '2026-01-15T10:30:00Z,402-1111111-1111111,Clavier mécanique Pro,1,"129,90 €",EUR,Closed,Visa - 1234',
      '2026-02-03T18:10:00Z,402-2222222-2222222,Câble USB-C,2,"24,00 €",EUR,Cancelled,Visa - 1234',
      '2026-02-10T09:00:00Z,402-3333333-3333333,Support écran (retour),1,"45,50 €",EUR,Refunded,Visa - 1234',
      '2026-03-20T14:22:00Z,402-4444444-4444444,Disque SSD 2To,1,"1\u00A0099,00 €",EUR,Closed,Gift Certificate/Card and Mastercard - 9999',
    ].join('\n');

    const result = cleanOrdersCsv(csv);

    expect(result.warnings).toEqual([]);
    expect(result.orders).toHaveLength(4);

    expect(result.orders[0]).toMatchObject({
      dateFr: '15/01/2026',
      annee: 2026,
      mois: '01',
      amount: 129.9,
      status: 'validee',
      isMixedPayment: false,
    });
    expect(result.orders[1].status).toBe('annulee');
    expect(result.orders[2].status).toBe('retour');
    expect(result.orders[2].amount).toBe(-45.5);
    expect(result.orders[3].isMixedPayment).toBe(true);
    expect(result.orders[3].amount).toBe(1099);

    expect(result.summary.validCount).toBe(2);
    expect(result.summary.cancelledCount).toBe(1);
    expect(result.summary.refundCount).toBe(1);
    expect(result.summary.mixedPaymentCount).toBe(1);
    expect(result.summary.netValidTotal).toBe(1183.4);
    expect(result.summary.cancelledTotal).toBe(24);
  });

  it('conserve une convention US MM/DD/YYYY cohérente sur tout le fichier', () => {
    const csv = [
      'Order Date,Order ID,Product Name,Total Owed,Currency,Order Status',
      '03/14/2026,US-1,Item A,$20.00,USD,Closed',
      '03/05/2026,US-2,Item B,$15.00,USD,Closed',
    ].join('\n');

    const res = cleanOrdersCsv(csv);
    expect(res.orders[0].dateFr).toBe('14/03/2026');
    expect(res.orders[1].dateFr).toBe('05/03/2026');
  });

  it('utilise le fallback subtotal/tax/shipping/discounts avant unit price et détecte la devise', () => {
    const csv = [
      'Order Date,Order ID,Product Name,Quantity,Unit Price,Shipment Item Subtotal,Shipment Item Subtotal Tax,Shipping Charge,Total Discounts,Order Status',
      '2026-04-01,ORD-1,Lot cahiers,3,$10.00,$30.00,$3.00,$2.00,$5.00,Closed',
      '2026-04-02,ORD-2,Retour lot,1,$10.00,-$45.00,$0.00,$0.00,$5.00,Refunded',
    ].join('\n');

    const res = cleanOrdersCsv(csv);
    expect(res.orders[0].amount).toBe(30); // 30 + 3 + 2 - 5
    expect(res.orders[0].currency).toBe('USD');
    expect(res.orders[1].amount).toBe(-40); // -45 + 5
    expect(res.orders[1].status).toBe('retour');
  });

  it('gère les doublons de storageKey, les exports TSV et les anomalies de format CSV', () => {
    const tsv = [
      'Date\tCommande\tArticle\tMontant\tStatut',
      '10/01/2026\tCMD-1\tCâble\t10,00 €\tLivrée',
      '10/01/2026\tCMD-1\tCâble\t10,00 €\tLivrée',
    ].join('\n');

    const res = cleanOrdersCsv(tsv);
    expect(res.detectedDelimiter).toBe('\t');
    expect(res.orders[0].storageKey).not.toBe(res.orders[1].storageKey);
    expect(res.orders[1].storageKey).toContain('#1');

    const broken = 'Date,Article,Montant\n2026-01-01,"Guillemet non fermé,10.00';
    const brokenRes = cleanOrdersCsv(broken);
    expect(brokenRes.warnings.some((w) => w.includes('structure CSV'))).toBe(true);
  });

  it('applique les catégories Pro/Perso sauvegardées et filtre par période/statut', () => {
    const csv = [
      'Date;Numéro de commande;Article;Montant;Statut;Moyen de paiement',
      '10/01/2026;CMD-1;Écran 27 pouces;300,00 €;Livrée;Visa',
      '18/05/2026;CMD-2;Cafetière;65,00 €;Livrée;Carte cadeau + Visa',
    ].join('\n');

    const saved = { 'CMD-1::2026-01-10::Écran 27 pouces': 'pro' as const };
    const { orders, summary } = cleanOrdersCsv(csv, saved);

    expect(orders[0].category).toBe('pro');
    expect(orders[1].category).toBe('perso');
    expect(summary.proTotal).toBe(300);
    expect(summary.persoTotal).toBe(65);

    const filters: OrderFilters = {
      year: '2026',
      month: 'all',
      dateFrom: '2026-02-01',
      dateTo: '',
      status: 'mixte',
      category: 'all',
      search: 'cafet',
    };
    const filtered = filterOrders(orders, filters);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].orderId).toBe('CMD-2');
  });

  it('gère un fichier vide sans planter', () => {
    const res = cleanOrdersCsv('   ');
    expect(res.orders).toEqual([]);
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it('traite rapidement un export volumineux de 2 500 lignes', () => {
    const header =
      'Order Date,Order ID,Product Name,Quantity,Total Owed,Currency,Order Status,Payment Instrument Type';
    const rows = Array.from(
      { length: 2500 },
      (_, i) =>
        `2026-06-${String((i % 28) + 1).padStart(2, '0')}T12:00:00Z,ORD-${i},Article ${i},1,19.99,EUR,Closed,Visa`
    );
    const t0 = performance.now();
    const res = cleanOrdersCsv([header, ...rows].join('\n'));
    const elapsed = performance.now() - t0;

    expect(res.orders).toHaveLength(2500);
    expect(res.summary.netValidTotal).toBe(49975);
    expect(elapsed).toBeLessThan(1500);
  });
});
