import type { AlternativeMember, AlternativeRow, ModelRun, StyleRow } from '@/lib/data/models';
import type { Id } from '@/lib/team-cookie';

import { seeded } from './probability';

// Alternativas en la web para los clubes sin el modelo propio: el mismo cálculo que
// pipeline/similarity.py (z de las estadísticas cada 90, K-means con k por silueta, PCA y vecinos
// de otros clubes, en dupla y del plantel) sobre los perfiles públicos de la liga.

export const MIN_MINUTES = 450;
const MIN_COVERAGE = 0.7;
const K_RANGE = [2, 3, 4, 5, 6];
const TOP_EXTERNAL = 10;
const TOP_PAIR = 5;
const TOP_CLUB = 5;
const PAIR_POOL = 15;
const SILHOUETTE_SAMPLE = 400; // shortcut: silueta sobre una muestra fija, como el pipeline
export const NO_OTHERS =
  'Todavía no hay estadísticas de jugadores de otros clubes: por ahora solo aparecen compañeros.';

export interface Feature {
  id: string;
  label: string;
  /** Palabra del nombre del perfil cuando el grupo se destaca en esta estadística. */
  style: string;
}

export interface Candidate {
  playerId: Id | null;
  name: string;
  team: string;
  position: string | null;
  minutes: number | null;
  age: number | null;
  value: number | null;
  /** Cada 90 (null donde la fuente no la tiene). */
  features: Record<string, number | null>;
}

type Vec = number[];
const r1 = (x: number) => Math.round(x * 10) / 10;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const dist = (a: Vec, b: Vec) => Math.sqrt(a.reduce((s, x, i) => s + (x - (b[i] as number)) ** 2, 0));
const colMeans = (ps: Vec[]) => (ps[0] ?? []).map((_, j) => avg(ps.map((p) => p[j] as number)));

function zscores(columns: number[][]): number[][] {
  return columns.map((col) => {
    const m = avg(col);
    const sd = col.length > 1 ? Math.sqrt(col.reduce((s, x) => s + (x - m) ** 2, 0) / (col.length - 1)) : 0;
    return col.map((x) => (sd > 0 ? (x - m) / sd : 0));
  });
}

const assign = (points: Vec[], centers: Vec[]) =>
  points.map((p) => {
    let best = 0;
    centers.forEach((c, i) => {
      if (dist(p, c) < dist(p, centers[best] as Vec)) best = i;
    });
    return best;
  });

/** K-means con arranque k-means++ y semilla fija; se queda con el de menor inercia de `nInit` arranques. */
export function kmeans(
  points: Vec[],
  k: number,
  seed = 7,
  nInit = 10,
): { labels: number[]; centers: Vec[]; inertia: number } {
  const rng = seeded(seed);
  let best: { labels: number[]; centers: Vec[]; inertia: number } | null = null;
  for (let run = 0; run < nInit; run++) {
    const centers: Vec[] = [[...(points[Math.floor(rng() * points.length)] as Vec)]];
    while (centers.length < k) {
      const d2 = points.map((p) => Math.min(...centers.map((c) => dist(p, c) ** 2)));
      const pick = rng() * d2.reduce((a, b) => a + b, 0);
      let acc = 0;
      let chosen = points.at(-1) as Vec;
      for (let i = 0; i < points.length; i++) {
        acc += d2[i] as number;
        if (acc >= pick && (d2[i] as number) > 0) {
          chosen = points[i] as Vec;
          break;
        }
      }
      centers.push([...chosen]);
    }
    let labels: number[] = [];
    for (let it = 0; it < 100; it++) {
      const next = assign(points, centers);
      if (next.every((l, i) => l === labels[i])) break;
      labels = next;
      for (let c = 0; c < k; c++) {
        const members = points.filter((_, i) => labels[i] === c);
        if (members.length) centers[c] = colMeans(members);
      }
    }
    const inertia = points.reduce((s, p, i) => s + dist(p, centers[labels[i] as number] as Vec) ** 2, 0);
    if (!best || inertia < best.inertia) best = { labels, centers, inertia };
  }
  return best as { labels: number[]; centers: Vec[]; inertia: number };
}

