import 'server-only';

import { parquetReadObjects } from 'hyparquet';
import { cache } from 'react';
import { compressors } from 'hyparquet-compressors';
import { z } from 'zod';

import { type GapKey, seasonGaps } from '@/lib/data/season-gaps';
import { inSeason, SEASON } from '@/lib/season';
import { getSelectedSeason } from '@/lib/selected-season';

// Capa fría pública (docs/formato-parquet.md). Se lee en el servidor y se cachea una hora: Hugging
// Face recibe un pedido por archivo y hora, no uno por visita (límite anónimo: 3000 cada 5 min por IP).
export const DATASET_URL = 'https://huggingface.co/datasets/pelotheta/pelotheta-futbol';
const BASE = `${DATASET_URL}/resolve/main/`;
const REVALIDATE_S = 3600;

export type ArchiveResult<T> = { ok: true; data: T } | { ok: false; code: 'PEL-ARC-001'; detail: string };

const text = z.string().nullable();

const manifestSchema = z.object({
  archivos: z.array(z.object({ ruta: z.string(), tabla: z.string() })),
});

const identitySchema = z.object({
  uid: z.string(),
  name: z.string(),
  short_name: text,
  country: text,
  country_code: text,
  aliases: text,
});

// Lo mínimo para el índice de clubes: de qué tabla sale cada nombre.
const resultClubsSchema = z.object({ source: z.string(), home_team: z.string(), away_team: z.string() });
const clubSchema = z.object({ team_name: z.string() });

export interface ClubLink {
  uid: string;
  name: string;
  league: string | null;
}

// Dataset privado (crudo por jugador y partido de Bzzoiro y ScoutingStats, etapa 5k-3): solo del lado del
// servidor, con un token de lectura (HF_TOKEN en Vercel). Las interfaces lo muestran como las de Boca; el
// archivo no se publica para descargar.
const PRIVATE_BASE = 'https://huggingface.co/datasets/pelotheta/pelotheta-futbol-privado/resolve/main/';

async function fetchFile(path: string, priv = false): Promise<Response> {
  const token = process.env.HF_TOKEN;
  const res = await fetch((priv ? PRIVATE_BASE : BASE) + path, {
    headers: priv && token ? { Authorization: `Bearer ${token}` } : undefined,
    next: { revalidate: REVALIDATE_S },
  });
  if (!res.ok) throw new Error(`${path}: HTTP ${String(res.status)}`);
  return res;
}

// Un archivo se baja y se decodifica una vez por pedido aunque lo usen varias interfaces o funciones.
const readRaw = cache(async (path: string, priv: boolean) =>
  parquetReadObjects({ file: await (await fetchFile(path, priv)).arrayBuffer(), compressors }),
);

async function readTable<T>(path: string, schema: z.ZodType<T>, priv = false): Promise<T[]> {
  return (await readRaw(path, priv)).map((r) => schema.parse(r));
}

export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** true si el nombre es el del club (nombre, nombre corto o alias, sin tildes ni mayúsculas). */
export function nameMatcher(names: readonly string[]): (team: string | null | undefined) => boolean {
  const wanted = new Set(names.map(norm));
  return (team) => team !== null && team !== undefined && wanted.has(norm(team));
}

/** Mismo id que `core.slug` en la base: `Unión de Santa Fe` → `union-de-santa-fe`. */
export const slug = (s: string) =>
  norm(s)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

const failure = (cause: unknown): ArchiveResult<never> => ({
  ok: false,
  code: 'PEL-ARC-001',
  detail: cause instanceof Error ? cause.message : String(cause),
});

const getManifest = cache(async () => manifestSchema.parse(await (await fetchFile('manifest.json')).json()));
const getPrivateManifest = cache(async () =>
  manifestSchema.parse(await (await fetchFile('manifest.json', true)).json()),
);

