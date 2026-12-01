import 'server-only';

import { cache } from 'react';

import type { LeaguePlayer } from '@/lib/compare/compare';
import { loadClubPlayers, loadLeagueProfiles } from '@/lib/data/archive/players';
import { getCatalog, numericStats } from '@/lib/data/catalog';
import { LEAGUE_NAMES } from '@/lib/data/parquet';
import { getTeamMatches } from '@/lib/data/team';
import type { SelectedTeam } from '@/lib/selected-team';
import type { PlayerRow, TeamMatchRow } from '@/lib/stats/catalog';
import { clubLines, leagueRows, masterRows, type PlayerLine } from '@/lib/stats/player-match';
import { createApiClient } from '@/lib/supabase/server';

export interface CompetitionOption {
  code: string;
  name: string;
  matches: number;
}

// PEL-DB-001: Supabase (Boca); PEL-ARC-001: el archivo abierto en Parquet (el resto de los clubes).
export type DataResult<T> = { ok: true; data: T } | { ok: false; code: 'PEL-DB-001' | 'PEL-ARC-001'; detail: string };

const MASTER_COLUMNS =
  'player_id, full_name, known_as, position_group, shirt_number, age, height_cm, weight_kg, preferred_foot, nationality, matches, minutes, stats';

function fail(cause: unknown): { ok: false; code: 'PEL-DB-001'; detail: string } {
  return { ok: false, code: 'PEL-DB-001', detail: cause instanceof Error ? cause.message : String(cause) };
}

export function archiveFail(cause: unknown): { ok: false; code: 'PEL-ARC-001'; detail: string } {
  return { ok: false, code: 'PEL-ARC-001', detail: cause instanceof Error ? cause.message : String(cause) };
}

export interface ClubPlayerData {
  lines: PlayerLine[];
  /** Partidos del club (Equipo), por fecha. */
  matches: TeamMatchRow[];
  projection: Record<string, Record<string, number>>;
  /** Liga del club (no copa), para ordenar las competiciones. */
  league: string | null;
}

/**
 * Filas por jugador y partido de un club que no es Boca, unidas desde el archivo (crudo privado si hay
 * token, planilla pública y perfiles), con sus partidos de equipo. null si el archivo no conoce al club.
 * Una vez por pedido: la tabla, la ficha, el desglose y Comparar parten de lo mismo.
 */
export const getClubPlayerData = cache(async (team: SelectedTeam): Promise<ClubPlayerData | null> => {
  const [club, matches] = await Promise.all([loadClubPlayers(team.uid), getTeamMatches(team)]);
  if (!club) return null;
  const teamMatches = matches.ok ? matches.data : [];
  return {
    lines: clubLines(club, new Map(teamMatches.map((m) => [m.date, m]))),
    matches: teamMatches,
    projection: club.projection,
    league: club.ctx.league,
  };
});

/** Tabla maestra del plantel (9.1) para una competición, 'todas' o un período, de más a menos minutos. */
export async function getPlayerMaster(team: SelectedTeam, competitionCode: string): Promise<DataResult<PlayerRow[]>> {
  if (!team.isBoca) {
    try {
      const [data, catalog] = await Promise.all([getClubPlayerData(team), getCatalog('player')]);
      if (!catalog.ok) return catalog;
      return {
        ok: true,
        data: data ? masterRows(data.lines, data.matches, catalog.data, competitionCode, data.projection) : [],
      };
    } catch (cause) {
      return archiveFail(cause);
    }
  }
  try {
    const { data, error } = await createApiClient()
      .from('player_master')
      .select(MASTER_COLUMNS)
      .eq('competition_code', competitionCode)
      .order('minutes', { ascending: false })
      .limit(200);
    if (error) return fail(error.message);
    const rows = data.flatMap((r): PlayerRow[] =>
      r.player_id === null || r.full_name === null
        ? []
        : [
            {
              playerId: r.player_id,
              name: r.full_name,
              shortName: r.known_as,
              position: r.position_group,
              shirtNumber: r.shirt_number,
              age: r.age,
              heightCm: r.height_cm,
              weightKg: r.weight_kg,
              foot: r.preferred_foot,
              nationality: r.nationality,
              matches: r.matches ?? 0,
              minutes: r.minutes ?? 0,
              stats: numericStats(r.stats),
            },
          ],
    );
    return { ok: true, data: rows };
  } catch (cause) {
    return fail(cause);
  }
}

/**
 * Jugadores con perfil de la liga del club (cualquier club, Boca incluido), con las mismas claves de la
 * tabla maestra: la referencia opcional «su línea en la liga» y los otros jugadores de Comparar. [] si
 * la liga no tiene perfiles.
 */
export async function getLeagueReference(team: SelectedTeam): Promise<DataResult<LeaguePlayer[]>> {
  try {
    const [league, catalog] = await Promise.all([loadLeagueProfiles(team.uid), getCatalog('player')]);
    if (!catalog.ok) return catalog;
    return { ok: true, data: league ? leagueRows(league.profiles, catalog.data, league.isOwn) : [] };
  } catch (cause) {
    return archiveFail(cause);
  }
}

/** Competiciones con partidos del club, para el filtro (la liga primero). */
export async function getCompetitions(team: SelectedTeam): Promise<DataResult<CompetitionOption[]>> {
  if (!team.isBoca) {
    try {
      const data = await getClubPlayerData(team);
      if (!data) return { ok: true, data: [] };
      // Las competiciones con datos de jugadores (código de liga). Partidos: los del club en Equipo (que
      // separa los torneos: `<liga>-apertura`); si no hay, los días con planilla o los del perfil.
      const days = new Map<string, Set<string>>();
      for (const l of data.lines) {
        const set = days.get(l.competitionCode) ?? new Set<string>();
        if (l.date !== null) set.add(l.date);
        days.set(l.competitionCode, set);
      }
      const played = (code: string) =>
        data.matches.filter((m) => m.competitionCode === code || m.competitionCode.startsWith(`${code}-`)).length ||
        days.get(code)?.size ||
        Math.max(0, ...data.lines.filter((l) => l.competitionCode === code).map((l) => l.stats.appearances ?? 0));
      return {
        ok: true,
        data: [...days.keys()]
          .map((code) => ({ code, name: LEAGUE_NAMES[code] ?? code, matches: played(code) }))
          .toSorted((a, b) => Number(b.code === data.league) - Number(a.code === data.league) || b.matches - a.matches),
      };
    } catch (cause) {
      return archiveFail(cause);
    }
  }
  try {
    const { data, error } = await createApiClient()
      .from('competition_filter')
      .select('code, name_es, matches, sort_order')
      .order('sort_order')
      .order('name_es');
    if (error) return fail(error.message);
    return {
      ok: true,
      data: data.flatMap((r) =>
        r.code === null || r.name_es === null ? [] : [{ code: r.code, name: r.name_es, matches: r.matches ?? 0 }],
      ),
    };
  } catch (cause) {
    return fail(cause);
  }
}
