import { describe, expect, it } from 'vitest';

import { aggregateRows, ntile, pgRound, situationMembers, WHY, type SituContext, type SituMatch } from './compute';
import { clubSituations, competitionOf, shotGoalStats, type ClubInfo, type ResultLike, type ShotLike } from './matches';

// Paridad con la base de Boca: los 49 partidos jugados de 2026 (id, fecha, local, goles a favor y en contra)
// y lo que guardaron sql/situational/*.sql en el Parquet (situational_match y situational_result).
const BOCA: [number, string, boolean, number, number][] = [
  [1, '2026-01-25', true, 1, 0],
  [2, '2026-01-28', false, 1, 2],
  [3, '2026-02-01', true, 2, 0],
  [13, '2026-04-07', false, 2, 1],
  [28, '2026-07-30', false, 0, 1],
  [29, '2026-08-02', false, 2, 2],
  [30, '2026-08-05', true, 1, 0],
  [31, '2026-08-08', true, 1, 1],
  [32, '2026-08-11', true, 3, 1],
  [33, '2026-08-15', false, 1, 1],
  [34, '2026-08-18', false, 4, 0],
  [35, '2026-08-23', false, 1, 1],
  [36, '2026-08-28', true, 1, 0],
  [37, '2026-09-02', false, 0, 0],
  [38, '2026-09-05', false, 2, 2],
  [39, '2026-09-08', true, 1, 0],
  [40, '2026-09-11', true, 3, 1],
  [41, '2026-09-15', false, 1, 1],
  [42, '2026-09-20', false, 2, 0],
  [43, '2026-09-27', false, 3, 2],
  [44, '2026-10-02', true, 3, 0],
  [45, '2026-10-09', false, 2, 2],
  [46, '2026-10-13', true, 0, 1],
  [47, '2026-10-16', true, 2, 1],
  [48, '2026-10-20', false, 3, 1],
  [4, '2026-02-08', false, 1, 2],
  [5, '2026-02-15', true, 0, 0],
  [6, '2026-02-20', true, 0, 0],
  [7, '2026-02-28', true, 1, 1],
  [8, '2026-03-04', false, 3, 0],
  [9, '2026-03-11', true, 1, 1],
  [10, '2026-03-15', false, 1, 1],
  [49, '2026-10-25', false, 1, 0],
  [50, '2026-11-01', true, 1, 0],
  [11, '2026-03-22', true, 2, 0],
  [12, '2026-04-02', false, 1, 0],
  [14, '2026-04-11', true, 1, 1],
  [15, '2026-04-14', true, 3, 0],
  [16, '2026-04-19', false, 1, 0],
  [17, '2026-04-23', false, 4, 0],
  [18, '2026-04-28', false, 0, 1],
  [19, '2026-05-02', false, 2, 1],
  [20, '2026-05-05', false, 0, 1],
  [21, '2026-05-09', true, 2, 3],
  [22, '2026-05-19', true, 1, 1],
  [23, '2026-05-28', true, 0, 1],
  [25, '2026-07-16', false, 2, 0],
  [26, '2026-07-23', true, 1, 0],
  [27, '2026-07-26', false, 0, 3],
];

const match = (over: Partial<SituMatch> & Pick<SituMatch, 'id' | 'date' | 'gf' | 'ga'>): SituMatch => ({
  competition: 'Primera División',
  cup: false,
  home: true,
  opponent: 'Rival',
  referee: null,
  goals: null,
  bands: null,
  stats: {},
  reds: null,
  lineup: null,
  ...over,
});

const ctx: SituContext = {
  team: 'Boca',
  rank: new Map(),
  tableSize: 0,
  conceded: new Map(),
  refereeYellows: new Map(),
};

const boca = BOCA.map(([id, date, home, gf, ga]) => match({ id: String(id), date, home, gf, ga }));

const rowsOf = (members: ReturnType<typeof situationMembers>['members'], card: string) => {
  const out = new Map<string, string[]>();
  for (const m of members.filter((x) => x.card === card)) out.set(m.param, [...(out.get(m.param) ?? []), m.id]);
  return new Map([...out].map(([k, ids]) => [k, ids.map(Number).sort((a, b) => a - b)]));
};

