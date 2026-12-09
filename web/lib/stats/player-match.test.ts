import { describe, expect, it } from 'vitest';

import type { StatDef, TeamMatchRow } from './catalog';
import {
  aggregatePlayers,
  clubLines,
  competitionOptions,
  findByName,
  leagueLabel,
  leagueSheetRows,
  masterRows,
  matchStats,
  playerSeries,
  potentialBeta,
  profileLine,
  sameName,
  windowLines,
  windowMetrics,
  withPotential,
  withSquad,
  zeroFill,
  type PlayerLine,
  type ProfileRow,
  type RawRow,
  type SheetRow,
} from './player-match';

function stat(id: string, rule: StatDef['rule'], arg1: string, arg2 = '', factor = 1): StatDef {
  return {
    id,
    entity: 'player',
    name: id,
    short: id,
    description: '',
    reading: '',
    group: 'Resumen',
    category: '',
    unit: '',
    source: '',
    level: 'B',
    formula: '',
    higherIsBetter: true,
    available: true,
    estimated: false,
    per90: true,
    rule,
    arg1,
    arg2,
    factor,
    lines: ['todas'],
    key: false,
  };
}

// Las mismas reglas que data/stat_catalog.csv para las estadísticas que se prueban.
const CATALOG = [
  stat('partidos', 'suma', 'appearances'),
  stat('minutos', 'suma', 'minutes'),
  stat('titularidades', 'suma', 'starts'),
  stat('entradas_banco', 'suma', 'sub_ins'),
  stat('goles', 'suma', 'goals'),
  stat('asistencias', 'suma', 'assists'),
  stat('goles_asistencias', 'suma', 'goal_contributions'),
  stat('rojas', 'suma', 'red_cards'),
  stat('goles_recibidos', 'suma', 'goals_conceded'),
  stat('vallas_invictas', 'suma', 'clean_sheets'),
  stat('remates_arco_recibidos', 'suma', 'shots_on_target_faced'),
  stat('goles_equipo_en_cancha', 'suma', 'team_goals_on'),
  stat('gf_en_cancha', 'cociente', 'goles_equipo_en_cancha', 'minutos', 90),
  stat('atajadas', 'suma', 'saves'),
  stat('xg', 'suma', 'xg'),
  stat('goles_menos_xg', 'diferencia', 'goles', 'xg'),
  stat('pases', 'suma', 'passes'),
  stat('pases_completos', 'suma', 'passes_accurate'),
  stat('pct_pases', 'cociente', 'pases_completos', 'pases', 100),
  stat('entradas_ganadas', 'suma', 'tackles_won'),
  stat('calificacion', 'promedio', 'rating'),
  stat('rendimiento_indice', 'metrica', 'rendimiento_indice', 'ventana'),
  stat('racha_goles', 'especial', 'racha_goles', 'ventana'),
];
const BY_ID = new Map(CATALOG.map((s) => [s.id, s]));

const sheet = (o: Partial<SheetRow> & Pick<SheetRow, 'date' | 'name'>): SheetRow => ({
  competitionCode: 'bra-serie-a',
  playerKey: o.name.toLowerCase(),
  position: 'Delantero',
  age: 29,
  started: true,
  minutes: 90,
  goals: 0,
  assists: 0,
  yellow: 0,
  red: 0,
  ...o,
});

