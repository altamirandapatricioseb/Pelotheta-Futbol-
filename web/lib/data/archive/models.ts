import 'server-only';

import { cache } from 'react';
import { z } from 'zod';

import type { Json } from '@/lib/database.types';
import type {
  AlternativeRow,
  CoefRow,
  ModelName,
  ModelRun,
  Prediction,
  StatTest,
  Strength,
  StyleRow,
  ValueRow,
} from '@/lib/data/models';
import {
  type ArchiveResult,
  type ClubContext,
  getClubContext,
  LEAGUE_NAMES,
  nameMatcher,
  norm,
  PLAYER_STATS,
  readScoped,
  slug,
} from '@/lib/data/parquet';
import {
  carryOver,
  type LeaguePlayer,
  mergeLeague,
  profileStats,
  seasonStats,
  type StatLine,
} from '@/lib/models/league-market';
import { SEASON, withPreviousSeason } from '@/lib/season';
import { getSelectedSeason } from '@/lib/selected-season';
import { backtestMetrics, goalsOnlyModel, outcomes, scoreMatrix } from '@/lib/models/predictor';
import { dedupeGames, statTests } from '@/lib/models/stat-tests';
import { type Candidate, type Feature, fitAlternatives } from '@/lib/models/styles';
import {
  ageCurveCoefs,
  clubValueMetrics,
  clubValueRows,
  type LeagueValue,
  leagueMeans,
  performanceAdjust,
} from '@/lib/models/value-rows';
import { findByName } from '@/lib/stats/player-match';
import { toId } from '@/lib/team-cookie';

// Modelos (Valor, Alternativas, Predictor, Ojeador) de cualquier club desde el archivo abierto, con la
// forma de Boca. Todo se lee de la liga del club (partición liga=…); lo que la liga no tiene queda vacío
// y lo que se puede calcular con lo que hay (rango, aportes, curva de edad, backtest) se calcula acá.

const num = z.union([z.number(), z.bigint().transform(Number)]).nullable();
const text = z.string().nullable();
// Tablas y columnas nuevas: se leen sin exigir forma, así una columna con otro nombre no tira la página.
const loose = z.record(z.string(), z.unknown());

const runSchema = z.object({
  model: z.string(),
  status: text,
  n: num,
  metrics: text,
  params: text,
  message: text,
  trained_at: text,
});
const strengthSchema = z.object({
  team_name: z.string(),
  attack_home: num,
  attack_away: num,
  defense_home: num,
  defense_away: num,
  goals_for: num,
  goals_against: num,
  squad_value_eur: num,
  competition: text,
  estimated: z.boolean().nullable(),
  country: text,
  league: text,
  elo: num,
  form: num,
  season_year: num.optional(),
});
const valueSchema = z
  .object({
    player_name: z.string(),
    team_name: z.string(),
    position_group: text,
    age: num,
    value_eur: num,
    predicted_eur: num,
    gap_pct: num,
  })
  .catchall(z.unknown());
const profileSchema = z
  .object({
    player_id: z.string().nullish(),
    player_name: z.string(),
    team_name: z.string(),
    position: text,
    minutes: num,
  })
  .catchall(z.unknown());
const projectionSchema = z.object({ player_id: z.string(), stat_id: z.string(), value: num });
const predictionSchema = z.object({
  match_date: z.string(),
  home_team: z.string(),
  away_team: z.string(),
  lambda_home: num.optional(),
  lambda_away: num.optional(),
  p_home: num,
  p_draw: num,
  p_away: num,
  actual_home: num,
  actual_away: num,
});
const resultSchema = z.object({
  match_date: z.string(),
  home_team: z.string(),
  away_team: z.string(),
  home_goals: num,
  away_goals: num,
});
const teamMatchSchema = z.object({
  match_date: z.string(),
  team_name: z.string(),
  opponent: z.string(),
  home: z.boolean(),
  goals_for: num,
  goals_against: num,
});
const fixtureSchema = z.object({ match_date: z.string(), home_team: z.string(), away_team: z.string() });
const playerMatchSchema = z.object({ player_name: z.string(), team_name: z.string() }).catchall(z.unknown());
const lineSchema = z
  .object({ match_date: z.string(), team_name: z.string(), player_name: z.string() })
  .catchall(z.unknown());

const failure = (cause: unknown): { ok: false; code: 'PEL-ARC-001'; detail: string } => ({
  ok: false,
  code: 'PEL-ARC-001',
  detail: cause instanceof Error ? cause.message : String(cause),
});

const json = (s: string | null): Record<string, Json> => {
  try {
    // json.dumps de Python escribe NaN e Infinity, que no son JSON: quedan null (sin dato) y el resto se lee.
    const v: unknown = JSON.parse((s ?? '{}').replace(/-?\bInfinity\b|\bNaN\b/g, 'null'));
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Json>) : {};
  } catch {
    return {}; // mejor sin métricas que la página caída
  }
};