describe('situaciones de Boca: misma salida que el SQL', () => {
  const { members } = situationMembers(boca, ctx);

  it('local y visitante (s081) y valla invicta (s020): mismos partidos', () => {
    const local = [1, 3, 5, 6, 7, 9, 11, 14, 15, 21, 22, 23, 26, 30, 31, 32, 36, 39, 40, 44, 46, 47, 50];
    const clean = [1, 3, 5, 6, 8, 11, 12, 15, 16, 17, 25, 26, 30, 34, 36, 37, 39, 42, 44, 49, 50];
    expect(rowsOf(members, 's081').get('Local')).toEqual(local);
    expect(rowsOf(members, 's081').get('Visitante')).toHaveLength(26);
    expect(rowsOf(members, 's020').get('Valla invicta')).toEqual(clean);
  });

  it('rachas, forma y marcadores: mismas filas y tamaños', () => {
    const sizes = (card: string) => Object.fromEntries([...rowsOf(members, card)].map(([k, v]) => [k, v.length]));
    expect(sizes('s103')).toEqual({ 'Invicto (sin perder) (17)': 17, 'Sin ganar (4)': 4, 'Victorias seguidas (4)': 4 });
    expect(sizes('s096')).toEqual({ 'Después de empatar': 15, 'Después de ganar': 24, 'Después de perder': 9 });
    expect(sizes('s100')).toEqual({ '0 a 5 puntos': 5, '10 a 15 puntos': 19, '6 a 9 puntos': 20 });
    expect(sizes('s017')).toEqual({
      '0-0': 3,
      '0-1': 5,
      '0-3': 1,
      '1-0': 9,
      '1-1': 9,
      '1-2': 2,
      '2-0': 4,
      '2-1': 3,
      '2-2': 3,
      '2-3': 1,
      '3-0': 3,
      '3-1': 3,
      '3-2': 1,
      '4-0': 2,
    });
  });

  it('agregación (zz_refresh): mismos números que situational_result', () => {
    const { rows, baseWinPct } = aggregateRows(members, boca);
    expect(baseWinPct).toBe(51);
    const local = rows.get('s081')?.find((r) => r.param === 'Local');
    expect(local).toMatchObject({
      order: 1,
      n: 23,
      w: 13,
      d: 7,
      l: 3,
      winPct: 56.5,
      ppg: 2,
      goalDiff: 0.78,
      base: 51,
      delta: 5.5,
      gf: 1.35,
      ga: 0.57,
      cleanPct: 52.2,
      scoredPct: 82.6,
      base2: { ppg: 1.84, gf: 1.45, ga: 0.78, clean: 42.9 },
    });
    const conceded = rows.get('s020')?.find((r) => r.param === 'Recibió gol');
    expect(conceded).toMatchObject({ n: 28, w: 7, d: 12, l: 9, winPct: 25, ppg: 1.18, goalDiff: -0.04, delta: -26 });
    // Partidos del más reciente al más viejo.
    expect(local?.matchIds[0]).toBe('50');
  });

  it('tramos de 15 de Promiedos: mismas filas que los goles con minuto', () => {
    // Lanús 0-3 Boca (4/3) y Estudiantes 2-1 Boca (8/2), con los tramos de league_team_match.
    const lanus = match({
      id: 'a',
      date: '2026-03-04',
      gf: 3,
      ga: 0,
      bands: { for: [1, 1, 0, 0, 1, 0], against: [0, 0, 0, 0, 0, 0] },
    });
    const estudiantes = match({
      id: 'b',
      date: '2026-02-08',
      gf: 1,
      ga: 2,
      bands: { for: [0, 0, 0, 0, 0, 1], against: [0, 0, 0, 0, 2, 0] },
    });
    const { members: ms } = situationMembers([lanus, estudiantes], ctx);
    const of = (id: string) =>
      ms
        .filter((x) => x.id === id)
        .map((x) => `${x.card} ${x.param}`)
        .sort();
    expect(of('a')).toEqual(
      expect.arrayContaining([
        's001 0-15',
        's003 +2',
        's006 +2 o más',
        's007 +2 o más',
        's127 0-15',
        's127 16-30',
        's127 61-75',
        's128 Ganó el primer tiempo',
        's128 Ganó el segundo tiempo',
        's129 Ganando al descanso',
        's132 Boca marca primero',
      ]),
    );
    expect(of('b')).toEqual(
      expect.arrayContaining([
        's001 76-90+',
        's002 61-75',
        's005 0-0',
        's010 −2 o más',
        's060 61-75',
        's127 76-90+',
        's129 Empatando al descanso',
        's132 El rival marca primero',
      ]),
    );
  });
});

