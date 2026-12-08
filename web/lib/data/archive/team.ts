import 'server-only';

import { cache } from 'react';
import { z } from 'zod';

import { getClubContext, LEAGUE_NAMES, nameMatcher, norm, readScoped, type ClubContext } from '@/lib/data/parquet';
import type { TeamMatchRow } from '@/lib/stats/catalog';
import { clubRowsFromMatches, type ClubRow } from '@/lib/stats/league';
import { calibratePythagorean, pythagoreanShare, type PlayerLineLike } from '@/lib/stats/team-metrics';
import {
  addDerived,
  addMatchData,
  advSides,
  buildTeamRows,
  clubElo,
  drawRateOf,
  leagueGames,
  refereeYellows,
  resultSide,
  type AdvSide,
  type LeagueTeamMatch,
  type Tagged,
} from '@/lib/stats/team-rows';
import { orderStandings, type TeamStanding } from '@/lib/stats/team-standings';

// Lectores del archivo abierto (Parquet) para Equipo, la desglosada y la ficha de partido de cualquier club.
// pyarrow escribe los enteros como INT64 y hyparquet los devuelve como bigint; el faltante sigue null.
const num = z.union([z.number(), z.bigint().transform(Number)]).nullable();
const text = z.string().nullable();

const teamMatchSchema = z.object({
  ext_id: z.string(),
  match_date: z.string(),
  stage: text,
  team_name: z.string(),
  opponent: z.string(),
  home: z.boolean(),
  goals_for: num,
  goals_against: num,
  referee: text.optional(),
  stats: text,
  competition_uid: text.optional(),
});

// La Liga Profesional sale sin minutos de gol: todo lo que no traen todas las fuentes es opcional.
const resultSchema = z.object({
  ext_id: text.optional(),
  stage: text,
  match_date: z.string(),
  home_team: z.string(),
  away_team: z.string(),
  home_goals: num,
  away_goals: num,
  referee: text.optional(),
  yellow_home: num.optional(),
  yellow_away: num.optional(),
  red_home: num.optional(),
  red_away: num.optional(),
  fouls_home: num.optional(),
  fouls_away: num.optional(),
  injured_home: num.optional(),
  injured_away: num.optional(),
  suspended_home: num.optional(),
  suspended_away: num.optional(),
  home_goal_minutes: text.optional(),
  away_goal_minutes: text.optional(),
});
export type ArchiveResultRow = z.infer<typeof resultSchema>;

const standingSchema = z.object({
  table_name: z.string(),
  rank: num,
  team_name: z.string(),
  played: num,
  won: num,
  drawn: num,
  lost: num,
  goals_for: num,
  goals_against: num,
  points: num,
  average: num.optional(),
});

const lineSchema = z.object({
  ext_id: text.optional(),
  match_date: z.string(),
  team_name: z.string(),
  player_key: z.string(),
  player_name: z.string(),
  position: text,
  age: num.optional(),
  started: z.boolean(),
  minutes_played: num,
  goals: num.optional(),
  goal_assist: num.optional(),
  yellow_card: num.optional(),
  red_card: num.optional(),
});
export type ArchiveLine = z.infer<typeof lineSchema>;

// Tablas por partido nuevas (Promiedos, Open-Meteo; `docs/formato-parquet.md`): todo opcional salvo el id.
const infoSchema = z.object({
  ext_id: z.string(),
  match_date: z.string(),
  home_team: z.string(),
  away_team: z.string(),
  kickoff: text.optional(),
  stadium: text.optional(),
  capacity: num.optional(),
  city: text.optional(),
  referee: text.optional(),
  home_coach: text.optional(),
  away_coach: text.optional(),
  home_formation: text.optional(),
  away_formation: text.optional(),
  ht_home_goals: num.optional(),
  ht_away_goals: num.optional(),
  extra_time: z.boolean().nullable().optional(),
  pen_home: num.optional(),
  pen_away: num.optional(),
  temperature_c: num.optional(),
  rain_mm: num.optional(),
  source: text.optional(),
});
export type MatchInfo = z.infer<typeof infoSchema>;

const eventSchema = z.object({
  ext_id: z.string(),
  match_date: z.string(),
  home_team: z.string(),
  away_team: z.string(),
  team: text,
  minute: num,
  added_minute: num.optional(),
  period: num.optional(),
  kind: z.string(),
  player_name: text.optional(),
  player_key: text.optional(),
  other_name: text.optional(),
  other_key: text.optional(),
  source: text.optional(),
});
export type MatchEvent = z.infer<typeof eventSchema>;

