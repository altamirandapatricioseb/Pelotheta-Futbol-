import { describe, expect, it } from 'vitest';

import type { StatDef, TeamMatchRow } from '@/lib/stats/catalog';

import type { ResultLike } from '@/lib/stats/team-rows';
import type { TeamStanding } from '@/lib/stats/team-standings';

import {
  type MatchEvent,
  crossMatches,
  eventGoals,
  eventIncidents,
  matchGoals,
  neighbors,
  pickPrediction,
  playerMatchValue,
  sameName,
  sheetLines,
  shotPoint,
  sideMomentum,
  tablePositions,
  teamVsSeason,
} from './match';

function stat(id: string, over: Partial<StatDef> = {}): StatDef {
  return {
    id,
    entity: 'team',
    name: id,
    short: id,
    description: '',
    reading: '',
    group: 'Ataque',
    category: 'ataque',
    unit: '',
    source: '',
    level: 'A',
    formula: '',
    higherIsBetter: true,
    available: true,
    estimated: false,
    per90: true,
    rule: 'suma',
    arg1: id,
    arg2: '',
    factor: 1,
    lines: ['todas'],
    key: false,
    ...over,
  };
}

const row = (matchId: number, stats: Record<string, number>): TeamMatchRow => ({
  matchId,
  date: `2026-03-${String(10 + matchId)}`,
  competitionCode: 'liga',
  competitionName: 'Liga',
  opponent: `Rival ${String(matchId)}`,
  home: matchId % 2 === 0,
  goalsFor: 1,
  goalsAgainst: 0,
  referee: null,
  venue: null,
  stats,
});

describe('goles del partido', () => {
  it('solo los remates que terminaron en gol, por minuto', () => {
    const goals = matchGoals(
      [
        { minute: 70, outcome: 'goal', playerName: 'Merentiel', boca: true, penalty: false },
        { minute: 12, outcome: 'saved', playerName: 'Paredes', boca: true, penalty: false },
        { minute: 30, outcome: 'goal', playerName: null, boca: false, penalty: true },
        { minute: 80, outcome: 'goal', playerName: null, boca: true, penalty: false },
      ],
      'Racing Club',
    );
    expect(goals).toEqual([
      { minute: 30, player: 'Rival', boca: false, penalty: true },
      { minute: 70, player: 'Merentiel', boca: true, penalty: false },
      { minute: 80, player: 'Racing Club', boca: true, penalty: false },
    ]);
  });
});

