// Partidos de cualquier club desde el archivo abierto (Promiedos, Wikipedia), con la forma de la tabla de
// Equipo: las mismas claves que la vista de Boca (`api.team_match_value`) y los derivados que se pueden
// calcular con lo que hay (tramos, línea del marcador, Elo, días de descanso, bajas del rival, rotación).

import type { TeamMatchRow } from './catalog';
import {
  brier,
  ELO_HOME_ADVANTAGE,
  ELO_START,
  eloExpected,
  eloKey,
  eloTimeline,
  expectedPoints,
  outcomeProbabilities,
  ratingOn,
  type EloGame,
} from './elo';

/** Fila de `league_result`: un partido desde los dos equipos. */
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
  injured_home?: number | null;
  injured_away?: number | null;
  suspended_home?: number | null;
  suspended_away?: number | null;
  home_goal_minutes?: string | null;
  away_goal_minutes?: string | null;
}

/** Fila de `league_team_match` con sus estadísticas ya leídas. */
export interface LeagueTeamMatch {
  ext_id: string;
  match_date: string;
  stage: string | null;
  team_name: string;
  opponent: string;
  home: boolean;
  goals_for: number | null;
  goals_against: number | null;
  referee: string | null;
  stats: Record<string, number>;
}

export interface Tagged<T> {
  row: T;
  /** Liga o copa del archivo (`bra-serie-a`). */
  league: string | null;
}

// Mismos tramos que `pipeline/league_team_match.py`: el descuento queda en su tiempo (45+2 → 31_45).
const BANDS = [
  ['00_15', 0, 15],
  ['16_30', 16, 30],
  ['31_45', 31, 45],
  ['46_60', 46, 60],
  ['61_75', 61, 75],
] as const;
const band = (minute: number) => BANDS.find(([, lo, hi]) => lo <= minute && minute <= hi)?.[0] ?? '76_90';

/** Minutos de gol de la fuente (texto JSON «[12, 45]»); vacío si no hay o no se puede leer. */
export function goalMinutes(json: string | null | undefined): number[] {
  try {
    const parsed: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((m): m is number => typeof m === 'number') : [];
  } catch {
    return [];
  }
}

const sides = <T>(home: boolean, h: T, a: T): [T, T] => (home ? [h, a] : [a, h]);

/**
 * Valores base de un equipo en un partido de `league_result` (como `_side` del pipeline): resultado,
 * planilla (amarillas, rojas, faltas) y goles por tramo si los minutos cierran con el marcador.
 * null si el partido no tiene marcador.
 */
export function resultSide(r: ResultLike, home: boolean): Record<string, number> | null {
  const [gf, ga] = sides(home, r.home_goals, r.away_goals);
  if (gf === null || ga === null) return null;
  const stats: Record<string, number> = {
    matches: 1,
    wins: Number(gf > ga),
    draws: Number(gf === ga),
    losses: Number(gf < ga),
    points: gf > ga ? 3 : gf === ga ? 1 : 0,
    goals_for: gf,
    goals_against: ga,
    goal_difference: gf - ga,
    clean_sheets: Number(ga === 0),
    failed_to_score: Number(gf === 0),
    ...sheet(r, home),
  };
  return { ...stats, ...minuteStats(r, home, gf, ga) };
}

/** Tramos y línea del marcador desde los minutos de gol de `league_result`, si cierran con el marcador. */
function minuteStats(r: ResultLike, home: boolean, gf: number, ga: number): Record<string, number> {
  const [minsFor, minsAgainst] = sides(home, goalMinutes(r.home_goal_minutes), goalMinutes(r.away_goal_minutes));
  if (minsFor.length !== gf || minsAgainst.length !== ga) return {};
  const stats: Record<string, number> = {};
  for (const [side, mins] of [
    ['goals_for', minsFor],
    ['goals_against', minsAgainst],
  ] as const) {
    for (const name of [...BANDS.map((b) => b[0]), '76_90']) {
      stats[`${side}_${name}`] = mins.filter((m) => band(m) === name).length;
    }
  }
  return { ...stats, ...scoreState(minsFor, minsAgainst) };
}

