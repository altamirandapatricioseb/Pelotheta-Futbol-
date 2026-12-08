import 'server-only';

import { z } from 'zod';

import {
  formationsFrom,
  leadersFrom,
  leaguePpg,
  metricSeriesFrom,
  momentumFrom,
  playerMatchesFrom,
  projectionDetailFrom,
  refereeRows,
  scorersFrom,
  seasonPoints,
  shotsFrom,
  situationCards,
  tableEvolution,
  type PlayerMatches,
  type ProjectionDetail,
  type RefereeRow,
  type Situations,
  type TablePoint,
} from '@/lib/charts/club-landing';
import { getClubSituationMatches } from '@/lib/data/archive/situations';
import type { Shot } from '@/lib/data/landing';
import { DATASET_URL, getClubContext, nameMatcher, readScoped, type ArchiveResult } from '@/lib/data/parquet';
import { getClubPlayerData } from '@/lib/data/players';
import { getSelectedSeason } from '@/lib/selected-season';
import type { SelectedTeam } from '@/lib/selected-team';
import type { TeamMatchRow } from '@/lib/stats/catalog';
import { aggregateRows, situationMembers } from '@/lib/situations/compute';

// Lo que la landing de gráficos de un club (no Boca) lee del archivo abierto además de sus partidos,
// jugadores y modelos (que salen de los adaptadores compartidos).

export interface ArchiveLanding {
  playerMatches: PlayerMatches;
  leaders: { name: string; team: string; value: number }[];
  referees: RefereeRow[];
  leaguePpg: number | null;
  situations: Situations;
  shots: Shot[];
  formations: Record<string, { own: string | null; rival: string | null }>;
  momentum: { minute: number; value: number }[];
  previousSeason: { date: string; points: number }[];
  tableEvolution: TablePoint[];
  projectionDetail: ProjectionDetail;
  metricSeries: PlayerMatches;
  /** De dónde salen los resultados de la liga en la temporada elegida, para el pie de los gráficos. */
  matchSource: string | null;
  updated: string | null;
}

// Nombre con que se cita cada fuente de resultados (la licencia de Wikipedia pide citarla).
const SOURCE_NAMES: Record<string, string> = {
  promiedos: 'Promiedos',
  wikipedia: 'Wikipedia (CC BY-SA)',
  comunidadfutve: 'Comunidad FUTVE',
  ligafutve: 'Liga FUTVE',
  futbol_argentino_data: 'futbol-argentino-data, de Wikipedia (CC BY-SA)',
  openfootball: 'OpenFootball (CC0)',
};

export const sourceNames = (rows: readonly { source?: string | null }[]): string | null =>
  [...new Set(rows.flatMap((r) => (r.source ? [SOURCE_NAMES[r.source] ?? r.source] : [])))].join(' y ') || null;

const num = z.union([z.number(), z.bigint().transform(Number)]).nullable();
const text = z.string().nullable();

const resultSchema = z.object({
  season: num.optional(),
  stage: text.optional(),
  match_date: z.string(),
  home_team: z.string(),
  away_team: z.string(),
  home_goals: num,
  away_goals: num,
  source: text.optional(),
  referee: text.optional(),
  yellow_home: num.optional(),
  yellow_away: num.optional(),
  red_home: num.optional(),
  red_away: num.optional(),
  fouls_home: num.optional(),
  fouls_away: num.optional(),
});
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
});
const leaderSchema = z.object({
  stat: z.string(),
  rank: num,
  player_name: z.string(),
  team_name: text,
  value: num,
});
// Planillas y perfiles de toda la liga: los goleadores y de qué club es cada uno.
const squadSchema = z.object({ player_name: z.string(), team_name: z.string() });
const lineSchema = squadSchema.extend({ player_key: z.string(), goals: num.optional() });
// Tablas por partido nuevas (contrato de paridad): ficha pública y crudo privado de momentum y remates.
const infoSchema = z.object({ ext_id: z.string(), home_formation: text.optional(), away_formation: text.optional() });
const fixture = { match_date: z.string(), home_team: z.string(), away_team: z.string() };
const momentumSchema = z.object({ ...fixture, minute: num, value: num });
const shotSchema = z.object({
  ...fixture,
  team: z.string(),
  player_name: text,
  minute: num,
  x: num,
  y: num,
  xg: num,
  outcome: text,
  body_part: text.optional(),
});
const projectionSchema = z.object({
  player_id: z.string(),
  team_name: z.string(),
  stat_id: z.string(),
  detail: text.optional(),
});
const seriesSchema = z.object({ player_id: z.string(), match_date: z.string(), stat_id: z.string(), value: num });

/** Tabla que puede faltar: sin token (privada) o si el archivo falla, [] y el gráfico muestra su vacío. */
async function optional<T>(read: () => Promise<T[]>, priv = false): Promise<T[]> {
  if (priv && !process.env.HF_TOKEN) return [];
  try {
    return await read();
  } catch (cause) {
    console.error('PEL-ARC-001 tabla opcional de gráficos:', cause);
    return [];
  }
}

