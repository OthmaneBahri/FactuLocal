import { describe, expect, it } from 'vitest';
import { parseHumanOrderDate } from '../src/core/orderDateHuman';

describe('parseHumanOrderDate', () => {
  it('parse les dates françaises complètes, préfixées, avec 1er, accents et abréviations', () => {
    expect(parseHumanOrderDate('14 mars 2026')).toEqual({
      dateFr: '14/03/2026',
      dateIso: '2026-03-14',
      annee: 2026,
      mois: '03',
    });
    expect(parseHumanOrderDate('Commande effectuée le 14 mars 2026').dateIso).toBe('2026-03-14');
    expect(parseHumanOrderDate('1er avril 2026').dateIso).toBe('2026-04-01');
    expect(parseHumanOrderDate('2 février 2026').dateIso).toBe('2026-02-02');
    expect(parseHumanOrderDate('12 août 2025').dateIso).toBe('2025-08-12');
    expect(parseHumanOrderDate('3 déc. 2026').dateIso).toBe('2026-12-03');
  });

  it('parse les dates anglaises (préfixées ou non), US numériques (preferMdy) et ISO', () => {
    expect(parseHumanOrderDate('Order placed March 14, 2026').dateIso).toBe('2026-03-14');
    expect(parseHumanOrderDate('Feb. 5, 2026').dateIso).toBe('2026-02-05');
    expect(parseHumanOrderDate('14 March 2026').dateIso).toBe('2026-03-14');
    expect(parseHumanOrderDate('03/05/2026', true).dateIso).toBe('2026-03-05');
    expect(parseHumanOrderDate('2026-01-20').dateFr).toBe('20/01/2026');
  });

  it('rejette les dates invalides', () => {
    expect(parseHumanOrderDate('31 février 2026').annee).toBeNull();
    expect(parseHumanOrderDate('bientôt').dateIso).toBe('');
  });
});
