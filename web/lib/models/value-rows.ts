import type { CoefRow, ValueRow } from '@/lib/data/models';
import type { Id } from '@/lib/team-cookie';

import { ols, tCrit } from './inference';
import { pearson } from './probability';

// Valor para los clubes sin el modelo propio: el valor esperado de toda la liga (league_market_value,
// fuera de muestra por validación cruzada) con la forma de Boca. Lo que el archivo trae (contrato,
// extranjero, rango, aportes) se usa tal cual; lo que no, se calcula acá con la misma cuenta que
// pipeline/market_value.py o queda vacío para que la interfaz muestre su vacío.

export interface LeagueValue {
  name: string;
  team: string;
  position: string | null;
  age: number | null;
  value: number | null;
  predicted: number | null;
  gapPct: number | null;
  contractYears?: number | null;
  foreign?: boolean | null;
  low?: number | null;
  high?: number | null;
  clubRest?: number | null;
  /** Aporte de cada variable frente al jugador promedio, como lo exporta el pipeline. */
  effects?: Record<string, number>;
  average?: number | null;
  market?: number | null;
}

export interface ValueExtra {
  playerId: Id;
  performance: Record<string, number | null>;
  history?: { date: string; value: number }[];
}

const N_COMPARABLES = 6;
const MIN_SIGMA = 10; // jugadores con real y esperado para estimar la dispersión del rango
const MIN_ADJUST = 10; // como MIN_ADJUST de pipeline/market_value.py
const Z95 = 1.96;
const POSITIONS = ['Defensor', 'Mediocampista', 'Delantero'] as const; // el arquero es la referencia
const positive = (v: number | null | undefined): v is number => typeof v === 'number' && v > 0;
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Variables de la regresión de un jugador (las que se conocen): edad, posición, contrato, extranjero y club. */
export function featuresOf(v: LeagueValue, clubRest: number | null): Record<string, number> {
  const f: Record<string, number> = {};
  if (v.age !== null) {
    f.edad = v.age;
    f.edad2 = v.age * v.age;
  }
  if (v.position !== null) for (const p of POSITIONS) f[p.toLowerCase()] = v.position === p ? 1 : 0;
  if (typeof v.contractYears === 'number') f.contrato = v.contractYears;
  if (typeof v.foreign === 'boolean') f.extranjero = v.foreign ? 1 : 0;
  if (clubRest !== null) f.ln_club = Math.log(Math.max(clubRest, 1e6));
  return f;
}

/** Suma del valor de cada club: el resto del plantel de un jugador es eso menos él. */
function clubTotals(league: readonly LeagueValue[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const v of league) if (positive(v.value)) out.set(v.team, (out.get(v.team) ?? 0) + v.value);
  return out;
}

const restOf = (v: LeagueValue, totals: Map<string, number>) =>
  v.clubRest ?? (totals.has(v.team) ? (totals.get(v.team) ?? 0) - (v.value ?? 0) : null);

/** Media de cada variable en la liga (los jugadores con valor que la tienen). */
export function leagueMeans(league: readonly LeagueValue[]): Record<string, number> {
  const totals = clubTotals(league);
  const acc = new Map<string, number[]>();
  for (const v of league) {
    if (!positive(v.value)) continue;
    for (const [k, x] of Object.entries(featuresOf(v, restOf(v, totals)))) acc.set(k, [...(acc.get(k) ?? []), x]);
  }
  return Object.fromEntries([...acc].map(([k, xs]) => [k, avg(xs)]));
}

/** Desvío de ln(real / esperado) en la liga: con residuos de validación cruzada, el ancho del rango del 95 %. */
export function residualSigma(league: readonly LeagueValue[]): number | null {
  const res = league.flatMap((v) =>
    positive(v.value) && positive(v.predicted) ? [Math.log(v.value / v.predicted)] : [],
  );
  if (res.length < MIN_SIGMA) return null;
  const m = avg(res);
  return Math.sqrt(res.reduce((s, r) => s + (r - m) ** 2, 0) / (res.length - 1));
}

/**
 * Aporte de cada variable frente al jugador promedio: e^(β·(x − x̄)) − 1 (edad y edad² juntas, como
 * pipeline/market_value.py). Solo las variables con coeficiente y dato del jugador.
 */
export function effectsOf(
  features: Record<string, number>,
  coefs: readonly CoefRow[],
  means: Record<string, number>,
): Record<string, number> {
  const b = new Map(coefs.map((c) => [c.feature, c.coef]));
  const term = (k: string) =>
    b.has(k) && features[k] !== undefined && means[k] !== undefined
      ? (b.get(k) ?? 0) * ((features[k] ?? 0) - (means[k] ?? 0))
      : null;
  const out: Record<string, number> = {};
  const age = [term('edad'), term('edad2')];
  if (age[0] !== null) out.edad = Math.exp((age[0] ?? 0) + (age[1] ?? 0)) - 1;
  for (const k of ['defensor', 'mediocampista', 'delantero', 'contrato', 'extranjero', 'ln_club']) {
    const t = term(k);
    if (t !== null) out[k] = Math.exp(t) - 1;
  }
  return out;
}