// Países y competiciones que lista el sistema (web/config/teams.ts), con su nombre para la web.
export const COUNTRIES: Record<string, string> = {
  ARG: 'Argentina',
  BRA: 'Brasil',
  URU: 'Uruguay',
  CHI: 'Chile',
  COL: 'Colombia',
  PAR: 'Paraguay',
  ECU: 'Ecuador',
  PER: 'Perú',
  BOL: 'Bolivia',
  VEN: 'Venezuela',
};
export const LEAGUE_NAMES: Record<string, string> = {
  'arg-liga-profesional-argentina': 'Primera División',
  'arg-primera-nacional': 'Primera Nacional',
  'arg-primera-b': 'Primera B',
  'arg-federal-a': 'Torneo Federal A',
  'bra-serie-a': 'Série A',
  'bra-serie-b': 'Série B',
  'uru-primera': 'Primera División',
  'chi-primera': 'Primera División',
  'col-primera-a': 'Primera A',
  'par-primera': 'Primera División',
  'ecu-serie-a': 'Serie A',
  'per-liga-1': 'Liga 1',
  'bol-primera': 'Primera División',
  'ven-primera': 'Liga FUTVE',
  'bra-serie-c': 'Série C',
  'chi-primera-b': 'Primera B',
  'col-primera-b': 'Primera B',
  'ecu-serie-b': 'Serie B',
  'par-intermedia': 'División Intermedia',
  'per-liga-2': 'Liga 2',
  'uru-segunda': 'Segunda División',
  'ven-segunda': 'Segunda División',
  'csa-copa-libertadores': 'Copa Libertadores',
  'csa-copa-sudamericana': 'Copa Sudamericana',
  'arg-copa-argentina': 'Copa Argentina',
  'bra-copa-do-brasil': 'Copa do Brasil',
};
// Fuentes que permiten publicar sus datos (las demás solo dejan salir lo derivado).
const OPEN_SOURCES = new Set(['promiedos', 'wikipedia', 'comunidadfutve']);
const leagueOf = (path: string) => /liga=([^/]+)/.exec(path)?.[1] ?? null;
// Copas continentales (5k-5): sus archivos van en pais=CSA y se suman a los partidos, tablas y próximos
// partidos de los clubes de cualquier país.
export const isCup = (league: string | null) => league?.includes('-copa-') ?? false;
const inScope = (ruta: string, country: string, cups: boolean) =>
  ruta.startsWith(`pais=${country}/`) || (cups && ruta.startsWith('pais=CSA/'));

const yearOf = (ruta: string) => Number(/temporada=(\d{4})/.exec(ruta)?.[1] ?? SEASON);
/** Los archivos de la temporada en curso; de una liga que todavía no arrancó (febrero), los de la última
 * que tiene, para que sus clubes no desaparezcan del selector. Primero los más nuevos: si un club cambió
 * de categoría, vale la de ahora. */
export function latestByLeague<F extends { ruta: string }>(files: readonly F[], current: number = SEASON): F[] {
  const last = new Map<string | null, number>();
  for (const { ruta } of files) {
    last.set(leagueOf(ruta), Math.max(last.get(leagueOf(ruta)) ?? 0, Math.min(yearOf(ruta), current)));
  }
  return files
    .filter(({ ruta }) => yearOf(ruta) >= (last.get(leagueOf(ruta)) ?? current))
    .toSorted((a, b) => yearOf(b.ruta) - yearOf(a.ruta));
}

const countryTables = cache(async (country: string) => {
  const manifest = await getManifest();
  const tagged = <T>(tabla: string, schema: z.ZodType<T>) =>
    Promise.all(
      // El índice de clubes es el de hoy: un club que bajó de categoría no aparece en la de antes.
      latestByLeague(manifest.archivos.filter((f) => f.tabla === tabla && inScope(f.ruta, country, false))).map(
        async (f) => (await readTable(f.ruta, schema)).map((r) => ({ row: r, league: leagueOf(f.ruta) })),
      ),
    );
  const [results, standings, profiled] = await Promise.all([
    tagged('league_result', resultClubsSchema),
    tagged('league_standing', clubSchema),
    tagged('league_player_profile', clubSchema),
  ]);
  // Un club por liga: de su tabla, de sus partidos o de sus jugadores (países sin Promiedos).
  const clubs = new Map<string, { name: string; league: string | null }>();
  const add = (name: string, league: string | null) => {
    const key = `${league ?? ''}|${slug(name)}`;
    if (!clubs.has(key)) clubs.set(key, { name, league });
  };
  // Las copas nacionales mezclan clubes de otras categorías: no arman el índice.
  for (const { row, league } of standings.flat()) if (!isCup(league)) add(row.team_name, league);
  for (const { row, league } of results.flat()) {
    if (!OPEN_SOURCES.has(row.source) || isCup(league)) continue;
    add(row.home_team, league);
    add(row.away_team, league);
  }
  for (const { row, league } of profiled.flat()) if (!isCup(league)) add(row.team_name, league);
  return { clubs: [...clubs.values()] };
});