/**
 * Línea del marcador como `score_values` de `sql/team_match_value.sql`: minutos ganando, empatando y
 * perdiendo entre gol y gol (el gol después del final cuenta en el final), y los puntos sumados en
 * partidos en los que estuvo abajo o dejados en partidos en los que estuvo arriba.
 */
export function scoreState(
  minsFor: readonly number[],
  minsAgainst: readonly number[],
  end = 90,
): Record<string, number> {
  const goals = [...minsFor.map((m) => [m, 1] as const), ...minsAgainst.map((m) => [m, -1] as const)]
    .map(([m, d]) => [Math.min(m, end), d] as const)
    .toSorted((a, b) => a[0] - b[0]);
  const out = { minutes_leading: 0, minutes_level: 0, minutes_trailing: 0 };
  let diff = 0;
  let at = 0;
  let worst = 0;
  let best = 0;
  const close = (to: number) => {
    const key = diff > 0 ? 'minutes_leading' : diff < 0 ? 'minutes_trailing' : 'minutes_level';
    out[key] += to - at;
    at = to;
  };
  for (const [minute, d] of goals) {
    close(minute);
    diff += d;
    worst = Math.min(worst, diff);
    best = Math.max(best, diff);
  }
  close(end);
  const gf = minsFor.length;
  const ga = minsAgainst.length;
  const points = gf > ga ? 3 : gf === ga ? 1 : 0;
  return {
    ...out,
    points_from_behind: worst < 0 ? points : 0,
    points_dropped_from_ahead: best > 0 ? 3 - points : 0,
  };
}

/** Planilla del partido desde un equipo: tarjetas y faltas propias y del rival, y bajas del rival. */
function sheet(r: ResultLike, home: boolean): Record<string, number> {
  const out: Record<string, number> = {};
  const pairs = [
    ['yellow_cards', r.yellow_home, r.yellow_away],
    ['red_cards', r.red_home, r.red_away],
    ['fouls', r.fouls_home, r.fouls_away],
  ] as const;
  for (const [key, h, a] of pairs) {
    const [own, rival] = sides(home, h, a);
    if (own !== null && own !== undefined) out[key] = own;
    if (rival !== null && rival !== undefined) out[`${key}_against`] = rival;
  }
  const [injured, suspended] = home ? [r.injured_away, r.suspended_away] : [r.injured_home, r.suspended_home];
  if (injured !== null && injured !== undefined && suspended !== null && suspended !== undefined) {
    out.opponent_absences = injured + suspended;
  }
  return out;
}

/** Torneo de la etapa («Clausura, Fecha 3», «Fase Regular Apertura»); null en ligas de un torneo y copas. */
export function tournamentOf(stage: string | null): string | null {
  const hit = /\b(apertura|clausura|intermedio)\b/i.exec(stage ?? '')?.[1];
  return hit ? hit.charAt(0).toUpperCase() + hit.slice(1).toLowerCase() : null;
}

const DAY_MS = 86_400_000;
const dayGap = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;
const plainName = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const slugOf = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

/**
 * Partidos de un club, uno por partido y por fecha: las filas de `league_team_match` y, para los que no
 * están ahí (ligas sin estadísticas de Promiedos: Bolivia, Ecuador, Perú, Venezuela), las de
 * `league_result`. Competición = liga más torneo (Apertura y Clausura por separado, como Boca); las
 * llaves sin torneo (octavos, final) quedan en el último torneo jugado de esa liga.
 */
