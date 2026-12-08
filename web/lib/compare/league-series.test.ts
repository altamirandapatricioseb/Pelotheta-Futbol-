import { describe, expect, it } from 'vitest';

import type { TeamMatchRow } from '@/lib/stats/catalog';

import { isLeagueId, rivalLines, whoIs, type LeagueSources, type TeamSheet } from './league-series';

function sheet(over: Partial<TeamSheet> = {}): TeamSheet {
  return {
    date: '2026-08-10',
    competitionCode: 'liga',
    playerKey: 'k1',
    name: 'Juan Pérez',
    position: 'Delantero',
    age: 24,
    started: true,
    minutes: 90,
    goals: 1,
    assists: 0,
    yellow: 0,
    red: 0,
    team: 'Rival FC',
    ...over,
  };
}

const match = (date: string): TeamMatchRow => ({
  matchId: `m-${date}`,
  date,
  competitionCode: 'liga',
  competitionName: 'Liga',
  opponent: 'Otro',
  home: true,
  goalsFor: 2,
  goalsAgainst: 1,
  referee: null,
  venue: null,
  stats: {},
});

const src: LeagueSources = {
  profiles: [{ playerId: 99, name: 'Juan Pérez', team: 'Rival FC' }],
  sheets: [
    sheet(),
    sheet({ date: '2026-08-17', goals: 0, started: false, minutes: 20 }),
    sheet({ playerKey: 'k2', name: 'Otro Tipo', team: 'Club Propio' }),
  ],
  raw: [],
};

describe('jugadores de otros clubes de la liga', () => {
  it('reconoce el id liga- del perfil y el liga-<club>|<clave> de la planilla (leagueSheetRows)', () => {
    expect(isLeagueId('liga-99')).toBe(true);
    expect(isLeagueId(99)).toBe(false);
    expect(whoIs('liga-99', src)).toEqual({ key: '99', name: 'Juan Pérez', team: 'Rival FC' });
    expect(whoIs('liga-club propio|k2', src)).toEqual({ key: 'k2', name: 'Otro Tipo', team: 'Club Propio' });
    // La misma clave en otro club no es el mismo jugador.
    expect(whoIs('liga-rival fc|k2', src)).toBeNull();
    expect(whoIs('liga-nadie', src)).toBeNull();
  });

  it('arma sus partidos desde la planilla de su club, por nombre', () => {
    const who = { key: '99', name: 'Juan Pérez' };
    const lines = rivalLines(who, (t) => t === 'Rival FC', src, [match('2026-08-10'), match('2026-08-17')]);
    expect(lines.map((l) => [l.date, l.started, l.stats.goals, l.stats.minutes])).toEqual([
      ['2026-08-10', true, 1, 90],
      ['2026-08-17', false, 0, 20],
    ]);
  });
});
