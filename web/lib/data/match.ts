import 'server-only';

import { loadClub, type ArchiveResultRow, type ClubArchive } from '@/lib/data/archive/team';
import { getCatalog } from '@/lib/data/catalog';
import { getClubPlayerData, type DataResult } from '@/lib/data/players';
import { getTeamMatches } from '@/lib/data/team';
import {
  crossMatches,
  matchGoals,
  neighbors,
  sheetLines,
  tablePositions,
  type CrossMatch,
  type Goal,
  type SheetLine,
} from '@/lib/match/match';
import type { StatDef, TeamMatchRow } from '@/lib/stats/catalog';
import { goalMinutes } from '@/lib/stats/team-rows';
import type { StandingRowView } from '@/lib/stats/team-standings';
import type { SelectedTeam } from '@/lib/selected-team';
import { createApiClient } from '@/lib/supabase/server';
import type { Id } from '@/lib/team-cookie';

const PAGE = 1000;
const DAY_MS = 86_400_000;

function fail(cause: unknown): { ok: false; code: 'PEL-DB-001'; detail: string } {
  return { ok: false, code: 'PEL-DB-001', detail: cause instanceof Error ? cause.message : String(cause) };
}

export interface LineupPlayer {
  /** Número en Boca; en el resto, el mismo id que su ficha (Bzzoiro, ScoutingStats o la clave de Promiedos). */
  playerId: Id;
  name: string;
  position: string | null;
  shirt: number | null;
  started: boolean;
  minuteIn: number | null;
  minuteOut: number | null;
  /** Claves base del jugador en el partido (goals, passes, rating...). */
  keys: Record<string, number>;
}

export interface MatchShot {
  x: number;
  y: number;
  xg: number;
  goal: boolean;
  boca: boolean;
  minute: number | null;
  player: string | null;
}

export interface MatchPage {
  /** Equipo elegido: el partido se cuenta desde su lado. */
  teamName: string;
  match: TeamMatchRow;
  round: string | null;
  kickoff: string | null;
  penalties: { for: number; against: number } | null;
  season: TeamMatchRow[];
  teamCatalog: StatDef[];
  playerCatalog: StatDef[];
  lineup: LineupPlayer[];
  goals: Goal[];
  shots: MatchShot[];
  momentum: { minute: number; value: number }[];
  formation: { boca: string | null; rival: string | null } | null;
  absences: { name: string; reason: string | null }[];
  weather: { temperature: number | null; rain: number | null; wind: number | null; place: string | null } | null;
  /** DT de cada equipo y capacidad del estadio (ELNINE). */
  context: { bocaCoach: string | null; rivalCoach: string | null; capacity: number | null } | null;
  situations: { cardId: string; title: string; param: string }[];
  prev: { id: Id; label: string } | null;
  next: { id: Id; label: string } | null;
  /** Del archivo abierto, cuando lo tiene (cualquier club, Boca incluido): planilla de los dos. */
  sheet: SheetLine[];
  /** Puesto de los dos en la tabla de la liga del club. */
  positions: { table: string; rows: StandingRowView[] } | null;
  /** Otros partidos entre los dos en el archivo abierto. */
  headToHead: CrossMatch[];
}

type Extras = Pick<MatchPage, 'sheet' | 'positions' | 'headToHead'>;
const NO_EXTRAS: Extras = { sheet: [], positions: null, headToHead: [] };

/** Planilla, puesto en la tabla y cruces de un partido del club en `league_result`. */
function extrasOf(club: ClubArchive, result: ArchiveResultRow, linkable: boolean): Extras {
  const home = club.isMine(result.home_team);
  return {
    sheet: sheetLines(result, home),
    positions: tablePositions(club.standings, home ? result.away_team : result.home_team),
    headToHead: crossMatches(
      club.results.map((r) => r.row),
      result,
      linkable,
    ),
  };
}

/** Boca en el archivo abierto: el partido de la Liga Profesional o de copa del mismo día (±1 por la zona horaria). */
async function bocaExtras(team: SelectedTeam, date: string): Promise<Extras> {
  try {
    const club = await loadClub(team.uid);
    if (!club) return NO_EXTRAS;
    const day = Date.parse(date);
    const found = club.results
      .map((r) => r.row)
      .filter((r) => club.isMine(r.home_team) || club.isMine(r.away_team))
      .find((r) => Math.abs(Date.parse(r.match_date) - day) <= DAY_MS);
    // Los ids del archivo no son los de Supabase: los cruces de Boca van sin enlace.
    return found ? extrasOf(club, found, false) : NO_EXTRAS;
  } catch {
    return NO_EXTRAS; // el archivo caído no tapa la ficha de Boca
  }
}