/** Número de la primera columna que exista (las tablas nuevas pueden nombrarla de una u otra forma). */
const pick = (row: Record<string, unknown>, ...cols: string[]): number | null => {
  for (const c of cols) {
    const v = typeof row[c] === 'bigint' ? Number(row[c]) : row[c];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
};
const pickText = (row: Record<string, unknown>, ...cols: string[]): string | null => {
  for (const c of cols) if (typeof row[c] === 'string' && row[c]) return row[c];
  return null;
};
const pickFlag = (row: Record<string, unknown>, col: string): boolean | null => {
  const v = row[col];
  return typeof v === 'boolean' ? v : typeof v === 'number' || typeof v === 'bigint' ? Number(v) !== 0 : null;
};
const numbers = (v: unknown): Record<string, number> => {
  const o = typeof v === 'string' ? json(v) : v;
  return o !== null && typeof o === 'object' && !Array.isArray(o)
    ? Object.fromEntries(
        Object.entries(o).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1])),
      )
    : {};
};

const context = cache(async (uid: string): Promise<ClubContext | null> => {
  const ctx = await getClubContext(uid);
  if (!ctx.ok) throw new Error(ctx.detail);
  return ctx.data;
});

/** Filas de una tabla en la partición de la liga del club (no las de otras ligas del país ni de copas). Los
 * modelos son de la temporada elegida en el selector: de una cerrada, los que quedaron publicados. */
async function leagueRows<T>(
  ctx: ClubContext,
  tabla: string,
  schema: z.ZodType<T>,
  priv = false,
  season?: number,
): Promise<T[]> {
  if (!ctx.league) return [];
  return (await readScoped(ctx.uid, tabla, schema, { priv, season: season ?? (await getSelectedSeason()) }))
    .filter((x) => x.league === ctx.league)
    .map((x) => x.row);
}

/** Con varias temporadas en la tabla, la más nueva (las filas sin temporada se quedan). */
function latestSeason<T extends Record<string, unknown>>(rows: T[]): T[] {
  const season = Math.max(0, ...rows.map((r) => pick(r, 'season_year') ?? 0));
  return rows.filter((r) => (pick(r, 'season_year') ?? season) === season);
}

const leagueName = (ctx: ClubContext | null) =>
  ctx?.league ? `${LEAGUE_NAMES[ctx.league] ?? ctx.league}${ctx.country ? ` de ${ctx.country}` : ''}` : 'su liga';
const key = (name: string, team: string) => `${norm(name)}|${norm(team)}`;
const sinDatos = (model: ModelName, message: string, params: Record<string, Json> = {}): ModelRun => ({
  model,
  status: 'sin_datos',
  n: 0,
  metrics: {},
  params,
  message,
  trainedAt: null,
});

/** El de `rows` que es `name` dentro del club `team`: el nombre igual o el mismo escrito de otra forma. */
function sameClubPlayer<T>(
  byTeam: Map<string, T[]>,
  team: string,
  name: string,
  nameOf: (row: T) => string,
): T | undefined {
  return findByName(byTeam.get(norm(team)) ?? [], name, nameOf);
}
function groupByTeam<T>(rows: readonly T[], teamOf: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(norm(teamOf(r)), [...(out.get(norm(teamOf(r))) ?? []), r]);
  return out;
}

/** model_run de la liga; con varias corridas (temporadas), la más nueva. */
async function leagueRun(ctx: ClubContext, model: ModelName): Promise<ModelRun | null> {
  const r = (await leagueRows(ctx, 'model_run', runSchema))
    .filter((x) => x.model === model)
    .sort((a, b) => (b.trained_at ?? '').localeCompare(a.trained_at ?? ''))[0];
  return r
    ? {
        model,
        status: r.status === 'ok' ? 'ok' : 'sin_datos',
        n: r.n ?? 0,
        metrics: json(r.metrics),
        params: json(r.params),
        message: r.message,
        trainedAt: r.trained_at,
      }
    : null;
}

/** Crudo de Bzzoiro de la liga (privado): sin HF_TOKEN o sin archivo, vacío. Hasta junio suma la temporada
 * anterior (con pocos partidos jugados el pool es chico), solo de los jugadores que siguen en la liga y con su
 * club de hoy: nunca aparece alguien que ya no está. */
const privateMatches = cache(async (uid: string): Promise<Record<string, unknown>[]> => {
  if (!process.env.HF_TOKEN) return [];
  const ctx = await context(uid);
  if (!ctx) return [];
  try {
    const [now, before] = await Promise.all([
      leagueRows(ctx, 'league_player_match', playerMatchSchema, true),
      withPreviousSeason() && (await getSelectedSeason()) === SEASON
        ? leagueRows(ctx, 'league_player_match', playerMatchSchema, true, SEASON - 1)
        : [],
    ]);
    return [...now, ...carryOver(now, before)];
  } catch {
    return []; // sin el privado se sigue con lo público
  }
});

