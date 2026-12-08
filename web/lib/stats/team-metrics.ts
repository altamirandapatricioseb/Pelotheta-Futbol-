// Métricas del equipo que solo existen por ventana (competición o temporada), con las mismas fórmulas que
// `pipeline/metrics.py` y `team_window_values` de `pipeline/own_metrics.py`. Boca las lee ya calculadas
// de Supabase; para los demás clubes se calculan acá con los partidos, la tabla anual y las líneas de
// jugadores del archivo abierto.

import type { TeamMatchRow } from './catalog';
import { plain } from './team-standings';

/** Parte de los puntos esperada: GF^x / (GF^x + GC^x); 0,5 sin goles. */
export function pythagoreanShare(goalsFor: number, goalsAgainst: number, x: number): number {
  if (goalsFor === 0 && goalsAgainst === 0) return 0.5;
  return goalsFor ** x / (goalsFor ** x + goalsAgainst ** x);
}

/** Exponente que minimiza Σ (puntos − pitagóricos)² en la tabla, en grilla de 0,5 a 3 (sin tabla, 1,35 lo pone quien llama). */
export function calibratePythagorean(
  table: readonly {
    played: number | null;
    goals_for: number | null;
    goals_against: number | null;
    points: number | null;
  }[],
): number {
  const rows = table.filter((r) => (r.played ?? 0) > 0);
  let best = 1.35;
  let bestError = Infinity;
  for (let step = 50; step <= 300; step++) {
    const x = step / 100;
    const error = rows.reduce(
      (acc, r) =>
        acc +
        ((r.points ?? 0) - 3 * (r.played ?? 0) * pythagoreanShare(r.goals_for ?? 0, r.goals_against ?? 0, x)) ** 2,
      0,
    );
    if (error < bestError) {
      best = x;
      bestError = error;
    }
  }
  return best;
}

/** Mayor cantidad de resultados seguidos dentro de `accepted`. */
export function longestStreak(results: readonly string[], accepted: ReadonlySet<string>): number {
  let best = 0;
  let current = 0;
  for (const r of results) {
    current = accepted.has(r) ? current + 1 : 0;
    best = Math.max(best, current);
  }
  return best;
}

/** Desvío estándar muestral; null con menos de dos valores. */
export function stdev(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / (values.length - 1));
}

/** Concentración: Σ (goles del jugador / goles del equipo)²; null sin goles. */
export function herfindahl(goals: readonly number[]): number | null {
  const total = goals.reduce((a, b) => a + b, 0);
  return total > 0 ? goals.reduce((a, g) => a + (g / total) ** 2, 0) : null;
}

/** Una línea de jugador en un partido (Promiedos): para goleadores, edad y minutos del plantel. */
export interface PlayerLineLike {
  matchId: string;
  player: string;
  minutes: number;
  goals: number;
  age: number | null;
}

type Match = TeamMatchRow<number | string>;
const resultOf = (m: Match) => (m.goalsFor > m.goalsAgainst ? 'G' : m.goalsFor === m.goalsAgainst ? 'E' : 'P');
const pointsOf = (m: Match) => ({ G: 3, E: 1, P: 0 })[resultOf(m)];
const ppp = (ms: readonly Match[]) => (ms.length ? ms.reduce((a, m) => a + pointsOf(m), 0) / ms.length : null);

const MIN_COVERAGE = 0.8;

const AGE_BANDS = [
  ['eq_min_hasta_21', 0, 21],
  ['eq_min_22_26', 22, 26],
  ['eq_min_27_31', 27, 31],
  ['eq_min_32_mas', 32, 99],
] as const;

/**
 * {competición | 'todas': {stat_id: valor}}: forma, rachas, consistencia, pitagóricos, ventaja de
 * localía, puesto en la tabla, puntos por partido contra cada tercio de la tabla anual, concentración de
 * goleadores, edad ponderada por minutos y minutos por tramo de edad. Lo que no se puede calcular no va.
 */
