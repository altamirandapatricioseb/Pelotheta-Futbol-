import 'server-only';

import { cache } from 'react';

import type { LeaguePlayer } from '@/lib/compare/compare';
import { loadClubPlayers, loadLeagueProfiles, loadLeagueSheets } from '@/lib/data/archive/players';
import { loadClub } from '@/lib/data/archive/team';
import { getCatalog, numericStats } from '@/lib/data/catalog';
import { getClubContext, LEAGUE_NAMES, nameMatcher } from '@/lib/data/parquet';
import { getTeamMatches } from '@/lib/data/team';
import { getSelectedSeason } from '@/lib/selected-season';
import type { SelectedTeam } from '@/lib/selected-team';
import type { PlayerRow, TeamMatchRow } from '@/lib/stats/catalog';
import {
  clubLines,
  competitionOptions,
  DEFAULT_RATES,
  leagueGoalsPerTeam,
  leagueRows,
  leagueSheetRows,
  masterRows,
  withPotential,
  withSeries,
  withSquad,
  type LeagueRates,
  type PlayerLine,
  type SquadRow,
  type TeamSide,
} from '@/lib/stats/player-match';
import { goalMinutes } from '@/lib/stats/team-rows';
import { createApiClient } from '@/lib/supabase/server';

export interface CompetitionOption {
  code: string;
  name: string;
  matches: number;
  /** false: el club la jugó pero ninguna fuente abierta publica sus datos por jugador. */
  withPlayers: boolean;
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
  /** Plantel publicado (dorsal, altura, nacionalidad, edad). */
  squad: SquadRow[];
  /** Goles por equipo y partido de la liga y exponente pitagórico, para EWA y ELA. */
  rates: LeagueRates;
  /** De dónde salen las filas, para la «Fuente» de la tabla. */
  sources: string[];
}

/** Nombre de la liga del club (Boca incluido) para los textos; null si el archivo no la conoce. */
export async function getLeagueName(team: SelectedTeam): Promise<string | null> {
  try {
    const ctx = await getClubContext(team.uid);
    const league = ctx.ok ? ctx.data?.league : null;
    return league ? (LEAGUE_NAMES[league] ?? league) : null;
  } catch {
    return null; // sin archivo, los textos dicen «la liga»
  }
}

/** Partidos del club con los minutos de los goles (`league_result`), para lo que pasó con cada uno en cancha. */
async function sidesByDate(team: SelectedTeam, matches: readonly TeamMatchRow[]): Promise<Map<string, TeamSide>> {
  const club = await loadClub(team.uid);
  const minutes = new Map<string, { minutesFor: number[]; minutesAgainst: number[] }>();
  for (const { row } of club?.results ?? []) {
    const home = club?.isMine(row.home_team) ?? false;
    if (!home && !club?.isMine(row.away_team)) continue;
    const [own, rival] = home
      ? [row.home_goal_minutes, row.away_goal_minutes]
      : [row.away_goal_minutes, row.home_goal_minutes];
    minutes.set(row.match_date, { minutesFor: goalMinutes(own), minutesAgainst: goalMinutes(rival) });
  }
  return new Map(matches.map((m) => [m.date, { ...m, ...minutes.get(m.date) }]));
}

/** L de la temporada en curso (partidos de la liga del club) y x de la tabla anual. */
async function leagueRates(team: SelectedTeam): Promise<LeagueRates> {
  const [club, season] = await Promise.all([loadClub(team.uid), getSelectedSeason()]);
  if (!club) return DEFAULT_RATES;
  const games = club.results.flatMap(({ row, league }) =>
    league === club.ctx.league && row.match_date >= String(season) && row.home_goals !== null && row.away_goals !== null
      ? [{ homeGoals: row.home_goals, awayGoals: row.away_goals }]
      : [],
  );
  return { leagueGoals: leagueGoalsPerTeam(games), x: club.x };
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
  const [sides, rates] = await Promise.all([sidesByDate(team, teamMatches), leagueRates(team)]);
  return {
    lines: withSeries(clubLines(club, sides), club.series),
    matches: teamMatches,
    projection: club.projection,
    league: club.ctx.league,
    squad: club.squad,
    rates,
    sources: [
      ...(club.sheets.some((s) => !s.scorerOnly) ? ['planillas de Promiedos'] : []),
      ...(club.sheets.some((s) => s.scorerOnly)
        ? ['goleadores por partido de Wikipedia (CC BY-SA): sin minutos, los partidos son los que tuvo gol']
        : []),
      ...(club.raw.length ? ['estadísticas por partido de Bzzoiro o ScoutingStats'] : []),
      ...(club.profiles.length ? ['perfiles de temporada de Bzzoiro o ScoutingStats'] : []),
    ],
  };
});

/** Tabla maestra del plantel (9.1) para una competición, 'todas' o un período, de más a menos minutos. */
export async function getPlayerMaster(team: SelectedTeam, competitionCode: string): Promise<DataResult<PlayerRow[]>> {
  if (!team.isBoca) {
    try {
      const [data, catalog] = await Promise.all([getClubPlayerData(team), getCatalog('player')]);
      if (!catalog.ok) return catalog;
      if (!data) return { ok: true, data: [] };
      const rows = withSquad(
        masterRows(data.lines, data.matches, catalog.data, competitionCode, data.projection, data.rates),
        data.squad,
      );
      // La proyección entra solo en 'todas' (como en Boca): ahí el respaldo del Potencial β.
      return { ok: true, data: competitionCode === 'todas' ? withPotential(rows) : rows };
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
 * Jugadores de la liga del club (cualquier club, Boca incluido), con las mismas claves de la tabla
 * maestra: la referencia opcional «su línea en la liga» y los otros jugadores de Comparar. De los
 * perfiles de temporada; si la liga no los publica, de las planillas de todos sus clubes. [] sin ninguno.
 */
export async function getLeagueReference(team: SelectedTeam): Promise<DataResult<LeaguePlayer[]>> {
  try {
    const [league, catalog] = await Promise.all([loadLeagueProfiles(team.uid), getCatalog('player')]);
    if (!catalog.ok) return catalog;
    if (!league) return { ok: true, data: [] };
    if (league.profiles.length) return { ok: true, data: leagueRows(league.profiles, catalog.data, league.isOwn) };
    const [sheets, ctx] = await Promise.all([loadLeagueSheets(team.uid), getClubContext(team.uid)]);
    const code = ctx.ok ? ctx.data?.league : null;
    const isOwn = nameMatcher(ctx.ok ? (ctx.data?.names ?? []) : []);
    return {
      ok: true,
      data: leagueSheetRows(
        sheets.filter((s) => s.competitionCode === code),
        catalog.data,
        isOwn,
      ),
    };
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
      return { ok: true, data: competitionOptions(data.lines, data.matches, data.league, LEAGUE_NAMES) };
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
        r.code === null || r.name_es === null
          ? []
          : [{ code: r.code, name: r.name_es, matches: r.matches ?? 0, withPlayers: true }],
      ),
    };
  } catch (cause) {
    return fail(cause);
  }
}
