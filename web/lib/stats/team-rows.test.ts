import { describe, expect, it } from 'vitest';

import {
  addDerived,
  buildTeamRows,
  goalMinutes,
  refereeYellows,
  resultSide,
  tournamentOf,
  type LeagueTeamMatch,
  type ResultLike,
} from './team-rows';

const result = (over: Partial<ResultLike> = {}): ResultLike => ({
  ext_id: 'r1',
  stage: 'Apertura, Fecha 1',
  match_date: '2026-02-01',
  home_team: 'Club',
  away_team: 'Rival',
  home_goals: 2,
  away_goals: 1,
  referee: 'Juez',
  yellow_home: 3,
  yellow_away: 1,
  red_home: 0,
  red_away: 1,
  fouls_home: 12,
  fouls_away: 15,
  injured_home: 1,
  injured_away: 2,
  suspended_home: 0,
  suspended_away: 1,
  home_goal_minutes: '[10, 45]',
  away_goal_minutes: '[88]',
  ...over,
});

const teamMatch = (over: Partial<LeagueTeamMatch> = {}): LeagueTeamMatch => ({
  ext_id: 't1',
  match_date: '2026-02-08',
  stage: 'Apertura, Fecha 2',
  team_name: 'Club',
  opponent: 'Otro',
  home: false,
  goals_for: 0,
  goals_against: 0,
  referee: null,
  stats: { matches: 1, shots_total: 9 },
  ...over,
});

const isMine = (name: string) => name === 'Club';

describe('minutos y torneo', () => {
  it('lee los minutos de la fuente y tolera lo ilegible', () => {
    expect(goalMinutes('[12, 45]')).toEqual([12, 45]);
    expect(goalMinutes(null)).toEqual([]);
    expect(goalMinutes('no')).toEqual([]);
  });

  it('el torneo sale de la etapa, sin la fecha', () => {
    expect(tournamentOf('Clausura, Fecha 3')).toBe('Clausura');
    expect(tournamentOf('Torneo Intermedio - Grupo A')).toBe('Intermedio');
    expect(tournamentOf('Octavos de final')).toBeNull();
    expect(tournamentOf(null)).toBeNull();
  });
});

describe('resultSide', () => {
  it('marcador, planilla, bajas del rival y goles por tramo desde el lado pedido', () => {
    const own = resultSide(result(), true);
    expect(own).toMatchObject({
      wins: 1,
      points: 3,
      goals_for: 2,
      goals_against: 1,
      clean_sheets: 0,
      yellow_cards: 3,
      yellow_cards_against: 1,
      red_cards_against: 1,
      fouls: 12,
      fouls_against: 15,
      opponent_absences: 3,
      goals_for_00_15: 1,
      goals_for_31_45: 1,
      goals_against_76_90: 1,
    });
    const away = resultSide(result(), false);
    expect(away).toMatchObject({ losses: 1, points: 0, goals_for: 1, fouls: 15, opponent_absences: 1 });
  });

  it('sin minutos que cierren con el marcador no hay tramos; sin marcador, null', () => {
    expect(resultSide(result({ home_goal_minutes: '[10]' }), true)?.goals_for_00_15).toBeUndefined();
    expect(resultSide(result({ home_goals: null }), true)).toBeNull();
    expect(resultSide(result({ yellow_home: null, injured_away: null }), true)).not.toHaveProperty('yellow_cards');
  });
});

describe('buildTeamRows', () => {
  const rows = buildTeamRows(
    [{ row: teamMatch(), league: 'liga' }],
    [
      { row: result(), league: 'liga' },
      // El mismo partido de `league_team_match`: suma la planilla sin pisar las estadísticas.
      {
        row: result({ ext_id: 't1', match_date: '2026-02-08', home_team: 'Otro', away_team: 'Club', fouls_away: 7 }),
        league: 'liga',
      },
      { row: result({ ext_id: 'r3', stage: 'Octavos de final', match_date: '2026-03-01' }), league: 'liga' },
      { row: result({ ext_id: 'r4', home_team: 'Ajeno', away_team: 'Rival' }), league: 'liga' },
      { row: result({ ext_id: 'c1', stage: 'Final', match_date: '2026-01-15' }), league: 'copa' },
    ],
    isMine,
    { liga: 'Primera', copa: 'Copa' },
  );

  it('un partido por id, ordenados por fecha, solo los del club', () => {
    expect(rows.map((r) => r.matchId)).toEqual(['c1', 'r1', 't1', 'r3']);
  });

  it('competición = liga más torneo; la llave sin torneo queda en el último', () => {
    expect(rows.map((r) => [r.competitionCode, r.competitionName])).toEqual([
      ['copa', 'Copa'],
      ['liga-apertura', 'Primera: Torneo Apertura'],
      ['liga-apertura', 'Primera: Torneo Apertura'],
      ['liga-apertura', 'Primera: Torneo Apertura'],
    ]);
  });

  it('la fila de estadísticas manda y la planilla completa lo que falta', () => {
    const t1 = rows.find((r) => r.matchId === 't1');
    expect(t1?.stats.shots_total).toBe(9);
    expect(t1?.stats.fouls).toBe(7);
    expect(t1?.referee).toBe('Juez');
    expect(t1?.home).toBe(false);
  });
});

describe('addDerived', () => {
  const base = buildTeamRows(
    [],
    [
      { row: result(), league: 'liga' },
      { row: result({ ext_id: 'r2', match_date: '2026-02-05' }), league: 'liga' },
    ],
    isMine,
    {},
  );
  const [first, second] = addDerived(base, {
    x: 2,
    share: (gf, ga, x) => gf ** x / (gf ** x + ga ** x),
    scorers: new Map([['r1', [1, 1, 0]]]),
    refereeYellows: refereeYellows([result(), result({ yellow_home: 1, yellow_away: 1 })]),
  });

  it('goles al descanso, días de descanso, pitagóricos, concentración y árbitro', () => {
    expect(first?.stats.goals_for_ht).toBe(2);
    expect(first?.stats.goals_against_ht).toBe(0);
    expect(first?.stats.rest_days).toBeUndefined();
    expect(second?.stats.rest_days).toBe(4);
    expect(first?.stats.eq_puntos_pitagoricos).toBeCloseTo(3 * 0.8);
    expect(first?.stats.eq_herfindahl).toBeCloseTo(0.5);
    expect(second?.stats.eq_herfindahl).toBeUndefined();
    expect(first?.stats.eq_arbitro_amarillas).toBe(3);
  });
});