describe('qué tarjetas se pueden calcular', () => {
  it('sin minutos en la mayoría de los partidos, las de minuto exacto quedan n/d', () => {
    const ms = [
      match({ id: '1', date: '2026-02-01', gf: 1, ga: 0, goals: [{ minute: 88, mine: true }] }),
      match({
        id: '2',
        date: '2026-02-08',
        gf: 0,
        ga: 0,
        bands: { for: [0, 0, 0, 0, 0, 0], against: [0, 0, 0, 0, 0, 0] },
      }),
      match({
        id: '3',
        date: '2026-02-15',
        gf: 2,
        ga: 1,
        bands: { for: [1, 0, 0, 1, 0, 0], against: [0, 0, 1, 0, 0, 0] },
      }),
    ];
    const { missing, computed } = situationMembers(ms, ctx);
    expect(missing.get('s012')).toBe(WHY.minutes);
    expect(computed.has('s001')).toBe(true);
    expect(missing.get('s106')).toBe(WHY.lineup);
    expect(missing.get('s091')).toBe(WHY.elo);
  });

  it('solo resultados (Bolivia, Venezuela): las de resultado y contexto, el resto n/d', () => {
    const ms = BOCA.slice(0, 10).map(([id, date, home, gf, ga]) => match({ id: String(id), date, home, gf, ga }));
    const { members, missing, computed } = situationMembers(ms, ctx);
    expect(computed.has('s018')).toBe(true);
    expect(computed.has('s096')).toBe(true);
    expect(missing.get('s001')).toBe(WHY.timeline);
    expect(missing.get('s027')).toBe(WHY.stat);
    expect(missing.get('s076')).toBe(WHY.referee);
    // Sin partidos de copa no se puede decir que «no se dio»: falta el dato.
    expect(missing.get('s084')).toBe(WHY.cups);
    expect(members.every((m) => computed.has(m.card))).toBe(true);
  });
});

