import 'server-only';

import { cache } from 'react';

import { getClubShotGoals } from '@/lib/data/archive/situations';
import { isCup } from '@/lib/data/parquet';
import { getClubPlayerData } from '@/lib/data/players';
import { getLeagueClubs } from '@/lib/data/team';
import type { SelectedTeam } from '@/lib/selected-team';
import { SEASON } from '@/lib/season';
import RULES from '@/lib/situations/conclusion-rules.json';
import { computeConclusions, type Conclusion } from '@/lib/situations/conclusions';
import { createApiClient } from '@/lib/supabase/server';

/** Boca: lo que guardó `core.refresh_conclusions()`, con la cantidad de clubes de la liga de la vara. */
async function bocaConclusions(): Promise<Conclusion[]> {
  const api = createApiClient();
  const [concl, clubs] = await Promise.all([
    api
      .from('conclusion')
      .select(
        'rule_id, entity_id, player_name, player_position, area, title_es, kind, scope, unit, link, sort_order, band, value, reference, percentile, n, tone, text_es',
      )
      .neq('text_es', '')
      .order('sort_order')
      .order('player_name')
      .limit(1000),
    api
      .from('club_season_stat')
      .select('team_name', { count: 'exact', head: true })
      .eq('stat_key', 'games')
      .eq('season', SEASON),
  ]);
  const pool = clubs.error ? null : clubs.count;
  // Solo las conclusiones con frase y tono: la banda media de algunas reglas no dice nada.
  return (concl.data ?? []).flatMap((c): Conclusion[] =>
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
            pool: c.kind === 'liga' ? pool : null,
          },
        ]
      : [],
  );
}

/**
 * Conclusiones del equipo y de sus jugadores (entityId 0 = equipo), con las reglas del catálogo. Boca las lee de
 * la base; el resto de los clubes las calcula con sus partidos, su liga y sus jugadores del archivo abierto.
 * Una vez por pedido: Situaciones y la ficha del jugador parten de lo mismo. [] si no hay datos.
 */
export const getClubConclusions = cache(async (team: SelectedTeam): Promise<Conclusion[]> => {
  try {
    if (team.isBoca) return await bocaConclusions();
    const [data, clubs] = await Promise.all([getClubPlayerData(team), getLeagueClubs(team)]);
    if (!data) return [];
    // Goles por tipo (cabeza, pelota parada, contraataque, de afuera) desde los remates, si hay crudo privado.
    const byType = await getClubShotGoals(
      team.uid,
      data.matches.map((m) => ({ id: String(m.matchId), date: m.date })),
    );
    return computeConclusions(RULES, {
      matches: data.matches.map((m) => ({ ...m, stats: { ...byType.get(String(m.matchId)), ...m.stats } })),
      clubs: clubs.ok ? clubs.data : [],
      lines: data.lines,
      isCup,
    });
  } catch (cause) {
    console.error('PEL-ARC-001 conclusiones:', cause);
    return [];
  }
});