const absenceSchema = z.object({ ext_id: z.string(), team: z.string(), player_name: text, reason: text.optional() });

// Crudo privado de Bzzoiro y ScoutingStats: con las mismas claves que `api.team_match_value` de Boca.
const advSchema = z.object({
  match_date: z.string(),
  team: z.string(),
  opponent: z.string(),
  home: z.boolean().nullable().optional(),
  stat_key: z.string(),
  value: num,
});

/** Una tabla nueva que puede no estar publicada todavía o venir con otro esquema: [] en vez de romper la página. */
async function optionalTable<T>(
  uid: string,
  tabla: string,
  schema: z.ZodType<T>,
  opts: { league: string | null; priv?: boolean },
): Promise<{ row: T; league: string | null }[]> {
  if (opts.priv && !process.env.HF_TOKEN) return [];
  try {
    return await readScoped(uid, tabla, schema, { cups: true, ...opts });
  } catch (cause) {
    console.error(`PEL-ARC-001 ${tabla}:`, cause);
    return [];
  }
}

const groupBy = <T, K>(items: readonly T[], key: (t: T) => K): Map<K, T[]> => {
  const out = new Map<K, T[]>();
  for (const it of items) out.set(key(it), [...(out.get(key(it)) ?? []), it]);
  return out;
};

