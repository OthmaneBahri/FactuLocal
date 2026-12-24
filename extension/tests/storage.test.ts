import { describe, expect, it } from 'vitest';
import { sanitizeCategoriesMap } from '../src/ui/cleaner/storage';

describe('sanitizeCategoriesMap', () => {
  it('rejette null, primitives et tableaux sans lever d exception', () => {
    expect(sanitizeCategoriesMap(null)).toEqual({});
    expect(sanitizeCategoriesMap(undefined)).toEqual({});
    expect(sanitizeCategoriesMap(42)).toEqual({});
    expect(sanitizeCategoriesMap('pro')).toEqual({});
    expect(sanitizeCategoriesMap(['pro'])).toEqual({});
  });

  it('ne conserve que les entrées valides marquées pro et compacte les autres', () => {
    const raw = {
      'CMD-1::2026-01-01::A': 'pro',
      'CMD-2::2026-01-02::B': 'perso',
      'CMD-3::2026-01-03::C': 'admin',
      'CMD-4::2026-01-04::D': 123,
    };
    expect(sanitizeCategoriesMap(raw)).toEqual({
      'CMD-1::2026-01-01::A': 'pro',
    });
  });
});