export function buildTeamRows(
  teamMatches: readonly Tagged<LeagueTeamMatch>[],
  results: readonly Tagged<ResultLike>[],
  isMine: (name: string) => boolean,
  leagueNames: Readonly<Record<string, string>>,
): TeamMatchRow<string>[] {
  const byId = new Map<string, { row: TeamMatchRow<string>; league: string; stage: string | null }>();
  for (const { row: m, league } of teamMatches) {
    if (!isMine(m.team_name) || byId.has(m.ext_id)) continue;
    byId.set(m.ext_id, {
      league: league ?? '',
      stage: m.stage,
      row: {
        matchId: m.ext_id,
        date: m.match_date,
        competitionCode: '',
        competitionName: '',
        opponent: m.opponent,
        home: m.home,
        goalsFor: m.goals_for ?? 0,
        goalsAgainst: m.goals_against ?? 0,
        referee: m.referee,
        venue: null,
        stats: m.stats,
      },
    });
  }
  for (const { row: r, league } of results) {
    const home = isMine(r.home_team);
    if (!home && !isMine(r.away_team)) continue;
    // Sin id (partidos recientes de la Liga Profesional), el mismo partido por fecha ±1 día y rival.
    const opponent = plainName(home ? r.away_team : r.home_team);
    const known = r.ext_id
      ? byId.get(r.ext_id)
      : [...byId.values()].find(
          (k) => k.row.home === home && plainName(k.row.opponent) === opponent && dayGap(k.row.date, r.match_date) <= 1,
        );
    if (known) {
      // Lo que la planilla agrega y Promiedos no trae en las estadísticas (faltas en Uruguay, bajas,
      // la línea del marcador).
      known.row.stats = {
        ...sheet(r, home),
        ...minuteStats(r, home, known.row.goalsFor, known.row.goalsAgainst),
        ...known.row.stats,
      };
      known.row.referee ??= r.referee ?? null;
      continue;
    }
    if (!r.ext_id) continue;
    const stats = resultSide(r, home);
    if (!stats) continue;
    byId.set(r.ext_id, {
      league: league ?? '',
      stage: r.stage,
      row: {
        matchId: r.ext_id,
        date: r.match_date,
        competitionCode: '',
        competitionName: '',
        opponent: home ? r.away_team : r.home_team,
        home,
        goalsFor: stats.goals_for ?? 0,
        goalsAgainst: stats.goals_against ?? 0,
        referee: r.referee ?? null,
        venue: null,
        stats,
      },
    });
  }
  const ordered = [...byId.values()].toSorted((a, b) => a.row.date.localeCompare(b.row.date));
  const lastTournament = new Map<string, string>();
  return ordered.map(({ row, league, stage }) => {
    const tournament = tournamentOf(stage) ?? lastTournament.get(league) ?? null;
    if (tournament) lastTournament.set(league, tournament);
    const name = leagueNames[league] ?? league;
    return {
      ...row,
      competitionCode: tournament ? `${league}-${slugOf(tournament)}` : league,
      competitionName: tournament ? `${name}: Torneo ${tournament}` : name,
    };
  });
}

/** Elo propio y del rival antes de un partido; el del rival es null si nunca jugó la liga. */
export interface MatchElo {
  own: number;
  rival: number | null;
}

// Combinaciones de `combined_values` en `sql/team_match_value.sql`: solo con todos los datos del partido.
const COMBINED: [string, string[], (v: number[]) => number][] = [
  ['xg_difference', ['xg', 'xg_against'], ([a = 0, b = 0]) => a - b],
  ['big_chances_scored', ['big_chances', 'big_chances_missed'], ([a = 0, b = 0]) => a - b],
  ['dangerous_attacks_total', ['dangerous_attacks', 'dangerous_attacks_against'], ([a = 0, b = 0]) => a + b],
  ['defensive_actions', ['tackles', 'interceptions'], ([a = 0, b = 0]) => a + b],
  ['defensive_actions_ppda', ['tackles', 'interceptions', 'fouls'], ([a = 0, b = 0, c = 0]) => a + b + c],
];

/**
 * Derivados por partido que Boca tiene en su vista y se calculan con lo de la fuente: goles al descanso
 * (suma de los tramos del primer tiempo), días desde el partido anterior, puntos pitagóricos del
 * partido con el exponente de la liga, concentración de goleadores, amarillas por partido del árbitro,
 * combinaciones de la fuente y las métricas de `team_match_values` (`pipeline/own_metrics.py`): Elo,
 * probabilidades previas, sorpresa, Brier, xPts y rotación y estabilidad del once.
 */
