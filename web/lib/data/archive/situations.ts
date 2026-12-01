import 'server-only';

import { z } from 'zod';

import { getClubContext, isCup, LEAGUE_NAMES, nameMatcher, readScoped, type ArchiveResult } from '@/lib/data/parquet';
import { SEASON } from '@/lib/season';
import { clubSituations, type ClubSituations } from '@/lib/situations/matches';

// Filas del archivo abierto que usan las tarjetas de Situaciones de un club: liga del club y copas (Copa
// Argentina, do Brasil, Conmebol). El crudo privado por jugador no se usa: no dice titular ni suplente y sus
// partidos no cruzan por id con los de Promiedos.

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
const strengthSchema = z.object({ team_name: z.string(), competition: text, elo: num });

/** Partidos jugados en la temporada del club elegido y su contexto de liga; null si el archivo no lo conoce. */
export async function getClubSituationMatches(uid: string): Promise<ArchiveResult<ClubSituations | null>> {
  try {
    const club = await getClubContext(uid);
    if (!club.ok || !club.data) return club.ok ? { ok: true, data: null } : club;
    const [results, teamMatches, lines, standings, strengths] = await Promise.all([
      readScoped(uid, 'league_result', resultSchema, { cups: true, league: club.data.league }),
      readScoped(uid, 'league_team_match', teamMatchSchema, { cups: true, league: club.data.league }),
      readScoped(uid, 'league_player_line', lineSchema, { cups: true, league: club.data.league }),
      readScoped(uid, 'league_standing', standingSchema),
      readScoped(uid, 'team_strength', strengthSchema),
    ]);
    return {
      ok: true,
      data: clubSituations(
        { results, teamMatches, lines, standings, strengths },
        {
          name: club.data.name,
          league: club.data.league,
          season: String(SEASON),
          mine: nameMatcher(club.data.names),
          leagueName: (league) => LEAGUE_NAMES[league ?? ''],
          isCup,
        },
      ),
    };
  } catch (cause) {
    return { ok: false, code: 'PEL-ARC-001', detail: cause instanceof Error ? cause.message : String(cause) };
  }
}