// Flamengo, Série A 2026, filas reales de league_player_line y league_team_match (Promiedos).
const FLAMENGO_SHEETS: SheetRow[] = [
  sheet({ date: '2026-01-28', name: 'Agustin Rossi', playerKey: 'agustin rossi', position: 'Arquero', age: 31 }),
  sheet({ date: '2026-01-28', name: 'Gonzalo Plata', goals: 1, age: 26 }),
  sheet({ date: '2026-01-28', name: 'Pedro', minutes: 56, assists: 1 }),
  sheet({ date: '2026-01-28', name: 'Jorginho', position: 'Mediocampista', started: false, minutes: 34, red: 1 }),
  sheet({ date: '2026-02-04', name: 'Agustin Rossi', playerKey: 'agustin rossi', position: 'Arquero', age: 31 }),
  sheet({ date: '2026-02-04', name: 'Pedro', started: false, minutes: 44 }),
];
const team = (date: string, gf: number, ga: number, sotAgainst: number, opponent: string): TeamMatchRow => ({
  matchId: date === '2026-01-28' ? 'egdcfde' : 'egdcfbc',
  date,
  competitionCode: 'bra-serie-a',
  competitionName: 'Série A',
  opponent,
  home: date !== '2026-01-28',
  goalsFor: gf,
  goalsAgainst: ga,
  referee: null,
  venue: null,
  stats: { shots_on_target_against: sotAgainst },
});
const FLAMENGO_MATCHES = [team('2026-01-28', 1, 2, 4, 'São Paulo'), team('2026-02-04', 1, 1, 5, 'Internacional')];
const byDate = (ms: readonly TeamMatchRow[]) => new Map(ms.map((m) => [m.date, m]));
// Perfil de Rossi (league_player_profile): el nombre con tilde se une con el de la planilla.
const ROSSI: ProfileRow = {
  competitionCode: 'bra-serie-a',
  playerId: 47,
  name: 'Agustín Rossi',
  team: 'Flamengo',
  position: 'Arquero',
  minutes: 2351,
  matches: 26,
  per90: { accurate_pass: 21.02, saves: 2.83, goals_prevented: 0.33 },
};

describe('planilla de Promiedos', () => {
  it('traduce titular, minutos, goles y tarjetas a las claves de Boca', () => {
    const s = matchStats(null, sheet({ date: 'x', name: 'J', started: false, minutes: 34, red: 1 }), null, false);
    expect(s).toMatchObject({ appearances: 1, starts: 0, benched: 1, sub_ins: 1, minutes_sub: 34, red_cards: 1 });
    expect(s.subbed_off).toBe(0);
  });

  it('con el partido completo suma goles en contra, valla y remates al arco recibidos (arquero)', () => {
    const s = matchStats(null, FLAMENGO_SHEETS[0] ?? null, FLAMENGO_MATCHES[0] ?? null, true);
    expect(s).toMatchObject({ goals_conceded: 2, clean_sheets: 0, team_goals_on: 1, shots_on_target_faced: 4 });
  });
});

describe('tabla maestra de un club con planilla (Flamengo)', () => {
  const lines = clubLines({ raw: [], sheets: FLAMENGO_SHEETS, profiles: [ROSSI] }, byDate(FLAMENGO_MATCHES));
  const rows = aggregatePlayers(lines, CATALOG);
  const of = (name: string) => rows.find((r) => r.name.startsWith(name));

  it('agrega por jugador con las mismas claves del catálogo, de más a menos minutos', () => {
    expect(rows.map((r) => r.minutes)).toEqual([180, 100, 90, 34]);
    expect(of('Gonzalo')?.stats).toMatchObject({ partidos: 1, goles: 1, asistencias: 0, goles_asistencias: 1 });
    expect(of('Pedro')?.stats).toMatchObject({ partidos: 2, titularidades: 1, entradas_banco: 1, asistencias: 1 });
    expect(of('Jorginho')?.stats.rojas).toBe(1);
  });

  it('el arquero toma el id de su perfil y del perfil solo lo que la planilla no tiene', () => {
    const rossi = of('Agustin');
    expect(rossi?.playerId).toBe(47);
    expect(rossi?.matches).toBe(2);
    expect(rossi?.stats.goles_recibidos).toBe(3);
    expect(rossi?.stats.remates_arco_recibidos).toBe(9);
    expect(rossi?.stats.atajadas).toBe(74); // 2,83 × 2351 / 90, redondeado: es un conteo
    expect(rossi?.stats.pct_pases).toBeUndefined(); // sin pases intentados: n/d, no 0
    expect(rossi?.age).toBe(31);
  });

  it('últimos partidos: solo las filas con fecha (el perfil de temporada no entra)', () => {
    const last = windowLines(lines, FLAMENGO_MATCHES, 'ultimos5');
    const rossi = aggregatePlayers(last, CATALOG).find((r) => r.playerId === 47);
    expect(rossi?.stats.atajadas).toBeUndefined();
    expect(rossi?.minutes).toBe(180);
  });

  it('métricas de ventana desde los partidos', () => {
    const m = windowMetrics(lines, new Map(FLAMENGO_MATCHES.map((x) => [x.date, x.goalsFor])));
    expect(m['47']).toMatchObject({ pct_minutos: 100, carga_7d: 90, racha_goles: 0 });
    expect(m.pedro).toMatchObject({ racha_asistencias: 1, dependencia_goleador: 50 });
    expect(m['gonzalo plata']?.racha_goles).toBe(1);
  });

  it('serie partido a partido con el resultado del club', () => {
    const goles = BY_ID.get('goles');
    if (!goles) throw new Error('catálogo');
    const matches = byDate(FLAMENGO_MATCHES);
    const series = playerSeries(
      lines.filter((l) => l.playerId === 'pedro'),
      goles,
      BY_ID,
      (d) => matches.get(d),
    );
    expect(series.map((p) => [p.matchId, p.result, p.started, p.minutes, p.value])).toEqual([
      ['egdcfde', 'P', true, 56, 0],
      ['egdcfbc', 'E', false, 44, 0],
    ]);
  });
});

