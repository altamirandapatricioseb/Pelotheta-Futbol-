// Situaciones de cualquier club, partido por partido, desde el archivo abierto: port de las tarjetas de
// sql/situational/a_*.sql a k_*.sql (qué partidos entran en cada fila) y de la agregación de
// zz_refresh.sql (G-E-P, % de victorias, base de la temporada, estadísticas). Boca sigue en SQL.

import type { Id } from '@/lib/team-cookie';
import { MATCH_STATS, type SituationRow } from '@/lib/situations/board';

/** Gol con minuto (1 a 90: la fuente no da descuento ni período). */
export interface SituGoal {
  minute: number;
  mine: boolean;
}

/** Línea de un jugador propio en un partido (Promiedos). */
export interface SituLine {
  player: string;
  name: string;
  position: string | null;
  age: number | null;
  started: boolean;
  minutes: number | null;
  goals: number;
  assists: number;
  booked: boolean;
}

export interface SituMatch {
  id: string;
  date: string;
  /** Torneo («Série A», «Primera División · Apertura»): agrupa localía, primeras fechas y copas. */
  competition: string;
  cup: boolean;
  home: boolean;
  opponent: string;
  gf: number;
  ga: number;
  referee: string | null;
  /** Goles con minuto; null si la liga no los publica o no cierran con el marcador. */
  goals: SituGoal[] | null;
  /** Goles por tramo de 15' (6 tramos); null si no hay. */
  bands: { for: number[]; against: number[] } | null;
  stats: Record<string, number>;
  /** Expulsados de cada lado (sin minuto); null si la fuente no lo dice. */
  reds: { for: number; against: number } | null;
  lineup: SituLine[] | null;
}

export interface SituContext {
  team: string;
  /** Puesto de cada club en la tabla anual de la liga (clave `nameKey`) y cantidad de clubes. */
  rank: Map<string, number>;
  tableSize: number;
  /** Tercio de goles recibidos por partido en la liga: 1 = recibe pocos. */
  conceded: Map<string, number>;
  /** Elo propio actual (solo Argentina). */
  elo: Map<string, number>;
  /** Amarillas por partido de cada árbitro en la liga. */
  refereeYellows: Map<string, number>;
}

export interface Member {
  card: string;
  param: string;
  order: number;
  id: string;
}

export const nameKey = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Por qué una tarjeta queda n/d para un club (se lee después de «Falta: …»).
export const WHY = {
  minutes: 'La liga no publica el minuto de cada gol en el archivo abierto',
  timeline: 'La liga no publica los goles por tramo de 15 minutos en el archivo abierto',
  stat: 'La liga no publica esa estadística del partido en el archivo abierto',
  reds: 'La liga no publica las expulsiones en el archivo abierto',
  referee: 'La liga no publica los árbitros en el archivo abierto',
  lineup: 'La liga no publica alineaciones en el archivo abierto',
  table: 'La liga no tiene tabla anual en el archivo abierto',
  elo: 'El Elo propio solo se calcula para la Liga Profesional argentina',
  cups: 'El archivo abierto no trae partidos de copa del club',
};

/** Tarjetas que en los clubes salen de un dato aproximado (Elo actual, cambios por minutos jugados). */
export const ESTIMATED = new Set(['s091', 's120', 's121', 's122']);

const BANDS = ['0-15', '16-30', '31-45+', '46-60', '61-75', '76-90+'];
const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const MONTHS = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const band = (minute: number) => Math.min(6, Math.max(1, Math.ceil(minute / 15)));
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const points = (m: SituMatch) => (m.gf > m.ga ? 3 : m.gf === m.ga ? 1 : 0);
const result = (m: SituMatch) => (m.gf > m.ga ? 'G' : m.gf === m.ga ? 'E' : 'P');
const days = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** Goles [a favor, en contra] hasta el minuto inclusive; null si no se puede saber. */
function scoreAt(m: SituMatch, minute: number): [number, number] | null {
  if (m.goals) {
    const until = m.goals.filter((g) => g.minute <= minute);
    return [until.filter((g) => g.mine).length, until.filter((g) => !g.mine).length];
  }
  if (m.bands && minute % 15 === 0) {
    const k = minute / 15;
    return [sum(m.bands.for.slice(0, k)), sum(m.bands.against.slice(0, k))];
  }
  return null;
}

/** Tramos (1 a 6) en que marcó cada lado. */
function goalBands(m: SituMatch, mine: boolean): number[] {
  if (m.goals) return [...new Set(m.goals.filter((g) => g.mine === mine).map((g) => band(g.minute)))];
  const counts = m.bands ? (mine ? m.bands.for : m.bands.against) : [];
  return counts.flatMap((n, i) => (n > 0 ? [i + 1] : []));
}

/** Quién marcó primero: true el equipo, false el rival, null sin goles; undefined si no se sabe. */
function firstScorer(m: SituMatch): boolean | null | undefined {
  if (m.gf + m.ga === 0) return null;
  const times = m.goals
    ? m.goals.map((g) => ({ at: g.minute, mine: g.mine }))
    : [true, false].flatMap((mine) => goalBands(m, mine).map((b) => ({ at: b, mine })));
  const first = Math.min(...times.map((t) => t.at));
  const sides = new Set(times.filter((t) => t.at === first).map((t) => t.mine));
  return sides.size === 1 ? [...sides][0] : undefined;
}

