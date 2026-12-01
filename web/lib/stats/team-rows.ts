// Partidos de cualquier club desde el archivo abierto (Promiedos, Wikipedia), con la forma de la tabla de
// Equipo: las mismas claves que la vista de Boca (`api.team_match_value`) y los derivados que se pueden
// calcular con lo que hay (goles al descanso por tramos, días de descanso, bajas del rival).

import type { TeamMatchRow } from './catalog';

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
  const [minsFor, minsAgainst] = sides(home, goalMinutes(r.home_goal_minutes), goalMinutes(r.away_goal_minutes));
  if (minsFor.length === gf && minsAgainst.length === ga) {
    for (const [side, mins] of [
      ['goals_for', minsFor],
      ['goals_against', minsAgainst],
    ] as const) {
      for (const name of [...BANDS.map((b) => b[0]), '76_90']) {
        stats[`${side}_${name}`] = mins.filter((m) => band(m) === name).length;
      }
    }
  }
  return stats;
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
    if ((!home && !isMine(r.away_team)) || !r.ext_id) continue;
    const known = byId.get(r.ext_id);
    if (known) {
      // Lo que la planilla agrega y Promiedos no trae en las estadísticas (faltas en Uruguay, bajas).
      known.row.stats = { ...sheet(r, home), ...known.row.stats };
      known.row.referee ??= r.referee ?? null;
      continue;
    }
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

const DAY_MS = 86_400_000;

/**
 * Derivados por partido que Boca tiene en su vista y se calculan con lo de la fuente: goles al descanso
 * (suma de los tramos del primer tiempo), días desde el partido anterior, puntos pitagóricos del
 * partido con el exponente de la liga, concentración de goleadores y amarillas por partido del árbitro.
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
  },
): TeamMatchRow<string>[] {
  return rows.map((row, i) => {
    const stats = { ...row.stats };
    for (const side of ['goals_for', 'goals_against'] as const) {
      const first = ['00_15', '16_30', '31_45'].map((b) => stats[`${side}_${b}`]);
      if (first.every((v): v is number => v !== undefined)) stats[`${side}_ht`] = first.reduce((a, b) => a + b, 0);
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
    return { ...row, stats };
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
