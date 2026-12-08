import type { StatTest } from '@/lib/data/models';

import { chi2Independence, pChi2, tCrit } from './inference';
import { poissonPmf } from './probability';

// Pruebas del panel «Probabilidad» para cualquier club, con los resultados de su liga: el mismo
// cálculo que pipeline/match_predictor.py (poisson_gof y stat_tests), así Boca y el resto se leen igual.

export interface Game {
  home: string;
  away: string;
  homeGoals: number;
  awayGoals: number;
}

export interface DatedGame extends Game {
  date: string;
}

const DAY = 86_400_000;
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/**
 * Partidos de varias fuentes sin repetir, en orden de fecha (como `dedupe_games` de pipeline/own_metrics.py):
 * mismo local y visitante a ±1 día es el mismo partido (una fuente fecha en hora local, otra en UTC).
 * Las primeras fuentes de `games` mandan.
 */
export function dedupeGames<T extends DatedGame>(games: readonly T[]): T[] {
  const seen = new Map<string, number[]>();
  const kept: T[] = [];
  for (const g of games) {
    const pair = `${plain(g.home)}|${plain(g.away)}`;
    const day = Date.parse(g.date.slice(0, 10));
    const days = seen.get(pair) ?? [];
    if (days.some((d) => Math.abs(d - day) <= DAY)) continue;
    seen.set(pair, [...days, day]);
    kept.push(g);
  }
  return kept.sort((a, b) => a.date.localeCompare(b.date));
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => sum(xs) / xs.length;
const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** Bondad de ajuste de una Poisson(λ = media); las clases del final se juntan hasta esperar 5 o más. */
export function poissonGof(goals: number[]) {
  const n = goals.length;
  const lambda = mean(goals);
  const ks = Array.from({ length: Math.max(...goals) + 1 }, (_, k) => k);
  const observed = ks.map((k) => goals.filter((g) => g === k).length);
  const expected = ks.map((k) => n * poissonPmf(k, lambda));
  // La última clase se lleva la cola P(X ≥ máximo).
  expected[expected.length - 1] = n - sum(expected.slice(0, -1));
  while (ks.length > 2 && (expected.at(-1) as number) < 5) {
    ks.pop();
    const o = observed.pop() as number;
    const e = expected.pop() as number;
    observed[observed.length - 1] = (observed.at(-1) as number) + o;
    expected[expected.length - 1] = (expected.at(-1) as number) + e;
  }
  const statistic = sum(
    observed.map((o, i) =>
      (expected[i] as number) > 0 ? (o - (expected[i] as number)) ** 2 / (expected[i] as number) : 0,
    ),
  );
  const df = Math.max(1, ks.length - 2);
  return {
    lambda,
    n,
    statistic,
    df,
    p_value: pChi2(statistic, df),
    labels: [...ks.slice(0, -1).map(String), `${String(ks.at(-1))}+`],
    observed,
    expected: expected.map((e) => round(e, 3)),
  };
}

const decision = (p: number, nullEs: string) =>
  p < 0.05
    ? `Con p = ${p.toFixed(3)} < 0,05 se rechaza que ${nullEs}.`
    : `Con p = ${p.toFixed(3)} ≥ 0,05 no hay evidencia para rechazar que ${nullEs}.`;

const result = (own: number, other: number): 0 | 1 | 2 => (own > other ? 0 : own === other ? 1 : 2);

/** Pruebas del club (≥ 8 partidos) y de toda la liga (≥ 30 goles por equipo), en el orden de la base. */
export function statTests(games: readonly Game[], isMine: (team: string) => boolean): StatTest[] {
  const own = games.filter((g) => isMine(g.home) || isMine(g.away));
  const tests: StatTest[] = [];
  if (own.length >= 8) {
    const gf = own.map((g) => (isMine(g.home) ? g.homeGoals : g.awayGoals));
    const ga = own.map((g) => (isMine(g.home) ? g.awayGoals : g.homeGoals));
    for (const [id, goals, label] of [
      ['gof_goles_favor', gf, 'a favor'],
      ['gof_goles_contra', ga, 'en contra'],
    ] as const) {
      const gof = poissonGof(goals);
      tests.push({
        id,
        title: `¿Los goles ${label} siguen una Poisson?`,
        statistic: gof.statistic,
        df: gof.df,
        p: gof.p_value,
        decision: decision(gof.p_value, `los goles ${label} por partido sean Poisson`),
        detail: gof,
      });
    }
    const m = mean(gf);
    const sd = Math.sqrt(sum(gf.map((x) => (x - m) ** 2)) / (gf.length - 1));
    const half = (tCrit(0.05, gf.length - 1) * sd) / Math.sqrt(gf.length);
    tests.push({
      id: 'ic_goles_favor',
      title: 'Intervalo de confianza del 95 % para los goles a favor por partido',
      statistic: m,
      df: gf.length - 1,
      p: null,
      decision: `La media verdadera está entre ${(m - half).toFixed(2)} y ${(m + half).toFixed(2)} con 95 % de confianza.`,
      detail: { mean: m, low: m - half, high: m + half, n: gf.length, sd },
    });
    const table: [[number, number, number], [number, number, number]] = [
      [0, 0, 0],
      [0, 0, 0],
    ];
    for (const g of own) {
      const home = isMine(g.home);
      const [mine, theirs] = home ? [g.homeGoals, g.awayGoals] : [g.awayGoals, g.homeGoals];
      table[home ? 0 : 1][result(mine, theirs)] += 1;
    }
    const rows = table.map(sum);
    const cols = [0, 1, 2].map((j) => sum(table.map((r) => r[j] as number)));
    if (rows.every((r) => r > 0) && cols.every((c) => c > 0)) {
      const chi = chi2Independence(table);
      const played = sum(rows);
      tests.push({
        id: 'indep_localia_resultado',
        title: '¿El resultado es independiente de jugar de local?',
        statistic: chi.statistic,
        df: chi.df as number,
        p: chi.p,
        decision: decision(chi.p, 'localía y resultado sean independientes'),
        detail: {
          rows: ['Local', 'Visitante'],
          cols: ['Gana', 'Empata', 'Pierde'],
          observed: table,
          expected: chi.expected.map((r) => r.map((e) => round(e, 2))),
          p_win: sum(table.map((r) => r[0])) / played,
          p_win_given_home: table[0][0] / (rows[0] as number),
          p_win_given_away: table[1][0] / (rows[1] as number),
          small_expected: chi.expected.some((r) => r.some((e) => e < 5)),
        },
      });
    }
  }
  const leagueGoals = [...games.map((g) => g.homeGoals), ...games.map((g) => g.awayGoals)];
  if (leagueGoals.length >= 30) {
    const gof = poissonGof(leagueGoals);
    tests.push({
      id: 'gof_goles_liga',
      title: 'Goles por equipo y partido en toda la liga contra una Poisson',
      statistic: gof.statistic,
      df: gof.df,
      p: gof.p_value,
      decision: decision(gof.p_value, 'los goles de la liga sean Poisson'),
      detail: gof,
    });
  }
  return tests.sort((a, b) => a.id.localeCompare(b.id));
}
