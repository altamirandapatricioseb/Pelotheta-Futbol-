import { describe, expect, it } from 'vitest';

import { mergeLeague, profileStats, seasonStats } from './league-market';

describe('profileStats', () => {
  it('total de temporada = cada 90 × minutos / 90, solo lo publicado', () => {
    expect(profileStats({ minutes: 900, per90_won_tackle: 1.5, per90_key_pass: null, per90_goals: 0.4 })).toEqual({
      entradas_ganadas: 15,
    });
    expect(profileStats({ minutes: 0, per90_won_tackle: 1.5 })).toEqual({});
    expect(profileStats({ minutes: 0, pct_pases: 81.5, calificacion: null })).toEqual({ pct_pases: 81.5 });
  });
});

describe('seasonStats', () => {
  it('suma por jugador y club, con porcentajes y nota pesada por minutos', () => {
    const [line] = seasonStats([
      {
        player_id: 7,
        player_name: 'A',
        team_name: 'X',
        position: 'D',
        minutes_played: 90,
        total_pass: 40,
        accurate_pass: 30,
        duel_won: 3,
        duel_lost: 1,
        rating: 7,
        goals_conceded: 0,
      },
      {
        player_id: 7,
        player_name: 'A',
        team_name: 'X',
        position: 'D',
        minutes_played: 30,
        total_pass: 10,
        accurate_pass: 10,
        duel_won: 1,
        duel_lost: 3,
        rating: 6,
        goals_conceded: 1,
      },
    ]);
    expect(line).toMatchObject({ playerId: '7', position: 'Defensor', minutes: 120 });
    expect(line?.stats).toMatchObject({
      pases: 50,
      pases_completos: 40,
      pct_pases: 80,
      pct_duelos: 50,
      calificacion: 6.75,
      vallas_invictas: 1,
    });
  });
});

describe('mergeLeague', () => {
  it('une por nombre y club y suma a los que solo tienen valor', () => {
    const key = (n: string, t: string) => `${n.toLowerCase()}|${t.toLowerCase()}`;
    const out = mergeLeague(
      [{ playerId: '1', name: 'A', team: 'X', position: null, minutes: 900, stats: { xa: 1 } }],
      [
        { name: 'a', team: 'x', position: 'Delantero', age: 22, value: 1e6 },
        { name: 'B', team: 'X', position: 'Arquero', age: 30, value: 5e5 },
      ],
      key,
    );
    expect(out).toEqual([
      {
        playerId: '1',
        name: 'A',
        team: 'X',
        position: 'Delantero',
        minutes: 900,
        stats: { xa: 1 },
        age: 22,
        value: 1e6,
      },
      { playerId: null, name: 'B', team: 'X', position: 'Arquero', minutes: null, stats: {}, age: 30, value: 5e5 },
    ]);
  });
});

describe('mergeLeague con nombres escritos distinto', () => {
  it('cruza «A. García Basso» con el nombre completo dentro del club, no en otro', () => {
    const key = (n: string, t: string) => `${n.toLowerCase()}|${t.toLowerCase()}`;
    const line = (name: string, team: string) => ({
      playerId: null,
      name,
      team,
      position: null,
      minutes: 900,
      stats: {},
    });
    const out = mergeLeague(
      [line('A. García Basso', 'River'), line('M. Viña', 'Racing')],
      [
        { name: 'Agustín García Basso', team: 'River', position: 'Defensor', age: 28, value: 3e6 },
        { name: 'Matías Viña', team: 'River', position: 'Defensor', age: 27, value: 2e6 },
      ],
      key,
    );
    expect(out[0]).toMatchObject({ name: 'A. García Basso', age: 28, value: 3e6, position: 'Defensor' });
    // Viña está en otro club en la otra fuente: no se cruza y su valor entra aparte.
    expect(out[1]).toMatchObject({ name: 'M. Viña', value: null });
    expect(out).toHaveLength(3);
  });
});