describe('partidos de un club desde el archivo', () => {
  const club: ClubInfo = {
    name: 'Flamengo',
    league: 'bra-serie-a',
    season: '2026',
    mine: (t) => t === 'Flamengo',
    leagueName: (l) => ({ 'bra-serie-a': 'Série A', 'csa-copa-libertadores': 'Copa Libertadores' })[l ?? ''],
    isCup: (l) => l?.includes('-copa-') ?? false,
  };
  const result = (over: Pick<ResultLike, 'ext_id' | 'match_date' | 'home_goals' | 'away_goals'>): ResultLike => ({
    stage: 'Fecha 1',
    home_team: 'Flamengo',
    away_team: 'Coritiba',
    referee: 'Juez',
    yellow_home: 3,
    yellow_away: 0,
    red_home: 0,
    red_away: 1,
    home_goal_minutes: '[11, 60, 70]',
    away_goal_minutes: '[]',
    ...over,
  });

  it('junta resultado, estadísticas, tramos y alineación por id; descarta minutos que no cierran', () => {
    const out = clubSituations(
      {
        results: [
          {
            row: result({ ext_id: 'a', match_date: '2026-05-30', home_goals: 3, away_goals: 0 }),
            league: 'bra-serie-a',
          },
          // Le falta un minuto: no se usan.
          {
            row: result({ ext_id: 'b', match_date: '2026-06-06', home_goals: 4, away_goals: 0 }),
            league: 'bra-serie-a',
          },
          // Partido de copa de otros: su árbitro no cuenta para el promedio de la liga.
          {
            row: {
              ...result({ ext_id: 'x', match_date: '2026-06-10', home_goals: 0, away_goals: 0 }),
              home_team: 'Otro',
              away_team: 'Otro 2',
              yellow_home: 9,
            },
            league: 'csa-copa-libertadores',
          },
          // Otra temporada.
          {
            row: result({ ext_id: 'c', match_date: '2025-06-06', home_goals: 1, away_goals: 0 }),
            league: 'bra-serie-a',
          },
        ],
        teamMatches: [
          {
            row: {
              ext_id: 'a',
              match_date: '2026-05-30',
              stage: 'Fecha 1',
              team_name: 'Flamengo',
              opponent: 'Coritiba',
              home: true,
              goals_for: 3,
              goals_against: 0,
              referee: null,
              stats: JSON.stringify({
                shots_total: 14,
                ...Object.fromEntries(
                  ['00_15', '16_30', '31_45', '46_60', '61_75', '76_90'].flatMap((k, i) => [
                    [`goals_for_${k}`, [1, 0, 0, 1, 1, 0][i]],
                    [`goals_against_${k}`, 0],
                  ]),
                ),
              }),
            },
            league: 'bra-serie-a',
          },
        ],
        lines: [
          {
            row: {
              ext_id: 'a',
              team_name: 'Flamengo',
              player_key: 'pedro',
              player_name: 'Pedro',
              position: 'Delantero',
              started: true,
              minutes_played: 90,
              goals: 2,
            },
            league: 'bra-serie-a',
          },
        ],
        standings: [
          {
            row: {
              table_name: 'Brasileirão',
              rank: 1,
              team_name: 'Flamengo',
              played: 10,
              won: 8,
              drawn: 1,
              lost: 1,
              goals_for: 20,
              goals_against: 5,
              points: 25,
            },
            league: 'bra-serie-a',
          },
        ],
      },
      club,
    );
    expect(out.matches.map((m) => m.id).sort()).toEqual(['a', 'b']);
    const a = out.matches.find((m) => m.id === 'a');
    expect(a?.goals).toHaveLength(3);
    expect(a?.bands?.for).toEqual([1, 0, 0, 1, 1, 0]);
    expect(a?.stats).toMatchObject({ shots_total: 14, yellow_cards: 3, yellow_cards_against: 0 });
    expect(a?.reds).toEqual({ for: 0, against: 1 });
    expect(a?.lineup?.[0]).toMatchObject({ name: 'Pedro', goals: 2, assists: 0, booked: false });
    expect(a?.competition).toBe('Série A');
    expect(out.matches.find((m) => m.id === 'b')?.goals).toBeNull();
    expect(out.ctx.rank.get('flamengo')).toBe(1);
    expect(out.ctx.refereeYellows.get('Juez')).toBe(3);
  });

  it('incidencias, ficha y remates: gol en contra para el otro, rojas, hora, formación y goles por tipo', () => {
    const lg = 'bra-serie-a';
    const out = clubSituations(
      {
        results: [
          {
            row: { ...result({ ext_id: 'a', match_date: '2026-05-30', home_goals: 3, away_goals: 0 }), red_away: null },
            league: lg,
          },
          {
            row: { ...result({ ext_id: 'b', match_date: '2026-06-06', home_goals: 0, away_goals: 0 }), red_home: null },
            league: lg,
          },
        ],
        teamMatches: [],
        lines: [],
        standings: [],
        events: [
          {
            row: { ext_id: 'a', team: 'Coritiba', minute: 45, added_minute: 2, period: 1, kind: 'gol_en_contra' },
            league: lg,
          },
          { row: { ext_id: 'a', team: 'Coritiba', minute: 70, kind: 'roja' }, league: lg },
        ],
        info: [
          { row: { ext_id: 'a', home_team: 'Flamengo', kickoff: '16:00', home_formation: '4-2-3-1' }, league: lg },
        ],
        shots: [
          // Bzzoiro fecha en UTC: el partido del 30 cae el 31.
          {
            row: {
              match_date: '2026-05-31',
              home_team: 'Flamengo',
              away_team: 'Coritiba',
              team: 'Flamengo',
              outcome: 'gol',
              body_part: 'cabeza',
              situation: 'pelota_parada',
            },
            league: lg,
          },
        ],
      },
      club,
    );
    const a = out.matches.find((m) => m.id === 'a');
    const b = out.matches.find((m) => m.id === 'b');
    expect(a?.events?.[0]).toEqual({ kind: 'gol_en_contra', minute: 45, added: 2, period: 1, mine: true });
    expect(a?.reds).toEqual({ for: 0, against: 1 });
    expect(a).toMatchObject({ kickoff: '16:00', formation: '4-2-3-1' });
    expect(a?.stats).toMatchObject({ goals_header: 1, goals_set_piece: 1, goals_header_against: 0 });
    // Misma liga con incidencias: un partido sin ninguna tiene [] (no «sin dato»).
    expect(b?.events).toEqual([]);
    expect(b?.stats.goals_header).toBeUndefined();
  });

  it('goles por tipo desde los remates: solo partidos con remates, fecha UTC un día después', () => {
    const shot = (over: Partial<ShotLike>): ShotLike => ({
      match_date: '2026-05-31',
      home_team: 'Flamengo',
      away_team: 'Coritiba',
      team: 'Flamengo',
      outcome: 'gol',
      x: 90,
      y: 50,
      ...over,
    });
    const out = shotGoalStats(
      [
        shot({ situation: 'contraataque' }),
        shot({ x: 70 }),
        shot({ team: 'Coritiba', body_part: 'cabeza' }),
        shot({ outcome: 'atajado', x: 60 }),
        shot({ home_team: 'Vasco', away_team: 'Santos', team: 'Vasco' }),
      ],
      (t) => t === 'Flamengo',
      [
        { id: 'a', date: '2026-05-30' },
        { id: 'b', date: '2026-06-06' },
      ],
    );
    expect(out.get('a')).toMatchObject({
      goals_fast_break: 1,
      goals_outside_box: 1,
      goals_header: 0,
      goals_header_against: 1,
      goals_set_piece: 0,
    });
    expect(out.has('b')).toBe(false);
  });

  it('torneo: la mitad del año sale de la etapa; en las copas, solo la copa', () => {
    const ven = { ...club, leagueName: () => 'Liga FUTVE' };
    expect(competitionOf(ven, 'ven-primera', 'Fase Regular Apertura')).toBe('Liga FUTVE · Apertura');
    expect(competitionOf(ven, 'ven-primera', 'Cuadrangular A - Clausura')).toBe('Liga FUTVE · Clausura');
    expect(competitionOf(club, 'csa-copa-libertadores', 'Octavos de Final')).toBe('Copa Libertadores');
    expect(competitionOf(club, null, null)).toBe('Liga');
  });
});