/** Filas del club, con comparables de otros clubes de la liga como en pipeline/market_value.py. */
export function clubValueRows(
  league: readonly LeagueValue[],
  isMine: (team: string) => boolean,
  extra: (v: LeagueValue) => ValueExtra,
  model: { coefs?: readonly CoefRow[]; means?: Record<string, number> } = {},
): ValueRow[] {
  const totals = clubTotals(league);
  const sigma = residualSigma(league);
  const logs = league.flatMap((v) => (positive(v.value) ? [Math.log(v.value)] : []));
  // Con intercepto, exp(β·x̄) es exp(media de ln valor): el jugador promedio de la liga.
  const average = logs.length ? Math.exp(avg(logs)) : null;
  const means = model.means ?? leagueMeans(league);
  return league
    .filter((v) => isMine(v.team) && positive(v.value))
    .map((v) => {
      const { playerId, performance, history = [] } = extra(v);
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
      const clubRest = restOf(v, totals);
      const features = featuresOf(v, clubRest);
      const exported = v.effects && Object.keys(v.effects).length ? v.effects : null;
      const band = (z: number) => (positive(v.predicted) && sigma !== null ? v.predicted * Math.exp(z * sigma) : null);
      return {
        playerId,
        name: v.name,
        position: v.position,
        actual: v.value,
        predicted: v.predicted,
        low: v.low ?? band(-Z95),
        high: v.high ?? band(Z95),
        residualPct:
          v.gapPct ?? (positive(v.predicted) ? (((v.value as number) - v.predicted) / v.predicted) * 100 : null),
        features,
        detail: {
          average: v.average ?? average,
          // La regresión de liga no corrige por rendimiento: el esperado es «solo por sus papeles».
          market: v.market ?? v.predicted,
          effects: exported ?? (model.coefs?.length ? effectsOf(features, model.coefs, means) : {}),
          age: v.age,
          contractYears: v.contractYears ?? null,
          foreign: v.foreign ?? null,
          clubRest,
          performance,
          comparables,
          history,
        },
      };
    });
}

/**
 * Segundo paso del modelo (pipeline/market_value.py): residuo ln = a + b · índice de rendimiento con los
 * jugadores del club; corre el esperado, el rango y la diferencia y suma el efecto «rendimiento».
 * Con menos de 10 jugadores con índice, las filas quedan como estaban y el ajuste es null.
 */
export function performanceAdjust(rows: readonly ValueRow[]): {
  rows: ValueRow[];
  adjust: { a: number; b: number; p_value: number; r2: number; n: number } | null;
} {
  const pairs = rows.flatMap((r) => {
    const idx = r.detail.performance.rendimiento_indice;
    return positive(r.actual) && positive(r.predicted) && typeof idx === 'number'
      ? [{ res: Math.log(r.actual / r.predicted), idx }]
      : [];
  });
  const fit =
    pairs.length >= MIN_ADJUST
      ? ols(
          pairs.map((p) => [p.idx]),
          pairs.map((p) => p.res),
          ['indice'],
        )
      : null;
  if (!fit) return { rows: [...rows], adjust: null };
  const [a = 0, b = 0] = fit.beta;
  const adjust = { a, b, p_value: fit.p[1] ?? 1, r2: fit.r2, n: fit.n };
  return {
    adjust,
    rows: rows.map((r) => {
      const idx = r.detail.performance.rendimiento_indice;
      if (typeof idx !== 'number' || !positive(r.predicted)) return r;
      const k = Math.exp(a + b * idx);
      const predicted = r.predicted * k;
      return {
        ...r,
        predicted,
        low: r.low === null ? null : r.low * k,
        high: r.high === null ? null : r.high * k,
        residualPct: positive(r.actual) ? ((r.actual - predicted) / predicted) * 100 : r.residualPct,
        detail: { ...r.detail, effects: { ...r.detail.effects, rendimiento: k - 1 } },
      };
    }),
  };
}

/**
 * Respaldo de la curva de edad cuando la liga no publica sus coeficientes: ln(valor) = β₀ + β₁·edad + β₂·edad²
 * con todos los jugadores de la liga con valor y edad. Vacío con menos de 20.
 */
export function ageCurveCoefs(league: readonly LeagueValue[]): CoefRow[] {
  const ok = league.filter((v) => positive(v.value) && v.age !== null);
  if (ok.length < 20) return [];
  const fit = ols(
    ok.map((v) => [v.age as number, (v.age as number) ** 2]),
    ok.map((v) => Math.log(v.value as number)),
    ['edad', 'edad2'],
  );
  if (!fit) return [];
  const t = tCrit(0.05, fit.n - fit.k - 1);
  return ['intercepto', 'edad', 'edad2'].map((feature, j) => ({
    feature,
    coef: fit.beta[j] ?? 0,
    stdErr: fit.se[j] ?? 0,
    t: fit.t[j] ?? 0,
    p: fit.p[j] ?? 1,
    low: (fit.beta[j] ?? 0) - t * (fit.se[j] ?? 0),
    high: (fit.beta[j] ?? 0) + t * (fit.se[j] ?? 0),
  }));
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