/** Todo lo de un partido del equipo elegido. null si el partido no existe o no se jugó. */
export async function getMatchPage(team: SelectedTeam, matchId: Id): Promise<DataResult<MatchPage> | null> {
  if (!team.isBoca) return clubMatchPage(team, String(matchId));
  if (typeof matchId !== 'number') return null;
  try {
    const api = createApiClient();
    const [teams, teamCatalog, playerCatalog, head, lineup, shots, momentum, formation, absences, weather, situ, ctx] =
      await Promise.all([
        getTeamMatches(team),
        getCatalog('team'),
        getCatalog('player'),
        api
          .from('team_match_master')
          .select('match_id, round_label, kickoff_at, penalties_for, penalties_against')
          .eq('match_id', matchId)
          .maybeSingle(),
        api
          .from('match_lineup')
          .select('player_id, player_name, position, shirt_number, started, minute_in, minute_out')
          .eq('match_id', matchId),
        api
          .from('boca_shot')
          .select('minute, outcome, player_name, boca_shot, penalty, x, y, xg')
          .eq('match_id', matchId)
          .order('minute'),
        api.from('boca_momentum').select('minute, boca_value').eq('match_id', matchId).order('minute'),
        api.from('boca_formation').select('boca_formation, opponent_formation').eq('match_id', matchId).limit(1),
        api.from('boca_absence').select('player_name, reason, boca_absence').eq('match_id', matchId),
        api
          .from('boca_weather')
          .select('temperature_c, precipitation_mm, wind_kmh, place')
          .eq('match_id', matchId)
          .limit(1),
        api.from('situational_match').select('card_id, param_value').eq('match_id', matchId).limit(500),
        api.from('match_context').select('boca_coach, rival_coach, stadium_capacity').eq('match_id', matchId).limit(1),
      ]);
    if (!teams.ok) return teams;
    if (!teamCatalog.ok) return teamCatalog;
    if (!playerCatalog.ok) return playerCatalog;
    for (const r of [head, lineup, shots, momentum, formation, absences, weather, situ, ctx]) {
      if (r.error) return fail(r.error.message);
    }
    const match = teams.data.find((m) => m.matchId === matchId);
    if (!match || !head.data) return null;
    const extras = bocaExtras(team, match.date);

    // Valores base de los jugadores en el partido, de a 1000 filas (el tope de la Data API).
    const keys = new Map<number, Record<string, number>>();
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await api
        .from('player_match_value')
        .select('player_id, key, value')
        .eq('match_id', matchId)
        .order('player_id')
        .order('key')
        .range(from, from + PAGE - 1);
      if (error) return fail(error.message);
      for (const r of data) {
        if (r.player_id === null || r.key === null || r.value === null) continue;
        const own = keys.get(r.player_id) ?? {};
        own[r.key] = r.value;
        keys.set(r.player_id, own);
      }
      if (data.length < PAGE) break;
    }

    // Títulos de las tarjetas de Situaciones donde aparece el partido.
    const cardIds = [...new Set((situ.data ?? []).flatMap((s) => (s.card_id ? [s.card_id] : [])))];
    const titles = cardIds.length
      ? await api.from('situational_catalog').select('card_id, title_es, sort_order').in('card_id', cardIds)
      : null;
    if (titles?.error) return fail(titles.error.message);
    const titleOf = new Map((titles?.data ?? []).map((t) => [t.card_id ?? '', [t.title_es ?? '', t.sort_order ?? 0]]));

    const order = teams.data.map((m, i) => ({ matchId: m.matchId, kickoff: String(i).padStart(4, '0') }));
    const around = neighbors(order, matchId);
    const label = (id: Id | null) => {
      const m = teams.data.find((x) => x.matchId === id);
      return m ? { id: m.matchId, label: `${m.home ? 'vs' : 'en'} ${m.opponent}` } : null;
    };
    const f = (formation.data ?? [])[0];
    const w = (weather.data ?? [])[0];
    const c = (ctx.data ?? [])[0];
    const shotRows = shots.data ?? [];

    return {
      ok: true,
      data: {
        teamName: team.name,
        match,
        round: head.data.round_label,
        kickoff: head.data.kickoff_at,
        penalties:
          head.data.penalties_for !== null && head.data.penalties_against !== null
            ? { for: head.data.penalties_for, against: head.data.penalties_against }
            : null,
        season: teams.data,
        teamCatalog: teamCatalog.data,
        playerCatalog: playerCatalog.data,
        lineup: (lineup.data ?? []).flatMap((l): LineupPlayer[] =>
          l.player_id === null
            ? []
            : [
                {
                  playerId: l.player_id,
                  name: l.player_name ?? 'Jugador',
                  position: l.position,
                  shirt: l.shirt_number,
                  started: l.started ?? false,
                  minuteIn: l.minute_in,
                  minuteOut: l.minute_out,
                  keys: keys.get(l.player_id) ?? {},
                },
              ],
        ),
        goals: matchGoals(
          shotRows.map((s) => ({
            minute: s.minute,
            outcome: s.outcome,
            playerName: s.player_name,
            boca: s.boca_shot ?? false,
            penalty: s.penalty ?? false,
          })),
        ),
        shots: shotRows.flatMap((s): MatchShot[] =>
          s.x === null || s.y === null
            ? []
            : [
                {
                  x: s.x,
                  y: s.y,
                  xg: s.xg ?? 0,
                  goal: s.outcome === 'goal',
                  boca: s.boca_shot ?? false,
                  minute: s.minute,
                  player: s.player_name,
                },
              ],
        ),
        momentum: (momentum.data ?? []).flatMap((m) =>
          m.minute === null || m.boca_value === null ? [] : [{ minute: m.minute, value: m.boca_value }],
        ),
        formation: f ? { boca: f.boca_formation, rival: f.opponent_formation } : null,
        absences: (absences.data ?? []).flatMap((a) =>
          a.boca_absence && a.player_name ? [{ name: a.player_name, reason: a.reason }] : [],
        ),
        context: c ? { bocaCoach: c.boca_coach, rivalCoach: c.rival_coach, capacity: c.stadium_capacity } : null,
        weather: w
          ? { temperature: w.temperature_c, rain: w.precipitation_mm, wind: w.wind_kmh, place: w.place }
          : null,
        situations: (situ.data ?? [])
          .flatMap((s) =>
            s.card_id && s.param_value
              ? [{ cardId: s.card_id, title: String(titleOf.get(s.card_id)?.[0] ?? s.card_id), param: s.param_value }]
              : [],
          )
          .sort(
            (a, b) =>
              Number(titleOf.get(a.cardId)?.[1] ?? 0) - Number(titleOf.get(b.cardId)?.[1] ?? 0) ||
              a.param.localeCompare(b.param),
          ),
        prev: label(around.prev),
        next: label(around.next),
        ...(await extras),
      },
    };
  } catch (cause) {
    return fail(cause);
  }
}

