import 'server-only';

import { getLeaguePool, getMarketValues, type ValueRow } from '@/lib/data/models';
import { type DataResult, getPlayerMaster } from '@/lib/data/players';
import { type MarketPlayer, type Need, type SquadPlayer, teamNeeds } from '@/lib/models/scouting';
import type { SelectedTeam } from '@/lib/selected-team';
import { findByName } from '@/lib/stats/player-match';

const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export interface ScoutingData {
  squad: SquadPlayer[];
  market: MarketPlayer[];
  needs: Need[];
}

/** Plantel con valor y contrato, mercado de la liga sin el propio club y necesidades: lo que usan las dos páginas del Ojeador. */
export async function loadScouting(team: SelectedTeam): Promise<DataResult<ScoutingData>> {
  const [master, values, pool] = await Promise.all([
    getPlayerMaster(team, 'todas'),
    getMarketValues(team),
    getLeaguePool(team),
  ]);
  if (!master.ok) return master;
  if (!values.ok) return values;
  if (!pool.ok) return pool;
  const byId = new Map(values.data.rows.map((r) => [String(r.playerId), r]));
  // Fuera de Boca el plantel y los valores pueden venir de fuentes con ids distintos: se cruzan por nombre
  // (igual o el mismo escrito de otra forma: «A. García Basso» y «Agustín García Basso»).
  const valueOf = (id: SquadPlayer['id'], name: string): ValueRow | undefined =>
    byId.get(String(id)) ?? (team.isBoca ? undefined : findByName(values.data.rows, name, (r) => r.name));
  const squad: SquadPlayer[] = master.data.map((p) => {
    const v = valueOf(p.playerId, p.name);
    return {
      id: p.playerId,
      name: p.shortName ?? p.name,
      position: p.position,
      age: p.age ?? (team.isBoca ? null : (v?.detail.age ?? null)),
      minutes: p.minutes,
      stats: p.stats,
      contractYears: v?.detail.contractYears ?? null,
      value: v?.actual ?? null,
    };
  });
  // El pool de los otros clubes ya llega sin el propio; el de Boca (Supabase) lo trae y se saca por nombre.
  const own = plain(team.name);
  const market = team.isBoca ? pool.data.filter((p) => !plain(p.team).includes(own)) : pool.data;
  return { ok: true, data: { squad, market, needs: teamNeeds(squad, market) } };
}