// River, Liga Profesional 2026: sin planilla pública de la liga, solo el perfil (league_player_profile)
// y la planilla de la Copa Argentina.
const COLIDIO: ProfileRow = {
  competitionCode: 'arg-liga-profesional-argentina',
  playerId: 23008,
  name: 'Facundo Colidio',
  team: 'River Plate',
  position: 'Delantero',
  minutes: 1294,
  matches: 19,
  per90: { goals: 0.35, expected_goals: 0.49, accurate_pass: 19.2, won_tackle: 0.42 },
};
const COLIDIO_COPA = sheet({
  date: '2026-07-17',
  competitionCode: 'arg-copa-argentina',
  name: 'Facundo Colidio',
  playerKey: 'facundo colidio',
  minutes: 65,
});

describe('tabla maestra de un club sin planilla de liga (River)', () => {
  const lines = clubLines({ raw: [], sheets: [COLIDIO_COPA], profiles: [COLIDIO] }, new Map());
  const metrics = { '23008': { rendimiento_indice: 66.5407 } };

  it('el perfil da los totales de la liga y la copa se suma por nombre', () => {
    const [row] = aggregatePlayers(lines, CATALOG, metrics);
    expect(row?.playerId).toBe(23008);
    expect(row?.matches).toBe(20);
    expect(row?.minutes).toBe(1359);
    expect(row?.stats.goles).toBe(5);
    expect(row?.stats.xg).toBeCloseTo((0.49 * 1294) / 90);
    expect(row?.stats.goles_menos_xg).toBeCloseTo(5 - (0.49 * 1294) / 90);
    expect(row?.stats.rendimiento_indice).toBe(66.5407);
    // Las asistencias solo están en la copa (65 de 1359 minutos): no son su total.
    expect(row?.stats.asistencias).toBeUndefined();
  });

  it('lo que solo trae la planilla de la copa no pasa por total de la temporada (arquero)', () => {
    const beltran: ProfileRow = {
      ...COLIDIO,
      playerId: 23005,
      name: 'Santiago Beltrán',
      position: 'Arquero',
      minutes: 3420,
      matches: 38,
      per90: { saves: 2.24 },
    };
    const copa = sheet({
      date: '2026-07-17',
      competitionCode: 'arg-copa-argentina',
      name: 'Santiago Beltran',
      position: 'Arquero',
    });
    const aldosivi = { ...team('2026-07-17', 1, 3, 4, 'Aldosivi'), competitionCode: 'arg-copa-argentina' };
    const gk = clubLines({ raw: [], sheets: [copa], profiles: [beltran] }, byDate([aldosivi]));
    const [todas] = aggregatePlayers(gk, CATALOG);
    expect(todas?.stats).toMatchObject({ partidos: 39, atajadas: 85 });
    expect(todas?.stats.goles_recibidos).toBeUndefined();
    expect(todas?.stats.gf_en_cancha).toBeUndefined();
    const [enCopa] = aggregatePlayers(windowLines(gk, [], 'arg-copa-argentina'), CATALOG);
    expect(enCopa?.stats).toMatchObject({
      goles_recibidos: 3,
      vallas_invictas: 0,
      remates_arco_recibidos: 4,
      gf_en_cancha: 1,
    });
  });

  it('una planilla sin asistencias (Primera B) no las inventa en 0', () => {
    const s = matchStats(null, sheet({ date: 'x', name: 'J', assists: null }), null, false);
    expect(s.assists).toBeUndefined();
    expect(s.goal_contributions).toBeUndefined();
  });

  it('cada competición por separado', () => {
    const [liga] = aggregatePlayers(windowLines(lines, [], 'arg-liga-profesional-argentina'), CATALOG);
    const [copa] = aggregatePlayers(windowLines(lines, [], 'arg-copa-argentina'), CATALOG);
    expect([liga?.matches, liga?.minutes, copa?.matches, copa?.minutes]).toEqual([19, 1294, 1, 65]);
    expect(copa?.stats.xg).toBeUndefined();
  });
});