/** Último valor de mercado de cada jugador en el crudo (Bzzoiro lo trae en cada partido). */
function rawValues(
  rows: readonly Record<string, unknown>[],
): { name: string; team: string; value: number; date: string }[] {
  const last = new Map<string, { name: string; team: string; value: number; date: string }>();
  for (const r of rows) {
    const value = pick(r, 'market_value_eur');
    const name = pickText(r, 'player_name');
    const team = pickText(r, 'team_name');
    if (value === null || value <= 0 || !name || !team) continue;
    const date = pickText(r, 'match_date') ?? '';
    const k = key(name, team);
    if ((last.get(k)?.date ?? '') <= date) last.set(k, { name, team, value, date });
  }
  return [...last.values()];
}

// Planilla y plantel publicados (Promiedos): la edad y la nacionalidad que Bzzoiro no trae.
const leagueBio = cache(async (uid: string) => {
  const ctx = await context(uid);
  if (!ctx) return [];
  const [squad, lines] = await Promise.all([
    leagueRows(ctx, 'league_squad', loose),
    leagueRows(ctx, 'league_player_line', lineSchema),
  ]);
  const out = new Map<string, { name: string; team: string; age: number | null; nationality: string | null }>();
  for (const s of squad) {
    const name = pickText(s, 'player_name');
    const team = pickText(s, 'team_name');
    if (name && team)
      out.set(key(name, team), { name, team, age: pick(s, 'age'), nationality: pickText(s, 'nationality') });
  }
  // La planilla trae la edad del día del partido: la última.
  for (const l of [...lines].sort((a, b) => a.match_date.localeCompare(b.match_date))) {
    const age = pick(l, 'age');
    const prev = out.get(key(l.player_name, l.team_name));
    if (age !== null || !prev)
      out.set(key(l.player_name, l.team_name), {
        name: l.player_name,
        team: l.team_name,
        age: age ?? prev?.age ?? null,
        nationality: prev?.nationality ?? null,
      });
  }
  return [...out.values()];
});

const leagueValues = cache(async (uid: string): Promise<LeagueValue[]> => {
  const ctx = await context(uid);
  if (!ctx) return [];
  const [published, raw, bio] = await Promise.all([
    leagueRows(ctx, 'league_market_value', valueSchema),
    privateMatches(uid).then(rawValues),
    leagueBio(uid),
  ]);
  const rawByTeam = groupByTeam(raw, (r) => r.team);
  const bioByTeam = groupByTeam(bio, (b) => b.team);
  const values: LeagueValue[] = latestSeason(published).map((v) => {
    // Donde el valor real queda en el privado, el archivo abierto publica solo el esperado.
    const actual = v.value_eur ?? sameClubPlayer(rawByTeam, v.team_name, v.player_name, (r) => r.name)?.value ?? null;
    const predicted = v.predicted_eur;
    return {
      name: v.player_name,
      team: v.team_name,
      position: v.position_group,
      age: v.age,
      value: actual,
      predicted,
      gapPct:
        v.gap_pct ??
        (actual !== null && predicted !== null && predicted > 0 ? ((actual - predicted) / predicted) * 100 : null),
      contractYears: pick(v, 'contract_years'),
      foreign: pickFlag(v, 'foreign'),
      low: pick(v, 'low_eur', 'low'),
      high: pick(v, 'high_eur', 'high'),
      clubRest: pick(v, 'club_rest_eur', 'club_rest'),
      effects: numbers(v.effects),
      average: pick(v, 'average_eur'),
      market: pick(v, 'market_eur'),
    };
  });
  // Sin tabla publicada para la liga, el valor real del crudo (sin esperado: el modelo corre en el pipeline).
  if (!values.length)
    for (const r of raw)
      values.push({
        name: r.name,
        team: r.team,
        position: null,
        age: null,
        value: r.value,
        predicted: null,
        gapPct: null,
      });
  // Edad y nacionalidad de la planilla cuando la tabla de valores no las trae.
  return values.map((v) => {
    if (v.age !== null && v.foreign !== undefined && v.foreign !== null) return v;
    const b = sameClubPlayer(bioByTeam, v.team, v.name, (x) => x.name);
    return {
      ...v,
      age: v.age ?? b?.age ?? null,
      foreign: v.foreign ?? (b?.nationality && ctx.country ? norm(b.nationality) !== norm(ctx.country) : null),
    };
  });
});

const leagueProfiles = cache(async (uid: string) => {
  const ctx = await context(uid);
  return ctx ? leagueRows(ctx, 'league_player_profile', profileSchema) : [];
});

/** Coeficientes de la regresión de la liga (league_market_value_coef). */
const leagueCoefs = cache(async (uid: string): Promise<CoefRow[]> => {
  const ctx = await context(uid);
  if (!ctx) return [];
  return latestSeason(await leagueRows(ctx, 'league_market_value_coef', loose)).flatMap((c) => {
    const feature = pickText(c, 'feature');
    const coef = pick(c, 'coef');
    return feature && coef !== null
      ? [
          {
            feature,
            coef,
            stdErr: pick(c, 'std_err') ?? 0,
            t: pick(c, 't', 't_stat') ?? 0,
            p: pick(c, 'p', 'p_value') ?? 1,
            low: pick(c, 'ci_low', 'low') ?? coef,
            high: pick(c, 'ci_high', 'high') ?? coef,
          },
        ]
      : [];
  });
});

