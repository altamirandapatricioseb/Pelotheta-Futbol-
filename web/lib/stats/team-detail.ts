// Estadística desglosada (9.8) calculada con los partidos ya cargados: el mismo resultado que las
// funciones `api.stat_series` y `api.stat_windows` de Supabase (supabase/migrations/…_stage7_stat_series_keys.sql
// y …_stage6_desglosada.sql), para cualquier club y para un rival o un árbitro.

import type { Id } from '@/lib/team-cookie';

import { aggregateRows, type StatDef } from './catalog';

export interface SeriesPoint {
  matchId: Id;
  date: string;
  competitionCode: string;
  competition: string;
  opponent: string;
  home: boolean;
  result: string;
  goalsFor: number;
  goalsAgainst: number;
  value: number | null;
}

export interface StatWindow {
  key: string;
  label: string;
  order: number;
  n: number;
  value: number | null;
  total: number | null;
  best: number | null;
  worst: number | null;
  delta: number | null;
}

/** Lo que hace falta de cada partido: los de Equipo y las líneas de un jugador tienen esta forma. */
export interface DetailRow {
  matchId: Id;
  date: string;
  competitionCode: string;
  competitionName: string;
  opponent: string;
  home: boolean;
  goalsFor: number;
  goalsAgainst: number;
  stats: Record<string, number>;
}

// Numerador y denominador por partido: las ventanas de un cociente suman arriba y abajo.
interface Point extends SeriesPoint {
  num: number | null;
  den: number | null;
}
const RESULT_WINDOW: Record<string, [string, number]> = {
  G: ['En victorias', 40],
  E: ['En empates', 41],
  P: ['En derrotas', 42],
};

const resultOf = (gf: number, ga: number) => (gf > ga ? 'G' : gf === ga ? 'E' : 'P');
const DAYS = [7, 14, 30, 60, 90];
const month = (iso: string) => iso.slice(0, 7);
const previousMonth = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  const d = new Date(Date.UTC(y ?? 0, (m ?? 1) - 2, 1));
  return d.toISOString().slice(0, 7);
};

/** Serie partido a partido y ventanas de tiempo de una estadística, como las funciones de Supabase. */
export function statDetail(
  rows: readonly DetailRow[],
  stat: StatDef,
  byId: ReadonlyMap<string, StatDef>,
): { series: SeriesPoint[]; windows: StatWindow[] } {
  const a = byId.get(stat.arg1)?.arg1;
  const b = byId.get(stat.arg2)?.arg1;
  const points: Point[] = rows
    .toSorted((x, y) => x.date.localeCompare(y.date))
    .map((r) => {
      const ratio = stat.rule === 'cociente' && a && b;
      return {
        matchId: r.matchId,
        date: r.date,
        competitionCode: r.competitionCode,
        competition: r.competitionName,
        opponent: r.opponent,
        home: r.home,
        result: resultOf(r.goalsFor, r.goalsAgainst),
        goalsFor: r.goalsFor,
        goalsAgainst: r.goalsAgainst,
        value: aggregateRows([r], stat, byId),
        num: ratio ? (r.stats[a] ?? null) : null,
        den: ratio ? (r.stats[b] ?? null) : null,
      };
    });
  const series = points.map((p): SeriesPoint => ({
    matchId: p.matchId,
    date: p.date,
    competitionCode: p.competitionCode,
    competition: p.competition,
    opponent: p.opponent,
    home: p.home,
    result: p.result,
    goalsFor: p.goalsFor,
    goalsAgainst: p.goalsAgainst,
    value: p.value,
  }));
  return { series, windows: statWindows(points, stat) };
}

function statWindows(points: readonly Point[], stat: StatDef): StatWindow[] {
  // Las ventanas solo cuentan los partidos con dato; las de días van hacia atrás desde el último.
  const s = points.filter((p) => p.value !== null).toReversed();
  const last = s[0]?.date;
  if (last === undefined) return [];
  const lastMs = Date.parse(last);
  const groups = new Map<string, { label: string; order: number; ps: Point[] }>();
  const add = (key: string, label: string, order: number, p: Point) => {
    const g = groups.get(key) ?? { label, order, ps: [] };
    g.ps.push(p);
    groups.set(key, g);
  };
  s.forEach((p, i) => {
    if (i < 1) add('u1', 'Último partido', 1, p);
    if (i < 3) add('u3', 'Últimos 3 partidos', 2, p);
    if (i < 5) add('u5', 'Últimos 5 partidos', 3, p);
    if (i < 10) add('u10', 'Últimos 10 partidos', 4, p);
    DAYS.forEach((days, k) => {
      if (Date.parse(p.date) > lastMs - days * 86_400_000)
        add(`d${String(days)}`, `Últimos ${String(days)} días`, 5 + k, p);
    });
    if (month(p.date) === month(last)) add('mes', 'Mes en curso', 10, p);
    if (month(p.date) === previousMonth(last)) add('mes_anterior', 'Mes anterior', 11, p);
    add('temporada', 'Temporada', 12, p);
    add(`comp:${p.competitionCode}`, p.competition, 20, p);
    add(p.home ? 'local' : 'visitante', p.home ? 'Local' : 'Visitante', p.home ? 30 : 31, p);
    const [label, order] = RESULT_WINDOW[p.result] ?? ['En derrotas', 42];
    add(`res:${p.result}`, label, order, p);
    add(`rival:${p.opponent}`, p.opponent, 50, p);
  });

  const sum = (xs: readonly number[]) => xs.reduce((x, y) => x + y, 0);
  const aggregate = (ps: readonly Point[]) => {
    const values = ps.map((p) => p.value ?? 0);
    let value: number | null;
    if (stat.rule === 'cociente') {
      const den = sum(ps.map((p) => p.den ?? 0));
      value = den !== 0 ? (sum(ps.map((p) => p.num ?? 0)) / den) * stat.factor : null;
    } else {
      value = sum(values) / values.length;
    }
    return {
      value,
      total: ['suma', 'diferencia', 'adicion'].includes(stat.rule) ? sum(values) : null,
      best: stat.higherIsBetter ? Math.max(...values) : Math.min(...values),
      worst: stat.higherIsBetter ? Math.min(...values) : Math.max(...values),
    };
  };
  const season = aggregate(groups.get('temporada')?.ps ?? []).value;
  return [...groups]
    .filter(([key, g]) => !(key.startsWith('rival:') && g.ps.length < 2))
    .map(([key, g]) => {
      const agg = aggregate(g.ps);
      return {
        key,
        label: g.label,
        order: g.order,
        n: g.ps.length,
        ...agg,
        delta: agg.value !== null && season !== null ? agg.value - season : null,
      };
    })
    .toSorted((x, y) => x.order - y.order || x.label.localeCompare(y.label, 'es'));
}
