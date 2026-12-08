import { describe, expect, it } from 'vitest';

import {
  addDerived,
  addMatchData,
  advSides,
  buildTeamRows,
  clubElo,
  drawRateOf,
  goalMinutes,
  leagueGames,
  refereeYellows,
  resultSide,
  scoreState,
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

describe('línea del marcador', () => {
  it('minutos en cada estado y puntos desde atrás o perdidos con ventaja, como la vista de Boca', () => {
    // 0-1 al 10, 1-1 al 30, 2-1 al 80: estuvo abajo y ganó.
    expect(scoreState([30, 80], [10])).toEqual({
      minutes_leading: 10,
      minutes_level: 60,
      minutes_trailing: 20,
      points_from_behind: 3,
      points_dropped_from_ahead: 0,
    });
    // 1-0 y 1-1 en el descuento (95 cuenta como 90): ventaja perdida.
    expect(scoreState([20], [95])).toMatchObject({ minutes_leading: 70, points_dropped_from_ahead: 2 });
    expect(scoreState([], [], 120)).toMatchObject({ minutes_level: 120, points_from_behind: 0 });
  });

  it('resultSide la suma cuando los minutos cierran con el marcador', () => {
    expect(resultSide(result(), true)).toMatchObject({ minutes_leading: 80, points_from_behind: 0 });
    expect(resultSide(result({ home_goal_minutes: '[10]' }), true)).not.toHaveProperty('minutes_leading');
  });

  it('sin id, el resultado se cruza por fecha ±1 día y rival', () => {
    const [row] = buildTeamRows(
      [{ row: teamMatch({ stats: { matches: 1 } }), league: 'liga' }],
      [
        {
          row: result({
            ext_id: null,
            match_date: '2026-02-09',
            home_team: 'Otro',
            away_team: 'Club',
            home_goals: 0,
            away_goals: 0,
            home_goal_minutes: '[]',
            away_goal_minutes: '[]',
          }),
          league: 'liga',
        },
      ],
      isMine,
      {},
    );
    expect(row?.stats).toMatchObject({ fouls: 15, minutes_level: 90 });
  });
});

describe('eventos, ficha y avanzadas', () => {
  const ev = (team: string, minute: number, kind: string, period = minute > 45 ? 2 : 1) => ({
    team,
    minute,
    period,
    kind,
  });
  const [row] = addMatchData(
    buildTeamRows(
      [],
      [{ row: result({ home_goal_minutes: null, away_goal_minutes: null }), league: 'liga' }],
      isMine,
      {},
    ),
    {
      isMine,
      events: new Map([
        [
          'r1',
          [
            ev('Club', 12, 'penal'),
            ev('Rival', 40, 'gol_en_contra'),
            ev('Rival', 88, 'gol'),
            ev('Rival', 60, 'var_anulado'),
            ev('Club', 70, 'penal_errado'),
            ev('Club', 1, 'penal', 5),
          ],
        ],
      ]),
      info: new Map([
        ['r1', { stadium: 'La Cancha', ht_home_goals: 2, ht_away_goals: 0, temperature_c: 21.5, rain_mm: 0 }],
      ]),
      absences: new Map([['r1', [{ team: 'Rival' }, { team: 'Club' }]]]),
      adv: advSides([
        { match_date: '2026-02-02', team: 'Club', opponent: 'Rival', stat_key: 'xg', value: 1.4 },
        { match_date: '2026-02-02', team: 'Rival', opponent: 'Club', stat_key: 'xg', value: 0.6 },
      ]),
    },
  );

  it('penales, VAR, gol en contra del rival, tramos y marcador desde los eventos', () => {
    expect(row?.stats).toMatchObject({
      goals_penalty: 1,
      penalties_attempted: 2,
      var_disallowed_against: 1,
      own_goals_for: 1,
      goals_for_00_15: 1,
      goals_for_31_45: 1,
      goals_against_76_90: 1,
      minutes_leading: 78,
    });
  });

  it('estadio, descanso, clima y avanzadas del rival sin pisar la planilla', () => {
    expect(row?.venue).toBe('La Cancha');
    expect(row?.stats).toMatchObject({
      goals_for_ht: 2,
      temperature_c: 21.5,
      precipitation_mm: 0,
      xg: 1.4,
      xg_against: 0.6,
    });
    expect(row?.stats.opponent_absences).toBe(3);
  });
});

describe('Elo y once por partido', () => {
  const games = leagueGames(
    [
      {
        row: teamMatch({
          ext_id: 'a',
          match_date: '2026-01-01',
          team_name: 'Club',
          opponent: 'Rival',
          home: true,
          goals_for: 1,
          goals_against: 0,
        }),
        league: 'liga',
      },
    ],
    [
      // El mismo partido desde league_result con un día de diferencia: no se repite.
      { row: result({ ext_id: null, match_date: '2026-01-02', home_goals: 1, away_goals: 0 }), league: 'liga' },
      {
        row: result({
          ext_id: 'b',
          match_date: '2026-01-08',
          home_team: 'Rival',
          away_team: 'Club',
          home_goals: 1,
          away_goals: 1,
        }),
        league: 'liga',
      },
      { row: result({ ext_id: 'z', match_date: '2026-01-09' }), league: 'copa' },
    ],
    'liga',
  );
  const rows = buildTeamRows(
    [],
    [
      {
        row: result({
          ext_id: 'b',
          match_date: '2026-01-08',
          home_team: 'Rival',
          away_team: 'Club',
          home_goals: 1,
          away_goals: 1,
        }),
        league: 'liga',
      },
      {
        row: result({
          ext_id: 'c1',
          match_date: '2026-01-20',
          home_team: 'Club',
          away_team: 'Rival',
          home_goals: 2,
          away_goals: 0,
        }),
        league: 'copa',
      },
      {
        row: result({ ext_id: 'c2', match_date: '2026-01-25', home_team: 'Club', away_team: 'Extranjero' }),
        league: 'copa',
      },
    ],
    isMine,
    {},
  );
  const [b, c1, c2] = addDerived(rows, {
    x: 2,
    share: () => 0.5,
    elo: clubElo(rows, games, isMine),
    drawRate: drawRateOf(games),
    starters: new Map([
      ['b', new Set(['p1', 'p2', 'p3'])],
      ['c2', new Set(['p1', 'p2', 'p4'])],
    ]),
  });

  it('partidos de liga sin repetir y tasa de empates de la temporada', () => {
    expect(games.map((g) => g.id)).toEqual(['a', 'b']);
    expect(drawRateOf(games)).toBe(0.5);
    // Un club sin liga no arma Elo con las copas sin liga.
    expect(leagueGames([], [{ row: result({ ext_id: 'x' }), league: null }], null)).toEqual([]);
  });

  it('Elo del partido de liga y, en la copa, el último conocido; rival sin liga sin Elo', () => {
    expect(b?.stats.eq_elo).toBeCloseTo(1507.1987, 4);
    expect(b?.stats.eq_elo_rival).toBeCloseTo(1492.8013, 4);
    expect(b?.stats.eq_calidad_calendario).toBe(b?.stats.eq_elo_rival);
    const p = (b?.stats.eq_prob_victoria ?? 0) + (b?.stats.eq_prob_empate ?? 0) + (b?.stats.eq_prob_derrota ?? 0);
    expect(p).toBeCloseTo(100);
    expect(b?.stats.eq_brier).toBeGreaterThan(0);
    expect(c1?.stats.eq_elo).toBeGreaterThan(1500);
    expect(c1?.stats.eq_elo_rival).toBeDefined();
    expect(c2?.stats.eq_elo).toBeDefined();
    expect(c2?.stats.eq_elo_rival).toBeUndefined();
  });

  it('rotación y Jaccard contra el último once conocido', () => {
    expect(b?.stats.eq_rotacion).toBeUndefined();
    expect(c2?.stats.eq_rotacion).toBe(1);
    expect(c2?.stats.eq_estabilidad_once).toBeCloseTo(0.5);
  });

  it('xPts con el xG de los dos equipos y las combinaciones de la fuente', () => {
    const [row] = addDerived(
      rows
        .slice(0, 1)
        .map((r) => ({ ...r, stats: { xg: 1.5, xg_against: 0.8, tackles: 10, interceptions: 5, fouls: 12 } })),
      {
        x: 2,
        share: () => 0.5,
      },
    );
    expect(row?.stats.eq_xpts).toBeCloseTo(1.876351, 5);
    expect(row?.stats.eq_puntos_menos_xpts).toBeCloseTo(1 - 1.876351, 5);
    expect(row?.stats).toMatchObject({ xg_difference: 0.7, defensive_actions: 15, defensive_actions_ppda: 27 });
  });
});
