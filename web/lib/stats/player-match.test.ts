import { describe, expect, it } from 'vitest';

import type { StatDef, TeamMatchRow } from './catalog';
import {
  aggregatePlayers,
  clubLines,
  matchStats,
  playerSeries,
  windowLines,
  windowMetrics,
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
    const otro: ProfileRow = { ...ROSSI, playerId: 99, name: 'Rossi A.' };
    const rows = aggregatePlayers(
      clubLines({ raw: [], sheets: FLAMENGO_SHEETS, profiles: [otro] }, byDate(FLAMENGO_MATCHES)),
      CATALOG,
    );
    expect(rows.some((r) => r.playerId === 99)).toBe(false);
  });
});