export function teamWindowValues(
  matches: readonly Match[],
  opts: {
    x: number;
    /** Tabla anual de la liga (equipo y puesto); vacía si la liga no tiene una. */
    annual: readonly { team_name: string; rank: number | null }[];
    /** Puesto del club en la tabla de cada competición y en la anual ('todas'). */
    positions: Readonly<Record<string, number>>;
    lines: readonly PlayerLineLike[];
  },
): Record<string, Record<string, number>> {
  const windows = new Map<string, Match[]>();
  for (const m of matches.toSorted((a, b) => a.date.localeCompare(b.date))) {
    windows.set(m.competitionCode, [...(windows.get(m.competitionCode) ?? []), m]);
    windows.set('todas', [...(windows.get('todas') ?? []), m]);
  }
  const rankOf = new Map(opts.annual.flatMap((t) => (t.rank === null ? [] : [[plain(t.team_name), t.rank] as const])));
  const teams = opts.annual.length;
  // La edad de cada jugador es la última que da la fuente (como la del plantel en Boca).
  const ages = new Map(opts.lines.flatMap((l) => (l.age === null ? [] : [[l.player, l.age] as const])));

  const out: Record<string, Record<string, number>> = {};
  for (const [code, ms] of windows) {
    const v: Record<string, number> = {};
    const set = (id: string, value: number | null) => {
      if (value !== null && Number.isFinite(value)) v[id] = value;
    };
    const results = ms.map(resultOf);
    const gf = ms.reduce((a, m) => a + m.goalsFor, 0);
    const ga = ms.reduce((a, m) => a + m.goalsAgainst, 0);
    set(
      'eq_forma_5',
      ms.slice(-5).reduce((a, m) => a + pointsOf(m), 0),
    );
    set('eq_racha_victorias', longestStreak(results, new Set(['G'])));
    set('eq_racha_invicto', longestStreak(results, new Set(['G', 'E'])));
    set('eq_racha_derrotas', longestStreak(results, new Set(['P'])));
    set(
      'eq_racha_vallas',
      longestStreak(
        ms.map((m) => (m.goalsAgainst === 0 ? 'VI' : '')),
        new Set(['VI']),
      ),
    );
    set('eq_consistencia_gf', stdev(ms.map((m) => m.goalsFor)));
    set('eq_consistencia_gc', stdev(ms.map((m) => m.goalsAgainst)));
    set('eq_exponente_pitagorico', opts.x);
    set('eq_puntos_pitagoricos', 3 * ms.length * pythagoreanShare(gf, ga, opts.x));
    const home = ppp(ms.filter((m) => m.home));
    const away = ppp(ms.filter((m) => !m.home));
    if (home !== null && away !== null) set('eq_ventaja_localia', home - away);
    set('eq_posicion', opts.positions[code] ?? null);
    if (teams) {
      const thirds = new Map<string, Match[]>();
      for (const m of ms) {
        const rank = rankOf.get(plain(m.opponent));
        if (rank === undefined) continue;
        const third = rank <= teams / 3 ? 'alto' : rank <= (2 * teams) / 3 ? 'medio' : 'bajo';
        thirds.set(third, [...(thirds.get(third) ?? []), m]);
      }
      for (const [third, games] of thirds) set(`eq_ppp_rival_${third}`, ppp(games));
    }
    // Goleadores y edades con los partidos que tienen planilla, si cubren al menos el 80 % de la
    // ventana: un partido de copa sin planilla no borra la temporada, y una copa de un partido solo
    // (River en la Copa Argentina) no se calcula con ese partido.
    const covered = new Set(opts.lines.map((l) => l.matchId));
    const ids = new Set(ms.map((m) => String(m.matchId)).filter((id) => covered.has(id)));
    if (ids.size < MIN_COVERAGE * ms.length || ids.size === 0) {
      out[code] = v;
      continue;
    }
    const goals = new Map<string, number>();
    const minutes = new Map<string, number>();
    for (const l of opts.lines) {
      if (!ids.has(l.matchId)) continue;
      goals.set(l.player, (goals.get(l.player) ?? 0) + l.goals);
      minutes.set(l.player, (minutes.get(l.player) ?? 0) + l.minutes);
    }
    set('eq_herfindahl', herfindahl([...goals.values()].filter((g) => g > 0)));
    const aged = [...minutes].flatMap(([p, mins]) => {
      const age = ages.get(p);
      return age ? [{ age, mins }] : [];
    });
    const total = aged.reduce((a, p) => a + p.mins, 0);
    if (total > 0) {
      set('eq_edad_once', aged.reduce((a, p) => a + p.age * p.mins, 0) / total);
      for (const [id, low, high] of AGE_BANDS) {
        set(id, (aged.filter((p) => low <= p.age && p.age <= high).reduce((a, p) => a + p.mins, 0) / total) * 100);
      }
    }
    out[code] = v;
  }
  return out;
}
