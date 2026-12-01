import 'server-only';

import {
  referenceLabel,
  referenceMembers,
  referencePerMatch,
  referenceValue,
  refProblem,
  type AverageMode,
  type RefSpec,
} from '@/lib/compare/compare';
import { getCatalog } from '@/lib/data/catalog';
import { getPlayerPositions } from '@/lib/data/compare';
import type { DataResult } from '@/lib/data/players';
import { getClubPlayerData, getPlayerMaster } from '@/lib/data/players';
import { getLeagueClubs, getTeamMatches } from '@/lib/data/team';
import { playerValue, rankAndPercentile, type StatDef } from '@/lib/stats/catalog';
import { leagueComparison } from '@/lib/stats/league';
import { statDetail, type SeriesPoint, type StatWindow } from '@/lib/stats/team-detail';
import type { SelectedTeam } from '@/lib/selected-team';
import { createApiClient } from '@/lib/supabase/server';
import type { Id } from '@/lib/team-cookie';

export type { SeriesPoint, StatWindow };
export type Entity = 'jugador' | 'equipo' | 'rival' | 'arbitro';

export interface StatDetail {
  stat: StatDef;
  entity: Entity;
  entityName: string;
  /** Equipo elegido (el de los partidos de la serie). */
  teamName: string;
  series: SeriesPoint[];
  windows: StatWindow[];
  /** Puesto y percentil en el plantel (jugador) o entre los clubes de la liga (equipo). */
  standing: { rank: number; of: number; percentile: number; group: string } | null;
  /** Referencias para las barras comparadas: plantel y posición, o promedio de la liga. */
  references: { label: string; value: number }[];
  /** Referencias elegidas en Comparar (9.7), como media por partido sobre las barras de cada partido. */
  matchReferences: { label: string; value: number }[];
  related: StatDef[];
}

function fail(cause: unknown): { ok: false; code: 'PEL-DB-001'; detail: string } {
  return { ok: false, code: 'PEL-DB-001', detail: cause instanceof Error ? cause.message : String(cause) };
}

const average = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

/** Referencias elegidas en Comparar: cuáles, mínimo de minutos y tipo de promedio. */
export interface DetailReferences {
  refs: RefSpec[];
  minMinutes: number;
  mode: AverageMode;
}

type Serie = { series: SeriesPoint[]; windows: StatWindow[] };

/** Boca: las funciones `api.stat_series` y `api.stat_windows` de Supabase (ids numéricos). */
async function supabaseSeries(statId: string, entity: Entity, id: number | null): Promise<DataResult<Serie>> {
  const api = createApiClient();
  const args = { p_stat: statId, p_entity: entity, p_id: id };
  // Columnas explícitas: piden la versión nueva de las funciones sin esperar la caché.
  const [series, windows] = await Promise.all([
    api
      .rpc('stat_series', args)
      .select(
        'match_id, match_date, competition_code, competition_name, opponent, home, result, goals_for, goals_against, minutes, num, den, value',
      ),
    api.rpc('stat_windows', args).select('window_key, label, sort_order, n, value, total, best, worst, season, delta'),
  ]);
  if (series.error) return fail(series.error.message);
  if (windows.error) return fail(windows.error.message);
  return {
    ok: true,
    data: {
      series: series.data.map((r) => ({
        matchId: r.match_id,
        date: r.match_date,
        competitionCode: r.competition_code,
        competition: r.competition_name,
        opponent: r.opponent,
        home: r.home,
        result: r.result,
        goalsFor: r.goals_for,
        goalsAgainst: r.goals_against,
        value: r.value,
      })),
      windows: windows.data.map((w) => ({
        key: w.window_key,
        label: w.label,
        order: w.sort_order,
        n: w.n,
        value: w.value,
        total: w.total,
        best: w.best,
        worst: w.worst,
        delta: w.delta,
      })),
    },
  };
}