describe('crudo privado (Bzzoiro) con la planilla', () => {
  const raw = (name: string, id: number, fields: Record<string, number>): RawRow => ({
    date: '2026-01-28',
    competitionCode: 'bra-serie-a',
    playerId: id,
    name,
    position: name.includes('Rossi') ? 'G' : 'F',
    raw: { minutes_played: 90, ...fields },
  });
  const lines = clubLines(
    {
      raw: [
        raw('Agustín Rossi', 47, { saves: 3, rating: 7.1, accurate_pass: 20, total_pass: 25 }),
        raw('Gonzalo Plata', 59, { won_tackle: 2, expected_goals: 0.4, goals: 1 }),
      ],
      sheets: [
        FLAMENGO_SHEETS[0] as SheetRow,
        sheet({ date: '2026-01-28', name: 'Wallace Yan', minutes: 0, started: false }),
        sheet({ date: '2026-01-28', name: 'Plata G.', minutes: 90 }),
      ],
      profiles: [],
    },
    byDate(FLAMENGO_MATCHES),
  );

  it('une por fecha y nombre, suma los suplentes sin minutos y no duplica nombres distintos', () => {
    expect(lines.map((l) => l.playerId)).toEqual([47, 59, 'wallace yan']);
    expect(lines[0]).toMatchObject({ started: true, position: 'Arquero', age: 31 });
    expect(lines[2]?.stats).toMatchObject({ benched: 1, appearances: 0 });
  });

  it('rellena con 0 lo que la fuente publicó en el partido, salvo la calificación', () => {
    const rossi = lines[0]?.stats;
    expect(rossi?.tackles_won).toBe(0);
    expect(rossi?.xg).toBe(0);
    expect(lines[1]?.stats.rating).toBeUndefined();
    const rows = aggregatePlayers(lines, CATALOG);
    expect(rows.find((r) => r.playerId === 47)?.stats).toMatchObject({ calificacion: 7.1, pct_pases: 80, atajadas: 3 });
  });

  it('una fila sin minutos no se rellena', () => {
    const bench: PlayerLine = { ...(lines[2] as PlayerLine) };
    expect(zeroFill([bench])[0]?.stats.tackles_won).toBeUndefined();
  });
});

describe('cruces entre fuentes', () => {
  it('el crudo en UTC de un partido nocturno se une con la planilla del día anterior', () => {
    const lines = clubLines(
      {
        raw: [
          {
            date: '2026-01-29',
            competitionCode: 'bra-serie-a',
            playerId: 47,
            name: 'Agustín Rossi',
            position: 'G',
            raw: { minutes_played: 90, saves: 3 },
          },
        ],
        sheets: [FLAMENGO_SHEETS[0] as SheetRow],
        profiles: [],
      },
      byDate(FLAMENGO_MATCHES),
    );
    expect(lines.filter((l) => l.name.includes('Rossi')).map((l) => [l.playerId, l.date, l.started])).toEqual([
      [47, '2026-01-28', true],
    ]);
  });

  it('un perfil que no cruza por nombre con la planilla no suma un jugador con la temporada entera', () => {
    const otro: ProfileRow = { ...ROSSI, playerId: 99, name: 'Matheus Cunha' };
    const rows = aggregatePlayers(
      clubLines({ raw: [], sheets: FLAMENGO_SHEETS, profiles: [otro] }, byDate(FLAMENGO_MATCHES)),
      CATALOG,
    );
    expect(rows.some((r) => r.playerId === 99)).toBe(false);
  });

  it('cruza por inicial y apellido («Rossi A.», «A. García Basso») y se queda con el nombre completo', () => {
    const abreviado: ProfileRow = { ...ROSSI, playerId: 99, name: 'Rossi A.' };
    const rows = aggregatePlayers(
      clubLines({ raw: [], sheets: FLAMENGO_SHEETS, profiles: [abreviado] }, byDate(FLAMENGO_MATCHES)),
      CATALOG,
    );
    expect(rows.find((r) => r.playerId === 99)).toMatchObject({ matches: 2, minutes: 180 });
    const garcia = clubLines(
      {
        raw: [],
        sheets: [sheet({ date: '2026-01-28', name: 'a. garcia basso' })],
        profiles: [{ ...ROSSI, playerId: 7, name: 'Agustín García Basso' }],
      },
      byDate(FLAMENGO_MATCHES),
    );
    expect(garcia[0]).toMatchObject({ playerId: 7, name: 'Agustín García Basso' });
  });
});

