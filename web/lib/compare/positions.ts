// Posición habitual de un jugador de cualquier club desde la planilla de Promiedos (`formation_position` de
// `league_player_line`), con la misma regla y el mismo mapeo que `api.player_position` de Boca.

import type { PlayerPosition } from '@/lib/compare/compare';
import type { Id } from '@/lib/team-cookie';

// shortcut: copia de core.position_zone_map (supabase/migrations/20261028140000_stage7_compare.sql y
// 20261028150000_stage7_positions.sql); la web de los demás clubes no lee Supabase. Si la tabla cambia,
// cambiar acá, o exportarla al Parquet y leerla de ahí.
const ZONES: Readonly<Record<string, { zone: string; lane: string | null; role: string }>> = {
  Arquero: { zone: 'Arco', lane: 'centro', role: 'Arquero' },
  'Defensa Central': { zone: 'Defensa', lane: 'centro', role: 'Central' },
  'Defensa Lateral Derecho': { zone: 'Defensa', lane: 'derecha', role: 'Lateral derecho' },
  'Defensa Lateral Izquierdo': { zone: 'Defensa', lane: 'izquierda', role: 'Lateral izquierdo' },
  'Centrocampista defensivo': { zone: 'Mediocampo', lane: 'centro', role: 'Mediocampista defensivo' },
  'Mediocampista Central': { zone: 'Mediocampo', lane: 'centro', role: 'Mediocampista central' },
  'Mediocampista Ofensivo': { zone: 'Mediocampo', lane: 'centro', role: 'Mediocampista ofensivo' },
  'Volante Izquierdo': { zone: 'Mediocampo', lane: 'izquierda', role: 'Volante por izquierda' },
  'Volante Derecho': { zone: 'Mediocampo', lane: 'derecha', role: 'Volante por derecha' },
  'Delantero Derecho': { zone: 'Ataque', lane: 'derecha', role: 'Extremo' },
  'Delantero Izquierdo': { zone: 'Ataque', lane: 'izquierda', role: 'Extremo' },
  'Centro Delantero': { zone: 'Ataque', lane: 'centro', role: 'Delantero centro' },
  Defensor: { zone: 'Defensa', lane: null, role: 'Defensor' },
  Mediocampista: { zone: 'Mediocampo', lane: null, role: 'Mediocampista' },
  Delantero: { zone: 'Ataque', lane: null, role: 'Delantero' },
};

/**
 * Posición habitual: la que más repitió de titular, después la de más partidos, después la primera en
 * orden alfabético (como `api.player_position`). Sin posición del partido, la línea del plantel (nivel
 * 'linea'), con su zona del mismo mapeo.
 */
export function usualPosition(
  playerId: Id,
  games: readonly { position: string | null; started: boolean }[],
  line: string | null,
): PlayerPosition | null {
  const counts = new Map<string, { starts: number; games: number }>();
  for (const g of games) {
    if (!g.position) continue;
    const c = counts.get(g.position) ?? { starts: 0, games: 0 };
    counts.set(g.position, { starts: c.starts + (g.started ? 1 : 0), games: c.games + 1 });
  }
  const best = [...counts].toSorted(
    ([pa, a], [pb, b]) => b.starts - a.starts || b.games - a.games || pa.localeCompare(pb),
  )[0]?.[0];
  const raw = best ?? line;
  if (raw === null) return null;
  const z = ZONES[raw];
  return {
    playerId,
    positionRaw: raw,
    zone: z?.zone ?? null,
    lane: z?.lane ?? null,
    role: z?.role ?? null,
    level: best === undefined ? 'linea' : 'posicion',
  };
}
