import 'server-only';

import { getClubSituationMatches } from '@/lib/data/archive/situations';
import type { DataResult } from '@/lib/data/players';
import type { SelectedTeam } from '@/lib/selected-team';
import {
  forTeam,
  MATCH_STATS,
  METRICS,
  type MainMetric,
  type SituationCard,
  type SituationMatch,
  type SituationRow,
} from '@/lib/situations/board';
import { aggregateRows, ESTIMATED, situationMembers, type SituMatch } from '@/lib/situations/compute';
import { createApiClient } from '@/lib/supabase/server';

const PAGE = 1000;
const METRIC_IDS = new Set(Object.keys(METRICS));

/** Objeto JSON de la base con valores numéricos; cualquier otra cosa se descarta. */
function numbers(json: unknown): Record<string, number> {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return {};
  return Object.fromEntries(Object.entries(json).filter((e): e is [string, number] => typeof e[1] === 'number'));
}

function fail(cause: unknown): { ok: false; code: 'PEL-DB-001'; detail: string } {
  return { ok: false, code: 'PEL-DB-001', detail: cause instanceof Error ? cause.message : String(cause) };
}

export interface Conclusion {
  id: string;
  /** 0 para el equipo; el id del jugador en las conclusiones individuales. */
  entityId: number;
  playerName: string | null;
  /** Posición del jugador (Arquero, Defensor, Mediocampista o Delantero). */
  playerPosition: string | null;
  area: string;
  title: string;
  kind: string;
  scope: string;
  unit: string;
  link: string;
  band: string;
  tone: 'positivo' | 'negativo' | 'neutral';
  text: string;
  value: number;
  reference: number | null;
  percentile: number | null;
  n: number;
}

export interface SituationsData {
  conclusions: Conclusion[];
  cards: SituationCard[];
  /** Por id de partido: número en Boca, id de la fuente en el resto de los clubes. */
  matches: Record<string, SituationMatch>;
  /** % de victorias del equipo en toda la temporada (la base de cada tarjeta). */
  baseWinPct: number | null;
}

type Api = ReturnType<typeof createApiClient>;

/** Catálogo de tarjetas: el mismo para todos los clubes. */
const catalogQuery = (api: Api) =>
  api
    .from('situational_catalog')
    .select(
      'card_id, category, title_es, condition_es, params_es, measured_es, required_data, level, available, estimated, reason_es, sort_order, main_metric, extra_metrics',
    )
    .order('sort_order')
    .limit(500);
type CatalogRow = NonNullable<Awaited<ReturnType<typeof catalogQuery>>['data']>[number];

/** Tarjetas del catálogo con sus filas; `fix` ajusta disponibilidad y textos para otros clubes. */
function toCards(
  catalog: CatalogRow[],
  rowsByCard: Map<string, SituationRow[]>,
  fix: (c: SituationCard) => SituationCard = (c) => c,
): SituationCard[] {
  return catalog.flatMap((c): SituationCard[] =>
    c.card_id && c.category && c.title_es
      ? [
          fix({
            id: c.card_id,
            category: c.category,
            title: c.title_es,
            condition: c.condition_es ?? '',
            params: c.params_es ?? '',
            measured: c.measured_es ?? '',
            required: c.required_data ?? '',
            level: c.level ?? 'A',
            available: c.available ?? false,
            estimated: c.estimated ?? false,
            reason: c.reason_es ?? '',
            extraMetrics: (c.extra_metrics ?? '').split(' ').filter((k) => k in MATCH_STATS),
            mainMetric: METRIC_IDS.has(c.main_metric ?? '') ? (c.main_metric as MainMetric) : 'win_pct',
            rows: (rowsByCard.get(c.card_id) ?? []).sort((a, b) => a.order - b.order || a.param.localeCompare(b.param)),
          }),
        ]
      : [],
  );
}

/** Situaciones de otro club: las tarjetas calculables, partido por partido, desde el archivo abierto. */
async function clubSituations(team: SelectedTeam, api: Api): Promise<DataResult<SituationsData>> {
  const [catalog, archive] = await Promise.all([catalogQuery(api), getClubSituationMatches(team.uid)]);
  if (catalog.error) return fail(catalog.error.message);
  if (!archive.ok) return archive;
  const ms: SituMatch[] = archive.data?.matches ?? [];
  const { members, missing, computed } = archive.data
    ? situationMembers(ms, { ...archive.data.ctx, team: team.name })
    : { members: [], missing: new Map<string, string>(), computed: new Set<string>() };
  const { rows, baseWinPct } = aggregateRows(members, ms);
  const none = `No hay partidos de ${team.name} en el archivo abierto`;
  return {
    ok: true,
    data: {
      // Las conclusiones salen del análisis en Python, que hoy corre solo para Boca.
      conclusions: [],
      cards: toCards(catalog.data, rows, (c) => {
        const ok = c.available && computed.has(c.id);
        const reason = c.available
          ? (missing.get(c.id) ?? (ms.length ? `Para ${team.name}, el archivo abierto no trae este dato` : none))
          : c.reason;
        return {
          ...c,
          title: forTeam(c.title, team.name),
          condition: forTeam(c.condition, team.name),
          params: forTeam(c.params, team.name),
          measured: forTeam(c.measured, team.name),
          required: forTeam(c.required, team.name),
          available: ok,
          estimated: c.estimated || (ok && ESTIMATED.has(c.id)),
          reason: ok ? '' : forTeam(reason, team.name),
        };
      }),
      matches: Object.fromEntries(
        ms.map((m) => [
          m.id,
          {
            date: m.date,
            competition: m.competition,
            opponent: m.opponent,
            home: m.home,
            goalsFor: m.gf,
            goalsAgainst: m.ga,
            result: m.gf > m.ga ? 'G' : m.gf === m.ga ? 'E' : 'P',
          },
        ]),
      ),
      baseWinPct,
    },
  };
}