describe('cruce de nombres', () => {
  it('mismo jugador con tildes, abreviado o con el apellido primero', () => {
    expect(sameName('Matías Viña', 'matias vina')).toBe(true);
    expect(sameName('Plata G.', 'Gonzalo Plata')).toBe(true);
    expect(sameName('J. Sánchez', 'Juan Manuel Sánchez')).toBe(true);
    expect(sameName('J. Sánchez', 'Pedro Sánchez')).toBe(false);
    expect(sameName('Juan Fernández', 'Julio Fernández')).toBe(false);
  });

  it('una planilla abreviada no se reparte entre dos del crudo con la misma inicial', () => {
    const raw = (playerId: number, name: string): RawRow => ({
      date: '2026-01-28',
      competitionCode: 'bra-serie-a',
      playerId,
      name,
      position: 'F',
      raw: { minutes_played: 90 },
    });
    const lines = clubLines(
      {
        raw: [raw(1, 'Juan González'), raw(2, 'Jorge González')],
        sheets: [sheet({ date: '2026-01-28', name: 'J. González', goals: 2 })],
        profiles: [],
      },
      byDate(FLAMENGO_MATCHES),
    );
    expect(lines.map((l) => l.stats.goals ?? null)).toEqual([null, null]);
  });

  it('sin cruce si hay dos candidatos', () => {
    const rows = [{ name: 'Juan González' }, { name: 'Julián González' }];
    expect(findByName(rows, 'J. González', (r) => r.name)).toBeUndefined();
    expect(findByName(rows, 'julian gonzalez', (r) => r.name)?.name).toBe('Julián González');
  });
});

describe('con él en cancha (minutos de los goles)', () => {
  // Flamengo 1-2 São Paulo: gol propio al 30', del rival al 50' y al 80'.
  const side = { ...(FLAMENGO_MATCHES[0] as TeamMatchRow), minutesFor: [30], minutesAgainst: [50, 80] };

  it('con entrada y salida de la planilla cuenta los goles entre las dos', () => {
    const s = matchStats(
      null,
      sheet({ date: '2026-01-28', name: 'X', started: false, minutes: 30, minuteIn: 60, minuteOut: 90 }),
      side,
      false,
    );
    expect(s).toMatchObject({ team_goals_on: 0, team_goals_against_on: 1, goals_conceded: 1 });
    expect(s.clean_sheets).toBeUndefined();
  });

  it('sin ellos estima: el titular desde el 0, el suplente hasta el final', () => {
    const out = matchStats(null, sheet({ date: '2026-01-28', name: 'X', minutes: 56 }), side, false);
    expect(out).toMatchObject({ team_goals_on: 1, team_goals_against_on: 1, subbed_off: 1, complete_matches: 0 });
    const sub = matchStats(null, sheet({ date: '2026-01-28', name: 'Y', started: false, minutes: 34 }), side, false);
    expect(sub).toMatchObject({ team_goals_on: 0, team_goals_against_on: 1 });
  });

  it('sin los minutos de los goles, solo el partido completo', () => {
    const out = matchStats(
      null,
      sheet({ date: '2026-01-28', name: 'X', minutes: 56 }),
      FLAMENGO_MATCHES[0] ?? null,
      false,
    );
    expect(out.team_goals_on).toBeUndefined();
  });

  it('titular según la alineación del crudo cuando no hay planilla', () => {
    const s = matchStats({ minutes_played: 20 }, null, null, false, false);
    expect(s).toMatchObject({ starts: 0, benched: 1, sub_ins: 1, minutes_sub: 20 });
    expect(matchStats({ minutes_played: 20 }, null, null, false).starts).toBeUndefined();
  });
});

