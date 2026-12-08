import type { Cell, Sheet } from '@/lib/export/xlsx';
import { playerValue, type PlayerRow, type StatDef } from '@/lib/stats/catalog';

// Hojas del libro de un club con las mismas que el libro de Boca (pipeline/excel.py) que se pueden
// escribir como datos: Índice, Metadatos, Tabla maestra, Catálogo, Comparación y Percentiles.

const LINES = ['Arquero', 'Defensor', 'Mediocampista', 'Delantero'] as const;
const LINE_PLURAL: Record<(typeof LINES)[number], string> = {
  Arquero: 'arqueros',
  Defensor: 'defensores',
  Mediocampista: 'mediocampistas',
  Delantero: 'delanteros',
};
const MIN_MINUTES = 450;

export const round = (v: number | string | null | undefined, d = 2): Cell =>
  typeof v === 'number' ? Math.round(v * 10 ** d) / 10 ** d : (v ?? null);

// Solo números: las de perfil devuelven texto y no entran en medias ni percentiles.
const num = (v: unknown): number[] => (typeof v === 'number' ? [v] : []);

/** Las del libro: todas las disponibles menos las de perfil y las que no tienen fuente. */
export const bookStats = (catalog: readonly StatDef[]) =>
  catalog.filter((s) => s.available && s.rule !== 'perfil' && s.rule !== 'nd');

/** Mínimo de minutos para medias y percentiles; en competiciones cortas, el 40 % del que más jugó. */
export const minMinutes = (players: readonly PlayerRow[]) =>
  Math.min(MIN_MINUTES, Math.floor(0.4 * Math.max(0, ...players.map((p) => p.minutes))));

/** Media cada 90 (cuando la estadística lo admite) de los que tienen el dato; null si nadie lo tiene. */
export function media(players: readonly PlayerRow[], stat: StatDef): number | null {
  const vals = players.flatMap((p) => num(playerValue(p, stat, true)));
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

/** Porcentaje del grupo que queda peor que el valor (100 = el mejor), como en pipeline/excel.py. */
export function percentile(values: readonly number[], value: number, higherIsBetter: boolean): number {
  if (!values.length) return 0;
  const worse = values.filter((v) => (higherIsBetter ? v < value : v > value)).length;
  const equal = values.filter((v) => v === value).length;
  return Math.round(((worse + equal / 2) / values.length) * 1000) / 10;
}

export function masterSheet(players: readonly PlayerRow[], stats: readonly StatDef[]): Sheet {
  return {
    name: 'Tabla maestra',
    boldRows: [0],
    rows: [
      ['Jugador', 'Línea', 'Partidos', 'Minutos', ...stats.map((s) => s.name + (s.estimated ? ' (est.)' : ''))],
      ...players.map((p): Cell[] => [
        p.name,
        p.position,
        p.matches,
        p.minutes,
        ...stats.map((s) => round(playerValue(p, s, true))),
      ]),
    ],
  };
}

export function catalogSheet(stats: readonly StatDef[]): Sheet {
  return {
    name: 'Catálogo',
    boldRows: [0],
    rows: [
      ['Estadística', 'Id', 'Grupo', 'Descripción', 'Fórmula', 'Unidad', 'Nivel', 'Más es mejor', 'Estimada', 'Fuente'],
      ...stats.map((s): Cell[] => [
        s.name,
        s.id,
        s.group,
        s.description,
        s.formula,
        s.unit,
        s.level,
        s.higherIsBetter ? 'Sí' : 'No',
        s.estimated ? 'Sí' : 'No',
        s.source.replaceAll('|', ', '),
      ]),
    ],
  };
}

/** Medias del equipo (sin arqueros) y de cada línea, por grupo de estadísticas. */
export function comparisonSheet(players: readonly PlayerRow[], stats: readonly StatDef[]): Sheet {
  const min = minMinutes(players);
  const eligible = players.filter((p) => p.minutes >= min);
  const refs: [string, PlayerRow[]][] = [
    ['Media del equipo (sin arqueros)', eligible.filter((p) => p.position !== 'Arquero')],
    ...LINES.map((l): [string, PlayerRow[]] => [
      `Media de ${LINE_PLURAL[l]}`,
      eligible.filter((p) => p.position === l),
    ]),
  ];
  const groups = new Map<string, StatDef[]>();
  for (const s of stats) groups.set(s.group || 'Otras', [...(groups.get(s.group || 'Otras') ?? []), s]);
  const rows: Cell[][] = [];
  const bold: number[] = [];
  for (const [group, list] of groups) {
    bold.push(rows.length, rows.length + 1);
    rows.push([group], ['Estadística', ...refs.map(([name]) => name)]);
    rows.push(...list.map((s): Cell[] => [s.name, ...refs.map(([, ps]) => round(media(ps, s)))]), []);
  }
  return { name: 'Comparación', rows, boldRows: bold };
}

/** Percentil de cada jugador con el mínimo de minutos, entre los del plantel (lo que usa el Comparador). */
export function percentileSheet(players: readonly PlayerRow[], stats: readonly StatDef[]): Sheet {
  const min = minMinutes(players);
  const eligible = players.filter((p) => p.minutes >= min);
  const values = new Map(stats.map((s) => [s.id, eligible.flatMap((p) => num(playerValue(p, s, true)))]));
  return {
    name: 'Percentiles',
    boldRows: [0],
    rows: [
      ['Jugador', 'Línea', 'Minutos', ...stats.map((s) => s.name)],
      ...eligible.map((p): Cell[] => [
        p.name,
        p.position,
        p.minutes,
        ...stats.map((s) => {
          const v = playerValue(p, s, true);
          return typeof v === 'number' ? percentile(values.get(s.id) ?? [], v, s.higherIsBetter) : null;
        }),
      ]),
    ],
  };
}

/** Índice al frente: cada hoja con lo que trae. */
export function indexSheet(sheets: readonly Sheet[], notes: Readonly<Record<string, string>>): Sheet {
  return {
    name: 'Índice',
    boldRows: [0],
    rows: [['Hoja', 'Contenido'], ...sheets.map((s): Cell[] => [s.name, notes[s.name] ?? ''])],
  };
}
