// El equipo frente a su liga (9.5): filas «Promedio de la liga» y «<equipo> vs liga (percentil)».
// Boca: StrikerAPI (`club_season_stat`) da promedios por partido de los 30 clubes de la Liga Profesional.
// El resto: los mismos promedios armados con los partidos de toda su liga del archivo abierto
// (`clubRowsFromMatches`). Vallas invictas, partidos sin marcar y rojas van como totales y se pasan a
// porcentaje o a promedio con los partidos jugados.

import { rankAndPercentile } from './catalog';

export interface ClubRow {
  team: string;
  stats: Record<string, number>;
}

type Rule = { key: string } | { key: string; perGames: 'pct' | 'avg' };

// Estadística del equipo en el catálogo -> clave de la tabla de la liga.
const LEAGUE_KEYS: Record<string, Rule> = {
  eq_goles_favor: { key: 'goals_for' },
  eq_goles_contra: { key: 'goals_against' },
  eq_remates: { key: 'shots_for' },
  eq_remates_arco: { key: 'shots_on_target_for' },
  eq_remates_contra: { key: 'shots_against' },
  eq_remates_arco_contra: { key: 'shots_on_target_against' },
  eq_xg: { key: 'xg_for' },
  eq_xg_contra: { key: 'xg_against' },
  eq_posesion: { key: 'possession_pct' },
  eq_pases: { key: 'passes' },
  eq_pct_pases: { key: 'pass_accuracy_pct' },
  eq_corners: { key: 'corners' },
  eq_faltas: { key: 'fouls' },
  eq_amarillas: { key: 'yellow_cards' },
  eq_entradas: { key: 'tackles' },
  eq_intercepciones: { key: 'interceptions' },
  eq_pct_vallas: { key: 'clean_sheets', perGames: 'pct' },
  eq_pct_sin_marcar: { key: 'failed_to_score', perGames: 'pct' },
  eq_rojas: { key: 'red_cards_total', perGames: 'avg' },
};

/** true si la liga tiene esta estadística: sin valor, su fila muestra n/d en lugar de desaparecer. */
export const hasLeagueStat = (statId: string) => statId in LEAGUE_KEYS;

function value(row: ClubRow, rule: Rule): number | null {
  const raw = row.stats[rule.key];
  if (raw === undefined) return null;
  if (!('perGames' in rule)) return raw;
  const games = row.stats.games;
  if (!games) return null;
  return rule.perGames === 'pct' ? (raw / games) * 100 : raw / games;
}

/** Promedio por partido de la liga y percentil del equipo entre los clubes; null si no hay dato. */
export function leagueComparison(
  statId: string,
  higherIsBetter: boolean,
  clubs: readonly ClubRow[],
  teamName: string,
): { average: number; teamPercentile: number | null } | null {
  const rule = LEAGUE_KEYS[statId];
  if (!rule) return null;
  const values = clubs.map((c) => value(c, rule)).filter((v): v is number => v !== null);
  if (values.length === 0) return null;
  const wanted = teamName.toLocaleLowerCase('es-AR');
  const own = clubs.find((c) => c.team.toLocaleLowerCase('es-AR') === wanted);
  const ownValue = own ? value(own, rule) : null;
  return {
    average: values.reduce((a, b) => a + b, 0) / values.length,
    teamPercentile: ownValue === null ? null : rankAndPercentile(values, ownValue, higherIsBetter).percentile,
  };
}

// Clave por partido (`league_team_match`, la misma de Boca) -> clave de la tabla de la liga.
const AVERAGED: Record<string, string> = {
  goals_for: 'goals_for',
  goals_against: 'goals_against',
  shots_total: 'shots_for',
  shots_total_against: 'shots_against',
  shots_on_target: 'shots_on_target_for',
  shots_on_target_against: 'shots_on_target_against',
  possession_pct: 'possession_pct',
  corners: 'corners',
  fouls: 'fouls',
  yellow_cards: 'yellow_cards',
  // Del crudo privado (`league_team_match_adv`): solo con HF_TOKEN.
  xg: 'xg_for',
  xg_against: 'xg_against',
  passes: 'passes',
  tackles: 'tackles',
  interceptions: 'interceptions',
};
const TOTALS: Record<string, string> = {
  clean_sheets: 'clean_sheets',
  failed_to_score: 'failed_to_score',
  red_cards: 'red_cards_total',
};

/**
 * Filas de la liga como las de StrikerAPI, con los partidos de todos sus clubes: promedio por partido
 * (solo de los partidos que traen el dato), totales donde la fuente da totales y `games`.
 */
export function clubRowsFromMatches(matches: readonly { team: string; stats: Record<string, number> }[]): ClubRow[] {
  const acc = new Map<string, { games: number; sums: Record<string, number>; counts: Record<string, number> }>();
  for (const m of matches) {
    const a = acc.get(m.team) ?? { games: 0, sums: {}, counts: {} };
    a.games += 1;
    // Precisión de pase como suma sobre suma, solo con los partidos que traen los dos datos.
    const { passes, passes_accurate: accurate } = m.stats;
    if (passes !== undefined && accurate !== undefined) {
      a.sums.pass_total = (a.sums.pass_total ?? 0) + passes;
      a.sums.pass_accurate = (a.sums.pass_accurate ?? 0) + accurate;
    }
    for (const key of [...Object.keys(AVERAGED), ...Object.keys(TOTALS)]) {
      const v = m.stats[key];
      if (v === undefined) continue;
      a.sums[key] = (a.sums[key] ?? 0) + v;
      a.counts[key] = (a.counts[key] ?? 0) + 1;
    }
    acc.set(m.team, a);
  }
  return [...acc].map(([team, a]) => {
    const stats: Record<string, number> = { games: a.games };
    for (const [key, out] of Object.entries(AVERAGED)) {
      const n = a.counts[key];
      if (n) stats[out] = (a.sums[key] ?? 0) / n;
    }
    for (const [key, out] of Object.entries(TOTALS)) {
      if (a.counts[key]) stats[out] = a.sums[key] ?? 0;
    }
    if (a.sums.pass_total) stats.pass_accuracy_pct = ((a.sums.pass_accurate ?? 0) / a.sums.pass_total) * 100;
    return { team, stats };
  });
}
