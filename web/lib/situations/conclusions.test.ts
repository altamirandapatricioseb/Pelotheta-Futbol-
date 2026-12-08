import { describe, expect, it } from 'vitest';

import RULES from './conclusion-rules.json';
import { computeConclusions, type ConclusionInput, type ConclusionRule } from './conclusions';

const rule = (over: Partial<ConclusionRule>): ConclusionRule => ({
  rule_id: 'r',
  area: 'Equipo',
  title_es: 'Regla',
  kind: 'liga',
  num_key: 'goals_for',
  den_key: 'goals_for',
  scope: 'equipo',
  factor: 1,
  unit: 'pp',
  high: 75,
  low: 25,
  min_n: 0,
  tone_high: 'positivo',
  tone_mid: 'neutral',
  tone_low: 'negativo',
  text_high: 'alto {valor}',
  text_mid: 'medio {valor}',
  text_low: 'bajo {valor}',
  link: '',
  sort_order: 1,
  ...over,
});

const empty: ConclusionInput = { matches: [], clubs: [], lines: [], isCup: (c) => c.includes('-copa-') };
const m = (stats: Record<string, number>, competitionCode = 'arg-liga') => ({ competitionCode, stats });
const line = (playerId: string, position: string | null, stats: Record<string, number>, competitionCode = 'l') => ({
  playerId,
  name: playerId.toUpperCase(),
  position,
  competitionCode,
  stats,
});

describe('computeConclusions', () => {
  it('liga: promedio en todas las competiciones y percentil entre los clubes (totales por partido)', () => {
    const input: ConclusionInput = {
      ...empty,
      matches: [m({ goals_for: 3, clean_sheets: 1 }), m({ goals_for: 1, clean_sheets: 0 }, 'arg-copa-argentina')],
      clubs: [
        { stats: { goals_for: 1, clean_sheets: 2, games: 10 } },
        { stats: { goals_for: 1.5, clean_sheets: 6, games: 10 } },
        { stats: { goals_for: 2.5, clean_sheets: 4, games: 10 } },
        { stats: { goals_for: 3, games: 10 } },
      ],
    };
    const [goals, clean] = computeConclusions(
      [rule({}), rule({ rule_id: 'vallas', num_key: 'clean_sheets', den_key: 'clean_sheets', sort_order: 2 })],
      input,
    );
    // 2 por partido: supera a 2 de 4 clubes (percentil 50, banda media).
    expect(goals).toMatchObject({ entityId: 0, value: 2, reference: 2, percentile: 50, n: 2, pool: 4, band: 'media' });
    // Vallas: 0,5 por partido contra 0,2, 0,6 y 0,4 (el que no tiene el dato no cuenta).
    expect(clean).toMatchObject({ value: 0.5, percentile: 66.7, pool: 3, band: 'media' });
  });

  it('liga: sin el mínimo de partidos no hay conclusión', () => {
    const input = { ...empty, matches: [m({ goals_for: 2 })], clubs: [{ stats: { goals_for: 1 } }] };
    expect(computeConclusions([rule({ min_n: 10 })], input)).toEqual([]);
  });

  it('competencia: copas sobre liga, n = partidos de copa', () => {
    const input = {
      ...empty,
      matches: [m({ fouls: 10 }), m({ fouls: 14 }), m({ fouls: 18 }, 'csa-copa-libertadores'), m({})],
    };
    const [c] = computeConclusions(
      [rule({ kind: 'competencia', num_key: 'fouls', den_key: '', unit: 'x', high: 1.15, low: 0.87 })],
      input,
    );
    expect(c).toMatchObject({ value: 1.5, reference: 12, percentile: null, n: 1, band: 'alta' });
  });

  it('proporción del equipo: solo los partidos con las dos claves; n = denominador', () => {
    const input = {
      ...empty,
      matches: [
        m({ shots_on_target: 4, shots_total: 10 }),
        m({ shots_on_target: 6, shots_total: 10 }),
        m({ shots_total: 30 }),
      ],
    };
    const [c] = computeConclusions(
      [
        rule({
          kind: 'proporcion',
          num_key: 'shots_on_target',
          den_key: 'shots_total',
          factor: 100,
          high: 40,
          low: 30,
        }),
      ],
      input,
    );
    expect(c).toMatchObject({ value: 50, n: 20, band: 'alta' });
  });

  it('cuota: parte de la posición en el plantel sobre su parte de los minutos, en las competiciones con dato', () => {
    const input = {
      ...empty,
      lines: [
        line('a', 'Delantero', { goals: 6, minutes: 900 }),
        line('b', 'Defensor', { goals: 2, minutes: 900 }),
        line('b', 'Defensor', { minutes: 900 }, 'sin-goles'),
      ],
    };
    const [c] = computeConclusions(
      [rule({ kind: 'cuota', num_key: 'goals', den_key: '', scope: 'Delantero', unit: 'x', high: 1.25, low: 0.9 })],
      input,
    );
    // 75 % de los goles con el 50 % de los minutos (la competición sin goles no cuenta).
    expect(c).toMatchObject({ value: 1.5, reference: 50, n: 8, band: 'alta' });
  });

  it('jugador: percentil entre los que pasan los minutos; el perfil sin minutos usa los de la planilla', () => {
    const input = {
      ...empty,
      lines: [
        line('a', 'Delantero', { minutes: 300 }),
        line('a', 'Delantero', { minutes: 300 }),
        line('a', 'Delantero', { key_passes: 12 }),
        line('b', 'Mediocampista', { key_passes: 3, minutes: 540 }),
        line('c', 'Arquero', { key_passes: 0, minutes: 900 }),
        line('d', 'Defensor', { key_passes: 9, minutes: 100 }),
      ],
    };
    const out = computeConclusions(
      [
        rule({
          kind: 'jugador',
          num_key: 'key_passes',
          den_key: 'minutes',
          scope: 'todos',
          factor: 90,
          high: 95,
          low: 5,
        }),
      ],
      input,
    );
    // El arquero no entra en «todos» y «d» no llega a 450 minutos.
    expect(out.map((c) => [c.entityId, c.playerName, c.value, c.percentile, c.band, c.pool])).toEqual([
      ['a', 'A', 1.8, 100, 'alta', 2],
      ['b', 'B', 0.5, 0, 'baja', 2],
    ]);
  });

  it('con el catálogo, todo jugador con 45 minutos o más tiene al menos una conclusión (minutos por partido)', () => {
    const input = {
      ...empty,
      lines: [
        line('a', 'Arquero', { minutes: 90, appearances: 1 }),
        line('a', 'Arquero', { minutes: 90, appearances: 1 }),
        line('b', null, { minutes: 30, appearances: 1 }),
        line('b', null, { minutes: 20, appearances: 1 }),
        line('c', 'Delantero', { minutes: 40, appearances: 1 }),
      ],
    };
    const minutes = computeConclusions(RULES, input).filter((c) => c.id === 'j_minutos');
    expect(minutes.map((c) => [c.entityId, c.value, c.band, c.tone])).toEqual([
      ['a', 90, 'alta', 'neutral'],
      ['b', 25, 'baja', 'neutral'],
    ]);
  });
});