/** Filas de una tabla en los archivos del país del club (y de las copas con `cups`), con la liga de cada archivo. */
export async function readScoped<T>(
  uid: string,
  tabla: string,
  schema: z.ZodType<T>,
  opts: { cups?: boolean; priv?: boolean; league?: string | null; season?: number } = {},
): Promise<{ row: T; league: string | null }[]> {
  const manifest = opts.priv ? await getPrivateManifest() : await getManifest();
  // La temporada del selector, la misma para todas las interfaces; `season` pide otra (la anterior).
  const season = opts.season ?? (await getSelectedSeason());
  // Con `league`, solo la liga del club y las copas: un alias corto («Racing», «Nacional») puede ser
  // otro club en otra categoría del mismo país.
  const ownLeague = (ruta: string) =>
    opts.league === undefined || leagueOf(ruta) === opts.league || isCup(leagueOf(ruta));
  const files = manifest.archivos.filter(
    (f) =>
      f.tabla === tabla &&
      inScope(f.ruta, uid.slice(0, 3).toUpperCase(), opts.cups ?? false) &&
      ownLeague(f.ruta) &&
      inSeason(f.ruta, season),
  );
  const read = await Promise.all(
    files.map(async (f) =>
      (await readTable(f.ruta, schema, opts.priv)).map((row) => ({ row, league: leagueOf(f.ruta) })),
    ),
  );
  return read.flat();
}

export interface ClubContext {
  uid: string;
  name: string;
  /** Nombre, nombre corto y alias: las fuentes escriben al club de varias formas. */
  names: string[];
  /** Código FIFA del país (`BRA`). */
  code: string;
  country: string | null;
  /** Liga del club (no copa), como en la partición: `bra-serie-a`. */
  league: string | null;
}

/** Nombres y liga de un club del archivo abierto; null si no está. Una vez por pedido. */
export const getClubContext = cache(async (uid: string): Promise<ArchiveResult<ClubContext | null>> => {
  try {
    const code = uid.slice(0, 3).toUpperCase();
    const [{ clubs }, identities] = await Promise.all([
      countryTables(code),
      readTable('referencia/team_identity.parquet', identitySchema),
    ]);
    const known = identities.find((t) => t.uid === uid);
    const found = known?.name ?? clubs.map((c) => c.name).find((n) => `${code.toLowerCase()}-${slug(n)}` === uid);
    if (found === undefined) return { ok: true, data: null };
    const aliases = known ? z.array(z.string()).parse(JSON.parse(known.aliases ?? '[]')) : [];
    const names = [found, known?.short_name ?? '', ...aliases].filter(Boolean);
    const mine = nameMatcher(names);
    const league = clubs.find((c) => mine(c.name) && !isCup(c.league))?.league ?? null;
    return {
      ok: true,
      data: { uid, name: found, names, code, country: known?.country ?? COUNTRIES[code] ?? null, league },
    };
  } catch (cause) {
    return failure(cause);
  }
});

/** Temporadas en que el club tiene partidos de su liga de hoy, de la más nueva a la más vieja; siempre
 * la en curso. shortcut: las temporadas en que jugó otra categoría no se listan; hace falta buscarlo en
 * todas las ligas del país, temporada por temporada, y leer cada interfaz con esa liga. */