/** Todo lo que muestra la página de una estadística desglosada (9.8), para el equipo elegido. */
export async function getStatDetail(
  team: SelectedTeam,
  statId: string,
  entity: Entity,
  id: Id | null,
  chosen: DetailReferences | null = null,
): Promise<DataResult<StatDetail> | null> {
  try {
    const catalog = await getCatalog(entity === 'jugador' ? 'player' : 'team');
    if (!catalog.ok) return catalog;
    const stat = catalog.data.find((s) => s.id === statId);
    if (!stat) return null;

    // Boca: Supabase. El resto, del archivo abierto: equipo, rival y árbitro con los partidos del club;
    // el jugador, con sus filas por partido cruzadas por fecha con esos partidos.
    const byId = new Map(catalog.data.map((s) => [s.id, s]));
    let serie: DataResult<Serie>;
    if (team.isBoca) {
      if (typeof id === 'string') return null;
      serie = await supabaseSeries(statId, entity, id);
    } else if (entity === 'jugador') {
      const data = await getClubPlayerData(team);
      const byDate = new Map((data?.matches ?? []).map((m) => [m.date, m]));
      const rows = (data?.lines ?? []).flatMap((l) => {
        const m = String(l.playerId) === String(id) && l.date !== null ? byDate.get(l.date) : undefined;
        return m ? [{ ...m, stats: l.stats }] : [];
      });
      serie = { ok: true, data: statDetail(rows, stat, byId) };
    } else {
      const matches = await getTeamMatches(team);
      if (!matches.ok) return matches;
      const wanted = String(id);
      const rows = matches.data.filter((m) =>
        entity === 'rival' ? m.opponent === wanted : entity === 'arbitro' ? m.referee === wanted : true,
      );
      if (entity !== 'equipo' && rows.length === 0) return null;
      serie = { ok: true, data: statDetail(rows, stat, byId) };
    }
    if (!serie.ok) return serie;
    const { series, windows } = serie.data;

    let entityName = team.name;
    let standing: StatDetail['standing'] = null;
    const references: StatDetail['references'] = [];
    const matchReferences: StatDetail['matchReferences'] = [];
    if (entity === 'jugador') {
      const [players, positions] = await Promise.all([
        getPlayerMaster(team, 'todas'),
        chosen ? getPlayerPositions(team) : Promise.resolve(null),
      ]);
      if (players.ok) {
        const me = players.data.find((p) => String(p.playerId) === String(id));
        entityName = me?.name ?? 'Jugador';
        const valueOf = (p: (typeof players.data)[number]) => {
          const v = playerValue(p, stat, stat.per90);
          return typeof v === 'number' ? v : null;
        };
        const all = players.data.map(valueOf).filter((v): v is number => v !== null);
        const mine = me ? valueOf(me) : null;
        if (mine !== null) {
          const r = rankAndPercentile(all, mine, stat.higherIsBetter);
          standing = { rank: r.rank, of: all.length, percentile: r.percentile, group: 'en el plantel' };
        }
        if (chosen && me && positions?.ok) {
          // Las mismas referencias que en Comparar, sin el jugador en ninguna media.
          const byId = new Map(positions.data.map((p) => [p.playerId, p]));
          for (const ref of chosen.refs) {
            if (refProblem(ref, me, byId, players.data)) continue;
            const members = referenceMembers(ref, me, players.data, byId, chosen.minMinutes);
            const label = referenceLabel(ref, byId.get(me.playerId), players.data).long;
            const value = referenceValue(members, stat, stat.per90, chosen.mode).value;
            if (value !== null) references.push({ label, value });
            const perMatch = referencePerMatch(members, stat, chosen.mode);
            if (perMatch !== null) matchReferences.push({ label, value: perMatch });
          }
        } else {
          const squad = average(all);
          if (squad !== null) references.push({ label: 'Plantel', value: squad });
          const samePosition = players.data
            .filter((p) => p.position === me?.position)
            .map(valueOf)
            .filter((v): v is number => v !== null);
          const position = average(samePosition);
          if (position !== null && me?.position) references.push({ label: `${me.position}s`, value: position });
        }
        if (mine !== null) references.unshift({ label: entityName, value: mine });
      }
    } else {
      if (entity === 'rival') entityName = `${team.name} contra ${series[0]?.opponent ?? 'el rival'}`;
      if (entity === 'arbitro') {
        entityName = typeof id === 'string' ? `${team.name} con ${id}` : `${team.name} con el árbitro elegido`;
      }
      const clubs = await getLeagueClubs(team);
      const cmp = clubs.ok ? leagueComparison(stat.id, stat.higherIsBetter, clubs.data, team.name) : null;
      if (clubs.ok && cmp) {
        references.push({ label: 'Promedio de la liga', value: cmp.average });
        if (cmp.teamPercentile !== null) {
          const of = clubs.data.length;
          standing = {
            rank: 0,
            of,
            percentile: cmp.teamPercentile,
            group: `entre los ${String(of)} clubes de la liga`,
          };
        }
      }
      const season = windows.find((w) => w.key === 'temporada')?.value ?? null;
      if (season !== null) references.unshift({ label: `${team.name} (todas las competiciones)`, value: season });
    }

    return {
      ok: true,
      data: {
        stat,
        entity,
        entityName,
        teamName: team.name,
        series,
        windows,
        standing,
        references,
        matchReferences,
        related: catalog.data.filter((s) => s.group === stat.group && s.id !== stat.id && s.available).slice(0, 12),
      },
    };
  } catch (cause) {
    return fail(cause);
  }
}