describe('NR, NR relativo, EWA y ELA (own_metrics.player_window_values)', () => {
  const line = (id: string, date: string, minutes: number, gf: number, ga: number): PlayerLine => ({
    playerId: id,
    name: id,
    position: 'Defensor',
    age: null,
    date,
    competitionCode: 'bra-serie-a',
    started: true,
    stats: { minutes, appearances: 1, team_goals_on: gf, team_goals_against_on: ga },
  });
  const lines = [
    line('titular', '2026-01-28', 90, 2, 0),
    line('titular', '2026-02-04', 90, 1, 1),
    line('suplente', '2026-01-28', 100, 0, 1),
    line('otro', '2026-02-04', 300, 1, 1),
  ];
  const m = windowMetrics(lines, new Map(), { leagueGoals: 1.2, x: 1.35 });

  it('NR = goles a favor menos en contra cada 90 con él en cancha', () => {
    expect(m.titular?.nr).toBeCloseTo(1);
  });

  it('frente al reemplazo de su posición (90 minutos o más, hasta la mediana)', () => {
    // Reemplazo del titular: suplente (100 ≤ mediana 200) → GF 0, GA 0,9 cada 90.
    expect(m.titular?.nr_relativo).toBeCloseTo(1 - (0 - 0.9));
    const p = (g: number) => g ** 1.35 / (g ** 1.35 + 1.2 ** 1.35);
    expect(m.titular?.ewa).toBeCloseTo(2 * (p(1.5) - 0));
    expect(m.titular?.ela).toBeCloseTo(2 * (p(0.5) - p(0.9)));
  });

  it('sin goles en cancha en la mitad de sus minutos, sin NR', () => {
    const perfil: PlayerLine = { ...line('titular', '', 1000, 0, 0), date: null, stats: { minutes: 1000 } };
    expect(windowMetrics([...lines, perfil], new Map()).titular?.nr).toBeUndefined();
  });
});

describe('filtros y plantel', () => {
  const ligaPartida = (date: string, stage: string): TeamMatchRow => ({
    ...(FLAMENGO_MATCHES[0] as TeamMatchRow),
    date,
    competitionCode: `bra-serie-a-${stage}`,
    competitionName: `Série A: Torneo ${stage}`,
  });

  it('una competición por torneo, las que el club jugó sin planilla y la liga primero', () => {
    const matches = [
      ligaPartida('2026-01-28', 'apertura'),
      ligaPartida('2026-02-04', 'clausura'),
      {
        ...(FLAMENGO_MATCHES[0] as TeamMatchRow),
        date: '2026-03-01',
        competitionCode: 'csa-copa-libertadores',
        competitionName: 'Copa Libertadores',
      },
    ];
    const lines = clubLines({ raw: [], sheets: FLAMENGO_SHEETS, profiles: [] }, byDate(matches));
    expect(lines[0]?.stage).toBe('bra-serie-a-apertura');
    expect(competitionOptions(lines, matches, 'bra-serie-a', {})).toEqual([
      { code: 'bra-serie-a-apertura', name: 'Série A: Torneo apertura', matches: 1, withPlayers: true },
      { code: 'bra-serie-a-clausura', name: 'Série A: Torneo clausura', matches: 1, withPlayers: true },
      { code: 'csa-copa-libertadores', name: 'Copa Libertadores', matches: 1, withPlayers: false },
    ]);
    expect(windowLines(lines, matches, 'bra-serie-a-clausura').map((l) => l.date)).toEqual([
      '2026-02-04',
      '2026-02-04',
    ]);
  });

  it('dorsal, altura y nacionalidad del plantel publicado, sin pisar lo que ya trae la fila', () => {
    const rows = aggregatePlayers(clubLines({ raw: [], sheets: FLAMENGO_SHEETS, profiles: [] }, new Map()), CATALOG);
    const squad = [
      { name: 'Plata G.', shirt: 19, position: 'Delantero', age: 30, heightCm: 178, nationality: 'Ecuador' },
    ];
    const plata = withSquad(rows, squad).find((r) => r.name === 'Gonzalo Plata');
    expect(plata).toMatchObject({ shirtNumber: 19, heightCm: 178, nationality: 'Ecuador', age: 26 });
  });

  it('la liga desde las planillas de todos sus clubes cuando no publica perfiles', () => {
    const sheets = [
      { ...sheet({ date: '2026-01-28', name: 'Pedro', goals: 2 }), team: 'Flamengo' },
      { ...sheet({ date: '2026-01-28', name: 'Pedro', goals: 1 }), team: 'Palmeiras' },
    ];
    const rows = leagueSheetRows(sheets, CATALOG, (t) => t === 'Flamengo');
    expect(rows.map((r) => [r.team, r.own, r.stats.goles])).toEqual([
      ['Flamengo', true, 2],
      ['Palmeiras', false, 1],
    ]);
  });

  it('con una copa solo de perfil, las rachas siguen y el % de minutos no', () => {
    const copa: ProfileRow = { ...ROSSI, competitionCode: 'csa-copa-libertadores', minutes: 900, matches: 10 };
    const lines = clubLines({ raw: [], sheets: FLAMENGO_SHEETS, profiles: [copa] }, byDate(FLAMENGO_MATCHES));
    const catalog = [...CATALOG, stat('pct_minutos', 'especial', 'pct_minutos', 'ventana')];
    const rossi = masterRows(lines, FLAMENGO_MATCHES, catalog, 'todas').find((r) => r.playerId === 47);
    expect(rossi?.stats.racha_goles).toBe(0);
    expect(rossi?.stats.pct_minutos).toBeUndefined();
  });
});