export async function listSeasons(uid: string): Promise<number[]> {
  const years = new Set([SEASON]);
  const ctx = await getClubContext(uid);
  const league = ctx.ok ? (ctx.data?.league ?? null) : null;
  if (ctx.ok && ctx.data && league !== null) {
    const mine = nameMatcher(ctx.data.names);
    const past = (await getManifest()).archivos.filter(
      (f) => f.tabla === 'league_result' && leagueOf(f.ruta) === league && !inSeason(f.ruta, SEASON),
    );
    await Promise.all(
      past.map(async (f) => {
        const year = /temporada=(\d{4})/.exec(f.ruta)?.[1];
        if (!year) return;
        const rows = await readTable(f.ruta, resultClubsSchema);
        if (rows.some((r) => mine(r.home_team) || mine(r.away_team))) years.add(Number(year));
      }),
    );
  }
  return [...years].filter((y) => y <= SEASON).toSorted((a, b) => b - a);
}

/** Huecos de cada liga del país por temporada, con el nombre que muestra el selector de equipos. Solo el
 * manifest. Se acota al país: «Primera División» existe en Argentina y en Bolivia. */
export async function gapsByLeague(country = 'ARG'): Promise<Map<string, Record<number, GapKey[]>>> {
  const files = (await getManifest()).archivos;
  const prefix = `${country.toLowerCase()}-`;
  const ids = new Set(
    files.map((f) => leagueOf(f.ruta)).filter((id): id is string => id !== null && id.startsWith(prefix)),
  );
  return new Map([...ids].map((id) => [LEAGUE_NAMES[id] ?? id, seasonGaps(files, id)]));
}

/** Temporadas de la liga del club con datos que faltan (punto rojo en el selector). Usa solo el manifest. */
export async function seasonGapsOf(uid: string): Promise<Record<number, GapKey[]>> {
  const ctx = await getClubContext(uid);
  const league = ctx.ok ? (ctx.data?.league ?? null) : null;
  if (league === null) return {};
  return seasonGaps((await getManifest()).archivos, league);
}

/** Clubes con datos en un país, con su liga, ordenados por liga y nombre. */
export async function listClubs(country = 'ARG'): Promise<ArchiveResult<ClubLink[]>> {
  try {
    const { clubs } = await countryTables(country);
    const prefix = country.toLowerCase();
    // Dos grafías del mismo club («Unión» y «Union») dan el mismo id: queda una sola.
    const unique = new Map<string, (typeof clubs)[number]>();
    for (const c of clubs) if (!unique.has(`${prefix}-${slug(c.name)}`)) unique.set(`${prefix}-${slug(c.name)}`, c);
    const data = [...unique].map(([uid, c]) => ({
      uid,
      name: c.name,
      league: c.league ? (LEAGUE_NAMES[c.league] ?? c.league) : null,
    }));
    return {
      ok: true,
      data: data.toSorted(
        (a, b) => (a.league ?? '').localeCompare(b.league ?? '', 'es') || a.name.localeCompare(b.name, 'es'),
      ),
    };
  } catch (cause) {
    return failure(cause);
  }
}

/** Estadísticas del perfil público, en orden de cancha. En pérdidas, percentil alto = pierde menos. */
export const PLAYER_STATS = [
  ['goals', 'Goles'],
  ['expected_goals', 'Goles esperados (xG)'],
  ['expected_assists', 'Asistencias esperadas (xA)'],
  ['key_pass', 'Pases clave'],
  ['accurate_pass', 'Pases completos'],
  ['progressive_ball_carries_count', 'Conducciones progresivas'],
  ['won_contest', 'Regates ganados'],
  ['won_tackle', 'Entradas ganadas'],
  ['interception', 'Intercepciones'],
  ['ball_recovery', 'Recuperaciones'],
  ['aerial_won', 'Duelos aéreos ganados'],
  ['duel_won', 'Duelos ganados'],
  ['saves', 'Atajadas'],
  ['goals_prevented', 'Goles evitados'],
  ['possession_lost', 'Pérdidas de balón'],
] as const;