describe('tarjetas con incidencias, ficha y estadísticas avanzadas', () => {
  const ev = (kind: string, minute: number, mine: boolean, added = 0, period = minute > 45 ? 2 : 1) => ({
    kind,
    minute,
    added,
    period,
    mine,
  });
  const ms = [
    match({
      id: '1',
      date: '2026-03-01',
      gf: 2,
      ga: 1,
      goals: [
        { minute: 10, mine: true },
        { minute: 45, mine: false },
        { minute: 90, mine: true },
      ],
      events: [ev('gol', 10, true), ev('gol', 45, false, 2), ev('penal', 90, true, 3), ev('roja', 60, false)],
      kickoff: '21:30',
      formation: '4-3-3',
      stats: {
        xg: 2.1,
        xg_against: 0.5,
        penalties_attempted: 1,
        penalties_scored: 1,
        penalties_attempted_against: 0,
        eq_elo_rival: 1600,
        passes_against: 300,
        defensive_actions_ppda: 50,
        shots_blocked: 4,
      },
    }),
    match({
      id: '2',
      date: '2026-03-08',
      gf: 0,
      ga: 1,
      goals: [{ minute: 30, mine: false }],
      events: [ev('gol', 30, false), ev('segunda_amarilla', 80, true)],
      kickoff: '15:00',
      formation: '4-4-2',
      stats: {
        xg: 1.2,
        xg_against: 0.9,
        penalties_attempted: 1,
        penalties_scored: 0,
        penalties_attempted_against: 1,
        eq_elo_rival: 1400,
      },
    }),
  ];
  const { members, missing, computed } = situationMembers(ms, ctx);
  const rows = (card: string) => rowsOf(members, card);

  it('descuento, rojas por minuto, penales, hora y formación', () => {
    expect(rows('s014')).toEqual(
      new Map([
        ['En contra', [1]],
        ['A favor', [1]],
      ]),
    );
    expect(rows('s071')).toEqual(new Map([["Del 46' al 70'", [1]]]));
    expect(rows('s072')).toEqual(new Map([["Desde el 71'", [2]]]));
    expect(rows('s064')).toEqual(
      new Map([
        ['Penal convertido', [1]],
        ['Con algún penal fallado', [2]],
      ]),
    );
    expect(rows('s065').get('Con penal en contra')).toEqual([2]);
    expect(rows('s066').get('Falló un penal')).toEqual([2]);
    expect(rows('s087')).toEqual(
      new Map([
        ['Noche (18 o más)', [1]],
        ['Tarde (antes de las 18)', [2]],
      ]),
    );
    expect([...rows('s118').keys()]).toEqual(['4-3-3', '4-4-2']);
  });

  it('xG, injusticias, PPDA, bloqueados y Elo del rival antes del partido', () => {
    expect(rows('s032')).toEqual(
      new Map([
        ['xG 1,5 o más', [1]],
        ['xG 2,0 o más', [1]],
      ]),
    );
    expect(rows('s034').get('Más xG y no ganó')).toEqual([2]);
    // El 2 convirtió 1,2 menos que su xG, pero mide el partido siguiente y no lo hay.
    expect(rows('s035')).toEqual(new Map());
    expect(computed.has('s035')).toBe(true);
    expect(rows('s047').get('PPDA menor a 8 (presión alta)')).toEqual([1]);
    expect(rows('s038').get('3 o más bloqueados')).toEqual([1]);
    expect(rows('s091')).toEqual(
      new Map([
        ['Cuartil 1 (los más débiles)', [2]],
        ['Cuartil 2', [1]],
      ]),
    );
  });

  it('s090: grandes (los 5 primeros de la tabla anual) y resto, también en copas', () => {
    const ranked = {
      ...ctx,
      rank: new Map([
        ['river', 2],
        ['chico', 20],
      ]),
    };
    const games = [
      match({ id: '1', date: '2026-01-01', gf: 1, ga: 0, opponent: 'River' }),
      match({ id: '2', date: '2026-01-08', gf: 1, ga: 0, opponent: 'Chico', cup: true }),
      match({ id: '3', date: '2026-01-15', gf: 1, ga: 0, opponent: 'Extranjero', cup: true }),
    ];
    expect(rowsOf(situationMembers(games, ranked).members, 's090')).toEqual(
      new Map([
        ['Grandes (los 5 primeros de la tabla anual)', [1]],
        ['Resto', [2]],
      ]),
    );
    expect(situationMembers(games, ctx).missing.get('s090')).toBe(WHY.table);
  });

  it('sin el dato, n/d con su motivo', () => {
    expect(missing.get('s063')).toBe(WHY.goalType);
    expect(missing.get('s055')).toBe(WHY.advanced);
    expect(missing.get('s115')).toBe(WHY.centerBacks);
    expect(computed.has('s014')).toBe(true);
    const bare = situationMembers([match({ id: '9', date: '2026-01-01', gf: 0, ga: 0 })], ctx).missing;
    expect(bare.get('s014')).toBe(WHY.added);
    expect(bare.get('s087')).toBe(WHY.kickoff);
    expect(bare.get('s091')).toBe(WHY.elo);
  });

  it('cambios: con minuto de entrada la tarjeta no es estimada; sin él, sí', () => {
    const line = (minuteIn: number | null) => ({
      player: 'p',
      name: 'P',
      position: null,
      age: null,
      started: false,
      minutes: 30,
      goals: 0,
      assists: 0,
      booked: false,
      minuteIn,
    });
    const exact = situationMembers([match({ id: '1', date: '2026-01-01', gf: 0, ga: 0, lineup: [line(55)] })], ctx);
    expect(exact.estimated.has('s120')).toBe(false);
    expect(rowsOf(exact.members, 's120').get("Del 55' al 70'")).toEqual([1]);
    const rough = situationMembers([match({ id: '1', date: '2026-01-01', gf: 0, ga: 0, lineup: [line(null)] })], ctx);
    expect(rough.estimated.has('s120')).toBe(true);
  });
});

describe('ayudas de Postgres', () => {
  it('ntile reparte el resto en los primeros grupos', () => {
    expect(ntile(7, 3)).toEqual([1, 1, 1, 2, 2, 3, 3]);
  });
  it('round aleja la mitad del cero', () => {
    expect(pgRound(2.345, 2)).toBe(2.35);
    expect(pgRound(-4.85, 1)).toBe(-4.9);
  });
});
