import 'server-only';

import { COUNTRIES, type Country } from '@/config/teams';
import { gapsByLeague, LEAGUE_NAMES, listClubs, slug } from '@/lib/data/parquet';
import type { GapKey } from '@/lib/data/season-gaps';

const LEAGUE_ORDER = Object.values(LEAGUE_NAMES);
const rank = (league: string) => {
  const i = LEAGUE_ORDER.indexOf(league);
  return i < 0 ? LEAGUE_ORDER.length : i;
};

/** Países del selector con todas sus categorías (también el ascenso, aunque todavía no tenga datos):
 * las que el archivo abierto ya tiene toman sus clubes; el resto queda visible y sin elegir. Si el
 * archivo no responde, queda la lista fija de config/teams.ts (Boca sigue elegible). */
export async function getChooserCountries(): Promise<Country[]> {
  return Promise.all(
    COUNTRIES.map(async (country): Promise<Country> => {
      const clubs = await listClubs(country.code);
      if (!clubs.ok || clubs.data.length === 0) return country;
      const leagues = [...new Set(clubs.data.map((c) => c.league ?? 'Otras'))].toSorted((a, b) => rank(a) - rank(b));
      const gaps = await gapsByLeague(country.code).catch(() => new Map<string, Partial<Record<number, GapKey[]>>>());
      const fromArchive = leagues.map((league) => ({
        slug: slug(league),
        name: league,
        teams: clubs.data
          .filter((c) => (c.league ?? 'Otras') === league)
          .map((c) => ({ slug: c.uid, name: c.name, available: true, gaps: gaps.get(league) ?? {} })),
      }));
      const bySlug = new Map(fromArchive.map((k) => [k.slug, k]));
      // La lista fija y el archivo pueden nombrar distinto la misma categoría («federal-a» y «Torneo Federal A»).
      const fixed = country.categories.map((k) => {
        const found = bySlug.get(k.slug) ?? bySlug.get(slug(k.name));
        return found ? { ...found, slug: k.slug } : k;
      });
      const known = new Set(country.categories.flatMap((k) => [k.slug, slug(k.name)]));
      return { ...country, categories: [...fixed, ...fromArchive.filter((k) => !known.has(k.slug))] };
    }),
  );
}