/** Silueta media (−1 a 1): qué tan separado está cada punto de los otros grupos. */
export function silhouette(points: Vec[], labels: number[]): number {
  if (new Set(labels).size < 2) return 0;
  return avg(
    points.map((p, i) => {
      const byGroup = new Map<number, number[]>();
      points.forEach((q, j) => {
        if (i === j) return;
        const g = labels[j] as number;
        const list = byGroup.get(g) ?? [];
        list.push(dist(p, q));
        byGroup.set(g, list);
      });
      const own = byGroup.get(labels[i] as number);
      if (!own) return 0;
      const a = avg(own);
      const b = Math.min(...[...byGroup].filter(([g]) => g !== labels[i]).map(([, v]) => avg(v)));
      return Math.max(a, b) > 0 ? (b - a) / Math.max(a, b) : 0;
    }),
  );
}

/** Proyección en las dos componentes principales (potencias con deflación) y su parte de la varianza. */
export function pca2(points: Vec[], seed = 7): { coords: [number, number][]; shares: [number, number] } {
  const n = points.length;
  const d = (points[0] ?? []).length;
  const means = colMeans(points);
  const centered = points.map((p) => p.map((v, j) => v - (means[j] as number)));
  let cov = Array.from({ length: d }, (_, i) =>
    Array.from(
      { length: d },
      (_, j) => centered.reduce((s, r) => s + (r[i] as number) * (r[j] as number), 0) / (n - 1),
    ),
  );
  const total = cov.reduce((s, row, i) => s + (row[i] as number), 0) || 1;
  const rng = seeded(seed);
  const comps: Vec[] = [];
  const shares: number[] = [];
  for (let c = 0; c < 2; c++) {
    let v = Array.from({ length: d }, () => rng() * 2 - 1);
    let eig = 0;
    for (let it = 0; it < 500; it++) {
      const w = cov.map((row) => row.reduce((s, x, j) => s + x * (v[j] as number), 0));
      eig = Math.sqrt(w.reduce((s, x) => s + x * x, 0));
      if (eig === 0) break;
      v = w.map((x) => x / eig);
    }
    comps.push(v);
    shares.push(eig / total);
    cov = cov.map((row, i) => row.map((x, j) => x - eig * (v[i] as number) * (v[j] as number)));
  }
  const project = (r: Vec, c: Vec) => r.reduce((s, x, j) => s + x * (c[j] as number), 0);
  return {
    coords: centered.map((r) => [project(r, comps[0] as Vec), project(r, comps[1] as Vec)]),
    shares: [shares[0] as number, shares[1] as number],
  };
}