/** Historial de valuaciones (league_market_value_history) por jugador y club, en orden de fecha. */
const leagueHistory = cache(async (uid: string) => {
  const ctx = await context(uid);
  if (!ctx) return new Map<string, { date: string; value: number }[]>();
  const out = new Map<string, { date: string; value: number }[]>();
  for (const h of await leagueRows(ctx, 'league_market_value_history', loose)) {
    const name = pickText(h, 'player_name', 'player');
    const date = pickText(h, 'date', 'fecha');
    const value = pick(h, 'value_eur', 'valor', 'value');
    if (!name || !date || value === null) continue;
    const k = norm(name);
    out.set(k, [...(out.get(k) ?? []), { date: date.slice(0, 10), value }]);
  }
  for (const list of out.values()) list.sort((a, b) => a.date.localeCompare(b.date));
  return out;
});

/** Ligas con valor real en alguna fuente: transfermarkt-datasets (abierto) o el crudo de Bzzoiro (privado). */
const TM_LEAGUES = new Set(['arg-liga-profesional-argentina', 'bra-serie-a', 'col-primera-a']);
const RAW_VALUE_LEAGUES = new Set([
  'bra-serie-a',
  'bra-serie-b',
  'chi-primera',
  'col-primera-a',
  'ecu-serie-a',
  'per-liga-1',
]);

function noValuesMessage(ctx: ClubContext): string {
  const liga = leagueName(ctx);
  if (TM_LEAGUES.has(ctx.league ?? '')) return `Todavía no hay valores de mercado de la ${liga} en el archivo abierto.`;
  if (RAW_VALUE_LEAGUES.has(ctx.league ?? ''))
    return `El valor real de la ${liga} viene del archivo privado (Bzzoiro) y el esperado todavía no se publica: sin ese acceso, queda vacío.`;
  return `Ninguna fuente abierta publica valores de mercado de la ${liga}.`;
}

// ---------------------------------------------------------------- Valor

const valueData = cache(async (uid: string): Promise<{ run: ModelRun; rows: ValueRow[]; coefs: CoefRow[] }> => {
  const ctx = await context(uid);
  if (!ctx) return { run: sinDatos('valor_mercado', 'El club no está en el archivo abierto.'), rows: [], coefs: [] };
  const [run, values, profiles, projection, published, history, lines] = await Promise.all([
    leagueRun(ctx, 'valor_mercado'),
    leagueValues(uid),
    leagueProfiles(uid),
    leagueRows(ctx, 'league_player_projection', projectionSchema),
    leagueCoefs(uid),
    leagueHistory(uid),
    leagueRows(ctx, 'league_player_line', lineSchema),
  ]);
  const mine = nameMatcher(ctx.names);
  const params = {
    league_name: leagueName(ctx),
    oos: 'cv',
    source_text: `Valores: ${TM_LEAGUES.has(ctx.league ?? '') ? 'transfermarkt-datasets (CC0, datos de Transfermarkt)' : 'Bzzoiro (archivo privado)'} · modelo: Pelotheta, cálculo propio`,
  };
  // Sin la regresión publicada, la curva de edad sale de la liga (valor contra edad y edad²).
  const coefs = published.length ? published : ageCurveCoefs(values);
  const means = leagueMeans(values);
  const ownProfiles = profiles.filter((p) => mine(p.team_name));
  const index = new Map<string, number>();
  for (const p of projection)
    if (p.stat_id === 'rendimiento_indice' && p.value !== null) index.set(p.player_id, p.value);
  // Goles, asistencias y minutos de la planilla de la liga, por jugador del club.
  const totals = new Map<string, { name: string; goals: number; assists: number | null; minutes: number }>();
  for (const l of lines.filter((x) => mine(x.team_name))) {
    const t = totals.get(norm(l.player_name)) ?? { name: l.player_name, goals: 0, assists: null, minutes: 0 };
    const assists = pick(l, 'goal_assist');
    t.goals += pick(l, 'goals') ?? 0;
    t.assists = assists === null ? t.assists : (t.assists ?? 0) + assists;
    t.minutes += pick(l, 'minutes_played') ?? 0;
    totals.set(norm(l.player_name), t);
  }
  const sheet = [...totals.values()];
  const used = new Set<string>();
  const rows = clubValueRows(
    values,
    mine,
    (v) => {
      // El id es el del perfil (el mismo de Jugadores con el archivo privado); sin perfil, uno por nombre.
      const p = findByName(ownProfiles, v.name, (x) => x.player_name);
      let id = p?.player_id ?? slug(v.name);
      for (let n = 2; used.has(id); n++) id = `${slug(v.name)}-${String(n)}`;
      used.add(id);
      const s = findByName(sheet, v.name, (x) => x.name);
      const per90 = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
      const xg = per90(p?.per90_expected_goals);
      const xa = per90(p?.per90_expected_assists);
      return {
        playerId: toId(id),
        performance: {
          rendimiento_indice: (p?.player_id ? index.get(p.player_id) : undefined) ?? null,
          minutos: p?.minutes ?? s?.minutes ?? null,
          goles_asistencias: s && s.minutes > 0 && s.assists !== null ? ((s.goals + s.assists) / s.minutes) * 90 : null,
          // Las fuentes abiertas no separan los penales: es xG + xA.
          npxg_xa: xg !== null && xa !== null ? xg + xa : null,
        },
        history: history.get(norm(v.name)) ?? [],
      };
    },
    { coefs, means },
  );
  // Segundo paso del modelo: corrección por rendimiento con los jugadores del club (si hay 10 con índice).
  const { rows: adjusted, adjust } = performanceAdjust(rows);
  const base = run ?? sinDatos('valor_mercado', noValuesMessage(ctx));
  return {
    coefs,
    rows: adjusted,
    run: {
      ...base,
      status: rows.length && rows.some((r) => r.predicted !== null) ? base.status : 'sin_datos',
      message: rows.length
        ? base.message
        : run
          ? `No hay valores de mercado de ${ctx.name} en el archivo.`
          : base.message,
      // La regresión es de toda la liga; el error se mide sobre el club y es de validación cruzada.
      params: {
        ...base.params,
        ...params,
        ...(published.length ? {} : { coefs_scope: coefs.length ? 'edad' : 'ninguno' }),
      },
      metrics: {
        ...base.metrics,
        ...clubValueMetrics(rows),
        performance_adjust: adjust,
        means: base.metrics.means ?? means,
      },
    },
  };
});

