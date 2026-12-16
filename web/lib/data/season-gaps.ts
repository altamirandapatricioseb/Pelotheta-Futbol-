import { SEASON } from '@/lib/season';

// Qué le falta a cada temporada de una liga, según qué tablas publicó el pipeline. Un hueco es un dato
// que no encontramos: el selector de temporada lo marca con un punto rojo.
export type GapKey = 'resultados' | 'jugadores' | 'planteles' | 'incidencias';

export const GAP_LABELS: Record<GapKey, string> = {
  resultados: 'resultados',
  jugadores: 'jugadores',
  planteles: 'planteles',
  incidencias: 'incidencias',
};

const TABLES: Record<GapKey, readonly string[]> = {
  resultados: ['league_result'],
  jugadores: ['league_player_line', 'league_player_profile'],
  planteles: ['league_squad'],
  incidencias: ['league_match_event'],
};

const GAP_ORDER: GapKey[] = ['resultados', 'jugadores', 'planteles', 'incidencias'];

export interface ArchiveFile {
  ruta: string;
  tabla: string;
}

/** Temporadas de una liga, desde la primera con archivos hasta la en curso, con lo que les falta. Las que
 * están completas no aparecen. Pura: recibe el manifest ya leído. */
export function seasonGaps(
  files: readonly ArchiveFile[],
  league: string,
  current: number = SEASON,
): Record<number, GapKey[]> {
  const byYear = new Map<number, Set<string>>();
  for (const { ruta, tabla } of files) {
    const year = /temporada=(\d{4})/.exec(ruta)?.[1];
    if (!year || !ruta.includes(`liga=${league}/`)) continue;
    const tables = byYear.get(Number(year)) ?? new Set<string>();
    tables.add(tabla);
    byYear.set(Number(year), tables);
  }
  if (byYear.size === 0) return {};
  const first = Math.min(...byYear.keys());
  const gaps: Record<number, GapKey[]> = {};
  for (let year = first; year <= current; year++) {
    const have = byYear.get(year) ?? new Set<string>();
    const missing = GAP_ORDER.filter((key) => !TABLES[key].some((t) => have.has(t)));
    if (missing.length) gaps[year] = missing;
  }
  return gaps;
}

/** Texto para el punto rojo: qué falta esa temporada. */
export const gapText = (missing: readonly GapKey[]): string =>
  `Sin datos de ${missing.map((k) => GAP_LABELS[k]).join(', ')}`;