/** Catálogo, resultados y partidos de cada fila de las tarjetas de Situaciones (9.6) del equipo elegido. */
export async function getSituations(team: SelectedTeam): Promise<DataResult<SituationsData>> {
  try {
    const api = createApiClient();
    if (!team.isBoca) return await clubSituations(team, api);
    const [catalog, results, concl] = await Promise.all([
      catalogQuery(api),
      api
        .from('situational_result')
        .select(
          'card_id, param_value, param_order, n, w, d, l, win_pct, ppg, goal_diff, base_win_pct, delta, gf_avg, ga_avg, clean_pct, scored_pct, base_ppg, base_gf, base_ga, base_clean, stats, base_stats',
        )
        .limit(3000),
      api
        .from('conclusion')
        .select(
          'rule_id, entity_id, player_name, player_position, area, title_es, kind, scope, unit, link, sort_order, band, value, reference, percentile, n, tone, text_es',
        )
        .neq('text_es', '')
        .order('sort_order')
        .order('player_name')
        .limit(1000),
    ]);
    if (catalog.error) return fail(catalog.error.message);
    if (results.error) return fail(results.error.message);

    // Partidos de cada fila, de a 1000 (el tope de la Data API).
    const members: { card_id: string | null; param_value: string | null; match_id: number | null }[] = [];
    const matches: Record<string, SituationMatch> = {};
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await api
        .from('situational_match')
        .select(
          'card_id, param_value, match_id, match_date, competition_name, opponent, home, goals_for, goals_against, result',
        )
        .order('card_id')
        .order('param_value')
        .order('match_id')
        .range(from, from + PAGE - 1);
      if (error) return fail(error.message);
      for (const m of data) {
        members.push(m);
        if (m.match_id !== null && !(m.match_id in matches)) {
          matches[m.match_id] = {
            date: m.match_date ?? '',
            competition: m.competition_name ?? '',
            opponent: m.opponent ?? '',
            home: m.home ?? false,
            goalsFor: m.goals_for ?? 0,
            goalsAgainst: m.goals_against ?? 0,
            result: m.result ?? '',
          };
        }
      }
      if (data.length < PAGE) break;
    }
    const byRow = new Map<string, number[]>();
    for (const m of members) {
      if (m.card_id === null || m.param_value === null || m.match_id === null) continue;
      const key = `${m.card_id}|${m.param_value}`;
      byRow.set(key, [...(byRow.get(key) ?? []), m.match_id]);
    }

    const rowsByCard = new Map<string, SituationRow[]>();
    let baseWinPct: number | null = null;
    for (const r of results.data) {
      if (r.card_id === null || r.param_value === null) continue;
      baseWinPct ??= r.base_win_pct;
      const list = rowsByCard.get(r.card_id) ?? [];
      list.push({
        param: r.param_value,
        order: r.param_order ?? 0,
        n: r.n ?? 0,
        w: r.w ?? 0,
        d: r.d ?? 0,
        l: r.l ?? 0,
        winPct: r.win_pct ?? 0,
        ppg: r.ppg ?? 0,
        goalDiff: r.goal_diff ?? 0,
        base: r.base_win_pct ?? 0,
        delta: r.delta ?? 0,
        gf: r.gf_avg ?? 0,
        ga: r.ga_avg ?? 0,
        cleanPct: r.clean_pct ?? 0,
        scoredPct: r.scored_pct ?? 0,
        base2: { ppg: r.base_ppg ?? 0, gf: r.base_gf ?? 0, ga: r.base_ga ?? 0, clean: r.base_clean ?? 0 },
        stats: numbers(r.stats),
        baseStats: numbers(r.base_stats),
        // Partidos de la fila, del más reciente al más viejo.
        matchIds: (byRow.get(`${r.card_id}|${r.param_value}`) ?? []).sort((a, b) =>
          (matches[b]?.date ?? '').localeCompare(matches[a]?.date ?? ''),
        ),
      });
      rowsByCard.set(r.card_id, list);
    }

    return {
      ok: true,
      data: {
        // Solo las conclusiones con frase y tono: la banda media de algunas reglas no dice nada.
        conclusions: (concl.data ?? []).flatMap((c): Conclusion[] =>
          c.rule_id &&
          c.text_es &&
          (c.tone === 'positivo' || c.tone === 'negativo' || c.tone === 'neutral') &&
          c.value !== null
            ? [
                {
                  id: c.rule_id,
                  entityId: c.entity_id ?? 0,
                  playerName: c.player_name,
                  playerPosition: c.player_position,
                  area: c.area ?? '',
                  title: c.title_es ?? '',
                  kind: c.kind ?? '',
                  scope: c.scope ?? '',
                  unit: c.unit ?? '',
                  link: c.link ?? '',
                  band: c.band ?? '',
                  tone: c.tone,
                  text: c.text_es,
                  value: c.value,
                  reference: c.reference,
                  percentile: c.percentile,
                  n: c.n ?? 0,
                },
              ]
            : [],
        ),
        cards: toCards(catalog.data, rowsByCard),
        matches,
        baseWinPct,
      },
    };
  } catch (cause) {
    return fail(cause);
  }
}