// ---------------------------------------------------------------- Mercado de la liga (Ojeador y nube de Valor)

/** Jugadores de la liga con estadísticas del catálogo: del crudo privado si la web tiene el token, si no del perfil. */
const leaguePlayers = cache(async (uid: string): Promise<LeaguePlayer[]> => {
  const ctx = await context(uid);
  if (!ctx) return [];
  let lines: StatLine[] = seasonStats(await privateMatches(uid));
  if (!lines.length) {
    lines = (await leagueProfiles(uid)).map((p) => ({
      playerId: p.player_id ?? null,
      name: p.player_name,
      team: p.team_name,
      position: p.position,
      minutes: p.minutes,
      stats: profileStats(p),
    }));
  }
  const [values, bio] = await Promise.all([leagueValues(uid), leagueBio(uid)]);
  const bioByTeam = groupByTeam(bio, (b) => b.team);
  // La edad que no trae la tabla de valores sale de la planilla o del plantel publicado.
  return mergeLeague(lines, values, key).map((p) =>
    p.age !== null ? p : { ...p, age: sameClubPlayer(bioByTeam, p.team, p.name, (b) => b.name)?.age ?? null },
  );
});

// ---------------------------------------------------------------- Alternativas

const STYLE: Record<string, string> = {
  goals: 'Goleador',
  expected_goals: 'Rematador',
  expected_assists: 'Asistidor',
  key_pass: 'Creador',
  accurate_pass: 'Distribuidor',
  progressive_ball_carries_count: 'Conductor',
  won_contest: 'Regateador',
  won_tackle: 'Quitador',
  interception: 'Anticipador',
  ball_recovery: 'Recuperador',
  aerial_won: 'Aéreo',
  duel_won: 'Duelista',
  possession_lost: 'Arriesgado',
};
// Las del perfil público que tiene un jugador de campo (atajadas y goles evitados son de arqueros).
const FEATURES: Feature[] = PLAYER_STATS.flatMap(([id, label]) => (STYLE[id] ? [{ id, label, style: STYLE[id] }] : []));
// Con el crudo privado, las de pipeline/similarity.py FEATURES (sin goles sin penal ni npxG, que Bzzoiro no separa).
const RAW_FEATURES: (Feature & { per90: boolean })[] = [
  { id: 'remates', label: 'Remates', style: 'Rematador', per90: true },
  { id: 'xa', label: 'xA', style: 'Asistidor', per90: true },
  { id: 'pases_clave', label: 'Pases clave', style: 'Creador', per90: true },
  { id: 'regates_exitosos', label: 'Regates exitosos', style: 'Regateador', per90: true },
  { id: 'conducciones_progresivas', label: 'Conducciones progresivas', style: 'Conductor', per90: true },
  { id: 'pases', label: 'Pases', style: 'Distribuidor', per90: true },
  { id: 'pct_pases', label: '% de pases', style: 'Preciso', per90: false },
  { id: 'pases_largos', label: 'Pases largos', style: 'Lanzador', per90: true },
  { id: 'centros', label: 'Centros', style: 'Centrador', per90: true },
  { id: 'entradas_ganadas', label: 'Entradas ganadas', style: 'Quitador', per90: true },
  { id: 'intercepciones', label: 'Intercepciones', style: 'Anticipador', per90: true },
  { id: 'recuperaciones', label: 'Recuperaciones', style: 'Recuperador', per90: true },
  { id: 'despejes', label: 'Despejes', style: 'Despejador', per90: true },
  { id: 'aereos_ganados', label: 'Aéreos ganados', style: 'Aéreo', per90: true },
  { id: 'duelos_ganados', label: 'Duelos ganados', style: 'Duelista', per90: true },
];

