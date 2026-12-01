import { describe, expect, it } from 'vitest';

import type { StandingLike } from './standings';
import { orderStandings, positionsByCompetition } from './team-standings';

const row = (table: string, team: string, rank: number, played = 10, points = 30 - rank): StandingLike => ({
  table_name: table,
  rank,
  team_name: team,
  played,
  won: null,
  drawn: null,
  lost: null,
  goals_for: 10,
  goals_against: 10,
  points,
});

// Como la Liga Profesional: zonas por torneo, la anual publicada y Promedios.
const LPF = [
  row('Promedios - Relegation', 'Club', 3),
  row('Apertura - Zona B', 'Otro', 1),
  row('Apertura - Zona A', 'Club', 2),
  row('Apertura - Zona A', 'Rival', 1),
  row('Clausura - Grupo A', 'Club', 4),
  row('Clausura - Grupo B', 'Otro', 1),
  row('Tabla Anual - Tabla Anual', 'Rival', 1),
  row('Tabla Anual - Tabla Anual', 'Club', 2),
];
const isMine = (team: string) => team === 'Club';

describe('orderStandings', () => {
  const tables = orderStandings(LPF, isMine);

  it('la anual primero, el torneo más nuevo después, solo las zonas del club y Promedios al final', () => {
    expect(tables.map((t) => [t.name, t.annual])).toEqual([
      ['Tabla Anual - Tabla Anual', true],
      ['Clausura - Grupo A', false],
      ['Apertura - Zona A', false],
      ['Promedios - Relegation', false],
    ]);
  });

  it('la fila del club va marcada y cada tabla ordenada por puesto', () => {
    expect(tables[0]?.rows.map((r) => [r.team_name, r.mine])).toEqual([
      ['Rival', false],
      ['Club', true],
    ]);
    expect(tables[2]?.rows.map((r) => r.rank)).toEqual([1, 2]);
  });

  it('sin anual publicada, suma Apertura y Clausura', () => {
    const summed = orderStandings(
      [
        row('Apertura', 'Club', 1, 10, 20),
        row('Apertura', 'Rival', 2, 10, 15),
        row('Clausura', 'Rival', 1, 10, 25),
        row('Clausura', 'Club', 2, 10, 10),
      ],
      isMine,
    );
    expect(summed[0]?.annual).toBe(true);
    expect(summed[0]?.rows.map((r) => [r.team_name, r.points, r.mine])).toEqual([
      ['Rival', 40, false],
      ['Club', 30, true],
    ]);
  });

  it('una liga sin tablas da una lista vacía', () => {
    expect(orderStandings([], isMine)).toEqual([]);
  });
});

describe('positionsByCompetition', () => {
  it('el puesto en la zona de cada torneo y en la anual para todas; la copa no tiene', () => {
    const tables = orderStandings(LPF, isMine);
    expect(positionsByCompetition('arg-lpf', ['arg-lpf-apertura', 'arg-lpf-clausura', 'arg-copa'], tables)).toEqual({
      todas: 2,
      'arg-lpf-apertura': 2,
      'arg-lpf-clausura': 4,
    });
  });

  it('una liga de un solo torneo usa la tabla de la liga', () => {
    const tables = orderStandings([row('Temporada Regular', 'Club', 5)], isMine);
    expect(positionsByCompetition('bra', ['bra'], tables)).toEqual({ todas: 5, bra: 5 });
  });
});