export function addDerived(
  rows: readonly TeamMatchRow<string>[],
  opts: {
    x: number;
    share: (gf: number, ga: number, x: number) => number;
    /** Goles por jugador en cada partido (id del partido → goles de cada goleador). */
    scorers?: ReadonlyMap<string, readonly number[]>;
    /** Amarillas por partido de cada árbitro en la liga. */
    refereeYellows?: ReadonlyMap<string, number>;
    /** Elo antes de cada partido (id del partido → propio y rival) y la tasa de empates de la liga. */
    elo?: ReadonlyMap<string, MatchElo>;
    drawRate?: number;
    /** Titulares de cada partido (id del partido → claves de jugador), para la rotación del once. */
    starters?: ReadonlyMap<string, ReadonlySet<string>>;
  },
): TeamMatchRow<string>[] {
  let previousXi: ReadonlySet<string> | null = null;
  return rows.map((row, i) => {
    const stats = { ...row.stats };
    for (const side of ['goals_for', 'goals_against'] as const) {
      const first = ['00_15', '16_30', '31_45'].map((b) => stats[`${side}_${b}`]);
      if (first.every((v): v is number => v !== undefined)) stats[`${side}_ht`] ??= first.reduce((a, b) => a + b, 0);
    }
    for (const [key, parts, fn] of COMBINED) {
      const values = parts.map((k) => stats[k]);
      if (stats[key] === undefined && values.every((v): v is number => v !== undefined)) stats[key] = fn(values);
    }
    const prev = rows[i - 1];
    if (prev) stats.rest_days = Math.round((Date.parse(row.date) - Date.parse(prev.date)) / DAY_MS);
    stats.eq_puntos_pitagoricos = 3 * opts.share(row.goalsFor, row.goalsAgainst, opts.x);
    stats.eq_exponente_pitagorico = opts.x;
    const goals = opts.scorers?.get(row.matchId)?.filter((g) => g > 0) ?? [];
    const total = goals.reduce((a, b) => a + b, 0);
    if (total > 0) stats.eq_herfindahl = goals.reduce((a, g) => a + (g / total) ** 2, 0);
    const yellows = row.referee ? opts.refereeYellows?.get(row.referee) : undefined;
    if (yellows !== undefined) stats.eq_arbitro_amarillas = yellows;
    const points = row.goalsFor > row.goalsAgainst ? 3 : row.goalsFor === row.goalsAgainst ? 1 : 0;
    // Puntos esperados por xG (Poisson), solo con el xG de los dos equipos.
    if (stats.xg !== undefined && stats.xg_against !== undefined) {
      stats.eq_xpts = expectedPoints(stats.xg, stats.xg_against);
      stats.eq_puntos_menos_xpts = points - stats.eq_xpts;
    }
    const elo = opts.elo?.get(row.matchId);
    if (elo) {
      stats.eq_elo = elo.own;
      if (elo.rival !== null) {
        const p = outcomeProbabilities(elo.own, elo.rival, row.home, opts.drawRate ?? DEFAULT_DRAW_RATE);
        const expected = eloExpected(elo.own, elo.rival, row.home ? ELO_HOME_ADVANTAGE : -ELO_HOME_ADVANTAGE);
        const result = points === 3 ? 'G' : points === 1 ? 'E' : 'P';
        stats.eq_elo_rival = elo.rival;
        stats.eq_calidad_calendario = elo.rival;
        stats.eq_prob_victoria = p.win * 100;
        stats.eq_prob_empate = p.draw * 100;
        stats.eq_prob_derrota = p.loss * 100;
        stats.eq_sorpresa = { G: 1, E: 0.5, P: 0 }[result] - expected;
        stats.eq_brier = brier(p, result);
      }
    }
    // Rotación respecto del último partido con once conocido (de cualquier competición), como el pipeline.
    const xi = opts.starters?.get(row.matchId);
    if (xi?.size) {
      if (previousXi) {
        const prevXi = previousXi;
        const common = [...xi].filter((p) => prevXi.has(p)).length;
        stats.eq_rotacion = xi.size - common;
        stats.eq_estabilidad_once = common / new Set([...xi, ...prevXi]).size;
      }
      previousXi = xi;
    }
    return { ...row, stats };
  });
}