const alternativesData = cache(
  async (uid: string): Promise<{ run: ModelRun; styles: StyleRow[]; alternatives: AlternativeRow[] }> => {
    const ctx = await context(uid);
    const [profiles, values, raw] = await Promise.all([leagueProfiles(uid), leagueValues(uid), privateMatches(uid)]);
    const withValues = values.some((v) => v.value !== null);
    const source = (stats: string) =>
      `Estadísticas de ${stats} cada 90 minutos${withValues ? '; valores: transfermarkt-datasets y Bzzoiro' : ''} · cálculo propio`;
    if (!ctx)
      return {
        run: sinDatos('alternativas', 'El club no está en el archivo abierto.'),
        styles: [],
        alternatives: [],
      };
    const mine = nameMatcher(ctx.names);
    const valuesByTeam = groupByTeam(values, (v) => v.team);
    const valueOf = (name: string, team: string) => sameClubPlayer(valuesByTeam, team, name, (v) => v.name);
    // Con el crudo privado, las estadísticas de la temporada de toda la liga; si no, el perfil público.
    const lines = seasonStats(raw);
    let candidates: Candidate[];
    let features: Feature[];
    let stats: string;
    if (lines.length) {
      features = RAW_FEATURES.filter((f) => lines.some((l) => l.stats[f.id] !== undefined)).map(
        ({ id, label, style }) => ({ id, label, style }),
      );
      const per90 = new Map(RAW_FEATURES.map((f) => [f.id, f.per90]));
      stats = 'Bzzoiro';
      candidates = lines.map((l) => {
        const v = valueOf(l.name, l.team);
        return {
          playerId: l.playerId ? toId(l.playerId) : null,
          name: l.name,
          team: l.team,
          position: l.position,
          minutes: l.minutes,
          age: v?.age ?? null,
          value: v?.value ?? null,
          features: Object.fromEntries(
            features.map((f) => {
              const x = l.stats[f.id];
              const m = l.minutes ?? 0;
              return [f.id, x === undefined ? null : per90.get(f.id) ? (m > 0 ? (x / m) * 90 : null) : x];
            }),
          ),
        };
      });
    } else {
      features = FEATURES;
      stats = 'Bzzoiro y ScoutingStats (perfil público)';
      candidates = profiles.map((p) => {
        const v = valueOf(p.player_name, p.team_name);
        return {
          playerId: p.player_id ? toId(p.player_id) : null,
          name: p.player_name,
          team: p.team_name,
          position: p.position,
          minutes: p.minutes,
          age: v?.age ?? null,
          value: v?.value ?? null,
          features: Object.fromEntries(
            FEATURES.map((f) => {
              const x = p[`per90_${f.id}`];
              return [f.id, typeof x === 'number' && Number.isFinite(x) ? x : null];
            }),
          ),
        };
      });
    }
    const extra = { league_name: leagueName(ctx), source_text: source(stats) };
    if (!candidates.length) {
      return {
        run: sinDatos('alternativas', `Todavía no hay estadísticas por jugador publicadas de la ${leagueName(ctx)}.`, {
          ...extra,
          features: features.map((f) => ({ ...f })),
        }),
        styles: [],
        alternatives: [],
      };
    }
    const fit = fitAlternatives(
      candidates.filter((c) => mine(c.team)),
      candidates.filter((c) => !mine(c.team)),
      features,
    );
    return { ...fit, run: { ...fit.run, params: { ...fit.run.params, ...extra } } };
  },
);

// ---------------------------------------------------------------- Predictor

export interface NextRival {
  team: string;
  venue: 'local' | 'visitante';
  date: string;
}

/** Partidos de liga con resultado de la temporada más nueva: league_team_match y league_result sin repetir. */
const seasonGames = cache(async (uid: string) => {
  const ctx = await context(uid);
  if (!ctx) return [];
  const [teamRows, results] = await Promise.all([
    leagueRows(ctx, 'league_team_match', teamMatchSchema),
    leagueRows(ctx, 'league_result', resultSchema),
  ]);
  const games = dedupeGames([
    ...teamRows.flatMap((r) =>
      r.goals_for === null || r.goals_against === null
        ? []
        : [
            r.home
              ? {
                  date: r.match_date,
                  home: r.team_name,
                  away: r.opponent,
                  homeGoals: r.goals_for,
                  awayGoals: r.goals_against,
                }
              : {
                  date: r.match_date,
                  home: r.opponent,
                  away: r.team_name,
                  homeGoals: r.goals_against,
                  awayGoals: r.goals_for,
                },
          ],
    ),
    ...results.flatMap((r) =>
      r.home_goals === null || r.away_goals === null
        ? []
        : [
            {
              date: r.match_date,
              home: r.home_team,
              away: r.away_team,
              homeGoals: r.home_goals,
              awayGoals: r.away_goals,
            },
          ],
    ),
  ]);
  // Como el pipeline: la temporada más nueva.
  const season = games.reduce((m, r) => (r.date.slice(0, 4) > m ? r.date.slice(0, 4) : m), '');
  return games.filter((r) => r.date.startsWith(season));
});

