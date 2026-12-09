import { describe, expect, it } from 'vitest';

import { currentSeason, inSeason, parseSeason } from './season';

describe('temporada en curso', () => {
  it('cambia el 1 de febrero', () => {
    expect(currentSeason(new Date(2027, 0, 31))).toBe(2026);
    expect(currentSeason(new Date(2027, 1, 1))).toBe(2027);
  });
});

describe('temporada elegida', () => {
  it('acepta años del archivo y cae en la en curso con lo demás', () => {
    expect(parseSeason('2019', 2026)).toBe(2019);
    expect(parseSeason('1998', 2026)).toBe(1998);
    expect(parseSeason('1984', 2026)).toBe(2026);
    expect(parseSeason('2027', 2026)).toBe(2026);
    expect(parseSeason('19', 2026)).toBe(2026);
    expect(parseSeason(undefined, 2026)).toBe(2026);
  });

  it('cada temporada lee solo sus archivos; la en curso suma los fechados después', () => {
    const ruta = (y: number) => `pais=BRA/liga=bra-serie-a/temporada=${String(y)}/league_result.parquet`;
    expect(inSeason(ruta(2019), 2019, 2026)).toBe(true);
    expect(inSeason(ruta(2026), 2019, 2026)).toBe(false);
    expect(inSeason(ruta(2026), 2026, 2026)).toBe(true);
    expect(inSeason(ruta(2027), 2026, 2026)).toBe(true);
    expect(inSeason(ruta(2025), 2026, 2026)).toBe(false);
  });
});
