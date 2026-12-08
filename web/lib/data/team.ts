import 'server-only';

import {
  leagueClubRows,
  leagueTeamRows,
  lineLikes,
  loadClub,
  loadStandings,
  type ClubArchive,
} from '@/lib/data/archive/team';
import { numericStats } from '@/lib/data/catalog';
import type { DataResult } from '@/lib/data/players';
import type { TeamMatchRow } from '@/lib/stats/catalog';
import type { ClubRow } from '@/lib/stats/league';
import { teamWindowValues } from '@/lib/stats/team-metrics';
import { positionsByCompetition, type TeamStanding } from '@/lib/stats/team-standings';
import type { SelectedTeam } from '@/lib/selected-team';
import { createApiClient } from '@/lib/supabase/server';
import { SEASON } from '@/lib/season';

function fail(cause: unknown): { ok: false; code: 'PEL-DB-001'; detail: string } {
  return { ok: false, code: 'PEL-DB-001', detail: cause instanceof Error ? cause.message : String(cause) };
}

/** El resto de los clubes lee el archivo abierto: un club que el archivo no conoce no tiene datos. */
async function fromArchive<T>(team: SelectedTeam, empty: T, pick: (club: ClubArchive) => T): Promise<DataResult<T>> {
  try {
    const club = await loadClub(team.uid);
    return { ok: true, data: club ? pick(club) : empty };
  } catch (cause) {
    return { ok: false, code: 'PEL-ARC-001', detail: cause instanceof Error ? cause.message : String(cause) };
  }
}

/** Partidos del equipo con sus valores base y métricas por partido (Interfaz 2), por fecha. */
export async function getTeamMatches(team: SelectedTeam): Promise<DataResult<TeamMatchRow[]>> {
  if (!team.isBoca) return fromArchive(team, [], (club) => club.matches);
  try {
    const { data, error } = await createApiClient()
      .from('team_match_master')
      .select(
        'match_id, match_date, competition_code, competition_name, opponent, boca_home, goals_for, goals_against, referee, venue, stats',
      )
      .order('kickoff_at')
      .limit(500);
    if (error) return fail(error.message);
    return {
      ok: true,
      data: data.flatMap((r): TeamMatchRow[] =>
        r.match_id === null || r.match_date === null || r.competition_code === null
          ? []
          : [
              {
                matchId: r.match_id,
                date: r.match_date,
                competitionCode: r.competition_code,
                competitionName: r.competition_name ?? r.competition_code,
                opponent: r.opponent ?? 'Rival',
                home: r.boca_home ?? false,
                goalsFor: r.goals_for ?? 0,
                goalsAgainst: r.goals_against ?? 0,
                referee: r.referee,
                venue: r.venue,
                stats: numericStats(r.stats),
              },
            ],
      ),
    };
  } catch (cause) {
    return fail(cause);
  }
}

/** Métricas del equipo que solo existen por ventana: {competición: {stat_id: valor}}. */
export async function getTeamWindowValues(
  team: SelectedTeam,
): Promise<DataResult<Record<string, Record<string, number>>>> {
  if (!team.isBoca) {
    return fromArchive(team, {}, (club) =>
      teamWindowValues(club.matches, {
        x: club.x,
        annual: club.standings.find((t) => t.annual)?.rows ?? [],
        positions: club.ctx.league
          ? positionsByCompetition(
              club.ctx.league,
              club.matches.map((m) => m.competitionCode),
              club.standings,
            )
          : {},
        lines: lineLikes(club.lines),
      }),
    );
  }
  try {
    const { data, error } = await createApiClient()
      .from('team_window_value')
      .select('competition_code, stat_id, value')
      .limit(2000);
    if (error) return fail(error.message);
    const out: Record<string, Record<string, number>> = {};
    for (const r of data) {
      if (r.competition_code && r.stat_id && r.value !== null) {
        out[r.competition_code] = { ...out[r.competition_code], [r.stat_id]: r.value };
      }
    }
    return { ok: true, data: out };
  } catch (cause) {
    return fail(cause);
  }
}

/**
 * Promedios por partido de los clubes de la liga del equipo, para compararlo (9.5). Boca: los clubes de su
 * liga en StrikerAPI; el resto, armados con los partidos de su liga del archivo abierto.
 */
export async function getLeagueClubs(team: SelectedTeam, season = SEASON): Promise<DataResult<ClubRow[]>> {
  if (!team.isBoca) return fromArchive(team, [], (club) => leagueClubRows(club, team.name));
  try {
    const { data, error } = await createApiClient()
      .from('club_season_stat')
      .select('team_name, stat_key, value')
      .eq('season', season)
      .limit(2000);
    if (error) return fail(error.message);
    const byTeam = new Map<string, Record<string, number>>();
    for (const r of data) {
      if (r.team_name && r.stat_key && r.value !== null) {
        byTeam.set(r.team_name, { ...byTeam.get(r.team_name), [r.stat_key]: r.value });
      }
    }
    return { ok: true, data: [...byTeam.entries()].map(([team, stats]) => ({ team, stats })) };
  } catch (cause) {
    return fail(cause);
  }
}

/**
 * Partidos de liga de cada club de la liga del equipo (fuera de Boca), para el promedio y el percentil de
 * cualquier estadística en la desglosada. Boca compara con StrikerAPI (`getLeagueClubs`): acá, [].
 */
export async function getLeagueTeamRows(
  team: SelectedTeam,
): Promise<DataResult<{ team: string; rows: { stats: Record<string, number> }[] }[]>> {
  if (team.isBoca) return { ok: true, data: [] };
  return fromArchive(team, [], (club) => leagueTeamRows(club, team.name));
}

/**
 * Tablas de posiciones de la liga del equipo, para todos los clubes (Boca incluido: la Liga Profesional
 * también está en el archivo): la anual primero, después el torneo en curso y sus zonas, Promedios al final.
 */
export async function getStandings(team: SelectedTeam): Promise<DataResult<TeamStanding[]>> {
  try {
    return { ok: true, data: await loadStandings(team.uid) };
  } catch (cause) {
    return { ok: false, code: 'PEL-ARC-001', detail: cause instanceof Error ? cause.message : String(cause) };
  }
}