const predictorData = cache(async (uid: string) => {
  const ctx = await context(uid);
  if (!ctx) {
    return {
      run: sinDatos('predictor_partido', 'El club no está en el archivo abierto.'),
      predictions: [] as Prediction[],
      strengths: [] as Strength[],
      teamName: uid,
      nextRival: null as NextRival | null,
    };
  }
  const [run, strengthRows, predictionRows, fixtures, games] = await Promise.all([
    leagueRun(ctx, 'predictor_partido'),
    leagueRows(ctx, 'team_strength', strengthSchema),
    leagueRows(ctx, 'league_prediction', predictionSchema),
    leagueRows(ctx, 'league_fixture', fixtureSchema),
    seasonGames(uid),
  ]);
  const mine = nameMatcher(ctx.names);
  const country = ctx.country;
  const league = LEAGUE_NAMES[ctx.league ?? ''] ?? null;
  // Si el archivo acumula temporadas, la del run más nuevo.
  const season = Math.max(...strengthRows.map((s) => s.season_year ?? 0));
  // Los rivales de copa estimados para otro club no le sirven a este: quedan la liga y la zona.
  let strengths: Strength[] = strengthRows
    .filter((s) => (s.season_year ?? 0) === season)
    .filter((s) => (s.competition ?? 'liga') === 'liga' || s.competition === 'zona')
    .map((s) => ({
      team: s.team_name,
      attack: ((s.attack_home ?? 1) + (s.attack_away ?? 1)) / 2,
      defense: ((s.defense_home ?? 1) + (s.defense_away ?? 1)) / 2,
      goalsFor: s.goals_for ?? 0,
      goalsAgainst: s.goals_against ?? 0,
      // 1 es el relleno del pipeline cuando no hay valores: no es un plantel de un euro.
      value: s.squad_value_eur !== null && s.squad_value_eur > 1 ? s.squad_value_eur : null,
      competition: s.competition ?? 'liga',
      estimated: s.estimated ?? false,
      country: s.country,
      league: s.league,
      attackHome: s.attack_home ?? 1,
      attackAway: s.attack_away ?? 1,
      defenseHome: s.defense_home ?? 1,
      defenseAway: s.defense_away ?? 1,
      elo: s.elo,
      form: s.form,
    }));
  const own = predictionRows.filter((p) => mine(p.home_team) || mine(p.away_team));
  // Backtest de toda la liga: las métricas que el run no trae se calculan con las predicciones previas.
  const evaluated = backtestMetrics(
    predictionRows.flatMap((p) =>
      p.p_home === null || p.p_draw === null || p.p_away === null || p.actual_home === null || p.actual_away === null
        ? []
        : [{ pHome: p.p_home, pDraw: p.p_draw, pAway: p.p_away, actualHome: p.actual_home, actualAway: p.actual_away }],
    ),
  );
  const goals = goalsOnlyModel(games);
  const computed: Record<string, Json> = {
    ...(evaluated ?? {}),
    ...(goals ? { mu_home: goals.muHome, mu_away: goals.muAway } : {}),
  };
  const fromRun = run?.status === 'ok' && run.metrics.glm ? run : null;
  // Sin el modelo del pipeline (o sin el club en él), el respaldo «Solo goles» con los resultados de la liga.
  const useGoals = (!fromRun || !strengths.some((s) => s.competition === 'liga' && mine(s.team))) && goals !== null;
  if (useGoals) {
    strengths = goals.strengths.map((s) => ({
      ...s,
      attack: (s.attackHome + s.attackAway) / 2,
      defense: (s.defenseHome + s.defenseAway) / 2,
      value: null,
      competition: 'liga',
      estimated: false,
      country,
      league,
      elo: null,
      form: null,
    }));
  }
  // El nombre con que el predictor busca al club (sus tablas pueden escribirlo distinto que el selector).
  const teamName =
    strengths.find((s) => s.competition === 'liga' && mine(s.team))?.team ??
    own.map((p) => (mine(p.home_team) ? p.home_team : p.away_team))[0] ??
    ctx.name;
  const as = (t: string) => (mine(t) ? teamName : t);
  const predictions: Prediction[] = own
    .map((p): Prediction => {
      const lh = p.lambda_home ?? null;
      const la = p.lambda_away ?? null;
      const matrix = lh !== null && la !== null ? scoreMatrix(lh, la) : [];
      return {
        kind: 'backtest',
        date: p.match_date,
        home: as(p.home_team),
        away: as(p.away_team),
        lambdaHome: lh ?? 0,
        lambdaAway: la ?? 0,
        pHome: p.p_home ?? (matrix.length ? outcomes(matrix).win : 0),
        pDraw: p.p_draw ?? (matrix.length ? outcomes(matrix).draw : 0),
        pAway: p.p_away ?? (matrix.length ? outcomes(matrix).loss : 0),
        topScores: matrix
          .flatMap((row, home) => row.map((p, away) => ({ home, away, p })))
          .sort((a, b) => b.p - a.p)
          .slice(0, 5),
        matrix,
        sim: null,
        actualHome: p.actual_home,
        actualAway: p.actual_away,
        competition: 'liga',
        neutral: false,
      };
    })
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  // Próximo partido de liga contra un rival con fuerza medida: el escenario inicial del predictor.
  const today = new Date().toISOString().slice(0, 10);
  const next = fixtures
    .filter((f) => f.match_date >= today && (mine(f.home_team) || mine(f.away_team)))
    .sort((a, b) => a.match_date.localeCompare(b.match_date))
    .flatMap((f) => {
      const home = mine(f.home_team);
      const opponent = norm(home ? f.away_team : f.home_team);
      const rival = strengths.find((s) => s.competition === 'liga' && !s.estimated && norm(s.team) === opponent);
      return rival
        ? [{ team: rival.team, venue: home ? ('local' as const) : ('visitante' as const), date: f.match_date }]
        : [];
    })[0];
  const ownStrength = strengths.find((s) => s.team === teamName);
  const params: Record<string, Json> = {
    league_country: ownStrength?.country ?? country,
    league_name: ownStrength?.league ?? league,
  };
  const goalsRun = (): ModelRun => ({
    model: 'predictor_partido',
    status: 'ok',
    n: games.length,
    trainedAt: null,
    message: `Modelo «Solo goles» calculado en la web con los ${String(games.length)} partidos de la ${leagueName(ctx)}: el modelo completo todavía no se entrenó para esta liga.`,
    params: { ...params, sources: 'Promiedos', variables_note: 'goles' },
    metrics: {
      ...computed,
      glm: goals ? { names: goals.glm.names, beta: goals.glm.beta } : null,
      chosen: 'Solo goles',
      variables: [
        {
          label: 'Solo goles',
          names: ['ataque', 'defensa', 'local'],
          brier: evaluated?.brier ?? null,
          log_loss: evaluated?.log_loss ?? null,
        },
      ],
      coefs: [],
    },
  });
  return {
    run:
      useGoals && ownStrength
        ? goalsRun()
        : !run
          ? {
              ...sinDatos(
                'predictor_partido',
                `El modelo todavía no se entrenó con los partidos de la ${leagueName(ctx)} y faltan resultados para el respaldo con goles.`,
                params,
              ),
              // El backtest de league_prediction igual se mide aunque no haya modelo para el escenario.
              metrics: computed,
            }
          : !ownStrength
            ? {
                ...run,
                status: 'sin_datos' as const,
                message: `${ctx.name} no tiene fuerza medida en el modelo de la ${leagueName(ctx)}.`,
                params: { ...params, ...run.params },
                metrics: { ...computed, ...run.metrics },
              }
            : {
                ...run,
                // Sin liga en los parámetros, la del club: el selector de rival arranca por ahí.
                params: { ...params, ...run.params },
                metrics: { ...computed, ...run.metrics },
              },
    predictions,
    strengths,
    teamName,
    nextRival: next ?? null,
  };
});

