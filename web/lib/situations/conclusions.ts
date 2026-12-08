// Conclusiones de cualquier club con las mismas reglas que Boca: port de `core.refresh_conclusions()`
// (sql/conclusions.sql) sobre las filas del archivo abierto. Boca sigue leyéndolas de la base; las reglas son
// las de data/conclusion_catalog.csv, copiadas en conclusion-rules.json por `python -m pipeline.conclusions`.

import { pgRound } from '@/lib/situations/compute';
import type { PlayerLine } from '@/lib/stats/player-match';
import type { Id } from '@/lib/team-cookie';

/** Una regla del catálogo, como la recibe `ingest.load_conclusions`. */
export interface ConclusionRule {
  rule_id: string;
  area: string;
  title_es: string;
  kind: string;
  num_key: string;
  den_key: string;
  scope: string;
  factor: number;
  unit: string;
  high: number;
  low: number;
  min_n: number;
  tone_high: string;
  tone_mid: string;
  tone_low: string;
  text_high: string;
  text_mid: string;
  text_low: string;
  link: string;
  sort_order: number;
}

export interface Conclusion {
  id: string;
  /** 0 para el equipo; el id del jugador en las conclusiones individuales. */
  entityId: Id;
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
  /** Cuántos entraron a la comparación: clubes de la liga o jugadores; null si no se sabe. */
  pool?: number | null;
}

export interface ConclusionInput {
  /** Partidos del equipo en todas las competiciones, con las claves de `api.team_match_value`. */
  matches: readonly { competitionCode: string; stats: Readonly<Record<string, number>> }[];
  /** Promedios por partido de los clubes de la liga (como `api.club_season_stat`). */
  clubs: readonly { stats: Readonly<Record<string, number>> }[];
  lines: readonly Pick<PlayerLine, 'playerId' | 'name' | 'position' | 'competitionCode' | 'stats'>[];
  isCup: (competitionCode: string) => boolean;
}

interface Measured {
  entityId: Id;
  value: number;
  reference: number | null;
  percentile: number | null;
  n: number;
  pool: number | null;
}

// Totales de la fuente que la regla de liga pasa a promedio por partido (CTE `club`).
const PER_GAME = new Set(['clean_sheets', 'failed_to_score', 'red_cards_total']);
const TONES = new Set(['positivo', 'negativo', 'neutral']);

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const avg = (xs: readonly number[]) => (xs.length ? sum(xs) / xs.length : null);
const valuesOf = (rows: readonly { stats: Readonly<Record<string, number>> }[], key: string) =>
  rows.flatMap((r) => (r.stats[key] === undefined ? [] : [r.stats[key]]));

const mode = <T>(xs: readonly T[]): T | undefined => {
  const counts = new Map<T, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  return [...counts].toSorted((a, b) => b[1] - a[1])[0]?.[0];
};

type Line = ConclusionInput['lines'][number];

/**
 * Numerador y denominador de un grupo de líneas: solo las competiciones donde alguna línea trae el numerador
 * (un perfil de temporada sin minutos usa los de las planillas de su competición). null sin denominador.
 */
function totals(lines: readonly Line[], num: string, den: string): { num: number; den: number } | null {
  const comps = new Set(lines.filter((l) => l.stats[num] !== undefined).map((l) => l.competitionCode));
  const inComps = lines.filter((l) => comps.has(l.competitionCode));
  const dens = valuesOf(inComps, den);
  return dens.length ? { num: sum(valuesOf(inComps, num)), den: sum(dens) } : null;
}

interface Player {
  id: Id;
  name: string;
  position: string | null;
  minutes: number;
  lines: Line[];
}

/** Jugadores con nombre y posición más repetidos de sus líneas (como `aggregatePlayers`). */
function playersOf(lines: readonly Line[]): Player[] {
  const groups = new Map<Id, Line[]>();
  for (const l of lines) groups.set(l.playerId, [...(groups.get(l.playerId) ?? []), l]);
  return [...groups].map(([id, list]) => ({
    id,
    name: mode(list.map((l) => l.name)) ?? String(id),
    position: mode(list.flatMap((l) => (l.position ? [l.position] : []))) ?? null,
    minutes: sum(valuesOf(list, 'minutes')),
    lines: list,
  }));
}