const DEFAULT_DRAW_RATE = 0.25;

/** Un partido de liga para el Elo, con el id de la fuente si lo trae. */
export interface LeagueGame extends EloGame {
  id: string | null;
}

/**
 * Partidos de la liga sin repetir entre tablas, como `dedupe_games` del pipeline: por id y, si no, mismo
 * local y visitante a ±1 día. `league_team_match` va primero (en la Liga Profesional trae partidos que
 * `league_result` no tiene) y aporta una fila por partido: la del local.
 */
export function leagueGames(
  teamMatches: readonly Tagged<LeagueTeamMatch>[],
  results: readonly Tagged<ResultLike>[],
  league: string | null,
): LeagueGame[] {
  // Sin liga (club solo de copas) no hay Elo: las filas sin liga serían copas sueltas.
  if (!league) return [];
  const candidates: LeagueGame[] = [
    ...teamMatches.flatMap(({ row, league: l }) =>
      l === league && row.home && row.goals_for !== null && row.goals_against !== null
        ? [
            {
              id: row.ext_id,
              date: row.match_date,
              home: row.team_name,
              away: row.opponent,
              homeGoals: row.goals_for,
              awayGoals: row.goals_against,
            },
          ]
        : [],
    ),
    ...results.flatMap(({ row, league: l }) =>
      l === league && row.home_goals !== null && row.away_goals !== null
        ? [
            {
              id: row.ext_id ?? null,
              date: row.match_date,
              home: row.home_team,
              away: row.away_team,
              homeGoals: row.home_goals,
              awayGoals: row.away_goals,
            },
          ]
        : [],
    ),
  ];
  const ids = new Set<string>();
  const seen = new Map<string, string[]>();
  const kept: LeagueGame[] = [];
  for (const g of candidates) {
    if (g.id !== null && ids.has(g.id)) continue;
    const pair = `${eloKey(g.home)}|${eloKey(g.away)}`;
    const days = seen.get(pair) ?? [];
    if (days.some((d) => dayGap(d, g.date) <= 1)) continue;
    if (g.id !== null) ids.add(g.id);
    seen.set(pair, [...days, g.date]);
    kept.push(g);
  }
  return kept.toSorted((a, b) => a.date.localeCompare(b.date));
}

/** Tasa de empates de la liga en su última temporada (año del último partido); 0,25 sin partidos. */
export function drawRateOf(games: readonly EloGame[]): number {
  const year = games
    .map((g) => g.date.slice(0, 4))
    .toSorted()
    .at(-1);
  const season = games.filter((g) => g.date.startsWith(year ?? '-'));
  return season.length ? season.filter((g) => g.homeGoals === g.awayGoals).length / season.length : DEFAULT_DRAW_RATE;
}

/**
 * Elo del club y del rival antes de cada partido, como `team_match_values` del pipeline: el del propio
 * partido de liga o, en las copas, el último conocido (el propio arranca en 1500; el rival que nunca
 * jugó la liga queda sin Elo).
 */
export function clubElo(
  rows: readonly TeamMatchRow<string>[],
  games: readonly LeagueGame[],
  isMine: (name: string) => boolean,
): Map<string, MatchElo> {
  const { before, history } = eloTimeline(games);
  const byId = new Map(games.flatMap((g) => (g.id === null ? [] : [[g.id, g] as const])));
  const ownKeys = new Set(
    games
      .flatMap((g) => [g.home, g.away])
      .filter(isMine)
      .map(eloKey),
  );
  const out = new Map<string, MatchElo>();
  for (const row of rows) {
    const g =
      byId.get(row.matchId) ??
      games.find(
        (x) =>
          x.date === row.date &&
          eloKey(row.home ? x.away : x.home) === eloKey(row.opponent) &&
          isMine(row.home ? x.home : x.away),
      );
    const pre = g ? before.get(`${g.date}|${g.home}|${g.away}`) : undefined;
    if (g && pre) {
      const home = isMine(g.home);
      out.set(row.matchId, { own: home ? pre.home : pre.away, rival: home ? pre.away : pre.home });
      continue;
    }
    const own = history.findLast((h) => ownKeys.has(h.team) && h.date < row.date)?.elo ?? ELO_START;
    out.set(row.matchId, { own, rival: ratingOn(history, row.opponent, row.date) });
  }
  return out;
}

