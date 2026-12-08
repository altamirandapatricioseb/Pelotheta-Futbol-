import 'server-only';

import { z } from 'zod';

import { loadClub } from '@/lib/data/archive/team';
import { getClubContext, isCup, LEAGUE_NAMES, nameMatcher, readScoped, type ArchiveResult } from '@/lib/data/parquet';
import { getSelectedSeason } from '@/lib/selected-season';
import { clubSituations, shotGoalStats, type ClubSituations } from '@/lib/situations/matches';

// Filas del archivo abierto que usan las tarjetas de Situaciones de un club: liga del club y copas (Copa
// Argentina, do Brasil, Conmebol), incidencias y ficha de cada partido, y del privado (con HF_TOKEN) los
// remates. Las estadísticas avanzadas por partido y el Elo del rival llegan con los partidos de Equipo.

const num = z.union([z.number(), z.bigint().transform(Number)]).nullable();
const text = z.string().nullable();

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
  home_goal_minutes: text.optional(),
  away_goal_minutes: text.optional(),
});
const teamMatchSchema = z.object({
  ext_id: z.string(),
  match_date: z.string(),
  stage: text,
  team_name: z.string(),
  opponent: z.string(),
  home: z.boolean(),
  goals_for: num,
  goals_against: num,
  referee: text,
  stats: text,
});
const lineSchema = z.object({
  ext_id: text.optional(),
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
  minute_in: num.optional(),
});
const eventSchema = z.object({
  ext_id: z.string(),
  team: text,
  minute: num,
  added_minute: num.optional(),
  period: num.optional(),
  kind: z.string(),
});
const infoSchema = z.object({
  ext_id: z.string(),
  home_team: z.string(),
  kickoff: text.optional(),
  home_formation: text.optional(),
  away_formation: text.optional(),
});
const shotSchema = z.object({
  match_date: z.string(),
  home_team: z.string(),
  away_team: z.string(),
  team: z.string(),
  outcome: text,
  situation: text.optional(),
  body_part: text.optional(),
  x: num.optional(),
  y: num.optional(),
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

/** Tabla que puede no estar publicada todavía (o es privada y no hay token): [] en vez de romper la página. */
async function optional<T>(
  read: () => Promise<{ row: T; league: string | null }[]>,
  priv = false,
): Promise<{ row: T; league: string | null }[]> {
  if (priv && !process.env.HF_TOKEN) return [];
  try {
    return await read();
  } catch (cause) {
    console.error('PEL-ARC-001 situaciones:', cause);
    return [];
  }
}

/** Partidos jugados en la temporada del club elegido y su contexto de liga; null si el archivo no lo conoce. */
export async function getClubSituationMatches(uid: string): Promise<ArchiveResult<ClubSituations | null>> {
  try {
    const club = await getClubContext(uid);
    if (!club.ok || !club.data) return club.ok ? { ok: true, data: null } : club;
    const scope = { cups: true, league: club.data.league };
    const [results, teamMatches, lines, standings, events, info, shots, archive] = await Promise.all([
      readScoped(uid, 'league_result', resultSchema, scope),
      readScoped(uid, 'league_team_match', teamMatchSchema, scope),
      readScoped(uid, 'league_player_line', lineSchema, scope),
      readScoped(uid, 'league_standing', standingSchema),
      optional(() => readScoped(uid, 'league_match_event', eventSchema, scope)),
      optional(() => readScoped(uid, 'league_match_info', infoSchema, scope)),
      optional(() => readScoped(uid, 'league_match_shot', shotSchema, { ...scope, priv: true }), true),
      loadClub(uid),
    ]);
    const data = clubSituations(
      { results, teamMatches, lines, standings, events, info, shots },
      {
        name: club.data.name,
        league: club.data.league,
        season: String(await getSelectedSeason()),
        mine: nameMatcher(club.data.names),
        leagueName: (league) => LEAGUE_NAMES[league ?? ''],
        isCup,
      },
    );
    // Lo que Equipo ya sumó a cada partido (avanzadas del crudo, penales, Elo del rival) con las mismas claves
    // que la vista de Boca; lo propio de Situaciones manda si se repite.
    const extra = new Map((archive?.matches ?? []).map((m) => [m.matchId, m.stats]));
    for (const m of data.matches) m.stats = { ...extra.get(m.id), ...m.stats };
    return { ok: true, data };
  } catch (cause) {
    return { ok: false, code: 'PEL-ARC-001', detail: cause instanceof Error ? cause.message : String(cause) };
  }
}

/**
 * Goles por tipo (cabeza, pelota parada, contraataque, de afuera) de cada partido del club, por id de partido,
 * desde los remates del crudo privado: vacío sin HF_TOKEN o sin la tabla.
 */
export async function getClubShotGoals(
  uid: string,
  matches: readonly { id: string; date: string }[],
): Promise<Map<string, Record<string, number>>> {
  const club = await getClubContext(uid);
  if (!club.ok || !club.data) return new Map();
  const { league, names } = club.data;
  const shots = await optional(
    () => readScoped(uid, 'league_match_shot', shotSchema, { cups: true, league, priv: true }),
    true,
  );
  return shotGoalStats(
    shots.map((s) => s.row),
    nameMatcher(names),
    matches,
  );
}