function measure(rule: ConclusionRule, input: ConclusionInput, players: readonly Player[]): Measured[] {
  const { num_key: num, den_key: den, factor } = rule;
  const team = (value: number, n: number, rest: Partial<Measured> = {}): Measured[] =>
    n >= rule.min_n ? [{ entityId: 0, value, reference: null, percentile: null, n, pool: null, ...rest }] : [];

  if (rule.kind === 'liga') {
    // El valor propio es el promedio en todas las competiciones; la liga es solo la vara del percentil.
    const club = input.clubs.flatMap((c) => {
      const v = c.stats[num];
      if (v === undefined) return [];
      if (!PER_GAME.has(num)) return [v];
      const games = c.stats.games;
      return games ? [v / games] : [];
    });
    const own = valuesOf(input.matches, den);
    const value = avg(own);
    if (value === null || !club.length) return [];
    return team(value, own.length, {
      reference: avg(club),
      percentile: (100 * club.filter((c) => c < value).length) / club.length,
      pool: club.length,
    });
  }

  if (rule.kind === 'competencia') {
    const rows = input.matches.filter((m) => m.stats[num] !== undefined);
    const cup = avg(
      valuesOf(
        rows.filter((m) => input.isCup(m.competitionCode)),
        num,
      ),
    );
    const league = avg(
      valuesOf(
        rows.filter((m) => !input.isCup(m.competitionCode)),
        num,
      ),
    );
    if (cup === null || !league) return [];
    return team(cup / league, rows.filter((m) => input.isCup(m.competitionCode)).length, { reference: league });
  }

  if (rule.kind === 'proporcion' && rule.scope === 'equipo') {
    const both = input.matches.filter((m) => m.stats[num] !== undefined && m.stats[den] !== undefined);
    const d = sum(valuesOf(both, den));
    return d > 0 ? team((sum(valuesOf(both, num)) / d) * factor, d) : [];
  }

  if (rule.kind === 'proporcion') {
    const t = players.filter((p) => p.position === rule.scope).flatMap((p) => totals(p.lines, num, den) ?? []);
    const d = sum(t.map((x) => x.den));
    return d > 0 ? team((sum(t.map((x) => x.num)) / d) * factor, d) : [];
  }

  if (rule.kind === 'cuota') {
    // Parte de la posición en el total del plantel sobre su parte de los minutos, en las competiciones con dato.
    const comps = new Set(input.lines.filter((l) => l.stats[num] !== undefined).map((l) => l.competitionCode));
    let groupNum = 0;
    let squadNum = 0;
    let groupMin = 0;
    let squadMin = 0;
    for (const p of players) {
      const lines = p.lines.filter((l) => comps.has(l.competitionCode));
      const n = sum(valuesOf(lines, num));
      const m = sum(valuesOf(lines, 'minutes'));
      squadNum += n;
      squadMin += m;
      if (p.position === rule.scope) {
        groupNum += n;
        groupMin += m;
      }
    }
    if (squadNum <= 0 || squadMin <= 0 || groupMin <= 0) return [];
    return team(groupNum / squadNum / (groupMin / squadMin), squadNum, { reference: (100 * groupMin) / squadMin });
  }

  if (rule.kind === 'jugador') {
    const plantel = rule.scope === 'plantel';
    const values = players.flatMap((p) => {
      const inScope =
        plantel ||
        (rule.scope === 'todos' ? p.position !== null && p.position !== 'Arquero' : p.position === rule.scope);
      if (!inScope || p.minutes < (plantel ? 45 : 450)) return [];
      const t = totals(p.lines, num, den);
      return t && t.den > 0 && t.den >= rule.min_n ? [{ id: p.id, value: (t.num / t.den) * factor, n: t.den }] : [];
    });
    const reference = avg(values.map((v) => v.value));
    // rank() de Postgres: los empatados comparten el puesto más bajo.
    return values.map((v) => ({
      entityId: v.id,
      value: v.value,
      reference,
      percentile:
        values.length > 1 ? (100 * values.filter((o) => o.value < v.value).length) / (values.length - 1) : null,
      n: v.n,
      pool: values.length,
    }));
  }
  return [];
}

/** Conclusiones con frase, por orden del catálogo y nombre del jugador (como las lee Boca de `api.conclusion`). */
export function computeConclusions(rules: readonly ConclusionRule[], input: ConclusionInput): Conclusion[] {
  const players = playersOf(input.lines);
  const byId = new Map(players.map((p) => [p.id, p]));
  const byName = (a: Conclusion, b: Conclusion) => (a.playerName ?? '').localeCompare(b.playerName ?? '', 'es');
  return rules
    .toSorted((a, b) => a.sort_order - b.sort_order)
    .flatMap((rule) =>
      measure(rule, input, players)
        .flatMap((m): Conclusion[] => {
          if (!Number.isFinite(m.value)) return [];
          const x = m.percentile ?? m.value;
          const band = x >= rule.high ? 'alta' : x <= rule.low ? 'baja' : 'media';
          const [tone, text] =
            band === 'alta'
              ? [rule.tone_high, rule.text_high]
              : band === 'baja'
                ? [rule.tone_low, rule.text_low]
                : [rule.tone_mid, rule.text_mid];
          if (!text || !TONES.has(tone)) return [];
          const player = m.entityId === 0 ? undefined : byId.get(m.entityId);
          return [
            {
              id: rule.rule_id,
              entityId: m.entityId,
              playerName: player?.name ?? null,
              playerPosition: player?.position ?? null,
              area: rule.area,
              title: rule.title_es,
              kind: rule.kind,
              scope: rule.scope,
              unit: rule.unit,
              link: rule.link,
              band,
              tone: tone as Conclusion['tone'],
              text,
              value: pgRound(m.value, 4),
              reference: m.reference === null ? null : pgRound(m.reference, 4),
              percentile: m.percentile === null ? null : pgRound(m.percentile, 1),
              n: m.n,
              pool: m.pool,
            },
          ];
        })
        .toSorted(byName),
    );
}
