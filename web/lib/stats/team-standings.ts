// Tablas de posiciones de la liga de un club para la sección de Equipo: la anual primero, después el
// torneo en curso y sus zonas, y Promedios al final.

import { annualTable, annualTableName, type StandingLike } from './standings';

export interface StandingRowView extends StandingLike {
  /** Promedio de puntos (solo la tabla de Promedios). */
  average: number | null;
  /** La fila es del club elegido (por nombre, nombre corto o alias). */
  mine: boolean;
}

export interface TeamStanding {
  name: string;
  /** Tabla anual: publicada por la fuente o la suma de Apertura y Clausura. */
  annual: boolean;
  rows: StandingRowView[];
}

/** Nombre sin tildes ni mayúsculas, como `norm` del archivo: las fuentes escriben distinto a los clubes. */
export const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const isAverages = (name: string) => plain(name).startsWith('promedios');
// En el año van Apertura, Intermedio y Clausura: el torneo más reciente va primero.
const RECENCY = ['clausura', 'intermedio', 'apertura'];
const recency = (name: string) => {
  const i = RECENCY.findIndex((t) => plain(name).includes(t));
  return i < 0 ? RECENCY.length : i;
};

/**
 * Las tablas de la liga del club (filas de una sola liga): la anual entera, las del año donde está el
 * club (el torneo más reciente con partidos primero, sus zonas juntas) y Promedios al final.
 */
export function orderStandings(
  rows: readonly (StandingLike & { average?: number | null })[],
  isMine: (team: string) => boolean,
): TeamStanding[] {
  const view = (r: StandingLike & { average?: number | null }): StandingRowView => ({
    ...r,
    average: r.average ?? null,
    mine: isMine(r.team_name),
  });
  const byName = new Map<string, StandingRowView[]>();
  for (const r of rows) byName.set(r.table_name, [...(byName.get(r.table_name) ?? []), view(r)]);
  const sorted = (t: StandingRowView[]) => t.toSorted((a, b) => (a.rank ?? 99) - (b.rank ?? 99));

  const annualName = annualTableName([...byName.keys()]);
  const annual = annualTable(rows);
  const out: TeamStanding[] = annual
    ? [{ name: annualName ?? 'Tabla Anual', annual: true, rows: annual.map(view) }]
    : [];
  const others = [...byName]
    .filter(([name, t]) => name !== annualName && t.some((r) => r.mine))
    .map(([name, t]) => ({ name, annual: false, rows: sorted(t) }));
  const played = (t: TeamStanding) => t.rows.some((r) => (r.played ?? 0) > 0);
  out.push(
    ...others
      .filter((t) => !isAverages(t.name))
      .toSorted((a, b) => Number(played(b)) - Number(played(a)) || recency(a.name) - recency(b.name)),
    ...others.filter((t) => isAverages(t.name)),
  );
  return out;
}

/**
 * Puesto del club por competición de sus partidos (`<liga>` o `<liga>-<torneo>`) y en la anual
 * ('todas'): en un torneo, la primera tabla de ese torneo donde está (su zona); sin torneo, la anual.
 */
export function positionsByCompetition(
  league: string,
  codes: readonly string[],
  tables: readonly TeamStanding[],
): Record<string, number> {
  const rankIn = (t: TeamStanding | undefined) => t?.rows.find((r) => r.mine)?.rank ?? null;
  const annual = rankIn(tables.find((t) => t.annual));
  const out: Record<string, number> = {};
  if (annual !== null) out.todas = annual;
  for (const code of new Set(codes)) {
    if (code !== league && !code.startsWith(`${league}-`)) continue;
    const tournament = code.slice(league.length + 1);
    const rank = tournament
      ? rankIn(
          tables.find(
            (t) =>
              !t.annual &&
              !isAverages(t.name) &&
              plain(t.name)
                .replace(/[^a-z0-9]+/g, '-')
                .includes(tournament),
          ),
        )
      : annual;
    if (rank !== null) out[code] = rank;
  }
  return out;
}
