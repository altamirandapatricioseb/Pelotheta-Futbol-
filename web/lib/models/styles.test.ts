import { describe, expect, it } from 'vitest';

import { type Candidate, type Feature, fitAlternatives, kmeans, pca2, playerFacts, silhouette } from './styles';

const FEATURES: Feature[] = [
  { id: 'goals', label: 'Goles', style: 'Goleador' },
  { id: 'won_tackle', label: 'Entradas', style: 'Quitador' },
  { id: 'key_pass', label: 'Pases clave', style: 'Creador' },
];

// Dos tipos de jugador bien separados: atacantes y defensores, con un poco de ruido determinístico.
const player = (i: number, team: string, attacker: boolean, value: number | null = null): Candidate => ({
  playerId: `${team}-${String(i)}`,
  name: `${team} ${String(i)}`,
  team,
  position: attacker ? 'Delantero' : 'Defensor',
  minutes: 900,
  age: 25,
  value,
  features: attacker
    ? { goals: 0.6 + (i % 3) * 0.05, won_tackle: 0.4 + (i % 2) * 0.1, key_pass: 1.5 + (i % 4) * 0.1 }
    : { goals: 0.05 + (i % 2) * 0.02, won_tackle: 2.5 + (i % 3) * 0.2, key_pass: 0.3 + (i % 3) * 0.05 },
});

describe('k-means, silueta y PCA', () => {
  const points = [
    [0, 0],
    [0.1, 0],
    [0, 0.1],
    [5, 5],
    [5.1, 5],
    [5, 5.1],
  ];

  it('separa los dos grupos y la silueta lo premia', () => {
    const { labels } = kmeans(points, 2);
    expect(new Set(labels.slice(0, 3)).size).toBe(1);
    expect(new Set(labels.slice(3)).size).toBe(1);
    expect(labels[0]).not.toBe(labels[3]);
    expect(silhouette(points, labels)).toBeGreaterThan(0.9);
  });

  it('la primera componente se lleva casi toda la varianza', () => {
    const { shares, coords } = pca2(points);
    expect(shares[0]).toBeGreaterThan(0.95);
    expect(coords).toHaveLength(6);
  });
});

describe('fitAlternatives', () => {
  const own = Array.from({ length: 8 }, (_, i) => player(i, 'Propio', i % 2 === 0, 4e6));
  const others = Array.from({ length: 20 }, (_, i) => player(i, 'Otro', i % 2 === 0, 1e6 + i * 1e5));
  const fit = fitAlternatives(own, others, FEATURES);

  it('run con k, silueta y curva; perfiles del plantel con percentiles', () => {
    expect(fit.run.status).toBe('ok');
    expect(fit.run.metrics.k).toBe(2);
    expect(fit.styles).toHaveLength(8);
    expect(fit.styles[0]?.label).toContain('Goleador');
    expect(fit.styles[1]?.label).toContain('Quitador');
  });

  it('alternativas de afuera del mismo tipo, del plantel y duplas más baratas', () => {
    const forFirst = fit.alternatives.filter((a) => a.playerId === 'Propio-0');
    const ext = forFirst.filter((a) => a.section === 'externo');
    expect(ext).toHaveLength(10);
    expect(ext.every((a) => a.members[0]?.position === 'Delantero')).toBe(true);
    expect(forFirst.filter((a) => a.section === 'club')).toHaveLength(5);
    const pairs = forFirst.filter((a) => a.section === 'dupla');
    expect(pairs.length).toBeGreaterThan(0);
    expect(pairs.every((a) => a.total !== null && a.total <= 4e6)).toBe(true);
  });

  it('sin jugadores propios suficientes no inventa perfiles', () => {
    const few = fitAlternatives(own.slice(0, 3), others, FEATURES);
    expect(few.run.status).toBe('sin_datos');
    expect(few.styles).toEqual([]);
  });
});

describe('playerFacts', () => {
  const styles = [{ playerId: 12240, name: 'Arthur Dias' }];
  const squad = [{ playerId: 'arthur dias', name: 'Arthur Dias', shortName: null, age: 24, minutes: 1753 }];
  const values = [{ playerId: 12240, name: 'Arthur Dias', actual: 3e6, detail: { age: 25 } }];

  it('cruza por id y, fuera de Boca, por nombre', () => {
    expect(playerFacts(styles, squad, values, true)).toEqual({ '12240': { value: 3e6, age: 24, minutes: 1753 } });
    expect(playerFacts(styles, squad, values, false)).toEqual({ '12240': { value: 3e6, age: 25, minutes: null } });
  });
});
