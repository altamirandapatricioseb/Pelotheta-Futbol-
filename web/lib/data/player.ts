import 'server-only';

import type { LeaguePlayer, PlayerPosition } from '@/lib/compare/compare';
import { getCatalog } from '@/lib/data/catalog';
import { getPlayerPositions } from '@/lib/data/compare';
import { getClubConclusions } from '@/lib/data/conclusions';
import { LEAGUE_NAMES } from '@/lib/data/parquet';
import {
  archiveFail,
  getClubPlayerData,
  getLeagueName,
  getLeagueReference,
  getPlayerMaster,
  type DataResult,
} from '@/lib/data/players';
import type { Conclusion } from '@/lib/data/situations';
import { getTeamMatches } from '@/lib/data/team';
import type { SelectedTeam } from '@/lib/selected-team';
import type { PlayerRow, StatDef } from '@/lib/stats/catalog';
import { createApiClient } from '@/lib/supabase/server';
import type { Id } from '@/lib/team-cookie';

function fail(cause: unknown): { ok: false; code: 'PEL-DB-001'; detail: string } {
  return { ok: false, code: 'PEL-DB-001', detail: cause instanceof Error ? cause.message : String(cause) };
}

export interface PlayerMatch {
  /** Número en Boca; id del partido en su fuente en el resto de los clubes; null si el archivo no tiene el partido. */
  matchId: Id | null;
  date: string;
  /** null: un partido de copa con planilla pero sin la fila del partido (rival y marcador desconocidos). */
  opponent: string | null;
  competition: string;
  home: boolean | null;
  goalsFor: number | null;
  goalsAgainst: number | null;
  started: boolean | null;
  minuteIn: number | null;
  minuteOut: number | null;
  minutes: number | null;
  rating: number | null;
  goals: number | null;
  assists: number | null;
}

export interface PlayerDetail {
  player: PlayerRow;
  /** Todo el plantel (temporada, todas las competiciones), para percentiles y puestos. */
  squad: PlayerRow[];
  positions: PlayerPosition[];
  catalog: StatDef[];
  conclusions: Conclusion[];
  matches: PlayerMatch[];
  /** Jugadores de la liga del club, para el percentil contra su línea en la liga ([] si no hay). */
  league: LeaguePlayer[];
  /** Nombre de la liga del club, para los textos; null si no se conoce. */
  leagueName: string | null;
}

const SERIES = ['calificacion', 'goles', 'asistencias'] as const;

/**
 * La ficha de un jugador de otro club, desde el archivo: sus partidos son sus filas cruzadas por fecha con
 * los partidos del club (los de copa sin fila de partido quedan con rival y marcador vacíos), y sus
 * conclusiones, las del club calculadas con las mismas reglas que Boca.
 */
async function clubPlayerDetail(team: SelectedTeam, playerId: Id): Promise<DataResult<PlayerDetail> | null> {
  try {
    const [squad, catalog, positions, data, league, conclusions, leagueName] = await Promise.all([
      getPlayerMaster(team, 'todas'),
      getCatalog('player'),
      getPlayerPositions(team),
      getClubPlayerData(team),
      getLeagueReference(team),
      getClubConclusions(team),
      getLeagueName(team),
    ]);
    if (!squad.ok) return squad;
    if (!catalog.ok) return catalog;
    if (!positions.ok) return positions;
    const player = squad.data.find((p) => p.playerId === playerId);
    if (!player || !data) return null;
    const byDate = new Map(data.matches.map((m) => [m.date, m]));
    const matches = data.lines
      .flatMap((l): PlayerMatch[] => {
        if (l.playerId !== playerId || l.date === null) return [];
        const m = byDate.get(l.date);
        return [
          {
            matchId: m?.matchId ?? null,
            date: l.date,
            opponent: m?.opponent ?? null,
            competition: m?.competitionName ?? LEAGUE_NAMES[l.competitionCode] ?? l.competitionCode,
            home: m?.home ?? null,
            goalsFor: m?.goalsFor ?? null,
            goalsAgainst: m?.goalsAgainst ?? null,
            started: l.started,
            minuteIn: l.minuteIn ?? null,
            minuteOut: l.minuteOut ?? null,
            minutes: l.stats.minutes ?? null,
            rating: l.stats.rating ?? null,
            goals: l.stats.goals ?? null,
            assists: l.stats.assists ?? null,
          },
        ];
      })
      .toSorted((a, b) => b.date.localeCompare(a.date));
    return {
      ok: true,
      data: {
        player,
        squad: squad.data,
        positions: positions.data,
        catalog: catalog.data,
        conclusions: conclusions.filter((c) => String(c.entityId) === String(playerId)),
        matches,
        league: league.ok ? league.data : [],
        leagueName,
      },
    };
  } catch (cause) {
    return archiveFail(cause);
  }
}

