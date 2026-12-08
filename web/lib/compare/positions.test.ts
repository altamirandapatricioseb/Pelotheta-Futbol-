import { describe, expect, it } from 'vitest';

import { usualPosition } from './positions';

describe('posición habitual desde la planilla', () => {
  it('la que más repitió de titular, con zona, carril y rol', () => {
    const games = [
      { position: 'Volante Derecho', started: false },
      { position: 'Volante Derecho', started: false },
      { position: 'Mediocampista Central', started: true },
    ];
    expect(usualPosition(7, games, 'Mediocampista')).toEqual({
      playerId: 7,
      positionRaw: 'Mediocampista Central',
      zone: 'Mediocampo',
      lane: 'centro',
      role: 'Mediocampista central',
      level: 'posicion',
    });
  });

  it('sin posición del partido, la línea con el mismo mapeo; sin nada, null', () => {
    expect(usualPosition('x', [{ position: null, started: true }], 'Defensor')).toMatchObject({
      positionRaw: 'Defensor',
      zone: 'Defensa',
      role: 'Defensor',
      level: 'linea',
    });
    expect(usualPosition('x', [], null)).toBeNull();
  });

  it('una posición fuera del mapeo queda sin zona ni rol', () => {
    expect(usualPosition(1, [{ position: 'Libero', started: true }], null)).toMatchObject({
      positionRaw: 'Libero',
      zone: null,
      role: null,
    });
  });
});
