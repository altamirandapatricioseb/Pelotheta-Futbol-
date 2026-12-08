// Partidos de un club con todo lo que usan las tarjetas de Situaciones, armados desde las filas del archivo
// abierto: resultados (minutos de gol, árbitro, tarjetas), estadísticas de equipo por partido (con goles por
// tramo de 15'), alineaciones e incidencias de Promiedos, ficha del partido, remates del crudo privado y tabla
// anual. La lectura vive en lib/data/archive/situations.ts.

import {
  nameKey,
  ntile,
  type SituContext,
  type SituEvent,
  type SituLine,
  type SituMatch,
} from '@/lib/situations/compute';
import { annualTable, type StandingLike } from '@/lib/stats/standings';

export interface Tagged<T> {
  row: T;
  league: string | null;
}

export interface ResultLike {
  ext_id?: string | null;
  stage: string | null;
  match_date: string;
  home_team: string;
  away_team: string;
  home_goals: number | null;
  away_goals: number | null;
  referee?: string | null;
  yellow_home?: number | null;
  yellow_away?: number | null;
  red_home?: number | null;
  red_away?: number | null;
  fouls_home?: number | null;
  fouls_away?: number | null;
  /** Minutos como texto JSON («[12, 45]»). */
  home_goal_minutes?: string | null;
  away_goal_minutes?: string | null;
}

export interface TeamMatchLike {
  ext_id: string;
  match_date: string;
  stage: string | null;
  team_name: string;
  opponent: string;
  home: boolean;
  goals_for: number | null;
  goals_against: number | null;
  referee: string | null;
  /** Objeto JSON de Promiedos. */
  stats: string | null;
}

export interface LineLike {
  ext_id?: string | null;
  team_name: string;
  player_key: string;
  player_name: string;
  position: string | null;
  age?: number | null;
  started: boolean;
  minutes_played: number | null;
  goals?: number | null;
  goal_assist?: number | null;
  yellow_card?: number | null;
  red_card?: number | null;
  /** Minuto en que entró (null si fue titular o la fuente no lo da). */
  minute_in?: number | null;
}

/** Incidencia de `league_match_event`: `team` es el equipo del jugador (el gol en contra suma para el otro). */
export interface EventLike {
  ext_id: string;
  team: string | null;
  minute: number | null;
  added_minute?: number | null;
  period?: number | null;
  kind: string;
}

/** Ficha de `league_match_info`: hora local y formaciones. */
export interface InfoLike {
  ext_id: string;
  home_team: string;
  kickoff?: string | null;
  home_formation?: string | null;
  away_formation?: string | null;
}

/** Remate de `league_match_shot` (crudo privado). */
export interface ShotLike {
  match_date: string;
  home_team: string;
  away_team: string;
  team: string;
  outcome: string | null;
  situation?: string | null;
  body_part?: string | null;
  /** 0..100: el equipo que remata ataca hacia x = 100. */
  x?: number | null;
  y?: number | null;
}

export interface ClubSituations {
  matches: SituMatch[];
  ctx: SituContext;
}

export interface ClubInfo {
  name: string;
  /** Liga del club (no copa): de ella salen la tabla anual y los árbitros. */
  league: string | null;
  season: string;
  mine: (team: string) => boolean;
  leagueName: (league: string | null) => string | undefined;
  isCup: (league: string | null) => boolean;
}

const BAND_KEYS = ['00_15', '16_30', '31_45', '46_60', '61_75', '76_90'];
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

// Tipo de gol desde el remate, con las claves de `api.team_match_value` de Boca.
const GOAL_TYPES: [string, (s: ShotLike) => boolean][] = [
  ['goals_header', (s) => s.body_part === 'cabeza'],
  ['goals_set_piece', (s) => s.situation === 'pelota_parada'],
  ['goals_fast_break', (s) => s.situation === 'contraataque'],
  // Área grande: los últimos 16,5 m de 105 (x ≥ 84) y 40,3 m de ancho de 68 (y entre 20 y 80).
  ['goals_outside_box', (s) => s.x != null && s.y != null && !(s.x >= 84 && s.y >= 20 && s.y <= 80)],
];

/**
 * Goles por tipo de cada partido del club (cabeza, pelota parada, contraataque, de afuera; `_against` los del
 * rival) desde los remates del crudo privado. Solo los partidos con remates: sin ellos no hay dato (no 0).
 * Bzzoiro fecha en UTC: un partido nocturno cae un día después, así que se busca la fecha y si no, la anterior.
 */
export function shotGoalStats(
  shots: readonly ShotLike[],
  mine: (team: string) => boolean,
  matches: readonly { id: string; date: string }[],
): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>();
  for (const sh of shots) {
    if (!mine(sh.home_team) && !mine(sh.away_team)) continue;
    const day = dayNumber(sh.match_date);
    const m = matches.find((x) => dayNumber(x.date) === day) ?? matches.find((x) => dayNumber(x.date) === day - 1);
    if (!m) continue;
    const counts =
      out.get(m.id) ?? Object.fromEntries(GOAL_TYPES.flatMap(([k]) => [[k, 0] as const, [`${k}_against`, 0] as const]));
    if (sh.outcome === 'gol') {
      const side = mine(sh.team) ? '' : '_against';
      for (const [k, is] of GOAL_TYPES) if (is(sh)) counts[`${k}${side}`] = (counts[`${k}${side}`] ?? 0) + 1;
    }
    out.set(m.id, counts);
  }
  return out;
}