describe('Potencial β de respaldo', () => {
  // Valores de pipeline/projection.py: potencial_beta(shrink(índice, minutos), mejoría, edad, arquero).
  it('replica la fórmula del pipeline', () => {
    expect(potentialBeta(70, 900, 5, 22, false)).toBeCloseTo(63.5, 6);
    expect(potentialBeta(40, 300, null, 32, true)).toBeCloseTo(45.625, 6);
    expect(potentialBeta(40, 300, null, 32, false)).toBeCloseTo(42.625, 6);
  });

  it('solo completa el que tiene índice y edad, sin pisar el publicado', () => {
    const base = {
      shortName: null,
      position: 'Mediocampista',
      shirtNumber: null,
      heightCm: null,
      weightKg: null,
      foot: null,
      nationality: null,
      matches: 10,
      minutes: 900,
    };
    const [a, b, c] = withPotential([
      { ...base, playerId: 1, name: 'A', age: 22, stats: { rendimiento_indice: 70, mejoria_beta: 5 } },
      { ...base, playerId: 2, name: 'B', age: null, stats: { rendimiento_indice: 70 } },
      { ...base, playerId: 3, name: 'C', age: 22, stats: { rendimiento_indice: 70, potencial_beta: 80 } },
    ]);
    expect(a?.stats.potencial_beta).toBeCloseTo(63.5, 6);
    expect(b?.stats.potencial_beta).toBeUndefined();
    expect(c?.stats.potencial_beta).toBe(80);
  });
});

describe('profileLine', () => {
  it('pasa los cada 90 a totales y deja la nota como promedio', () => {
    const line = profileLine({
      competitionCode: 'liga',
      playerId: 'x',
      name: 'X',
      team: 'T',
      position: 'Delantero',
      minutes: 900,
      matches: 10,
      per90: { goals: 0.5, rating: 7.1 },
    });
    expect(line.stats.goals).toBe(5);
    expect(line.stats.rating).toBe(7.1);
  });
});

describe('leagueLabel', () => {
  it('la liga con su artículo, o «su liga» sin nombre', () => {
    expect(leagueLabel('Primera División')).toBe('la Primera División');
    expect(leagueLabel('Torneo Federal A')).toBe('el Torneo Federal A');
    expect(leagueLabel(null)).toBe('su liga');
  });
});

describe('goleadores de Wikipedia (temporada vieja, sin minutos)', () => {
  const gol = (date: string) =>
    sheet({
      date,
      name: 'Milton Caraglio',
      position: null,
      age: null,
      started: null,
      minutes: 0,
      goals: 1,
      scorerOnly: true,
    });
  const lines = clubLines({ raw: [], sheets: [gol('2015-02-13'), gol('2015-03-01')], profiles: [] }, new Map());

  it('cuentan los partidos con gol y los goles, sin inventar minutos', () => {
    const [row] = aggregatePlayers(lines, CATALOG, {});
    expect(row?.matches).toBe(2);
    expect(row?.minutes).toBe(0);
    expect(row?.stats.goles).toBe(2);
  });
});
