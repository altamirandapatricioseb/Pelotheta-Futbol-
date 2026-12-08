import { describe, expect, it } from 'vitest';

import { pairAnalyses, pickSamples } from './two-sample';

const a = { name: 'A', values: [6.5, 7.2, 7.8, 6.9] };
const b = { name: 'B', values: [6.1, 6.8, 7.0, 6.4] };

describe('pruebas de dos muestras de Comparar', () => {
  it('con la nota quedan las tres tarjetas tal cual', () => {
    const out = pairAnalyses(a, b, null);
    expect(out.map((x) => x.id)).toEqual(['comparar-cajas', 'comparar-ic', 'comparar-pruebas']);
    expect(out[0]?.title).toBe('Calificación partido a partido');
  });

  it('con otra estadística los textos dicen cuál y no va la prueba de 7 o más', () => {
    const out = pairAnalyses(a, b, 'Remates');
    expect(out[0]?.title).toBe('Remates partido a partido');
    expect(out[0]?.intro).toContain('de remates de cada uno');
    expect(out[1]?.title).toBe('Remates media (intervalos del 95 %)');
    const tests = out[2];
    expect(tests?.kind === 'tests' ? tests.rows.map((r) => r.letter) : []).toEqual(['t', 'F']);
  });

  it('con menos de 3 partidos quedan las tres tarjetas, vacías y con el motivo', () => {
    const out = pairAnalyses(a, { name: 'B', values: [7] }, null);
    expect(out.map((x) => [x.id, x.kind])).toEqual([
      ['comparar-cajas', 'empty'],
      ['comparar-ic', 'empty'],
      ['comparar-pruebas', 'empty'],
    ]);
  });

  it('elige la nota si los dos tienen 3 partidos; si no, la serie; si no, nada', () => {
    const short = { name: 'B', values: [7] };
    expect(pickSamples([a, b], [a, b])?.metric).toBe('rating');
    expect(pickSamples([a, short], [a, b])?.metric).toBe('serie');
    expect(pickSamples([a, short], [a, short])).toBeNull();
    expect(pickSamples(null, null)).toBeNull();
  });
});