/**
 * Un partido de otro club desde el archivo abierto (id de la fuente): marcador y estadísticas de
 * `league_team_match` o `league_result`, goles por minuto sin goleador, los jugadores del club ese día
 * (crudo privado si hay token, si no la planilla de Promiedos) y lo que la fuente no da (remates, momentum, formación, clima) vacío.
 */
async function clubMatchPage(team: SelectedTeam, id: string): Promise<DataResult<MatchPage> | null> {
  try {
    const [club, teamCatalog, playerCatalog, players] = await Promise.all([
      loadClub(team.uid),
      getCatalog('team'),
      getCatalog('player'),
      // Sin jugadores la ficha igual sale: la tabla de jugadores queda vacía.
      getClubPlayerData(team).catch(() => null),
    ]);
    if (!teamCatalog.ok) return teamCatalog;
    if (!playerCatalog.ok) return playerCatalog;
    const match = club?.matches.find((m) => m.matchId === id);
    if (!club || !match) return null;
    const result = club.results.find((r) => r.row.ext_id === id)?.row ?? null;
    const stage = club.teamMatches.find((t) => t.row.ext_id === id)?.row.stage ?? result?.stage ?? null;
    const goals: Goal[] = result
      ? [
          ...goalMinutes(result.home_goal_minutes).map((minute) => ({ minute, home: true })),
          ...goalMinutes(result.away_goal_minutes).map((minute) => ({ minute, home: false })),
        ]
          .toSorted((a, b) => a.minute - b.minute)
          .map((g) => ({ minute: g.minute, player: null, boca: g.home === match.home, penalty: false }))
      : [];
    const order = club.matches.map((m, i) => ({ matchId: m.matchId, kickoff: String(i).padStart(4, '0') }));
    const around = neighbors(order, id);
    const label = (other: string | null) => {
      const m = club.matches.find((x) => x.matchId === other);
      return m ? { id: m.matchId, label: `${m.home ? 'vs' : 'en'} ${m.opponent}` } : null;
    };
    return {
      ok: true,
      data: {
        teamName: team.name,
        match,
        round: stage,
        kickoff: null,
        penalties: null,
        season: club.matches,
        teamCatalog: teamCatalog.data,
        playerCatalog: playerCatalog.data,
        // Los que jugaron (titulares o que entraron), con las mismas filas e ids que la ficha del jugador.
        lineup: (players?.lines ?? []).flatMap((l): LineupPlayer[] =>
          l.date === match.date && (l.started === true || (l.stats.minutes ?? 0) > 0)
            ? [
                {
                  playerId: l.playerId,
                  name: l.name,
                  position: l.position,
                  shirt: null,
                  started: l.started === true,
                  minuteIn: null,
                  minuteOut: null,
                  keys: l.stats,
                },
              ]
            : [],
        ),
        goals,
        shots: [],
        momentum: [],
        formation: null,
        absences: [],
        weather: null,
        context: null,
        situations: [],
        prev: label(around.prev),
        next: label(around.next),
        ...(result ? extrasOf(club, result, true) : NO_EXTRAS),
      },
    };
  } catch (cause) {
    return { ok: false, code: 'PEL-ARC-001', detail: cause instanceof Error ? cause.message : String(cause) };
  }
}
