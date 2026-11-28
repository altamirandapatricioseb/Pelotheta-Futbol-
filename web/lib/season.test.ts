import { describe, expect, it } from 'vitest';

import { currentSeason } from './season';

describe('temporada en curso', () => {
  it('cambia el 1 de febrero', () => {
    expect(currentSeason(new Date(2027, 0, 31))).toBe(2026);
    expect(currentSeason(new Date(2027, 1, 1))).toBe(2027);
  });
});