/** Lista JSON de minutos; null si no es una lista de números. */
function minutes(json: string | null | undefined): number[] | null {
  try {
    const value: unknown = JSON.parse(json ?? 'null');
    return Array.isArray(value) && value.every((x) => typeof x === 'number') ? value : null;
  } catch {
    return null;
  }
}

/** Objeto JSON con valores numéricos; cualquier otra cosa se descarta. */
function numbers(json: string | null): Record<string, number> {
  try {
    const value: unknown = JSON.parse(json ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((e): e is [string, number] => typeof e[1] === 'number'));
  } catch {
    return {};
  }
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/** Torneo del partido: la liga y, si la etapa lo dice («Apertura, Fecha 3», «Fase Regular Clausura»), la mitad del año. */
export function competitionOf(club: ClubInfo, league: string | null, stage: string | null): string {
  const half = /\b(Apertura|Intermedio|Clausura)\b/.exec(stage ?? '')?.[1];
  return [club.leagueName(league) ?? league, club.isCup(league) ? '' : half].filter(Boolean).join(' · ') || 'Liga';
}

/** Partidos jugados en la temporada por el club y su contexto de liga, desde las filas del archivo. */
export function clubSituations(
  src: {
    results: Tagged<ResultLike>[];
    teamMatches: Tagged<TeamMatchLike>[];
    lines: Tagged<LineLike>[];
    standings: Tagged<StandingLike>[];
    events?: Tagged<EventLike>[];
    info?: Tagged<InfoLike>[];
    shots?: Tagged<ShotLike>[];
  },
  club: ClubInfo,
): ClubSituations {
  const { mine } = club;
  const inSeason = <T extends { row: { match_date: string } }>(xs: T[]) =>
    xs.filter((x) => x.row.match_date.startsWith(club.season));
  const results = inSeason(src.results);

  // Una liga trae minutos si alguno de sus partidos los tiene: las que no los publican mandan «[]» o nada.
  const withMinutes = new Set(
    src.results.filter(({ row }) => (minutes(row.home_goal_minutes)?.length ?? 0) > 0).map((x) => x.league),
  );
  const matches = new Map<string, SituMatch>();
  for (const { row: r, league: lg } of results) {
    const home = mine(r.home_team);
    if ((!home && !mine(r.away_team)) || !r.ext_id || r.home_goals === null || r.away_goals === null) continue;
    const gf = home ? r.home_goals : r.away_goals;
    const ga = home ? r.away_goals : r.home_goals;
    const [own, rival] = home
      ? [minutes(r.home_goal_minutes), minutes(r.away_goal_minutes)]
      : [minutes(r.away_goal_minutes), minutes(r.home_goal_minutes)];
    // Minutos solo si cierran con el marcador (a veces faltan los de un partido).
    const goals =
      withMinutes.has(lg) && own?.length === gf && rival?.length === ga
        ? [...own.map((minute) => ({ minute, mine: true })), ...rival.map((minute) => ({ minute, mine: false }))]
        : null;
    const side = (h: number | null | undefined, a: number | null | undefined) => (home ? h : a) ?? undefined;
    const stats: Record<string, number> = {};
    const put = (key: string, v: number | undefined) => {
      if (v !== undefined) stats[key] = v;
    };
    put('yellow_cards', side(r.yellow_home, r.yellow_away));
    put('yellow_cards_against', side(r.yellow_away, r.yellow_home));
    put('fouls', side(r.fouls_home, r.fouls_away));
    put('fouls_against', side(r.fouls_away, r.fouls_home));
    const redFor = side(r.red_home, r.red_away);
    const redAgainst = side(r.red_away, r.red_home);
    matches.set(r.ext_id, {
      id: r.ext_id,
      date: r.match_date,
      competition: competitionOf(club, lg, r.stage),
      cup: club.isCup(lg),
      home,
      opponent: home ? r.away_team : r.home_team,
      gf,
      ga,
      referee: r.referee ?? null,
      goals,
      bands: null,
      stats,
      reds: redFor !== undefined && redAgainst !== undefined ? { for: redFor, against: redAgainst } : null,
      lineup: null,
    });
  }
  for (const { row: t, league: lg } of inSeason(src.teamMatches)) {
    if (!mine(t.team_name) || t.goals_for === null || t.goals_against === null) continue;
    const stats = numbers(t.stats);
    const bandFor = BAND_KEYS.map((k) => stats[`goals_for_${k}`]);
    const bandAgainst = BAND_KEYS.map((k) => stats[`goals_against_${k}`]);
    const known = (xs: (number | undefined)[]): xs is number[] => xs.every((x) => x !== undefined);
    // Tramos solo si cierran con el marcador.
    const bands =
      known(bandFor) && known(bandAgainst) && sum(bandFor) === t.goals_for && sum(bandAgainst) === t.goals_against
        ? { for: bandFor, against: bandAgainst }
        : null;
    const prev = matches.get(t.ext_id);
    const reds =
      stats.red_cards !== undefined && stats.red_cards_against !== undefined
        ? { for: stats.red_cards, against: stats.red_cards_against }
        : null;
    matches.set(t.ext_id, {
      id: t.ext_id,
      date: t.match_date,
      competition: prev?.competition ?? competitionOf(club, lg, t.stage),
      cup: club.isCup(lg),
      home: t.home,
      opponent: prev?.opponent ?? t.opponent,
      gf: t.goals_for,
      ga: t.goals_against,
      referee: prev?.referee ?? t.referee,
      goals: prev?.goals ?? null,
      bands,
      stats: { ...prev?.stats, ...stats },
      reds: prev?.reds ?? reds,
      lineup: null,
    });
  }
  const lineups = new Map<string, SituLine[]>();
  for (const { row: l } of src.lines) {
    if (!l.ext_id || !mine(l.team_name)) continue;
    lineups.set(l.ext_id, [
      ...(lineups.get(l.ext_id) ?? []),
      {
        player: l.player_key,
        name: l.player_name,
        position: l.position,
        age: l.age ?? null,
        started: l.started,
        minutes: l.minutes_played,
        goals: l.goals ?? 0,
        assists: l.goal_assist ?? 0,
        booked: (l.yellow_card ?? 0) + (l.red_card ?? 0) > 0,
        minuteIn: l.minute_in ?? null,
      },
    ]);
  }
  for (const m of matches.values()) m.lineup = lineups.get(m.id) ?? null;

  // Incidencias: una liga que publica alguna las publica todas (un partido sin incidencias tiene []).
  const evented = new Set((src.events ?? []).map((e) => e.league));
  const events = new Map<string, SituEvent[]>();
  for (const { row: e } of src.events ?? []) {
    if (e.minute === null) continue;
    const ownGoal = e.kind === 'gol_en_contra';
    events.set(e.ext_id, [
      ...(events.get(e.ext_id) ?? []),
      {
        kind: e.kind,
        minute: e.minute,
        added: e.added_minute ?? 0,
        period: e.period ?? 1,
        mine: mine(e.team ?? '') !== ownGoal,
      },
    ]);
  }
  const leagueOf = new Map(
    [...results, ...inSeason(src.teamMatches)].map(({ row, league }) => [row.ext_id ?? '', league]),
  );
  for (const m of matches.values()) {
    if (!events.has(m.id) && !evented.has(leagueOf.get(m.id) ?? null)) continue;
    m.events = events.get(m.id) ?? [];
    // Rojas desde las incidencias cuando la planilla no las da.
    const reds = m.events.filter((e) => e.kind === 'roja' || e.kind === 'segunda_amarilla');
    m.reds ??= { for: reds.filter((e) => e.mine).length, against: reds.filter((e) => !e.mine).length };
  }
  for (const { row: i } of src.info ?? []) {
    const m = matches.get(i.ext_id);
    if (!m) continue;
    m.kickoff = i.kickoff ?? null;
    m.formation = (mine(i.home_team) ? i.home_formation : i.away_formation) ?? null;
  }
  // Goles por tipo desde los remates del partido (crudo privado).
  const byType = shotGoalStats(
    (src.shots ?? []).map((s) => s.row),
    mine,
    [...matches.values()],
  );
  for (const m of matches.values()) m.stats = { ...byType.get(m.id), ...m.stats };

  // Tabla anual de la liga del club: puesto de cada rival y tercio de goles recibidos por partido.
  const table = annualTable(src.standings.filter((s) => s.league === club.league).map((s) => s.row)) ?? [];
  const perGame = table
    .filter((r) => (r.played ?? 0) > 0)
    .map((r) => ({ key: nameKey(r.team_name), v: (r.goals_against ?? 0) / (r.played ?? 1) }))
    .toSorted((a, b) => a.v - b.v);
  const thirds = ntile(perGame.length, 3);
  // Amarillas por partido de cada árbitro en la liga del club, como `api.referee_stats` en Boca: los umbrales
  // (4 y 5) son de liga y las copas o el ascenso tienen otros árbitros.
  const cards = new Map<string, number[]>();
  for (const { row: r, league } of results) {
    if (league !== club.league || !r.referee || typeof r.yellow_home !== 'number' || typeof r.yellow_away !== 'number')
      continue;
    cards.set(r.referee, [...(cards.get(r.referee) ?? []), r.yellow_home + r.yellow_away]);
  }
  return {
    matches: [...matches.values()],
    ctx: {
      team: club.name,
      rank: new Map(table.flatMap((r) => (r.rank === null ? [] : [[nameKey(r.team_name), r.rank]]))),
      tableSize: table.length,
      conceded: new Map(perGame.map((r, i) => [r.key, thirds[i] ?? 2])),
      refereeYellows: new Map([...cards].map(([ref, ys]) => [ref, sum(ys) / ys.length])),
    },
  };
}
