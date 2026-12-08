// Elo propio, probabilidades previas, Brier y puntos esperados con las mismas fórmulas que
// `pipeline/metrics.py` (elo_expected, elo_update, elo_run, outcome_probabilities, brier, expected_points)
// y la línea de tiempo de `pipeline/own_metrics.py` (_elo_timeline, _rating_on). Boca las lee ya
// calculadas de Supabase; el resto de los clubes las calcula acá con los partidos de su liga.

export const ELO_START = 1500;
export const ELO_K = 20;
export const ELO_HOME_ADVANTAGE = 100;
// Goles máximos por equipo en la suma de Poisson: más allá, la probabilidad es despreciable.
const MAX_GOALS = 20;

export interface EloGame {
  date: string;
  home: string;
  away: string;
  homeGoals: number;
  awayGoals: number;
}

/** Clave de un club entre filas de la misma fuente: sin tildes, minúsculas y sin espacios de más. */
export const eloKey = (name: string) =>
  name.replaceAll('’', "'").normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/\s+/).filter(Boolean).join(' ');

/** Resultado esperado (0 a 1): E = 1 / (1 + 10^((R_rival − R_propio − V) / 400)). */
export function eloExpected(own: number, rival: number, homeAdvantage = 0): number {
  return 1 / (1 + 10 ** ((rival - own - homeAdvantage) / 400));
}

/** Elo después del partido: R_nuevo = R + K × (S − E), con S = 1, 0,5 o 0. */
export function eloUpdate(home: number, away: number, homeGoals: number, awayGoals: number): [number, number] {
  const score = homeGoals > awayGoals ? 1 : homeGoals === awayGoals ? 0.5 : 0;
  const change = ELO_K * (score - eloExpected(home, away, ELO_HOME_ADVANTAGE));
  return [home + change, away - change];
}

/** Elo antes de cada partido y la historia (fecha, club, Elo después) de cada club, en orden de fecha. */
export function eloTimeline(matches: readonly EloGame[]): {
  before: Map<string, { home: number; away: number }>;
  history: { date: string; team: string; elo: number }[];
} {
  const ratings = new Map<string, number>();
  const before = new Map<string, { home: number; away: number }>();
  const history: { date: string; team: string; elo: number }[] = [];
  for (const g of matches.toSorted((a, b) => a.date.localeCompare(b.date))) {
    const h = eloKey(g.home);
    const a = eloKey(g.away);
    const home = ratings.get(h) ?? ELO_START;
    const away = ratings.get(a) ?? ELO_START;
    before.set(`${g.date}|${g.home}|${g.away}`, { home, away });
    const [newHome, newAway] = eloUpdate(home, away, g.homeGoals, g.awayGoals);
    ratings.set(h, newHome);
    ratings.set(a, newAway);
    history.push({ date: g.date, team: h, elo: newHome }, { date: g.date, team: a, elo: newAway });
  }
  return { before, history };
}

/** Elo de local y visitante ANTES de cada partido (sin datos del futuro), por `${fecha}|${local}|${visitante}`. */
export function eloRun(matches: readonly EloGame[]): Map<string, { home: number; away: number }> {
  return eloTimeline(matches).before;
}

/** Último Elo conocido de un club antes de una fecha (null si nunca jugó la liga). */
export function ratingOn(
  history: readonly { date: string; team: string; elo: number }[],
  team: string,
  day: string,
): number | null {
  const key = eloKey(team);
  return history.findLast((h) => h.team === key && h.date < day)?.elo ?? null;
}

/**
 * Probabilidad de ganar, empatar y perder según el Elo: E con la localía (±V) y el empate separado con
 * la tasa de empates de la liga, máxima entre parejos: P(E) = d × 4E(1 − E). Las tres suman 1.
 */
export function outcomeProbabilities(
  eloFor: number,
  eloAgainst: number,
  home: boolean,
  drawRate: number,
): { win: number; draw: number; loss: number } {
  const expected = eloExpected(eloFor, eloAgainst, home ? ELO_HOME_ADVANTAGE : -ELO_HOME_ADVANTAGE);
  const draw = drawRate * 4 * expected * (1 - expected);
  const win = Math.max(0, expected - draw / 2);
  const loss = Math.max(0, 1 - expected - draw / 2);
  const total = win + draw + loss;
  return { win: win / total, draw: draw / total, loss: loss / total };
}

/** Brier de un pronóstico de tres resultados: Σ (p − o)², de 0 (perfecto) a 2. */
export function brier(p: { win: number; draw: number; loss: number }, result: 'G' | 'E' | 'P'): number {
  return (
    (p.win - Number(result === 'G')) ** 2 +
    (p.draw - Number(result === 'E')) ** 2 +
    (p.loss - Number(result === 'P')) ** 2
  );
}

function poisson(rate: number): number[] {
  const out = [Math.exp(-rate)];
  for (let k = 1; k <= MAX_GOALS; k++) out.push(((out[k - 1] ?? 0) * rate) / k);
  return out;
}

/** xPts = 3 × P(gana) + P(empata), con goles de Poisson independientes (estimado). */
export function expectedPoints(xgFor: number, xgAgainst: number): number {
  const mine = poisson(xgFor);
  const theirs = poisson(xgAgainst);
  let win = 0;
  let draw = 0;
  mine.forEach((p, i) => {
    theirs.forEach((q, j) => {
      if (i > j) win += p * q;
      else if (i === j) draw += p * q;
    });
  });
  return 3 * win + draw;
}