/** Un evento de `league_match_event` (Promiedos). */
export interface MatchEventLike {
  team: string | null;
  minute: number | null;
  period?: number | null;
  kind: string;
}

/** Datos de `league_match_info` (Promiedos y Open-Meteo) que van a la fila del partido. */
export interface MatchInfoLike {
  stadium?: string | null;
  referee?: string | null;
  ht_home_goals?: number | null;
  ht_away_goals?: number | null;
  extra_time?: boolean | null;
  temperature_c?: number | null;
  rain_mm?: number | null;
}

/** Estadísticas avanzadas de un equipo en un partido (`league_team_match_adv`, crudo privado). */
export interface AdvSide {
  date: string;
  team: string;
  opponent: string;
  stats: Record<string, number>;
}

/**
 * Filas largas de `league_team_match_adv` (equipo, fecha, clave, valor) agrupadas por equipo y fecha; lo
 * que la fuente da del rival con su nombre pasa a `<clave>_against`, como en la vista de Boca.
 */
export function advSides(
  rows: readonly { match_date: string; team: string; opponent: string; stat_key: string; value: number | null }[],
): AdvSide[] {
  const byKey = new Map<string, AdvSide>();
  for (const r of rows) {
    if (r.value === null || !Number.isFinite(r.value)) continue;
    const key = `${r.match_date}|${r.team}`;
    const side = byKey.get(key) ?? { date: r.match_date, team: r.team, opponent: r.opponent, stats: {} };
    side.stats[r.stat_key] = r.value;
    byKey.set(key, side);
  }
  for (const side of byKey.values()) {
    const rival = byKey.get(`${side.date}|${side.opponent}`);
    for (const [k, v] of Object.entries(rival?.stats ?? {})) {
      if (!k.endsWith('_against')) side.stats[`${k}_against`] ??= v;
    }
  }
  return [...byKey.values()];
}

// Tramos de `band_values` en la vista de Boca, con el período: el descuento de cada tiempo queda en
// su último tramo y el alargue va al de 76-90.
function eventBand(minute: number, period: number): string {
  if (period === 1) return minute <= 15 ? '00_15' : minute <= 30 ? '16_30' : '31_45';
  if (period === 2) return minute <= 60 ? '46_60' : minute <= 75 ? '61_75' : '76_90';
  return '76_90';
}

const GOAL_KINDS = new Set(['gol', 'penal', 'gol_en_contra']);

/**
 * Lo que dan los eventos del partido desde un equipo: goles y penales, goles anulados por el VAR, goles en
 * contra del rival y, si los goles cierran con el marcador, tramos y línea del marcador. La tanda de
 * penales (período 5) no cuenta.
 */
