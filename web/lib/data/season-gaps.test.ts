import { describe, expect, it } from 'vitest';

import { gapText, seasonGaps } from '@/lib/data/season-gaps';

const file = (league: string, year: number, tabla: string) => ({
  ruta: `pais=XXX/liga=${league}/temporada=${String(year)}/${tabla}.parquet`,
  tabla,
});

describe('seasonGaps', () => {
  it('marca solo los años y las tablas que faltan', () => {
    const files = [
      file('bol-primera', 2019, 'league_result'),
      file('bol-primera', 2020, 'league_result'),
      file('bol-primera', 2020, 'league_squad'),
      file('bol-primera', 2021, 'league_result'),
      file('bol-primera', 2021, 'league_player_profile'),
      file('bol-primera', 2021, 'league_squad'),
      file('bol-primera', 2021, 'league_match_event'),
    ];
    expect(seasonGaps(files, 'bol-primera', 2021)).toEqual({
      2019: ['jugadores', 'planteles', 'incidencias'],
      2020: ['jugadores', 'incidencias'],
    });
  });

  it('una temporada completa no aparece', () => {
    const files = ['league_result', 'league_player_line', 'league_squad', 'league_match_event'].map((t) =>
      file('ecu-serie-a', 2024, t),
    );
    expect(seasonGaps(files, 'ecu-serie-a', 2024)).toEqual({});
  });

  it('cuenta hasta la temporada en curso aunque no tenga archivos', () => {
    expect(seasonGaps([file('per-liga-1', 2023, 'league_result')], 'per-liga-1', 2024)).toEqual({
      2023: ['jugadores', 'planteles', 'incidencias'],
      2024: ['resultados', 'jugadores', 'planteles', 'incidencias'],
    });
  });

  it('ignora otras ligas y archivos sin temporada', () => {
    const files = [file('ven-primera', 2022, 'league_result'), { ruta: 'liga=bol-primera/x.parquet', tabla: 'league_result' }];
    expect(seasonGaps(files, 'bol-primera', 2022)).toEqual({});
  });

  it('una liga sin archivos no tiene huecos que marcar', () => {
    expect(seasonGaps([], 'bol-segunda', 2026)).toEqual({});
  });

  it('el texto dice qué falta', () => {
    expect(gapText(['jugadores', 'planteles'])).toBe('Sin datos de jugadores, planteles');
  });
});