const statsSchema = z.record(z.string(), z.number());
const statsOf = (json: string | null): Record<string, number> => {
  try {
    const parsed = statsSchema.safeParse(JSON.parse(json ?? '{}'));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
};

async function contextOf(uid: string): Promise<ClubContext | null> {
  const ctx = await getClubContext(uid);
  if (!ctx.ok) throw new Error(ctx.detail);
  return ctx.data;
}

/** Tablas de la liga del club (anual, torneo en curso y zonas, Promedios), con su fila marcada. Una vez por pedido. */
export const loadStandings = cache(async (uid: string): Promise<TeamStanding[]> => {
  const ctx = await contextOf(uid);
  if (!ctx?.league) return [];
  const rows = await readScoped(uid, 'league_standing', standingSchema);
  return orderStandings(
    rows.filter((r) => r.league === ctx.league).map((r) => r.row),
    nameMatcher(ctx.names),
  );
});

export interface ClubArchive {
  ctx: ClubContext;
  isMine: (team: string | null | undefined) => boolean;
  /** Partidos del club con los derivados, por fecha. */
  matches: TeamMatchRow<string>[];
  standings: TeamStanding[];
  /** Exponente pitagórico de la liga (1,35 sin tabla anual). */
  x: number;
  /** Líneas de jugadores del club en sus partidos (Promiedos). */
  lines: ArchiveLine[];
  /** Partidos de todo el país y de las copas, para la planilla y los cruces. */
  results: Tagged<ArchiveResultRow>[];
  /** Estadísticas por partido de todos los clubes, para comparar con la liga. */
  teamMatches: Tagged<LeagueTeamMatch>[];
  /** Ficha de cada partido del club (estadio, técnicos, formaciones, descanso, clima), por id. */
  info: Map<string, MatchInfo>;
  /** Eventos de cada partido del club (goles, tarjetas, cambios, VAR), por id. */
  events: Map<string, MatchEvent[]>;
  /** Estadísticas avanzadas por equipo y partido de la liga y las copas (privado; [] sin HF_TOKEN). */
  adv: AdvSide[];
}

/** Todo lo del club en el archivo abierto; null si el archivo no lo conoce. Una vez por pedido. */
export const loadClub = cache(async (uid: string): Promise<ClubArchive | null> => {
  const ctx = await contextOf(uid);
  if (!ctx) return null;
  const isMine = nameMatcher(ctx.names);
  const scope = { league: ctx.league };
  const [teamRows, results, lineRows, standings, infoRows, eventRows, absenceRows, advRows] = await Promise.all([
    readScoped(uid, 'league_team_match', teamMatchSchema, { cups: true, ...scope }),
    readScoped(uid, 'league_result', resultSchema, { cups: true, ...scope }),
    readScoped(uid, 'league_player_line', lineSchema, { cups: true, ...scope }),
    loadStandings(uid),
    optionalTable(uid, 'league_match_info', infoSchema, scope),
    optionalTable(uid, 'league_match_event', eventSchema, scope),
    optionalTable(uid, 'league_match_absence', absenceSchema, scope),
    optionalTable(uid, 'league_team_match_adv', advSchema, { ...scope, priv: true }),
  ]);
  const teamMatches = teamRows.map(({ row, league }) => ({
    league: league ?? row.competition_uid ?? null,
    row: { ...row, referee: row.referee ?? null, stats: statsOf(row.stats) },
  }));
  const lines = lineRows.map((l) => l.row).filter((l) => isMine(l.team_name));
  const scorers = new Map<string, number[]>();
  for (const l of lines) if (l.ext_id) scorers.set(l.ext_id, [...(scorers.get(l.ext_id) ?? []), l.goals ?? 0]);
  const annual = standings.find((t) => t.annual);
  const x = annual ? calibratePythagorean(annual.rows) : 1.35;
  const starters = new Map<string, Set<string>>();
  for (const l of lines) {
    if (l.ext_id && l.started) starters.set(l.ext_id, (starters.get(l.ext_id) ?? new Set()).add(l.player_key));
  }
  const info = new Map(infoRows.map(({ row }) => [row.ext_id, row]));
  const events = groupBy(
    eventRows.map((e) => e.row),
    (e) => e.ext_id,
  );
  const adv = advSides(advRows.flatMap(({ row }) => (row.value === null ? [] : [{ ...row, value: row.value }])));
  const rows = addMatchData(buildTeamRows(teamMatches, results, isMine, LEAGUE_NAMES), {
    isMine,
    info,
    events,
    absences: groupBy(
      absenceRows.map((a) => a.row),
      (a) => a.ext_id,
    ),
    adv,
  });
  // Elo con todos los partidos de la liga del club que trae el archivo (todas las temporadas).
  const games = leagueGames(teamMatches, results, ctx.league);
  const matches = addDerived(rows, {
    x,
    share: pythagoreanShare,
    scorers,
    refereeYellows: refereeYellows(results.filter((r) => r.league === ctx.league).map((r) => r.row)),
    elo: clubElo(rows, games, isMine),
    drawRate: drawRateOf(games),
    starters,
  });
  return { ctx, isMine, matches, standings, x, lines, results, teamMatches, info, events, adv };
});

/** Las líneas de jugadores en la forma de las métricas por ventana. */
export const lineLikes = (lines: readonly ArchiveLine[]): PlayerLineLike[] =>
  lines.flatMap((l) =>
    l.ext_id
      ? [
          {
            matchId: l.ext_id,
            player: l.player_key,
            minutes: l.minutes_played ?? 0,
            goals: l.goals ?? 0,
            age: l.age ?? null,
          },
        ]
      : [],
  );

/**
 * Los clubes de la liga del club con los promedios de la tabla de StrikerAPI: de `league_team_match` o,
 * en las ligas que no lo tienen (Bolivia, Venezuela…), del marcador y la planilla de `league_result`.
 * El club elegido va con su nombre de la web, para encontrarlo al comparar.
 */
export function leagueClubRows(club: ClubArchive, teamName: string): ClubRow[] {
  const rows = leagueTeamRows(club, teamName);
  return clubRowsFromMatches(rows.flatMap((r) => r.rows.map((m) => ({ team: r.team, stats: m.stats }))));
}

/**
 * Partidos de liga de cada club de la liga del club, con las estadísticas de la fuente y las avanzadas
 * del crudo privado (mismo equipo, fecha ±1 día). El club elegido va con su nombre de la web.
 */
export function leagueTeamRows(
  club: ClubArchive,
  teamName: string,
): { team: string; rows: { stats: Record<string, number> }[] }[] {
  const league = club.ctx.league;
  const own = club.teamMatches.filter((t) => t.league === league);
  const sides = own.length
    ? own.map((t) => ({ team: t.row.team_name, date: t.row.match_date, stats: t.row.stats }))
    : club.results
        .filter((r) => r.league === league)
        .flatMap(({ row }) =>
          [true, false].flatMap((home) => {
            const stats = resultSide(row, home);
            return stats ? [{ team: home ? row.home_team : row.away_team, date: row.match_date, stats }] : [];
          }),
        );
  const byTeam = new Map<string, { stats: Record<string, number> }[]>();
  // El club elegido puede venir con otro nombre en cada fuente: se reconoce con sus alias.
  const keyOf = (name: string) => (club.isMine(name) ? '\0' : norm(name));
  const advOf = groupBy(club.adv, (a) => keyOf(a.team));
  for (const s of sides) {
    const team = club.isMine(s.team) ? teamName : s.team;
    const adv = advOf
      .get(keyOf(s.team))
      ?.find((a) => Math.abs(Date.parse(a.date) - Date.parse(s.date)) <= 86_400_000)?.stats;
    byTeam.set(team, [...(byTeam.get(team) ?? []), { stats: { ...adv, ...s.stats } }]);
  }
  return [...byTeam].map(([team, rows]) => ({ team, rows }));
}
