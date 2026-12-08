import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ createApiClient: vi.fn() }));
vi.mock('@/lib/selected-team', () => ({ getSelectedTeam: vi.fn() }));

const { clubDescription, clubSource } = await import('./catalog');

describe('catálogo para un club que no es Boca', () => {
  it('traduce la fuente de Boca a la del archivo abierto de la liga del club', () => {
    expect(clubSource('promiedos', 'col-primera-a')).toBe('promiedos');
    expect(clubSource('promiedos', 'bol-primera')).toBe('wikipedia');
    expect(clubSource('promiedos', 'ven-primera')).toBe('comunidadfutve|wikipedia');
    expect(clubSource('strikerapi|promiedos', 'per-liga-1')).toBe('bzzoiro|wikipedia');
    expect(clubSource('statshub|bzzoiro', null)).toBe('bzzoiro');
    expect(clubSource('scoutingstats', 'bra-serie-a')).toBe('scoutingstats');
    expect(clubSource('calculo propio', null)).toBe('calculo propio');
  });

  it('dice el nombre del club y quita el alcance de la fuente de Boca', () => {
    expect(clubDescription('Remates de Boca que bloqueó un rival. Solo partidos de liga.', 'Bolívar')).toBe(
      'Remates de Bolívar que bloqueó un rival.',
    );
    expect(clubDescription('Goles de cabeza. Solo partidos de liga con relato completo.', 'Nacional')).toBe(
      'Goles de cabeza.',
    );
    expect(clubDescription('Puntos con el sistema de liga: 3 por victoria.', 'Nacional')).toBe(
      'Puntos con el sistema de liga: 3 por victoria.',
    );
  });
});
