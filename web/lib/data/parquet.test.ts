import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
// `cache` de React solo memoiza dentro de un render: en los tests cada llamada vuelve a leer.
vi.mock('react', () => ({ cache: <T>(fn: T) => fn }));

const { getClubContext, latestByLeague, listClubs, listSeasons, nameMatcher, readScoped, slug } =
  await import('./parquet');
const { SEASON } = await import('@/lib/season');

const FIXTURES = fileURLToPath(new URL('./__fixtures__/', import.meta.url));

// Sirve los archivos sintéticos (zstd, enteros INT64) como si fueran Hugging Face.
function serveFixtures(fail = false) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      const name = url.split('/').pop() ?? '';
      return Promise.resolve(fail ? new Response('', { status: 503 }) : new Response(readFileSync(FIXTURES + name)));
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('archivo abierto en Parquet', () => {
  it('el índice del país no suma a los rivales de copa ni a los de fuentes cerradas, y une grafías', async () => {
    serveFixtures();
    const clubs = await listClubs('ARG');
    // «Club A» y «Club Á» dan el mismo id (como core.slug): una sola entrada. Club X es de StrikerAPI: no entra.
    expect(clubs.ok && clubs.data.map((c) => c.uid)).toEqual(['arg-club-a', 'arg-club-b', 'arg-club-c', 'arg-union']);
    expect(clubs.ok && clubs.data.some((c) => c.name === 'Extranjero FC')).toBe(false);
  });

  it('da los nombres y la liga del club; uno que no está es null y una caída es PEL-ARC-001', async () => {
    serveFixtures();
    const club = await getClubContext('arg-club-a');
    if (!club.ok || !club.data) throw new Error('sin club');
    expect(club.data).toMatchObject({ code: 'ARG', country: 'Argentina' });
    expect(club.data.names.length).toBeGreaterThan(0);
    expect(await getClubContext('arg-otro')).toEqual({ ok: true, data: null });
    serveFixtures(true);
    expect(await getClubContext('arg-club-a')).toMatchObject({ ok: false, code: 'PEL-ARC-001' });
  });

  it('lee una tabla del país con la liga de cada archivo, y las copas solo si se piden', async () => {
    serveFixtures();
    const { z } = await import('zod');
    const schema = z.object({ home_team: z.string() });
    const national = await readScoped('arg-club-b', 'league_result', schema);
    const withCups = await readScoped('arg-club-b', 'league_result', schema, { cups: true });
    expect(withCups.length).toBeGreaterThan(national.length);
    expect(national.every((r) => r.league === null || !r.league.startsWith('csa-'))).toBe(true);
  });

  it('lista la temporada pasada en que el club jugó su liga, y siempre la en curso', async () => {
    const manifest = JSON.parse(readFileSync(FIXTURES + 'manifest.json', 'utf8')) as {
      archivos: { ruta: string; tabla: string }[];
    };
    // El mismo archivo de partidos, publicado también como el de la temporada anterior.
    manifest.archivos.push({
      ruta: `pais=ARG/liga=arg-liga/temporada=${String(SEASON - 1)}/league_result.parquet`,
      tabla: 'league_result',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const name = url.split('/').pop() ?? '';
        return Promise.resolve(
          new Response(name === 'manifest.json' ? JSON.stringify(manifest) : readFileSync(FIXTURES + name)),
        );
      }),
    );
    expect(await listSeasons('arg-club-a')).toEqual([SEASON, SEASON - 1]);
    expect(await listSeasons('arg-otro')).toEqual([SEASON]);
  });

  it('en febrero, una liga que no arrancó usa su última temporada y la que arrancó, solo la nueva', () => {
    const files = ['a/temporada=2025', 'a/temporada=2026', 'b/temporada=2026', 'b/temporada=2027'].map((p) => ({
      ruta: `pais=ARG/liga=${p}/league_result.parquet`,
    }));
    expect(latestByLeague(files, 2027).map((f) => f.ruta)).toEqual([files[3]?.ruta, files[1]?.ruta]);
    expect(latestByLeague(files, 2026).map((f) => f.ruta)).toEqual([files[3]?.ruta, files[1]?.ruta, files[2]?.ruta]);
  });

  it('el id coincide con core.slug de la base', () => {
    expect(slug("Newell's Old Boys")).toBe('newell-s-old-boys');
    expect(slug('Central Córdoba SdE')).toBe('central-cordoba-sde');
    expect(slug('  Unión de Santa Fe ')).toBe('union-de-santa-fe');
  });

  it('compara nombres sin tildes ni mayúsculas', () => {
    const mine = nameMatcher(['Club A', 'CA']);
    expect(mine('CLUB Á')).toBe(true);
    expect(mine('ca')).toBe(true);
    expect(mine('Otro')).toBe(false);
    expect(mine(null)).toBe(false);
  });
});
