import type { ValueRow } from '@/lib/data/models';
import type { Id } from '@/lib/team-cookie';

import { pearson } from './probability';

// Valor para los clubes sin el modelo propio: el valor esperado de toda la liga (league_market_value,
// fuera de muestra por validación cruzada) con la forma de Boca. Lo que el archivo no trae (rango,
// aporte de cada variable, contrato, historial) queda vacío para que la interfaz muestre su vacío.

export interface LeagueValue {
  name: string;
  team: string;
  position: string | null;
  age: number | null;
  value: number | null;
  predicted: number | null;
  gapPct: number | null;
}

const N_COMPARABLES = 6;
const positive = (v: number | null): v is number => v !== null && v > 0;

/** Filas del club, con comparables de otros clubes de la liga como en pipeline/market_value.py. */
export function clubValueRows(
  league: readonly LeagueValue[],
  isMine: (team: string) => boolean,
  extra: (v: LeagueValue) => { playerId: Id; performance: Record<string, number | null> },
): ValueRow[] {
  return league
    .filter((v) => isMine(v.team) && positive(v.value))
    .map((v) => {
      const { playerId, performance } = extra(v);
      const yHat = positive(v.predicted) ? Math.log(v.predicted) : null;
      // Misma posición, edad parecida y valor real cerca de lo que el modelo espera para él.
      const closeness = (q: LeagueValue) =>
        Math.abs((q.age ?? 0) - (v.age ?? 0)) / 3 + Math.abs(Math.log(q.value as number) - (yHat as number));
      const comparables =
        yHat === null
          ? []
          : league
              .filter((q) => !isMine(q.team) && q.position === v.position && positive(q.value))
              .sort((a, b) => closeness(a) - closeness(b))
              .slice(0, N_COMPARABLES)
              .map((q) => ({ name: q.name, team: q.team, age: q.age, value: q.value }));
      return {
        playerId,
        name: v.name,
        position: v.position,
        actual: v.value,
        predicted: v.predicted,
        low: null,
        high: null,
        residualPct: v.gapPct,
        features: {},
        detail: {
          average: null,
          market: null,
          effects: {},
          age: v.age,
          contractYears: null,
          foreign: null,
          clubRest: null,
          performance,
          comparables,
          history: [],
        },
      };
    });
}

/** Error y prueba de rendimiento medidos sobre los jugadores del club (no los de otro equipo). */
export function clubValueMetrics(rows: readonly ValueRow[]) {
  const priced = rows.filter((r) => positive(r.actual) && positive(r.predicted));
  const ape = priced
    .map((r) => Math.abs((r.predicted as number) / (r.actual as number) - 1) * 100)
    .sort((a, b) => a - b);
  const mid = Math.floor(ape.length / 2);
  const median = ape.length
    ? ape.length % 2
      ? ape[mid]
      : ((ape[mid - 1] as number) + (ape[mid] as number)) / 2
    : null;
  const pairs = priced.flatMap((r) => {
    const idx = r.detail.performance.rendimiento_indice;
    return typeof idx === 'number'
      ? [[Math.log(r.actual as number) - Math.log(r.predicted as number), idx] as const]
      : [];
  });
  const test =
    pairs.length >= 6
      ? pearson(
          pairs.map((p) => p[0]),
          pairs.map((p) => p[1]),
        )
      : null;
  return {
    median_ape_oos: median ?? null,
    mean_ape_oos: ape.length ? ape.reduce((a, b) => a + b, 0) / ape.length : null,
    performance_test: test ? { r: test.r, n: test.n, t: test.t, p_value: test.p } : null,
    performance_adjust: null,
    n_oos: ape.length,
  };
}