/** Postgres `ntile(n)` sobre valores ya ordenados: el resto va a los primeros grupos. */
export function ntile(count: number, n: number): number[] {
  const size = Math.floor(count / n);
  const extra = count % n;
  return Array.from({ length: count }, (_, i) => {
    const big = extra * (size + 1);
    return i < big ? Math.floor(i / (size + 1)) + 1 : extra + Math.floor((i - big) / size) + 1;
  });
}

/** `dense_rank()` de una lista de claves ya en orden de ranking. */
function denseRank<T>(sorted: readonly T[], key: (t: T) => string): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of sorted) if (!out.has(key(t))) out.set(key(t), out.size + 1);
  return out;
}

const byCountThenName = (count: Map<string, number>) =>
  denseRank(
    [...count].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es')),
    ([k]) => k,
  );

/**
 * Las filas de cada tarjeta calculable: (tarjeta, parámetro, orden, partido). `missing` dice por qué
 * no se pudo una tarjeta que sí está portada; las que no figuran en ninguno de los dos no tienen fuente.
 */
export function situationMembers(
  all: readonly SituMatch[],
  ctx: SituContext,
): { members: Member[]; missing: Map<string, string>; computed: Set<string> } {
  const ms = all.toSorted((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const members: Member[] = [];
  const missing = new Map<string, string>();
  const computed = new Set<string>();
  type Emit = (param: string, order: number, m: SituMatch | undefined) => void;
  const card = (id: string, why: string | null, run: (emit: Emit) => void) => {
    if (why !== null) {
      missing.set(id, why);
      return;
    }
    computed.add(id);
    run((param, order, m) => {
      if (m) members.push({ card: id, param, order, id: m.id });
    });
  };
  const need = (ok: boolean, why: string) => (ok ? null : why);
  const has = (key: string) => ms.some((m) => m.stats[key] !== undefined);
  const next = (i: number) => ms[i + 1];

  // --- A. Marcador y remontadas ---
  const timed = ms.filter((m) => m.goals ?? m.bands);
  const minuted = ms.filter((m) => m.goals);
  // Con el dato en pocos partidos (solo las copas de un club de la Liga Profesional) las filas mezclarían esa
  // muestra con la base de toda la temporada: hace falta en la mitad de los partidos o más.
  const most = (xs: readonly SituMatch[]) => xs.length > 0 && xs.length * 2 >= ms.length;
  const anyTimed = need(most(timed), WHY.timeline);
  const anyMinute = need(most(minuted), WHY.minutes);
  const firstBand = (m: SituMatch, mine: boolean) => {
    const b = m.goals ? m.goals.filter((g) => g.mine === mine).map((g) => band(g.minute)) : goalBands(m, mine);
    return b.length ? Math.min(...b) : null;
  };
  for (const [id, mine] of [
    ['s001', true],
    ['s002', false],
  ] as const) {
    card(id, anyTimed, (emit) => {
      for (const m of timed) {
        const b = firstBand(m, mine);
        if (b !== null) emit(BANDS[b - 1] ?? '', b, m);
      }
    });
  }
  const ht = (m: SituMatch) => {
    const s = scoreAt(m, 45);
    return s ? s[0] - s[1] : null;
  };
  card('s003', anyTimed, (emit) => {
    for (const m of timed) {
      const d = ht(m);
      if (d !== null && d > 0) emit(`+${String(Math.min(d, 3))}${d >= 3 ? ' o más' : ''}`, Math.min(d, 3), m);
    }
  });
  card('s004', anyTimed, (emit) => {
    for (const m of timed) {
      const d = ht(m);
      if (d !== null && d < 0) emit(`−${String(Math.min(-d, 3))}${d <= -3 ? ' o más' : ''}`, Math.min(-d, 3), m);
    }
  });
  card('s005', anyTimed, (emit) => {
    for (const m of timed) {
      const s = scoreAt(m, 45);
      if (s && s[0] === s[1]) emit(s[0] === 0 ? '0-0' : '1-1 o más', s[0] === 0 ? 1 : 2, m);
    }
  });
  const diffAt = (m: SituMatch, minute: number) => {
    const s = scoreAt(m, minute);
    return s ? s[0] - s[1] : null;
  };
  for (const [id, minute] of [
    ['s006', 60],
    ['s007', 75],
  ] as const) {
    card(id, anyTimed, (emit) => {
      for (const m of timed) {
        const d = diffAt(m, minute);
        if (d !== null && d > 0) emit(d >= 2 ? '+2 o más' : '+1', Math.min(d, 2), m);
      }
    });
  }
  card('s008', anyMinute, (emit) => {
    for (const m of minuted) if ((diffAt(m, 85) ?? 0) > 0) emit('+1 o más', 1, m);
  });
  for (const [id, minute] of [
    ['s009', 60],
    ['s010', 75],
  ] as const) {
    card(id, anyTimed, (emit) => {
      for (const m of timed) {
        const d = diffAt(m, minute);
        if (d !== null && d < 0) emit(d <= -2 ? '−2 o más' : '−1', Math.min(-d, 2), m);
      }
    });
  }
  card('s011', anyTimed, (emit) => {
    for (const m of timed) {
      if (diffAt(m, 75) === 0) emit('Empate al 75', 1, m);
      // El 85 cae dentro de un tramo: sin minutos en la mayoría, esa fila sería solo de unos pocos partidos.
      if (anyMinute === null && diffAt(m, 85) === 0) emit('Empate al 85', 2, m);
    }
  });
  const sideGoals = (id: string, when: (minute: number) => boolean) => {
    card(id, anyMinute, (emit) => {
      for (const m of minuted) {
        for (const mine of [true, false]) {
          if (m.goals?.some((g) => g.mine === mine && when(g.minute)))
            emit(mine ? 'A favor' : 'En contra', mine ? 1 : 2, m);
        }
      }
    });
  };
  sideGoals('s012', (minute) => minute >= 81);
  sideGoals('s013', (minute) => minute <= 10);
  card('s132', anyTimed, (emit) => {
    for (const m of timed) {
      const f = firstScorer(m);
      if (f === true) emit(`${ctx.team} marca primero`, 1, m);
      else if (f === false) emit('El rival marca primero', 2, m);
      else if (f === null) emit('Sin goles', 3, m);
    }
  });

  // --- B. Resultados y goles ---
  card('s015', null, (emit) => {
    for (const m of ms) {
      if (m.gf - m.ga >= 3) emit('A favor (+3 o más)', 1, m);
      else if (m.ga - m.gf >= 3) emit('En contra (−3 o más)', 2, m);
    }
  });
  card('s016', null, (emit) => {
    for (const m of ms)
      if (Math.abs(m.gf - m.ga) === 1) emit(m.gf > m.ga ? 'Ganados por 1' : 'Perdidos por 1', m.gf > m.ga ? 1 : 2, m);
  });
  card('s017', null, (emit) => {
    const score = (m: SituMatch) => `${String(m.gf)}-${String(m.ga)}`;
    const times = new Map<string, number>();
    for (const m of ms) times.set(score(m), (times.get(score(m)) ?? 0) + 1);
    const rank = denseRank(
      ms.toSorted((a, b) => (times.get(score(b)) ?? 0) - (times.get(score(a)) ?? 0) || b.gf - a.gf || a.ga - b.ga),
      score,
    );
    for (const m of ms) emit(score(m), rank.get(score(m)) ?? 0, m);
  });
  card('s018', null, (emit) => {
    for (const m of ms) emit(m.gf + m.ga >= 3 ? '3 o más goles' : '2 o menos', m.gf + m.ga >= 3 ? 1 : 2, m);
  });
  card('s019', null, (emit) => {
    for (const m of ms) {
      const both = m.gf > 0 && m.ga > 0;
      emit(both ? 'Ambos marcan' : 'No marcan los dos', both ? 1 : 2, m);
    }
  });
  card('s020', null, (emit) => {
    for (const m of ms) emit(m.ga === 0 ? 'Valla invicta' : 'Recibió gol', m.ga === 0 ? 1 : 2, m);
  });
  card('s021', null, (emit) => {
    ms.forEach((m, i) => {
      emit(m.gf === 0 ? 'Después de no marcar' : 'Después de marcar', m.gf === 0 ? 1 : 2, next(i));
    });
  });
  card('s022', null, (emit) => {
    for (const m of ms) if (m.gf >= 2) emit('Marca 2 o más', 1, m);
  });
  card('s023', null, (emit) => {
    for (const m of ms) if (m.gf === 1) emit('Marca exactamente 1', 1, m);
  });
  card('s024', anyMinute, (emit) => {
    for (const m of minuted) {
      const early = m.goals?.some((g) => !g.mine && g.minute <= 10);
      emit(early ? "Recibe antes del 10'" : "No recibe antes del 10'", early ? 1 : 2, m);
    }
  });
  // s025 y s026: el primer gol del otro lado llega dentro de los 10 minutos de alguno de este lado.
  const answered = (m: SituMatch, mine: boolean) =>
    (m.goals ?? [])
      .filter((g) => g.mine === mine)
      .some((g) => m.goals?.some((h) => h.mine !== mine && h.minute > g.minute && h.minute - g.minute <= 10));
  card('s025', anyMinute, (emit) => {
    for (const m of minuted) {
      if (!m.goals?.some((g) => !g.mine)) continue;
      const yes = answered(m, false);
      emit(yes ? 'Respondió en 10 minutos' : 'No respondió en 10 minutos', yes ? 1 : 2, m);
    }
  });
  card('s026', anyMinute, (emit) => {
    for (const m of minuted) {
      if (!m.goals?.some((g) => g.mine)) continue;
      const yes = answered(m, true);
      emit(yes ? 'Recibió en 10 minutos' : 'No recibió en 10 minutos', yes ? 1 : 2, m);
    }
  });

  // --- C a G. Estadísticas del partido (Promiedos) ---
  const atLeast = (id: string, key: string, ts: number[], label: string) => {
    card(id, need(has(key), WHY.stat), (emit) => {
      for (const m of ms) {
        const v = m.stats[key];
        if (v === undefined) continue;
        ts.forEach((t, i) => {
          if (v >= t) emit(`${String(t)} o más ${label}`, i + 1, m);
        });
      }
    });
  };
  const pair = (m: SituMatch, a: string, b: string) => {
    const x = m.stats[a];
    const y = m.stats[b];
    return x === undefined || y === undefined ? null : [x, y];
  };
  atLeast('s027', 'shots_total', [10, 15, 20], 'remates');
  atLeast('s028', 'shots_on_target', [4, 6, 8], 'al arco');
  const shots = need(has('shots_total') && has('shots_total_against'), WHY.stat);
  card('s029', shots, (emit) => {
    for (const m of ms) {
      const p = pair(m, 'shots_total', 'shots_total_against');
      if (p && (p[0] ?? 0) > (p[1] ?? 0)) emit('Más remates que el rival', 1, m);
    }
  });
  card('s030', shots, (emit) => {
    for (const m of ms) {
      const p = pair(m, 'shots_total', 'shots_total_against');
      if (p && (p[0] ?? 0) < (p[1] ?? 0)) emit('Menos remates que el rival', 1, m);
    }
  });
  card('s031', need(has('shots_on_target') && has('shots_on_target_against'), WHY.stat), (emit) => {
    for (const m of ms) {
      const p = pair(m, 'shots_on_target', 'shots_on_target_against');
      if (!p) continue;
      const d = (p[0] ?? 0) - (p[1] ?? 0);
      const k = d >= 3 ? 1 : d >= 1 ? 2 : d === 0 ? 3 : d >= -2 ? 4 : 5;
      emit(['+3 o más', '+1 a +2', 'Igual', '−1 a −2', '−3 o menos'][k - 1] ?? '', k, m);
    }
  });
  card('s036', need(has('shots_total'), WHY.stat), (emit) => {
    for (const m of ms) {
      const s = m.stats.shots_total;
      if (s === undefined || s <= 0) continue;
      const e = m.gf / s;
      const k = e < 0.05 ? 1 : e < 0.1 ? 2 : e < 0.2 ? 3 : 4;
      emit(['Menos de 5 %', '5 a 10 %', '10 a 20 %', '20 % o más'][k - 1] ?? '', k, m);
    }
  });
  card('s037', need(has('shots_total') && has('shots_on_target'), WHY.stat), (emit) => {
    for (const m of ms) {
      const p = pair(m, 'shots_on_target', 'shots_total');
      if (!p || (p[1] ?? 0) <= 0) continue;
      const hi = (p[0] ?? 0) / (p[1] ?? 1) >= 0.4;
      emit(hi ? '40 % o más al arco' : 'Menos de 40 %', hi ? 1 : 2, m);
    }
  });
  card('s041', need(has('possession_pct'), WHY.stat), (emit) => {
    for (const m of ms) {
      const p = m.stats.possession_pct;
      if (p !== undefined && (p >= 60 || p <= 40)) emit(p >= 60 ? '60 % o más' : '40 % o menos', p >= 60 ? 1 : 2, m);
    }
  });
  card('s051', need(has('shots_total_against'), WHY.stat), (emit) => {
    for (const m of ms) {
      const s = m.stats.shots_total_against;
      if (s !== undefined && (s <= 8 || s >= 15))
        emit(s <= 8 ? '8 o menos recibidos' : '15 o más recibidos', s <= 8 ? 1 : 2, m);
    }
  });
  card('s052', need(has('shots_on_target_against'), WHY.stat), (emit) => {
    for (const m of ms) {
      const s = m.stats.shots_on_target_against;
      if (s !== undefined && (s <= 3 || s >= 6))
        emit(s <= 3 ? '3 o menos al arco' : '6 o más al arco', s <= 3 ? 1 : 2, m);
    }
  });
  for (const [id, mine] of [
    ['s127', true],
    ['s060', false],
  ] as const) {
    card(id, anyTimed, (emit) => {
      for (const m of timed) for (const b of goalBands(m, mine)) emit(BANDS[b - 1] ?? '', b, m);
    });
  }
  atLeast('s061', 'corners', [5, 8, 10], 'córners');
  atLeast('s062', 'corners_against', [5, 8], 'córners en contra');
  atLeast('s069', 'offsides_against', [3, 5], 'offsides del rival');
  atLeast('s070', 'fouls_against', [15, 20], 'faltas recibidas');
  // s071 y s072 sin minuto: la fuente abierta da cuántas rojas, no cuándo.
  const reds = need(
    ms.some((m) => m.reds),
    WHY.reds,
  );
  card('s071', reds, (emit) => {
    for (const m of ms) if ((m.reds?.against ?? 0) > 0) emit('Con expulsión', 1, m);
  });
  card('s072', reds, (emit) => {
    for (const m of ms) if ((m.reds?.for ?? 0) > 0) emit('Con expulsión', 1, m);
  });
  atLeast('s073', 'yellow_cards', [3, 5], 'amarillas');
  atLeast('s074', 'fouls', [15, 20], 'faltas');
  atLeast('s080', 'yellow_cards_against', [3, 5], 'amarillas del rival');
  const refereed = ms.filter((m) => m.referee);
  card('s076', need(refereed.length > 0, WHY.referee), (emit) => {
    const games = new Map<string, number>();
    for (const m of refereed) games.set(m.referee ?? '', (games.get(m.referee ?? '') ?? 0) + 1);
    const rank = byCountThenName(games);
    for (const m of refereed) {
      const r = m.referee ?? '';
      if ((games.get(r) ?? 0) >= 2) emit(r, rank.get(r) ?? 0, m);
    }
  });
  card(
    's077',
    need(
      refereed.some((m) => ctx.refereeYellows.has(m.referee ?? '')),
      WHY.referee,
    ),
    (emit) => {
      for (const m of refereed) {
        const y = ctx.refereeYellows.get(m.referee ?? '');
        if (y === undefined) continue;
        const k = y >= 5 ? 1 : y >= 4 ? 2 : 3;
        emit(['5 o más amarillas por partido', '4 a 5', 'Menos de 4'][k - 1] ?? '', k, m);
      }
    },
  );

  // --- H. Local, visitante y contexto ---
  const rest = ms.map((m, i) => {
    const prev = ms[i - 1];
    return prev ? days(m.date) - days(prev.date) : null;
  });
  card('s081', null, (emit) => {
    for (const m of ms) emit(m.home ? 'Local' : 'Visitante', m.home ? 1 : 2, m);
  });
  card('s082', null, (emit) => {
    const param = (m: SituMatch) => `${m.competition} · ${m.home ? 'local' : 'visitante'}`;
    const rank = denseRank(
      ms.toSorted((a, b) => a.competition.localeCompare(b.competition, 'es') || Number(b.home) - Number(a.home)),
      param,
    );
    for (const m of ms) emit(param(m), rank.get(param(m)) ?? 0, m);
  });
  card('s083', null, (emit) => {
    ms.forEach((m, i) => {
      const r = rest[i];
      if (r === null || r === undefined) return;
      const k = r <= 3 ? 1 : r <= 6 ? 2 : 3;
      emit(['3 días o menos', '4 a 6 días', '7 días o más'][k - 1] ?? '', k, m);
    });
  });
  // Sin ningún partido de copa la tarjeta diría «no se dio», pero lo que falta es el dato (copas sin cubrir).
  const cups = need(
    ms.some((m) => m.cup),
    WHY.cups,
  );
  // s084 sin alargue: la fuente abierta no dice si hubo prórroga.
  card('s084', cups, (emit) => {
    ms.forEach((m, i) => {
      if (m.cup) emit('Después de un partido de copa', 1, next(i));
    });
  });
  card('s085', null, (emit) => {
    ms.forEach((m, i) => {
      const r = rest[i];
      if (r === null || r === undefined) return;
      emit(r <= 4 ? 'Segundo partido en 4 días o menos' : 'Con más descanso', r <= 4 ? 1 : 2, m);
    });
  });
  card('s086', null, (emit) => {
    for (const m of ms) {
      const dow = ((new Date(`${m.date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
      emit(DAYS[dow - 1] ?? '', dow, m);
    }
  });
  card('s088', null, (emit) => {
    for (const m of ms) {
      const month = Number(m.date.slice(5, 7));
      emit(MONTHS[month - 1] ?? '', month, m);
    }
  });
  const byCompetition = new Map<string, SituMatch[]>();
  for (const m of ms) byCompetition.set(m.competition, [...(byCompetition.get(m.competition) ?? []), m]);
  card('s089', null, (emit) => {
    for (const list of byCompetition.values()) {
      if (list[0]?.cup || list.length < 10) continue;
      list.forEach((m, i) => {
        if (i < 5) emit('Primeras 5 fechas', 1, m);
        else if (list.length - (i + 1) < 5) emit('Últimas 5 fechas', 2, m);
      });
    }
  });
  card('s091', need(ctx.elo.size > 0, WHY.elo), (emit) => {
    const rated = ms
      .filter((m) => ctx.elo.has(nameKey(m.opponent)))
      .toSorted((a, b) => (ctx.elo.get(nameKey(a.opponent)) ?? 0) - (ctx.elo.get(nameKey(b.opponent)) ?? 0));
    const q = ntile(rated.length, 4);
    const labels = ['Cuartil 1 (los más débiles)', 'Cuartil 2', 'Cuartil 3', 'Cuartil 4 (los más fuertes)'];
    rated.forEach((m, i) => {
      const k = q[i] ?? 1;
      emit(labels[k - 1] ?? '', k, m);
    });
  });
  card('s092', need(ctx.rank.size > 0, WHY.table), (emit) => {
    // Tercios de la tabla (en la Liga Profesional, de a 10 como en SQL).
    const third = Math.ceil(ctx.tableSize / 3);
    for (const m of ms) {
      const r = ctx.rank.get(nameKey(m.opponent));
      if (m.cup || r === undefined) continue;
      const k = Math.min(3, Math.ceil(r / third));
      emit(`Puestos ${String((k - 1) * third + 1)} a ${String(Math.min(k * third, ctx.tableSize))}`, k, m);
    }
  });
  card('s093', need(ctx.conceded.size > 0, WHY.table), (emit) => {
    const labels = ['Rival que recibe pocos goles', 'Rival en el medio', 'Rival que recibe muchos goles'];
    for (const m of ms) {
      const k = ctx.conceded.get(nameKey(m.opponent));
      if (k !== undefined) emit(labels[k - 1] ?? '', k, m);
    }
  });
  const games = new Map<string, number>();
  const lost = new Map<string, number>();
  for (const m of ms) {
    games.set(m.opponent, (games.get(m.opponent) ?? 0) + 1);
    lost.set(m.opponent, (lost.get(m.opponent) ?? 0) + 3 - points(m));
  }
  card('s094', null, (emit) => {
    const rank = byCountThenName(games);
    for (const m of ms) if ((games.get(m.opponent) ?? 0) >= 2) emit(m.opponent, rank.get(m.opponent) ?? 0, m);
  });
  card('s095', null, (emit) => {
    const rank = byCountThenName(lost);
    for (const m of ms) if ((lost.get(m.opponent) ?? 0) >= 2) emit(m.opponent, rank.get(m.opponent) ?? 0, m);
  });
  card('s119', null, (emit) => {
    for (const m of ms) {
      const week = ms.filter((o) => days(o.date) <= days(m.date) && days(o.date) >= days(m.date) - 6).length;
      emit(week >= 3 ? 'Tercer partido en 7 días' : 'Con menos carga', week >= 3 ? 1 : 2, m);
    }
  });

  // --- I. Forma y rachas ---
  // Racha que trae cada partido contando el propio.
  const streak = (cond: (m: SituMatch) => boolean) => {
    let n = 0;
    return ms.map((m) => (n = cond(m) ? n + 1 : 0));
  };
  const winRun = streak((m) => m.gf > m.ga);
  const noWinRun = streak((m) => m.gf <= m.ga);
  const cleanRun = streak((m) => m.ga === 0);
  const blankRun = streak((m) => m.gf === 0);
  card('s096', null, (emit) => {
    ms.forEach((m, i) => {
      const k = m.gf > m.ga ? 1 : m.gf === m.ga ? 2 : 3;
      emit(`Después de ${['ganar', 'empatar', 'perder'][k - 1] ?? ''}`, k, next(i));
    });
  });
  card('s097', null, (emit) => {
    ms.forEach((m, i) => {
      if (Math.abs(m.gf - m.ga) >= 3)
        emit(m.gf > m.ga ? 'Después de golear' : 'Después de ser goleado', m.gf > m.ga ? 1 : 2, next(i));
    });
  });
  const after = (id: string, runs: number[], min: number, label: string) => {
    card(id, null, (emit) => {
      ms.forEach((_, i) => {
        if ((runs[i] ?? 0) >= min) emit(label, 1, next(i));
      });
    });
  };
  after('s098', winRun, 3, 'Después de 3 o más victorias seguidas');
  after('s099', noWinRun, 3, 'Después de 3 o más sin ganar');
  after('s101', cleanRun, 2, 'Venía de 2 o más vallas invictas');
  after('s102', blankRun, 2, 'Venía de 2 o más partidos sin marcar');
  card('s100', null, (emit) => {
    ms.forEach((m, i) => {
      if (i < 5) return;
      const form = sum(ms.slice(i - 5, i).map(points));
      const k = form <= 5 ? 1 : form <= 9 ? 2 : 3;
      emit(['0 a 5 puntos', '6 a 9 puntos', '10 a 15 puntos'][k - 1] ?? '', k, m);
    });
  });
  card('s103', null, (emit) => {
    // La racha más larga de cada tipo (la primera si empatan), con sus partidos.
    const kinds: [string, (m: SituMatch) => boolean][] = [
      ['Invicto (sin perder)', (m) => m.gf >= m.ga],
      ['Sin ganar', (m) => m.gf <= m.ga],
      ['Victorias seguidas', (m) => m.gf > m.ga],
    ];
    kinds.forEach(([kind, cond], k) => {
      const runs = streak(cond);
      const len = Math.max(0, ...runs);
      if (len === 0) return;
      const end = runs.indexOf(len);
      for (const m of ms.slice(end - len + 1, end + 1)) emit(`${kind} (${String(len)})`, k + 1, m);
    });
  });
  card('s104', cups, (emit) => {
    for (const list of byCompetition.values()) {
      const last = list.at(-1);
      if (last?.cup) emit('Después del último partido de una copa', 1, next(ms.indexOf(last)));
    }
  });
  card('s105', reds, (emit) => {
    ms.forEach((m, i) => {
      if ((m.reds?.for ?? 0) > 0) emit(`Después de una expulsión de ${ctx.team}`, 1, next(i));
    });
  });

  // --- J. Jugadores y plantel (alineaciones de Promiedos) ---
  const lined = ms.filter((m) => m.lineup);
  const anyLine = need(most(lined), WHY.lineup);
  const names = new Map<string, string>();
  for (const m of lined) for (const l of m.lineup ?? []) names.set(l.player, l.name);
  const nameOf = (player: string) => names.get(player) ?? player;
  const perPlayer = (cond: (l: SituLine) => boolean) => {
    const out = new Map<string, SituMatch[]>();
    for (const m of lined)
      for (const l of m.lineup ?? []) if (cond(l)) out.set(l.player, [...(out.get(l.player) ?? []), m]);
    return out;
  };
  const playerRows = (id: string, cond: (l: SituLine) => boolean, min: number, prefix = '') => {
    card(id, anyLine, (emit) => {
      const list = perPlayer(cond);
      const count = new Map([...list].filter(([, xs]) => xs.length >= min).map(([p, xs]) => [nameOf(p), xs.length]));
      const rank = byCountThenName(count);
      for (const [p, xs] of list) {
        if (xs.length < min) continue;
        for (const m of xs) emit(`${prefix}${nameOf(p)}`, rank.get(nameOf(p)) ?? 0, m);
      }
    });
  };
  playerRows('s106', (l) => l.started, 5, 'Con ');
  playerRows('s107', (l) => l.goals > 0, 2);
  playerRows('s108', (l) => l.assists > 0, 2);
  playerRows('s109', (l) => l.booked, 3);
  playerRows('s110', (l) => l.started && l.minutes !== null && l.minutes < 60, 3);
  playerRows('s111', (l) => !l.started && (l.minutes ?? 0) > 0, 3);
  playerRows('s123', (l) => l.goals > 0 || l.assists > 0, 3);
  card('s112', anyLine, (emit) => {
    for (const m of lined) {
      const scorers = (m.lineup ?? []).filter((l) => l.goals > 0);
      if (!scorers.length) continue;
      const bench = scorers.some((l) => !l.started);
      emit(bench ? 'Marcó un suplente' : 'Solo marcaron titulares', bench ? 1 : 2, m);
    }
  });
  card('s113', anyLine, (emit) => {
    for (const m of lined) {
      const n = (m.lineup ?? []).filter((l) => l.goals > 0).length;
      const label = n >= 3 ? '3 o más goleadores' : n === 0 ? 'Sin goles' : `${String(n)} goleador${n > 1 ? 'es' : ''}`;
      emit(label, Math.min(n, 3) + 1, m);
    }
  });
  card('s114', anyLine, (emit) => {
    const keepers = (m: SituMatch) => (m.lineup ?? []).filter((l) => l.started && l.position === 'Arquero');
    const rank = denseRank(
      lined.flatMap(keepers).toSorted((a, b) => a.name.localeCompare(b.name, 'es')),
      (l) => l.name,
    );
    for (const m of lined) for (const l of keepers(m)) emit(l.name, rank.get(l.name) ?? 0, m);
  });
  card('s116', anyLine, (emit) => {
    for (const m of lined) {
      const ages = (m.lineup ?? []).flatMap((l) => (l.started && l.age !== null ? [l.age] : []));
      if (ages.length < 8) continue;
      const age = sum(ages) / ages.length;
      const k = age < 25 ? 1 : age < 28 ? 2 : 3;
      emit(['Menos de 25 años', '25 a 28 años', '28 años o más'][k - 1] ?? '', k, m);
    }
  });
  const starters = (m: SituMatch | undefined) =>
    new Set((m?.lineup ?? []).filter((l) => l.started).map((l) => l.player));
  card('s117', anyLine, (emit) => {
    ms.forEach((m, i) => {
      const prev = ms[i - 1];
      if (!m.lineup || !prev?.lineup) return;
      const before = starters(prev);
      const r = [...starters(m)].filter((p) => !before.has(p)).length;
      const k = r <= 1 ? 1 : r <= 3 ? 2 : 3;
      emit(['0 o 1 cambio', '2 o 3 cambios', '4 o más cambios'][k - 1] ?? '', k, m);
    });
  });
  // Minuto de cada cambio: 90 menos los minutos del que entró (la fuente no da el minuto exacto).
  const subs = (m: SituMatch) =>
    (m.lineup ?? []).flatMap((l) => (!l.started && (l.minutes ?? 0) > 0 ? [90 - (l.minutes ?? 0)] : []));
  card('s120', anyLine, (emit) => {
    for (const m of lined) {
      const s = subs(m);
      if (!s.length) continue;
      const first = Math.min(...s);
      const k = first < 55 ? 1 : first <= 70 ? 2 : 3;
      emit(["Antes del 55'", "Del 55' al 70'", "Después del 70'"][k - 1] ?? '', k, m);
    }
  });
  const linedMinutes = lined.filter((m) => m.goals);
  const lineAndMinute = anyLine ?? need(most(linedMinutes), WHY.minutes);
  card('s121', lineAndMinute, (emit) => {
    for (const m of linedMinutes) {
      const s = subs(m);
      const score = s.length ? scoreAt(m, Math.min(...s)) : null;
      if (!score) continue;
      const k = score[0] > score[1] ? 1 : score[0] === score[1] ? 2 : 3;
      emit(`Primer cambio ${['ganando', 'empatando', 'perdiendo'][k - 1] ?? ''}`, k, m);
    }
  });
  card('s122', lineAndMinute, (emit) => {
    for (const m of linedMinutes) {
      const s = subs(m);
      if (!s.length) continue;
      const yes = s.some((sub) => m.goals?.some((g) => g.mine && g.minute > sub && g.minute <= sub + 15));
      emit(yes ? 'Gol en los 15 minutos tras un cambio' : 'Sin gol tras los cambios', yes ? 1 : 2, m);
    }
  });
  card('s124', anyLine, (emit) => {
    const starts = perPlayer((l) => l.started);
    const key = new Map([...starts].filter(([, xs]) => xs.length >= 10).map(([p, xs]) => [nameOf(p), xs.length]));
    const rank = byCountThenName(key);
    for (const [p, xs] of starts) {
      if (xs.length < 10) continue;
      for (const m of lined) {
        // Suplente que no entró cuenta como ausente.
        const played = m.lineup?.some((l) => l.player === p && (l.started || (l.minutes ?? 0) > 0));
        if (!played) emit(`Sin ${nameOf(p)}`, rank.get(nameOf(p)) ?? 0, m);
      }
    }
  });
  card('s125', anyLine, (emit) => {
    ms.forEach((m, i) => {
      const prev = ms.slice(Math.max(0, i - 3), i);
      if (i < 3 || !m.lineup || prev.some((p) => !p.lineup)) return;
      const full = (p: SituMatch, player: string) =>
        p.lineup?.some((l) => l.player === player && l.started && (l.minutes ?? 0) >= 90) ?? false;
      const n = [...starters(m)].filter((player) => prev.every((p) => full(p, player))).length;
      const k = n <= 3 ? 1 : n <= 6 ? 2 : 3;
      emit(['0 a 3 titulares', '4 a 6 titulares', '7 o más titulares'][k - 1] ?? '', k, m);
    });
  });

  // --- K. Tiempo y ritmo ---
  // Minutos ganando y perdiendo, y si estuvo abajo o arriba en algún momento.
  const flow = (m: SituMatch) => {
    let diff = 0;
    let at = 0;
    let lead = 0;
    let trail = 0;
    let wasDown = false;
    let wasUp = false;
    let comeback: number | null = null;
    for (const g of (m.goals ?? []).toSorted((a, b) => a.minute - b.minute)) {
      if (diff > 0) lead += g.minute - at;
      if (diff < 0) trail += g.minute - at;
      if (g.mine && diff < 0) comeback ??= g.minute;
      at = g.minute;
      diff += g.mine ? 1 : -1;
      wasDown ||= diff < 0;
      wasUp ||= diff > 0;
    }
    if (diff > 0) lead += 90 - at;
    if (diff < 0) trail += 90 - at;
    return { lead, trail, fromBehind: wasDown && points(m) > 0, dropped: wasUp && points(m) < 3, comeback };
  };
  card('s126', anyMinute, (emit) => {
    for (const m of minuted) {
      const f = flow(m);
      const k = f.lead >= 45 ? 1 : f.trail >= 30 ? 2 : 3;
      emit(['45 minutos o más ganando', '30 minutos o más perdiendo', 'Ni lo uno ni lo otro'][k - 1] ?? '', k, m);
    }
  });
  card('s128', anyTimed, (emit) => {
    for (const m of timed) {
      const s = scoreAt(m, 45);
      if (!s) continue;
      if (s[0] > s[1]) emit('Ganó el primer tiempo', 1, m);
      if (m.gf - s[0] > m.ga - s[1]) emit('Ganó el segundo tiempo', 2, m);
    }
  });
  card('s129', anyTimed, (emit) => {
    for (const m of timed) {
      const d = ht(m);
      if (d === null) continue;
      const k = d > 0 ? 1 : d === 0 ? 2 : 3;
      emit(['Ganando al descanso', 'Empatando al descanso', 'Perdiendo al descanso'][k - 1] ?? '', k, m);
    }
  });
  card('s130', anyMinute, (emit) => {
    for (const m of minuted) {
      const f = flow(m);
      if (f.fromBehind) emit('Sumó estando abajo', 1, m);
      if (f.dropped) emit('Perdió puntos estando arriba', 2, m);
    }
  });
  card('s131', anyMinute, (emit) => {
    for (const m of minuted) {
      const f = flow(m);
      if (!f.fromBehind || f.comeback === null) continue;
      const k = f.comeback <= 60 ? 1 : f.comeback <= 75 ? 2 : 3;
      emit(["Hasta el 60'", "Del 61' al 75'", "Desde el 76'"][k - 1] ?? '', k, m);
    }
  });

  return { members, missing, computed };
}

/** `round(numeric, n)` de Postgres: la mitad se aleja del cero (el épsilon absorbe el error binario). */
export function pgRound(v: number, digits: number): number {
  const f = 10 ** digits;
  return (Math.sign(v) * Math.round(Math.abs(v) * f + 1e-9)) / f;
}

const avg = (xs: readonly number[]) => (xs.length ? sum(xs) / xs.length : 0);

/** `core.situ_stat_avgs`: promedio de cada estadística de las filas en esos partidos. */
function statAvgs(ms: readonly SituMatch[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of Object.keys(MATCH_STATS)) {
    const vs = ms.flatMap((m) => (m.stats[key] === undefined ? [] : [m.stats[key]]));
    if (vs.length) out[key] = pgRound(avg(vs), MATCH_STATS[key]?.percent ? 1 : 2);
  }
  return out;
}

/** Agregación de `core.refresh_situations`: una fila por (tarjeta, parámetro), con la base de toda la temporada. */
export function aggregateRows(
  members: readonly Member[],
  matches: readonly SituMatch[],
): { rows: Map<string, SituationRow[]>; baseWinPct: number | null } {
  const byId = new Map(matches.map((m) => [m.id, m]));
  const win = (m: SituMatch) => (m.gf > m.ga ? 100 : 0);
  const base = {
    win: avg(matches.map(win)),
    ppg: avg(matches.map(points)),
    gf: avg(matches.map((m) => m.gf)),
    ga: avg(matches.map((m) => m.ga)),
    clean: avg(matches.map((m) => (m.ga === 0 ? 100 : 0))),
  };
  const baseStats = statAvgs(matches);
  const groups = new Map<string, { card: string; param: string; order: number; ids: Set<string> }>();
  for (const x of members) {
    const key = `${x.card}|${x.param}`;
    const g = groups.get(key) ?? { card: x.card, param: x.param, order: x.order, ids: new Set<string>() };
    g.order = Math.min(g.order, x.order);
    g.ids.add(x.id);
    groups.set(key, g);
  }
  const rows = new Map<string, SituationRow[]>();
  for (const g of groups.values()) {
    const ms = [...g.ids].flatMap((id) => byId.get(id) ?? []);
    if (!ms.length) continue;
    const winPct = avg(ms.map(win));
    const counts = { G: 0, E: 0, P: 0 };
    for (const m of ms) counts[result(m)] += 1;
    const row: SituationRow = {
      param: g.param,
      order: g.order,
      n: ms.length,
      w: counts.G,
      d: counts.E,
      l: counts.P,
      winPct: pgRound(winPct, 1),
      ppg: pgRound(avg(ms.map(points)), 2),
      goalDiff: pgRound(avg(ms.map((m) => m.gf - m.ga)), 2),
      base: pgRound(base.win, 1),
      delta: pgRound(winPct - base.win, 1),
      gf: pgRound(avg(ms.map((m) => m.gf)), 2),
      ga: pgRound(avg(ms.map((m) => m.ga)), 2),
      cleanPct: pgRound(avg(ms.map((m) => (m.ga === 0 ? 100 : 0))), 1),
      scoredPct: pgRound(avg(ms.map((m) => (m.gf > 0 ? 100 : 0))), 1),
      base2: {
        ppg: pgRound(base.ppg, 2),
        gf: pgRound(base.gf, 2),
        ga: pgRound(base.ga, 2),
        clean: pgRound(base.clean, 1),
      },
      stats: statAvgs(ms),
      baseStats,
      // Del más reciente al más viejo, como en Boca.
      matchIds: ms.toSorted((a, b) => b.date.localeCompare(a.date)).map((m): Id => m.id),
    };
    rows.set(g.card, [...(rows.get(g.card) ?? []), row]);
  }
  return { rows, baseWinPct: matches.length ? pgRound(base.win, 1) : null };
}
