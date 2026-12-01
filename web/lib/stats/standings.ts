// Tabla anual de una liga (Promiedos, Wikipedia): cada fuente la llama distinto y algunas no la publican.

export interface StandingLike {
  table_name: string;
  rank: number | null;
  team_name: string;
  played: number | null;
  won: number | null;
  drawn: number | null;
  lost: number | null;
  goals_for: number | null;
  goals_against: number | null;
  points: number | null;
}

// «Tabla Anual - Tabla Anual» (Argentina, Uruguay, Paraguay), «Reclasificación - Tabla Anual» (Colombia),
// «Tabla acumulada» (Perú, Ecuador, Bolivia, Venezuela) y «Tabla general» (Brasil B).
const ANNUAL = ['tabla anual', 'acumulada', 'tabla general'];
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const isAverages = (name: string) => plain(name).startsWith('promedios');

/** Nombre de la tabla anual entre las de una liga; null si la liga no tiene una (zonas sin cruce). */
export function annualTableName(names: readonly string[]): string | null {
  const tables = [...new Set(names)].filter((n) => !isAverages(n)).toSorted();
  const named = tables.find((n) => ANNUAL.some((h) => plain(n).includes(h)));
  if (named) return named;
  // Un solo torneo en el año («Temporada Regular»): la tabla de la liga es la anual.
  return tables.length === 1 ? (tables[0] ?? null) : null;
}

const num = (v: number | null) => v ?? 0;

/**
 * La tabla anual de una liga (filas de una sola liga): la que publica la fuente o, si solo hay
 * Apertura y Clausura (con o sin zonas), su suma, como la arma Promiedos para Argentina. Ordenada por
 * puntos, diferencia de gol y goles a favor. null si no hay forma de armarla.
 */
export function annualTable(rows: readonly StandingLike[]): StandingLike[] | null {
  const name = annualTableName(rows.map((r) => r.table_name));
  if (name !== null) {
    return rows.filter((r) => r.table_name === name).toSorted((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  }
  const halves = rows.filter((r) => /^(apertura|clausura)\b/.test(plain(r.table_name)));
  const tournaments = new Set(halves.map((r) => plain(r.table_name).split(' ')[0]));
  if (tournaments.size < 2) return null;
  const sum = new Map<string, StandingLike>();
  for (const r of halves) {
    const key = plain(r.team_name);
    const acc = sum.get(key) ?? {
      table_name: 'Tabla Anual',
      rank: null,
      team_name: r.team_name,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      goals_for: 0,
      goals_against: 0,
      points: 0,
    };
    for (const k of ['played', 'won', 'drawn', 'lost', 'goals_for', 'goals_against', 'points'] as const) {
      acc[k] = num(acc[k]) + num(r[k]);
    }
    sum.set(key, acc);
  }
  const gd = (r: StandingLike) => num(r.goals_for) - num(r.goals_against);
  return [...sum.values()]
    .toSorted((a, b) => num(b.points) - num(a.points) || gd(b) - gd(a) || num(b.goals_for) - num(a.goals_for))
    .map((r, i) => ({ ...r, rank: i + 1 }));
}
