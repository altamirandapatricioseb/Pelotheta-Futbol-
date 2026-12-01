import 'server-only';

import { cache } from 'react';
import { z } from 'zod';

import type { Json } from '@/lib/database.types';
import type {
  AlternativeRow,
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
import { type LeaguePlayer, mergeLeague, profileStats, seasonStats, type StatLine } from '@/lib/models/league-market';
import { outcomes, scoreMatrix } from '@/lib/models/predictor';
import { statTests } from '@/lib/models/stat-tests';
import { type Candidate, type Feature, fitAlternatives } from '@/lib/models/styles';
import { clubValueMetrics, clubValueRows, type LeagueValue } from '@/lib/models/value-rows';
import { toId } from '@/lib/team-cookie';

// Modelos (Valor, Alternativas, Predictor, Ojeador) de cualquier club desde el archivo abierto, con la
// forma de Boca. Todo se lee de la liga del club (partición liga=…); lo que la liga no tiene queda vacío.

const num = z.union([z.number(), z.bigint().transform(Number)]).nullable();
const text = z.string().nullable();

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
const valueSchema = z.object({
  player_name: z.string(),
  team_name: z.string(),
  position_group: text,
  age: num,
  value_eur: num,
  predicted_eur: num,
  gap_pct: num,
});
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
const fixtureSchema = z.object({ match_date: z.string(), home_team: z.string(), away_team: z.string() });
const playerMatchSchema = z.object({ player_name: z.string(), team_name: z.string() }).catchall(z.unknown());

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

const context = cache(async (uid: string): Promise<ClubContext | null> => {
  const ctx = await getClubContext(uid);
  if (!ctx.ok) throw new Error(ctx.detail);
  return ctx.data;
});

/** Filas de una tabla en la partición de la liga del club (no las de otras ligas del país ni de copas). */
async function leagueRows<T>(ctx: ClubContext, tabla: string, schema: z.ZodType<T>, priv = false): Promise<T[]> {
  if (!ctx.league) return [];
  return (await readScoped(ctx.uid, tabla, schema, { priv })).filter((x) => x.league === ctx.league).map((x) => x.row);
}

const leagueName = (ctx: ClubContext | null) =>
  ctx?.league ? `${LEAGUE_NAMES[ctx.league] ?? ctx.league}${ctx.country ? ` de ${ctx.country}` : ''}` : 'su liga';
const key = (name: string, team: string) => `${norm(name)}|${norm(team)}`;
const sinDatos = (model: ModelName, message: string): ModelRun => ({
  model,
  status: 'sin_datos',
  n: 0,
  metrics: {},
  params: {},
  message,
  trainedAt: null,
});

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

const leagueValues = cache(async (uid: string): Promise<LeagueValue[]> => {
  const ctx = await context(uid);
  if (!ctx) return [];
  return (await leagueRows(ctx, 'league_market_value', valueSchema)).map((v) => ({
    name: v.player_name,
    team: v.team_name,
    position: v.position_group,
    age: v.age,
    value: v.value_eur,
    predicted: v.predicted_eur,
    gapPct: v.gap_pct,
  }));
});

const leagueProfiles = cache(async (uid: string) => {
  const ctx = await context(uid);
  return ctx ? leagueRows(ctx, 'league_player_profile', profileSchema) : [];
});

// ---------------------------------------------------------------- Valor

const valueData = cache(async (uid: string): Promise<{ run: ModelRun; rows: ValueRow[] }> => {
  const ctx = await context(uid);
  if (!ctx) return { run: sinDatos('valor_mercado', 'El club no está en el archivo abierto.'), rows: [] };
  const [run, values, profiles, projection] = await Promise.all([
    leagueRun(ctx, 'valor_mercado'),
    leagueValues(uid),
    leagueProfiles(uid),
    leagueRows(ctx, 'league_player_projection', projectionSchema),
  ]);
  const mine = nameMatcher(ctx.names);
  // El id es el del perfil (el mismo de Jugadores con el archivo privado); sin perfil, uno por nombre.
  const profileOf = new Map(profiles.filter((p) => mine(p.team_name)).map((p) => [norm(p.player_name), p]));
  const index = new Map<string, number>();
  for (const p of projection)
    if (p.stat_id === 'rendimiento_indice' && p.value !== null) index.set(p.player_id, p.value);
  const used = new Set<string>();
  const rows = clubValueRows(values, mine, (v) => {
    const p = profileOf.get(norm(v.name));
    let id = p?.player_id ?? slug(v.name);
    for (let n = 2; used.has(id); n++) id = `${slug(v.name)}-${String(n)}`;
    used.add(id);
    return {
      playerId: toId(id),
      performance: {
        rendimiento_indice: (p?.player_id ? index.get(p.player_id) : undefined) ?? null,
        minutos: p?.minutes ?? null,
      },
    };
  });
  if (!run) {
    return { run: sinDatos('valor_mercado', `Todavía no hay valores de mercado de la ${leagueName(ctx)}.`), rows: [] };
  }
  if (!rows.length) {
    return {
      run: { ...run, status: 'sin_datos', message: `No hay valores de mercado de ${ctx.name} en el archivo.` },
      rows,
    };
  }
  return {
    run: {
      ...run,
      // La regresión es de toda la liga; el error se mide sobre el club y es de validación cruzada.
      params: { ...run.params, league_name: leagueName(ctx), oos: 'cv' },
      metrics: { ...run.metrics, ...clubValueMetrics(rows) },
    },
    rows,
  };
});

// ---------------------------------------------------------------- Mercado de la liga (Ojeador y nube de Valor)

/** Jugadores de la liga con estadísticas del catálogo: del crudo privado si la web tiene el token, si no del perfil. */
const leaguePlayers = cache(async (uid: string): Promise<LeaguePlayer[]> => {
  const ctx = await context(uid);
  if (!ctx) return [];
  let lines: StatLine[] = [];
  if (process.env.HF_TOKEN) {
    try {
      lines = seasonStats(await leagueRows(ctx, 'league_player_match', playerMatchSchema, true));
    } catch {
      lines = []; // sin el privado se sigue con lo público
    }
  }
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
  return mergeLeague(lines, await leagueValues(uid), key);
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

const alternativesData = cache(
  async (uid: string): Promise<{ run: ModelRun; styles: StyleRow[]; alternatives: AlternativeRow[] }> => {
    const ctx = await context(uid);
    const [profiles, values] = await Promise.all([leagueProfiles(uid), leagueValues(uid)]);
    if (!ctx || !profiles.length) {
      return {
        run: sinDatos('alternativas', `Todavía no hay estadísticas por jugador publicadas de la ${leagueName(ctx)}.`),
        styles: [],
        alternatives: [],
      };
    }
    const mine = nameMatcher(ctx.names);
    const valueOf = new Map(values.map((v) => [key(v.name, v.team), v]));
    const candidate = (p: (typeof profiles)[number]): Candidate => {
      const v = valueOf.get(key(p.player_name, p.team_name));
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
    };
    return fitAlternatives(
      profiles.filter((p) => mine(p.team_name)).map(candidate),
      profiles.filter((p) => !mine(p.team_name)).map(candidate),
      FEATURES,
    );
  },
);

// ---------------------------------------------------------------- Predictor

export interface NextRival {
  team: string;
  venue: 'local' | 'visitante';
  date: string;
}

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
  const [run, strengthRows, predictionRows, fixtures] = await Promise.all([
    leagueRun(ctx, 'predictor_partido'),
    leagueRows(ctx, 'team_strength', strengthSchema),
    leagueRows(ctx, 'league_prediction', predictionSchema),
    leagueRows(ctx, 'league_fixture', fixtureSchema),
  ]);
  const mine = nameMatcher(ctx.names);
  // Si el archivo acumula temporadas, la del run más nuevo.
  const season = Math.max(...strengthRows.map((s) => s.season_year ?? 0));
  // Los rivales de copa estimados para otro club no le sirven a este: quedan la liga y la zona.
  const strengths: Strength[] = strengthRows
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
  return {
    run: !run
      ? sinDatos('predictor_partido', `El modelo todavía no se entrenó con los partidos de la ${leagueName(ctx)}.`)
      : !ownStrength
        ? {
            ...run,
            status: 'sin_datos' as const,
            message: `${ctx.name} no tiene fuerza medida en el modelo de la ${leagueName(ctx)}.`,
          }
        : {
            ...run,
            // Sin liga en los parámetros, la del club: el selector de rival arranca por ahí.
            params: {
              league_country: ownStrength.country ?? ctx.country,
              league_name: ownStrength.league ?? LEAGUE_NAMES[ctx.league ?? ''] ?? null,
              ...run.params,
            },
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
  return attempt(async () => ({ rows: (await valueData(uid)).rows, coefs: [] }));
}

/** Jugadores de los otros clubes de la liga (como el pool de Boca): la nube de Valor y el mercado del Ojeador. */
export function archiveLeaguePlayers(uid: string) {
  return attempt(async () => {
    const ctx = await context(uid);
    const mine = nameMatcher(ctx?.names ?? []);
    return (await leaguePlayers(uid)).filter((p) => !mine(p.team));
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
    const rows = (await leagueRows(ctx, 'league_result', resultSchema)).flatMap((r) =>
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
    );
    // Como el pipeline: la temporada más nueva.
    const season = rows.reduce((m, r) => (r.date.slice(0, 4) > m ? r.date.slice(0, 4) : m), '');
    return statTests(
      rows.filter((r) => r.date.startsWith(season)),
      nameMatcher(ctx.names),
    );
  });
}