/** Fecha de generación del archivo (`manifest.json`), para el «actualizado» de las tarjetas. */
async function generatedAt(): Promise<string | null> {
  const res = await fetch(`${DATASET_URL}/resolve/main/manifest.json`, { next: { revalidate: 3600 } });
  if (!res.ok) return null;
  const parsed = z.object({ generado: z.string().nullish() }).safeParse(await res.json());
  return parsed.success ? (parsed.data.generado ?? null) : null;
}

/** Goleadores, árbitros y tabla anual de la liga del club; minutos por jugador y partido (las mismas filas
 * de la tabla maestra) y las tarjetas de Situaciones que usan los gráficos (las mismas de /situaciones). */
export async function getArchiveLanding(
  team: SelectedTeam,
  matches: readonly TeamMatchRow[],
): Promise<ArchiveResult<ArchiveLanding>> {
  try {
    const [context, updated, players, situ, season] = await Promise.all([
      getClubContext(team.uid),
      generatedAt(),
      getClubPlayerData(team),
      getClubSituationMatches(team.uid),
      getSelectedSeason(),
    ]);
    if (!context.ok) return context;
    const league = context.data?.league ?? null;
    const isMine = nameMatcher(context.data?.names ?? []);
    const inLeague = <T>(rows: { row: T; league: string | null }[]) =>
      league === null ? [] : rows.filter((r) => r.league === league).map((r) => r.row);
    const scope = { cups: true, league };
    const before = { league, season: season - 1 };
    const [results, standings, leaders, lines, profiles, info, momentum, shots, projection, series, ...previous] =
      await Promise.all([
        readScoped(team.uid, 'league_result', resultSchema),
        readScoped(team.uid, 'league_standing', standingSchema),
        readScoped(team.uid, 'league_leader', leaderSchema),
        readScoped(team.uid, 'league_player_line', lineSchema),
        readScoped(team.uid, 'league_player_profile', squadSchema),
        optional(() => readScoped(team.uid, 'league_match_info', infoSchema, scope)),
        optional(() => readScoped(team.uid, 'league_match_momentum', momentumSchema, { ...scope, priv: true }), true),
        optional(() => readScoped(team.uid, 'league_match_shot', shotSchema, { league, priv: true }), true),
        optional(() => readScoped(team.uid, 'league_player_projection', projectionSchema, { league })),
        optional(() => readScoped(team.uid, 'league_player_projection_series', seriesSchema, { league })),
        // Temporada anterior: tabla aparte de la exportación diaria (Wikipedia), resultados del historial y
        // resultados cerrados de la Liga Profesional.
        optional(() => readScoped(team.uid, 'league_result_previous', resultSchema, before)),
        optional(() => readScoped(team.uid, 'league_result', resultSchema, before)),
        optional(() => readScoped(team.uid, 'league_result', resultSchema, { ...before, priv: true }), true),
      ]);
    // Los archivos de la temporada anterior traen su año; los viejos sin columna son de la actual.
    const allLeague = inLeague(results);
    const leagueResults = allLeague.filter((r) => (r.season ?? season) === season);
    const leagueLines = inLeague(lines);
    // La serie de la liga entera pesa: solo los jugadores del club (por su fila de proyección).
    const squad = new Set(projection.flatMap(({ row }) => (isMine(row.team_name) ? [row.player_id] : [])));

    // Sin las situaciones del archivo, los gráficos 14 y 66 quedan vacíos (como en Boca si falla la consulta).
    const ms = situ.ok ? (situ.data?.matches ?? []) : [];
    const members = situ.ok && situ.data ? situationMembers(ms, { ...situ.data.ctx, team: team.name }).members : [];

    return {
      ok: true,
      data: {
        playerMatches: playerMatchesFrom(players?.lines ?? [], matches),
        // Con planillas de toda la liga, la suma; sin ellas (Liga Profesional), la tabla de goleadores.
        leaders: leagueLines.length
          ? scorersFrom(leagueLines)
          : leadersFrom(
              inLeague(leaders),
              [...new Set(leagueResults.flatMap((r) => [r.home_team, r.away_team]))],
              inLeague(profiles),
            ),
        referees: refereeRows(leagueResults),
        leaguePpg: leaguePpg(inLeague(standings)),
        situations: situationCards(aggregateRows(members, ms).rows),
        // Remates de liga, como los de StrikerAPI en Boca.
        shots: shotsFrom(inLeague(shots), matches, isMine),
        formations: formationsFrom(
          info.map((r) => r.row),
          matches,
        ),
        momentum: momentumFrom(
          momentum.map((r) => r.row),
          matches,
          isMine,
        ),
        previousSeason: seasonPoints(
          [...allLeague, ...previous.flatMap(inLeague)].filter((r) => r.season === season - 1),
          isMine,
        ),
        tableEvolution: tableEvolution(leagueResults, isMine),
        projectionDetail: projectionDetailFrom(
          projection.flatMap(({ row }) => (isMine(row.team_name) && row.detail ? [row] : [])),
        ),
        metricSeries: metricSeriesFrom(
          series.flatMap(({ row }) => (squad.has(row.player_id) ? [row] : [])),
          matches,
        ),
        matchSource: sourceNames(leagueResults),
        updated,
      },
    };
  } catch (cause) {
    return { ok: false, code: 'PEL-ARC-001', detail: cause instanceof Error ? cause.message : String(cause) };
  }
}