// ---------------------------------------------------------------- Exportados

async function attempt<T>(fn: () => Promise<T>): Promise<ArchiveResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (cause) {
    return failure(cause);
  }
}

export function archiveModelRun(uid: string, model: ModelName): Promise<ArchiveResult<ModelRun>> {
  return attempt(async () =>
    model === 'valor_mercado'
      ? (await valueData(uid)).run
      : model === 'alternativas'
        ? (await alternativesData(uid)).run
        : (await predictorData(uid)).run,
  );
}

export function archiveMarketValues(uid: string) {
  return attempt(async () => {
    const { rows, coefs } = await valueData(uid);
    return { rows, coefs };
  });
}

/** Jugadores de los otros clubes de la liga (como el pool de Boca): la nube de Valor y el mercado del Ojeador. */
export function archiveLeaguePlayers(uid: string) {
  return attempt(async () => {
    const ctx = await context(uid);
    const mine = nameMatcher(ctx?.names ?? []);
    return (await leaguePlayers(uid)).filter((p) => !mine(p.team));
  });
}

/** Edad y nacionalidad publicadas de los jugadores del club (planilla y plantel): lo que falta en su ficha. */
export function archiveSquadBio(uid: string) {
  return attempt(async () => {
    const ctx = await context(uid);
    const mine = nameMatcher(ctx?.names ?? []);
    return (await leagueBio(uid)).filter((b) => mine(b.team));
  });
}

export function archiveAlternatives(uid: string) {
  return attempt(async () => {
    const { styles, alternatives } = await alternativesData(uid);
    return { styles, alternatives };
  });
}

export function archivePredictions(uid: string) {
  return attempt(async () => {
    const { predictions, strengths, teamName, nextRival } = await predictorData(uid);
    return { predictions, strengths, teamName, nextRival };
  });
}

export function archiveStatTests(uid: string): Promise<ArchiveResult<StatTest[]>> {
  return attempt(async () => {
    const ctx = await context(uid);
    if (!ctx) return [];
    return statTests(await seasonGames(uid), nameMatcher(ctx.names));
  });
}
