import 'server-only';

import type { BreakdownPoint } from '@/lib/compare/breakdown';
import type { PlayerPosition } from '@/lib/compare/compare';
import { getCatalog } from '@/lib/data/catalog';
import { archiveFail, getClubPlayerData, getPlayerMaster, type DataResult } from '@/lib/data/players';
import type { SelectedTeam } from '@/lib/selected-team';
import { playerSeries } from '@/lib/stats/player-match';
import { createApiClient } from '@/lib/supabase/server';
import type { Id } from '@/lib/team-cookie';

function fail(cause: unknown): { ok: false; code: 'PEL-DB-001'; detail: string } {
  return { ok: false, code: 'PEL-DB-001', detail: cause instanceof Error ? cause.message : String(cause) };
}

/**
 * Posición más repetida de cada jugador, con su zona, carril y rol según `position_zone_map`. Fuera de
 * Boca las fuentes solo dan la línea: sin zona ni rol (la media «de su posición» queda sin dato).
 */
export async function getPlayerPositions(team: SelectedTeam): Promise<DataResult<PlayerPosition[]>> {
  if (!team.isBoca) {
    const master = await getPlayerMaster(team, 'todas');
    if (!master.ok) return master;
    return {
      ok: true,
      data: master.data.flatMap((p): PlayerPosition[] =>
        p.position
          ? [{ playerId: p.playerId, positionRaw: p.position, zone: null, lane: null, role: null, level: 'linea' }]
          : [],
      ),
    };
  }
  try {
    const { data, error } = await createApiClient()
      .from('player_position')
      .select('player_id, position_raw, zone, lane, role, detail_level')
      .limit(500);
    if (error) return fail(error.message);
    return {
      ok: true,
      data: data.flatMap((r): PlayerPosition[] =>
        r.player_id === null || r.position_raw === null
          ? []
          : [
              {
                playerId: r.player_id,
                positionRaw: r.position_raw,
                zone: r.zone,
                lane: r.lane,
                role: r.role,
                level: r.detail_level === 'linea' ? 'linea' : 'posicion',
              },
            ],
      ),
    };
  } catch (cause) {
    return fail(cause);
  }
}

export interface Breakdown {
  lastDate: string;
  /** Serie de cada jugador, por `String(playerId)`. */
  series: Record<string, BreakdownPoint[]>;
}

/**
 * Serie partido a partido de una estadística para uno o dos jugadores (desglose de Comparar), con
 * la titularidad de cada partido y la fecha del último partido cargado del club. Un jugador de otro
 * club de la liga (perfil de temporada) no tiene partidos: su serie queda vacía.
 */
export async function getBreakdown(
  team: SelectedTeam,
  statId: string,
  playerIds: readonly Id[],
): Promise<DataResult<Breakdown>> {
  if (!team.isBoca) {
    try {
      const [data, catalog] = await Promise.all([getClubPlayerData(team), getCatalog('player')]);
      if (!catalog.ok) return catalog;
      const byId = new Map(catalog.data.map((s) => [s.id, s]));
      const stat = byId.get(statId);
      const byDate = new Map((data?.matches ?? []).map((m) => [m.date, m]));
      const series: Record<string, BreakdownPoint[]> = {};
      for (const id of playerIds) {
        const lines = (data?.lines ?? []).filter((l) => l.playerId === id);
        series[String(id)] = stat ? playerSeries(lines, stat, byId, (d) => byDate.get(d)) : [];
      }
      return { ok: true, data: { lastDate: data?.matches.at(-1)?.date ?? '', series } };
    } catch (cause) {
      return archiveFail(cause);
    }
  }
  const ids = playerIds.filter((id): id is number => typeof id === 'number');
  try {
    const api = createApiClient();
    const [last, lineup, ...series] = await Promise.all([
      api
        .from('boca_match')
        .select('match_date')
        .eq('status', 'jugado')
        .order('match_date', { ascending: false })
        .limit(1),
      api.from('match_lineup').select('match_id, player_id, started').in('player_id', ids).limit(500),
      ...ids.map((id) =>
        api
          .rpc('stat_series', { p_stat: statId, p_entity: 'jugador', p_id: id })
          .select(
            'match_id, match_date, competition_code, competition_name, opponent, home, result, minutes, num, den, value',
          ),
      ),
    ]);
    if (last.error) return fail(last.error.message);
    if (lineup.error) return fail(lineup.error.message);
    const started = new Map(
      lineup.data.map((l) => [`${String(l.player_id)}-${String(l.match_id)}`, l.started ?? null]),
    );
    // Un jugador de otra plantilla (perfil de la liga) no tiene serie en la base.
    const out: Record<string, BreakdownPoint[]> = Object.fromEntries(playerIds.map((id) => [String(id), []]));
    for (const [k, id] of ids.entries()) {
      const r = series[k];
      if (!r || r.error) return fail(r?.error.message ?? 'sin serie');
      out[String(id)] = r.data.map((m) => ({
        matchId: m.match_id,
        date: m.match_date,
        competitionCode: m.competition_code,
        competition: m.competition_name,
        opponent: m.opponent,
        home: m.home,
        result: m.result,
        minutes: m.minutes,
        started: started.get(`${String(id)}-${String(m.match_id)}`) ?? null,
        num: m.num,
        den: m.den,
        value: m.value,
      }));
    }
    return { ok: true, data: { lastDate: last.data[0]?.match_date ?? '', series: out } };
  } catch (cause) {
    return fail(cause);
  }
}
