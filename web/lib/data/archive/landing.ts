import 'server-only';

import { z } from 'zod';

import {
  leadersFrom,
  leaguePpg,
  playerMatchesFrom,
  refereeRows,
  scorersFrom,
  situationCards,
  type PlayerMatches,
  type RefereeRow,
  type Situations,
} from '@/lib/charts/club-landing';
import { getClubSituationMatches } from '@/lib/data/archive/situations';
import { DATASET_URL, getClubContext, readScoped, type ArchiveResult } from '@/lib/data/parquet';
import { getClubPlayerData } from '@/lib/data/players';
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
  updated: string | null;
}

const num = z.union([z.number(), z.bigint().transform(Number)]).nullable();
const text = z.string().nullable();

const resultSchema = z.object({
  home_team: z.string(),
  away_team: z.string(),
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
    const [context, updated, players, situ] = await Promise.all([
      getClubContext(team.uid),
      generatedAt(),
      getClubPlayerData(team),
      getClubSituationMatches(team.uid),
    ]);
    if (!context.ok) return context;
    const league = context.data?.league ?? null;
    const inLeague = <T>(rows: { row: T; league: string | null }[]) =>
      league === null ? [] : rows.filter((r) => r.league === league).map((r) => r.row);
    const [results, standings, leaders, lines, profiles] = await Promise.all([
      readScoped(team.uid, 'league_result', resultSchema),
      readScoped(team.uid, 'league_standing', standingSchema),
      readScoped(team.uid, 'league_leader', leaderSchema),
      readScoped(team.uid, 'league_player_line', lineSchema),
      readScoped(team.uid, 'league_player_profile', squadSchema),
    ]);
    const leagueResults = inLeague(results);
    const leagueLines = inLeague(lines);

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
        updated,
      },
    };
  } catch (cause) {
    return { ok: false, code: 'PEL-ARC-001', detail: cause instanceof Error ? cause.message : String(cause) };
  }
}
