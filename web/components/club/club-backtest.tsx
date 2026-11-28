import type { LeaguePrediction } from '@/lib/data/parquet';
import { formatNumber, NOT_AVAILABLE } from '@/lib/format';

const day = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
const pct = (p: number | null) => (p === null ? NOT_AVAILABLE : `${String(Math.round(p * 100))} %`);
const threeDecimals = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

/** 0 gana el local, 1 empate, 2 gana el visitante; null si falta el marcador. */
const outcome = (r: LeaguePrediction) =>
  r.actual_home === null || r.actual_away === null
    ? null
    : r.actual_home > r.actual_away
      ? 0
      : r.actual_home === r.actual_away
        ? 1
        : 2;

export interface BacktestSummary {
  n: number;
  hits: number;
  brier: number | null;
}

/** Aciertos (el resultado más probable fue el que pasó) y Brier medio (0 = perfecto). */
export function backtestSummary(rows: readonly LeaguePrediction[]): BacktestSummary {
  let n = 0;
  let hits = 0;
  let brier = 0;
  for (const r of rows) {
    const actual = outcome(r);
    const { p_home: h, p_draw: d, p_away: a } = r;
    if (actual === null || h === null || d === null || a === null) continue;
    const ps = [h, d, a];
    n += 1;
    hits += ps.indexOf(Math.max(...ps)) === actual ? 1 : 0;
    brier += ps.reduce((t, p, i) => t + (p - (i === actual ? 1 : 0)) ** 2, 0);
  }
  return { n, hits, brier: n ? brier / n : null };
}

/** Backtest del predictor en los partidos del club: cada uno pronosticado solo con lo anterior. */
export function ClubBacktest({ name, rows }: { name: string; rows: readonly LeaguePrediction[] }) {
  const { n, hits, brier } = backtestSummary(rows);
  if (n === 0 || brier === null) return null;
  return (
    <section className="grid gap-2" aria-labelledby="backtest">
      <h2 id="backtest" className="text-xl font-bold">
        Cómo le fue al predictor con {name}
      </h2>
      <p>
        Acertó el resultado más probable en <strong>{formatNumber(hits)}</strong> de {formatNumber(n)} partidos (
        {pct(hits / n)}). Brier medio: <strong>{threeDecimals.format(brier)}</strong>.
      </p>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- región desplazable con nombre (axe) */}
      <div className="data-table-wrap" tabIndex={0} role="region" aria-label="Backtest">
        <table className="data-table tabular">
          <caption className="text-left font-bold">Pronóstico antes de cada partido</caption>
          <thead>
            <tr>
              <th scope="col">Fecha</th>
              <th scope="col">Partido</th>
              <th scope="col">Local</th>
              <th scope="col">Empate</th>
              <th scope="col">Visitante</th>
              <th scope="col">Resultado</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.match_date}-${r.home_team}`}>
                <th scope="row">{day(r.match_date)}</th>
                <td className="text-left">
                  {r.home_team} – {r.away_team}
                </td>
                <td>{pct(r.p_home)}</td>
                <td>{pct(r.p_draw)}</td>
                <td>{pct(r.p_away)}</td>
                <td>
                  {r.actual_home === null || r.actual_away === null
                    ? NOT_AVAILABLE
                    : `${String(r.actual_home)} – ${String(r.actual_away)}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-muted">
        Cada partido se pronosticó solo con los partidos anteriores, con el mismo modelo de Poisson del Predictor. Brier
        de 0 a 2: 0 es acertar todo con certeza; repartir un tercio a cada resultado da 0,667.
      </p>
    </section>
  );
}