describe('eventos, remates y momentum del archivo', () => {
  const ev = (over: Partial<MatchEvent>): MatchEvent => ({
    team: 'Club',
    minute: 10,
    added: null,
    period: 1,
    kind: 'gol',
    player: 'A',
    other: null,
    ...over,
  });
  const own = (t: string | null) => t === 'Club';

  it('goles en orden de juego con asistente, penal y en contra; la tanda no cuenta', () => {
    const goals = eventGoals(
      [
        ev({ minute: 5, period: 2, player: 'B', other: 'C' }),
        ev({ minute: 45, added: 2, kind: 'penal', team: 'Rival', player: 'D' }),
        // E, del rival, la metió en su arco: cuenta para el club.
        ev({ minute: 45, added: 1, kind: 'gol_en_contra', team: 'Rival', player: 'E' }),
        ev({ minute: 50, period: 2, kind: 'gol_en_contra', team: 'Club', player: 'F' }),
        ev({ minute: 120, period: 5, kind: 'penal' }),
        ev({ kind: 'amarilla' }),
      ],
      own,
    );
    expect(goals).toEqual([
      { minute: 45, player: 'E', boca: true, penalty: false, assist: null, ownGoal: true },
      { minute: 45, player: 'D', boca: false, penalty: true, assist: null, ownGoal: false },
      { minute: 5, player: 'B', boca: true, penalty: false, assist: 'C', ownGoal: false },
      { minute: 50, player: 'F', boca: false, penalty: false, assist: null, ownGoal: true },
    ]);
  });

  it('tarjetas y cambios con minuto; el que sale solo en el cambio', () => {
    const list = eventIncidents(
      [
        ev({ kind: 'cambio', minute: 60, other: 'Sale' }),
        ev({ kind: 'roja', minute: 30, team: 'Rival', other: 'x' }),
        ev({}),
      ],
      own,
    );
    expect(list.map((i) => [i.kind, i.minute, i.own, i.other])).toEqual([
      ['roja', 30, false, null],
      ['cambio', 60, true, 'Sale'],
    ]);
  });

  it('el remate en la escala del mapa y el momentum desde el club', () => {
    expect(shotPoint(90, 50)).toEqual({ x: 0.2, y: 0.5 });
    expect(
      sideMomentum(
        [
          { minute: 2, value: 10 },
          { minute: 1, value: -5 },
          { minute: 3, value: null },
        ],
        false,
      ),
    ).toEqual([
      { minute: 1, value: 5 },
      { minute: 2, value: -10 },
    ]);
  });

  it('el mismo jugador con otra grafía: exacto o único apellido', () => {
    const rows = [{ n: 'Leandro Paredes' }, { n: 'Ander Herrera' }, { n: 'Lautaro Herrera' }];
    expect(sameName('LEANDRO PAREDES', rows, (r) => r.n)).toBe(rows[0]);
    expect(sameName('L. Paredes', rows, (r) => r.n)).toBe(rows[0]);
    expect(sameName('A. Herrera', rows, (r) => r.n)).toBeUndefined();
  });

  it('la previa del mismo día y, entre varias, la del rival', () => {
    const p = (date: string, home: string, away: string) => ({ kind: 'backtest', date, home, away });
    const list = [p('2026-03-01', 'Club', 'Otro'), p('2026-03-02', 'Rival', 'Club'), p('2026-05-01', 'Club', 'Rival')];
    expect(pickPrediction(list, '2026-03-01', 'Rival')).toBe(list[1]);
    expect(pickPrediction(list, '2026-03-01', 'Nadie')).toBe(list[0]);
    expect(pickPrediction(list, '2026-04-01', 'Rival')).toBeUndefined();
  });
});

describe('partido anterior y siguiente', () => {
  it('por orden de fecha; en los extremos no hay', () => {
    const list = [{ matchId: 3 }, { matchId: 1 }, { matchId: 2 }].map((m) => ({
      ...m,
      kickoff: `2026-0${String(m.matchId)}-01`,
    }));
    expect(neighbors(list, 2)).toEqual({ prev: 1, next: 3 });
    expect(neighbors(list, 1)).toEqual({ prev: null, next: 2 });
    expect(neighbors(list, 9)).toEqual({ prev: null, next: null });
  });
});

describe('estadística del equipo contra su promedio', () => {
  const remates = stat('remates', { arg1: 'shots' });
  const faltas = stat('faltas', { arg1: 'fouls', higherIsBetter: false });
  const pases = stat('pases', { arg1: 'passes' });
  const completos = stat('completos', { arg1: 'passes_ok' });
  const pct = stat('pct', { rule: 'cociente', arg1: 'completos', arg2: 'pases', factor: 100, per90: false });
  const byId = new Map([remates, faltas, pases, completos, pct].map((s) => [s.id, s]));
  const rows = [
    row(1, { shots: 10, fouls: 20, passes: 100, passes_ok: 80 }),
    row(2, { shots: 20, fouls: 10, passes: 300, passes_ok: 270 }),
  ];

  it('valor del partido, promedio por partido de la temporada y si fue mejor', () => {
    const [r, f] = teamVsSeason(rows[1] as TeamMatchRow, rows, [remates, faltas], byId);
    expect(r).toMatchObject({ value: 20, season: 15, verdict: 'mejor' });
    expect(f).toMatchObject({ value: 10, season: 15, verdict: 'mejor' });
  });

  it('los porcentajes de la temporada son suma sobre suma', () => {
    const [p] = teamVsSeason(rows[0] as TeamMatchRow, rows, [pct], byId);
    expect(p?.value).toBe(80);
    expect(p?.season).toBe(87.5);
    expect(p?.verdict).toBe('peor');
  });
});