function pearsonR(x: number[], y: number[]): number {
  const mx = avg(x);
  const my = avg(y);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  x.forEach((v, i) => {
    sxy += (v - mx) * ((y[i] as number) - my);
    sxx += (v - mx) ** 2;
    syy += ((y[i] as number) - my) ** 2;
  });
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

/** Percentil (0 a 100) contra una referencia fija, como pipeline/projection.py percentile. */
function percentile(value: number, ref: number[]): number {
  if (ref.length < 2) return 50;
  return Math.min(100, Math.max(0, (ref.filter((r) => r < value).length / (ref.length - 1)) * 100));
}

function styleName(center: Vec, features: Feature[], used: Set<string>): string {
  const words: string[] = [];
  for (const i of features.map((_, i) => i).sort((a, b) => (center[b] as number) - (center[a] as number))) {
    const w = (features[i] as Feature).style;
    if (!words.includes(w)) words.push(w);
    if (words.length === 2) break;
  }
  let name = words.join(' · ');
  for (let n = 2; used.has(name); n++) name = `${words.join(' · ')} ${String(n)}`;
  used.add(name);
  return name;
}

/** Run, perfiles y alternativas del club (`own`) contra el resto de la liga (`others`). */
export function fitAlternatives(
  own: readonly Candidate[],
  others: readonly Candidate[],
  features: readonly Feature[],
): { run: ModelRun; styles: StyleRow[]; alternatives: AlternativeRow[] } {
  const keys = features.map((f) => f.id);
  const params = {
    features: features.map((f) => ({ ...f })),
    min_minutes: MIN_MINUTES,
    min_coverage: MIN_COVERAGE,
    others_total: others.length,
    others_with_stats: 0,
  };
  const eligible = (p: Candidate, need: number) =>
    p.position !== 'Arquero' &&
    (p.minutes ?? 0) >= MIN_MINUTES &&
    keys.filter((k) => typeof p.features[k] === 'number').length / keys.length >= need;
  const mine = own.filter((p) => eligible(p, 1));
  const outside = others.filter((p) => eligible(p, MIN_COVERAGE));
  params.others_with_stats = outside.length;
  const base = { model: 'alternativas' as const, params, trainedAt: null };
  if (mine.length < 6) {
    return {
      run: {
        ...base,
        status: 'sin_datos',
        n: mine.length,
        metrics: {},
        message: `Hay ${String(mine.length)} jugadores de campo propios con ${String(MIN_MINUTES)} minutos o más.`,
      },
      styles: [],
      alternatives: [],
    };
  }
  const everyone = [...mine, ...outside];
  const nMine = mine.length;
  // Lo que le falta a uno de afuera se completa con el promedio de los que sí lo tienen: queda neutro.
  const columns = keys.map((k) => {
    const known = everyone.flatMap((p) => (typeof p.features[k] === 'number' ? [p.features[k]] : []));
    const m = avg(known);
    return everyone.map((p) => p.features[k] ?? m);
  });
  const z = zscores(columns);
  const points = everyone.map((_, i) => z.map((col) => col[i] as number));
  const step = Math.max(1, Math.floor(points.length / SILHOUETTE_SAMPLE));
  const sample = points.map((_, i) => i).filter((i) => i % step === 0);
  const trials = K_RANGE.filter((k) => k < points.length).map((k) => {
    const km = kmeans(points, k);
    const score = silhouette(
      sample.map((i) => points[i] as Vec),
      sample.map((i) => km.labels[i] as number),
    );
    return { k, score, ...km };
  });
  const chosen = trials.reduce((a, b) => (b.score > a.score ? b : a));
  const used = new Set<string>();
  const names = chosen.centers.map((c) => styleName(c, [...features], used));
  const { coords, shares } = pca2(points.slice(0, nMine));
  const center = colMeans(points);
  const dRef = 2 * Math.max(...points.map((p) => dist(p, center))) || 1;
  const similarity = (d: number) => r1(Math.max(0, 100 * (1 - d / dRef)));
  const labelOf = (i: number) => names[chosen.labels[i] as number] as string;
  const member = (j: number): AlternativeMember => {
    const c = everyone[j] as Candidate;
    return {
      name: c.name,
      team: c.team,
      playerId: c.playerId,
      position: c.position,
      profile: labelOf(j),
      value: c.value,
      age: c.age,
      minutes: c.minutes,
      features: Object.fromEntries(
        keys.map((k) => [k, c.features[k] === null || c.features[k] === undefined ? null : r3(c.features[k])]),
      ),
      z: Object.fromEntries(keys.map((k, kk) => [k, r3((points[j] as Vec)[kk] as number)])),
    };
  };
  const styles: StyleRow[] = mine.map((p, i) => ({
    playerId: p.playerId ?? p.name,
    name: p.name,
    position: p.position,
    cluster: chosen.labels[i] as number,
    label: labelOf(i),
    pc1: (coords[i] as [number, number])[0],
    pc2: (coords[i] as [number, number])[1],
    features: Object.fromEntries(keys.map((k, j) => [k, r3((columns[j] as number[])[i] as number)])),
    percentiles: Object.fromEntries(
      keys.map((k, j) => [
        k,
        r1(percentile((columns[j] as number[])[i] as number, (columns[j] as number[]).slice(0, nMine))),
      ]),
    ),
  }));
  const alternatives: AlternativeRow[] = [];
  mine.forEach((target, i) => {
    const playerId = target.playerId ?? target.name;
    const value = target.value;
    const p = points[i] as Vec;
    const byDist = (js: number[]) => js.sort((a, b) => dist(p, points[a] as Vec) - dist(p, points[b] as Vec));
    const club = byDist(mine.map((_, j) => j).filter((j) => j !== i));
    const ext = byDist(outside.map((_, j) => nMine + j));
    for (const [section, picks] of [
      ['club', club.slice(0, TOP_CLUB)],
      ['externo', ext.slice(0, TOP_EXTERNAL)],
    ] as const) {
      picks.forEach((j, idx) => {
        const price = (everyone[j] as Candidate).value;
        alternatives.push({
          playerId,
          section,
          rank: idx + 1,
          members: [member(j)],
          similarity: similarity(dist(p, points[j] as Vec)),
          total: price,
          savings: value && price ? value - price : null,
        });
      });
    }
    const pairs: { d: number; a: number; b: number; total: number | null }[] = [];
    const pool = ext.slice(0, PAIR_POOL);
    pool.forEach((a, ia) => {
      for (const b of pool.slice(ia + 1)) {
        const pa = (everyone[a] as Candidate).value;
        const pb = (everyone[b] as Candidate).value;
        const total = pa && pb ? pa + pb : null;
        if (value && total !== null && total > value) continue; // Moneyball: la dupla cuesta menos que él
        const profile = (points[a] as Vec).map((x, kk) => (x + ((points[b] as Vec)[kk] as number)) / 2);
        pairs.push({ d: dist(p, profile), a, b, total });
      }
    });
    pairs
      .sort((x, y) => x.d - y.d)
      .slice(0, TOP_PAIR)
      .forEach((pr, idx) => {
        alternatives.push({
          playerId,
          section: 'dupla',
          rank: idx + 1,
          members: [member(pr.a), member(pr.b)],
          similarity: similarity(pr.d),
          total: pr.total,
          savings: value && pr.total !== null ? value - pr.total : null,
        });
      });
  });
  const ownCols = columns.map((c) => c.slice(0, nMine));
  return {
    run: {
      ...base,
      status: 'ok',
      n: everyone.length,
      metrics: {
        k: chosen.k,
        silhouette: chosen.score,
        k_curve: trials.map((t) => ({ k: t.k, silhouette: t.score, inertia: t.inertia })),
        pca_share: shares,
        correlation: ownCols.map((a) => ownCols.map((b) => r3(pearsonR(a, b)))),
        own_players: nMine,
        other_players: outside.length,
      },
      message: outside.length ? null : NO_OTHERS,
    },
    styles,
    alternatives,
  };
}

export interface PlayerFact {
  value: number | null;
  age: number | null;
  minutes: number | null;
}

/**
 * Valor, edad y minutos de cada jugador con perfil, por id. Fuera de Boca el plantel, los valores y los
 * perfiles pueden venir de fuentes con ids distintos: con `byName` se cruzan por nombre si el id no está.
 */
export function playerFacts(
  styles: readonly { playerId: Id; name: string }[],
  squad: readonly { playerId: Id; name: string; shortName?: string | null; age: number | null; minutes: number }[],
  values: readonly { playerId: Id; name: string; actual: number | null; detail: { age: number | null } }[],
  byName: boolean,
): Record<string, PlayerFact> {
  const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const index = <T extends { playerId: Id; name: string }>(rows: readonly T[], names: (r: T) => string[]) => {
    const ids = new Map(rows.map((r) => [String(r.playerId), r]));
    const named = new Map(
      rows.flatMap((r) =>
        names(r)
          .filter(Boolean)
          .map((n) => [plain(n), r] as const),
      ),
    );
    return (s: { playerId: Id; name: string }) =>
      ids.get(String(s.playerId)) ?? (byName ? named.get(plain(s.name)) : undefined);
  };
  const squadOf = index(squad, (p) => [p.name, p.shortName ?? '']);
  const valueOf = index(values, (v) => [v.name]);
  return Object.fromEntries(
    styles.map((s) => {
      const p = squadOf(s);
      const v = valueOf(s);
      return [
        String(s.playerId),
        { value: v?.actual ?? null, age: p?.age ?? v?.detail.age ?? null, minutes: p?.minutes ?? null },
      ];
    }),
  );
}
