import 'server-only';

import { cache } from 'react';
import { z } from 'zod';

import { getClubContext, LEAGUE_NAMES, nameMatcher, readScoped, type ClubContext } from '@/lib/data/parquet';
import type { TeamMatchRow } from '@/lib/stats/catalog';
import { clubRowsFromMatches, type ClubRow } from '@/lib/stats/league';
import { calibratePythagorean, pythagoreanShare, type PlayerLineLike } from '@/lib/stats/team-metrics';
import {
  addDerived,
  buildTeamRows,
  refereeYellows,
  resultSide,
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
}

/** Todo lo del club en el archivo abierto; null si el archivo no lo conoce. Una vez por pedido. */
export const loadClub = cache(async (uid: string): Promise<ClubArchive | null> => {
  const ctx = await contextOf(uid);
  if (!ctx) return null;
  const isMine = nameMatcher(ctx.names);
  const [teamRows, results, lineRows, standings] = await Promise.all([
    readScoped(uid, 'league_team_match', teamMatchSchema, { cups: true, league: ctx.league }),
    readScoped(uid, 'league_result', resultSchema, { cups: true, league: ctx.league }),
    readScoped(uid, 'league_player_line', lineSchema, { cups: true, league: ctx.league }),
    loadStandings(uid),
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
  const matches = addDerived(buildTeamRows(teamMatches, results, isMine, LEAGUE_NAMES), {
    x,
    share: pythagoreanShare,
    scorers,
    refereeYellows: refereeYellows(results.filter((r) => r.league === ctx.league).map((r) => r.row)),
  });
  return { ctx, isMine, matches, standings, x, lines, results, teamMatches };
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
  const league = club.ctx.league;
  const own = club.teamMatches.filter((t) => t.league === league);
  const sides = own.length
    ? own.map((t) => ({ team: t.row.team_name, stats: t.row.stats }))
    : club.results
        .filter((r) => r.league === league)
        .flatMap(({ row }) =>
          [true, false].flatMap((home) => {
            const stats = resultSide(row, home);
            return stats ? [{ team: home ? row.home_team : row.away_team, stats }] : [];
          }),
        );
  return clubRowsFromMatches(sides).map((r) => (club.isMine(r.team) ? { ...r, team: teamName } : r));
}
