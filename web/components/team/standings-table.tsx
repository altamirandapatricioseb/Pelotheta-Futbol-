import { NOT_AVAILABLE } from '@/lib/format';
import type { StandingRowView, TeamStanding } from '@/lib/stats/team-standings';

const cell = (v: number | null) => (v === null ? NOT_AVAILABLE : String(v));
const averageOf = (v: number | null) => (v === null ? NOT_AVAILABLE : v.toFixed(3).replace('.', ','));
const isAverages = (name: string) => name.toLowerCase().startsWith('promedios');

// Columnas de cada tabla: en Promedios la fuente no da G, E ni P, pero sí el promedio.
const COLUMNS: [string, string, (r: StandingRowView) => string][] = [
  ['PJ', 'Partidos jugados', (r) => cell(r.played)],
  ['G', 'Ganados', (r) => cell(r.won)],
  ['E', 'Empatados', (r) => cell(r.drawn)],
  ['P', 'Perdidos', (r) => cell(r.lost)],
  ['GF', 'Goles a favor', (r) => cell(r.goals_for)],
  ['GC', 'Goles en contra', (r) => cell(r.goals_against)],
  ['Pts', 'Puntos', (r) => cell(r.points)],
];
const AVERAGE_COLUMNS: typeof COLUMNS = [
  ['PJ', 'Partidos jugados', (r) => cell(r.played)],
  ['Pts', 'Puntos', (r) => cell(r.points)],
  ['Prom.', 'Promedio de puntos', (r) => averageOf(r.average)],
];

/**
 * Tablas de posiciones de la liga del equipo: la anual abierta y el resto (torneo en curso, zonas,
 * Promedios) plegadas. La fila del equipo va resaltada.
 */
export function StandingsTable({ tables, teamName }: { tables: TeamStanding[]; teamName: string }) {
  if (!tables.length) {
    return (
      <p className="text-sm text-muted">
        La liga de {teamName} no tiene tabla de posiciones en las fuentes abiertas (por ejemplo, si solo juega copas).
      </p>
    );
  }
  return (
    <div className="grid gap-3">
      {tables.map((t, i) => {
        const columns = isAverages(t.name) ? AVERAGE_COLUMNS : COLUMNS;
        // Promiedos repite grupo y tabla («Tabla Anual - Tabla Anual») y deja algunos en inglés («Relegation»).
        const name = t.name.replace(/ - (Tabla Anual|Relegation)$/i, '');
        const title = t.annual && !/anual/i.test(name) ? `Tabla anual · ${name}` : name;
        return (
          <details key={t.name} open={i === 0} className="grid gap-2">
            <summary className="cursor-pointer text-sm font-bold">{title}</summary>
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- región desplazable con nombre (axe) */}
            <div className="data-table-wrap" tabIndex={0} role="region" aria-label={`Posiciones: ${title}`}>
              <table className="data-table tabular">
                <caption className="sr-only">
                  Posiciones, {title}. La fila de {teamName} va resaltada.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Equipo</th>
                    {columns.map(([short, long]) => (
                      <th key={short} scope="col" title={long}>
                        {short}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.rows.map((r) => (
                    <tr
                      key={r.team_name}
                      aria-current={r.mine || undefined}
                      className={r.mine ? 'font-bold [&>*]:bg-[var(--color-row-selected)]' : undefined}
                    >
                      <td>{cell(r.rank)}</td>
                      <th scope="row" className="text-left">
                        {r.team_name}
                      </th>
                      {columns.map(([short, , value]) => (
                        <td key={short}>{value(r)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        );
      })}
    </div>
  );
}
