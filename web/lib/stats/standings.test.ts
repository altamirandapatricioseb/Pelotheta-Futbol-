import { describe, expect, it } from 'vitest';

import { annualTable, annualTableName, type StandingLike } from './standings';

const row = (table: string, team: string, points: number, gf = 10, ga = 10, rank = 1): StandingLike => ({
  table_name: table,
  rank,
  team_name: team,
  played: 10,
  won: 3,
  drawn: 2,
  lost: 5,
  goals_for: gf,
  goals_against: ga,
  points,
});

describe('annualTableName', () => {
  it('reconoce la anual con los nombres reales de cada fuente', () => {
    expect(
      annualTableName([
        'Apertura - Zona A',
        'Clausura - Grupo A',
        'Tabla Anual - Tabla Anual',
        'Promedios - Relegation',
      ]),
    ).toBe('Tabla Anual - Tabla Anual');
    expect(annualTableName(['Apertura', 'Clausura', 'Reclasificación - Tabla Anual', 'Promedios'])).toBe(
      'Reclasificación - Tabla Anual',
    );
    expect(annualTableName(['Apertura', 'Clausura', 'Tabla acumulada'])).toBe('Tabla acumulada');
    expect(annualTableName(['Tabla general'])).toBe('Tabla general');
  });

  it('una liga de un solo torneo: su tabla es la anual', () => {
    expect(annualTableName(['Temporada Regular'])).toBe('Temporada Regular');
    expect(annualTableName(['Temporada Regular', 'Promedios'])).toBe('Temporada Regular');
  });

  it('zonas que no se cruzan: no hay anual', () => {
    expect(annualTableName(['Fase de grupos - Zona A', 'Fase de grupos - Zona B'])).toBeNull();
  });
});

describe('annualTable', () => {
  it('devuelve la publicada en su orden', () => {
    const rows = [row('Tabla Anual - Tabla Anual', 'B', 50, 10, 10, 2), row('Tabla Anual - Tabla Anual', 'A', 60)];
    expect(annualTable(rows)?.map((r) => r.team_name)).toEqual(['A', 'B']);
  });

  it('sin anual publicada, suma Apertura y Clausura (con zonas) y ordena por puntos y diferencia', () => {
    const rows = [
      row('Apertura - Zona A', 'Uno', 20, 15, 5),
      row('Apertura - Zona B', 'Dos', 25),
      row('Clausura', 'Uno', 20, 10, 10),
      row('Clausura', 'Dos', 15),
    ];
    const table = annualTable(rows);
    expect(table?.map((r) => [r.team_name, r.points, r.played, r.rank])).toEqual([
      ['Uno', 40, 20, 1],
      ['Dos', 40, 20, 2],
    ]);
  });

  it('sin torneos para sumar, null', () => {
    expect(annualTable([row('Fase de grupos - Zona A', 'X', 3), row('Fase de grupos - Zona B', 'Y', 3)])).toBeNull();
  });
});