export function eventStats(
  events: readonly MatchEventLike[],
  isMine: (name: string) => boolean,
  goalsFor: number,
  goalsAgainst: number,
  end = 90,
): Record<string, number> {
  const played = events.filter((e) => (e.period ?? 1) < 5);
  const count = (kind: string, own: boolean) =>
    played.filter((e) => e.kind === kind && isMine(e.team ?? '') === own).length;
  const stats: Record<string, number> = {
    goals_penalty: count('penal', true),
    goals_penalty_against: count('penal', false),
    penalties_scored: count('penal', true),
    penalties_scored_against: count('penal', false),
    penalties_attempted: count('penal', true) + count('penal_errado', true),
    penalties_attempted_against: count('penal', false) + count('penal_errado', false),
    var_disallowed_for: count('var_anulado', true),
    var_disallowed_against: count('var_anulado', false),
    own_goals_for: count('gol_en_contra', false),
  };
  // El gol en contra suma para el otro equipo.
  const goals = played.filter((e) => GOAL_KINDS.has(e.kind) && e.minute !== null);
  const forUs = goals.filter((e) => isMine(e.team ?? '') !== (e.kind === 'gol_en_contra'));
  const against = goals.filter((e) => !forUs.includes(e));
  if (forUs.length !== goalsFor || against.length !== goalsAgainst) return stats;
  for (const [side, list] of [
    ['goals_for', forUs],
    ['goals_against', against],
  ] as const) {
    for (const name of [...BANDS.map((b) => b[0]), '76_90']) {
      stats[`${side}_${name}`] = list.filter((e) => eventBand(e.minute ?? 0, e.period ?? 1) === name).length;
    }
  }
  return {
    ...stats,
    ...scoreState(
      forUs.map((e) => e.minute ?? 0),
      against.map((e) => e.minute ?? 0),
      end,
    ),
  };
}

/**
 * Suma a cada partido del club lo de las tablas por partido nuevas sin pisar lo que ya trae: ficha
 * (estadio, descanso, clima), eventos (penales, VAR, línea del marcador) y estadísticas avanzadas del
 * crudo privado, cruzadas por fecha ±1 día (Bzzoiro fecha en UTC).
 */
export function addMatchData(
  rows: readonly TeamMatchRow<string>[],
  opts: {
    isMine: (name: string) => boolean;
    info?: ReadonlyMap<string, MatchInfoLike>;
    events?: ReadonlyMap<string, readonly MatchEventLike[]>;
    /** Bajas informadas de cada partido (equipo de cada una). */
    absences?: ReadonlyMap<string, readonly { team: string }[]>;
    adv?: readonly AdvSide[];
  },
): TeamMatchRow<string>[] {
  const ownAdv = (opts.adv ?? []).filter((a) => opts.isMine(a.team));
  return rows.map((row) => {
    const info = opts.info?.get(row.matchId);
    const events = opts.events?.get(row.matchId);
    const adv = ownAdv
      .filter((a) => dayGap(a.date, row.date) <= 1)
      .toSorted((a, b) => dayGap(a.date, row.date) - dayGap(b.date, row.date))[0];
    const extra: Record<string, number> = { ...adv?.stats };
    if (events?.length) {
      Object.assign(
        extra,
        eventStats(events, opts.isMine, row.goalsFor, row.goalsAgainst, info?.extra_time ? 120 : 90),
      );
    }
    const absences = opts.absences?.get(row.matchId);
    if (absences?.length) extra.opponent_absences = absences.filter((a) => !opts.isMine(a.team)).length;
    if (info) {
      const [htFor, htAgainst] = sides(row.home, info.ht_home_goals, info.ht_away_goals);
      if (typeof htFor === 'number') extra.goals_for_ht = htFor;
      if (typeof htAgainst === 'number') extra.goals_against_ht = htAgainst;
      if (typeof info.temperature_c === 'number') extra.temperature_c = info.temperature_c;
      if (typeof info.rain_mm === 'number') extra.precipitation_mm = info.rain_mm;
    }
    return {
      ...row,
      venue: row.venue ?? info?.stadium ?? null,
      referee: row.referee ?? info?.referee ?? null,
      stats: { ...extra, ...row.stats },
    };
  });
}

/** Amarillas por partido de cada árbitro, con los partidos de la liga que traen las dos planillas. */
export function refereeYellows(results: readonly ResultLike[]): Map<string, number> {
  const acc = new Map<string, { y: number; n: number }>();
  for (const r of results) {
    if (!r.referee || typeof r.yellow_home !== 'number' || typeof r.yellow_away !== 'number') continue;
    const a = acc.get(r.referee) ?? { y: 0, n: 0 };
    acc.set(r.referee, { y: a.y + r.yellow_home + r.yellow_away, n: a.n + 1 });
  }
  return new Map([...acc].map(([name, a]) => [name, a.y / a.n]));
}