/** Todo lo de un jugador: ficha, estadísticas, conclusiones y partidos. null si no jugó. */
export async function getPlayerDetail(team: SelectedTeam, playerId: Id): Promise<DataResult<PlayerDetail> | null> {
  if (!team.isBoca) return clubPlayerDetail(team, playerId);
  if (typeof playerId !== 'number') return null;
  try {
    const api = createApiClient();
    const [squad, catalog, positions, matches, league, leagueName, concl, lineup, ...series] = await Promise.all([
      getPlayerMaster(team, 'todas'),
      getCatalog('player'),
      getPlayerPositions(team),
      getTeamMatches(team),
      getLeagueReference(team),
      getLeagueName(team),
      api
        .from('conclusion')
        .select(
          'rule_id, entity_id, player_name, player_position, area, title_es, kind, scope, unit, link, sort_order, band, value, reference, percentile, n, tone, text_es',
        )
        .eq('entity_id', playerId)
        .neq('text_es', '')
        .order('sort_order'),
      api.from('match_lineup').select('match_id, started, minute_in, minute_out').eq('player_id', playerId).limit(200),
      ...SERIES.map((s) =>
        api.rpc('stat_series', { p_stat: s, p_entity: 'jugador', p_id: playerId }).select('match_id, minutes, value'),
      ),
    ]);
    if (!squad.ok) return squad;
    if (!catalog.ok) return catalog;
    if (!positions.ok) return positions;
    if (!matches.ok) return matches;
    if (concl.error) return fail(concl.error.message);
    if (lineup.error) return fail(lineup.error.message);
    const player = squad.data.find((p) => p.playerId === playerId);
    if (!player) return null;

    const byMatch = new Map<Id, { minutes: number | null; values: (number | null)[] }>();
    for (const [k, r] of series.entries()) {
      if (r.error) return fail(r.error.message);
      for (const m of r.data) {
        const entry = byMatch.get(m.match_id) ?? { minutes: m.minutes, values: SERIES.map(() => null) };
        entry.values[k] = m.value;
        byMatch.set(m.match_id, entry);
      }
    }
    const lineups = new Map<Id | null, (typeof lineup.data)[number]>(lineup.data.map((l) => [l.match_id, l]));
    const played = matches.data
      .filter((m) => byMatch.has(m.matchId) || lineups.has(m.matchId))
      .map((m): PlayerMatch => {
        const l = lineups.get(m.matchId);
        const s = byMatch.get(m.matchId);
        return {
          matchId: m.matchId,
          date: m.date,
          opponent: m.opponent,
          competition: m.competitionName,
          home: m.home,
          goalsFor: m.goalsFor,
          goalsAgainst: m.goalsAgainst,
          started: l?.started ?? null,
          minuteIn: l?.minute_in ?? null,
          minuteOut: l?.minute_out ?? null,
          minutes: s?.minutes ?? null,
          rating: s?.values[0] ?? null,
          goals: s?.values[1] ?? null,
          assists: s?.values[2] ?? null,
        };
      })
      .reverse();

    return {
      ok: true,
      data: {
        player,
        squad: squad.data,
        positions: positions.data,
        catalog: catalog.data,
        conclusions: concl.data.flatMap((c): Conclusion[] =>
          c.rule_id &&
          c.text_es &&
          (c.tone === 'positivo' || c.tone === 'negativo' || c.tone === 'neutral') &&
          c.value !== null
            ? [
                {
                  id: c.rule_id,
                  entityId: c.entity_id ?? 0,
                  playerName: c.player_name,
                  playerPosition: c.player_position,
                  area: c.area ?? '',
                  title: c.title_es ?? '',
                  kind: c.kind ?? '',
                  scope: c.scope ?? '',
                  unit: c.unit ?? '',
                  link: c.link ?? '',
                  band: c.band ?? '',
                  tone: c.tone,
                  text: c.text_es,
                  value: c.value,
                  reference: c.reference,
                  percentile: c.percentile,
                  n: c.n ?? 0,
                },
              ]
            : [],
        ),
        matches: played,
        league: league.ok ? league.data : [],
        leagueName,
      },
    };
  } catch (cause) {
    return fail(cause);
  }
}