describe('estadística de un jugador en el partido', () => {
  it('suma directa y cociente con las claves base', () => {
    const goles = stat('goles', { entity: 'player', arg1: 'goals' });
    const pases = stat('pases', { entity: 'player', arg1: 'passes' });
    const completos = stat('completos', { entity: 'player', arg1: 'passes_ok' });
    const pct = stat('pct', { entity: 'player', rule: 'cociente', arg1: 'completos', arg2: 'pases', factor: 100 });
    const byId = new Map([goles, pases, completos, pct].map((s) => [s.id, s]));
    const keys = { goals: 1, passes: 40, passes_ok: 30 };
    expect(playerMatchValue(keys, goles, byId)).toBe(1);
    expect(playerMatchValue(keys, pct, byId)).toBe(75);
    expect(playerMatchValue({}, goles, byId)).toBeNull();
  });
});

const result = (over: Partial<ResultLike>): ResultLike => ({
  ext_id: 'x',
  stage: null,
  match_date: '2026-03-01',
  home_team: 'Club',
  away_team: 'Rival',
  home_goals: 1,
  away_goals: 0,
  ...over,
});

describe('lo del archivo abierto en la ficha', () => {
  it('la planilla desde el equipo elegido, con n/d donde la fuente no trae el dato', () => {
    const r = result({ yellow_home: 2, yellow_away: 4, fouls_home: 10, fouls_away: null, injured_home: null });
    expect(sheetLines(r, false)).toEqual([
      { label: 'Amarillas', own: 4, rival: 2 },
      { label: 'Rojas', own: null, rival: null },
      { label: 'Faltas', own: null, rival: 10 },
      { label: 'Lesionados', own: null, rival: null },
      { label: 'Suspendidos', own: null, rival: null },
    ]);
  });

  it('los otros cruces entre los dos, del más nuevo al más viejo, con enlace si se pide', () => {
    const match = result({ ext_id: 'm' });
    const all = [
      match,
      result({ ext_id: 'a', match_date: '2026-01-01', home_team: 'rival', away_team: 'Club' }),
      result({ ext_id: 'b', match_date: '2026-02-01' }),
      result({ ext_id: 'c', home_team: 'Club', away_team: 'Otro' }),
    ];
    expect(crossMatches(all, match, true).map((c) => c.id)).toEqual(['b', 'a']);
    expect(crossMatches(all, match, false).map((c) => c.id)).toEqual([null, null]);
  });

  it('el puesto de los dos en la primera tabla donde están, sin Promedios', () => {
    const r = (team: string, rank: number, mine = false) => ({
      table_name: '',
      rank,
      team_name: team,
      played: 1,
      won: 1,
      drawn: 0,
      lost: 0,
      goals_for: 1,
      goals_against: 0,
      points: 3,
      average: null,
      mine,
    });
    const tables: TeamStanding[] = [
      { name: 'Promedios', annual: false, rows: [r('Club', 1, true), r('Rival', 2)] },
      { name: 'Anual', annual: true, rows: [r('Club', 1, true), r('Otro', 2)] },
      { name: 'Zona A', annual: false, rows: [r('Rival', 1), r('Club', 2, true), r('Otro', 3)] },
    ];
    expect(tablePositions(tables, 'rival')).toMatchObject({ table: 'Zona A', rows: [{ rank: 1 }, { rank: 2 }] });
    expect(tablePositions(tables, 'De copa')).toMatchObject({ table: 'Anual', rows: [{ team_name: 'Club' }] });
    expect(tablePositions([], 'Rival')).toBeNull();
  });
});
