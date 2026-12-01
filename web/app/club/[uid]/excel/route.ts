import { z } from 'zod';

import { getCatalog } from '@/lib/data/catalog';
import { getMarketValues, getPredictions } from '@/lib/data/models';
import { getPlayerMaster } from '@/lib/data/players';
import { getSituations } from '@/lib/data/situations';
import { getStandings, getTeamMatches } from '@/lib/data/team';
import { buildXlsx, type Cell, type Sheet } from '@/lib/export/xlsx';
import { teamFromUid } from '@/lib/selected-team';
import { playerValue } from '@/lib/stats/catalog';
import { CLUB_UID_RE } from '@/lib/team-cookie';

// Libro de Excel de cualquier club, armado a pedido con los mismos datos que muestran sus interfaces
// (las mismas funciones que Equipo, Jugadores, Situaciones, Valor y Predictor).
const paramsSchema = z.object({ uid: z.string().regex(CLUB_UID_RE) });

const round = (v: number | string | null | undefined, d = 2): Cell =>
  typeof v === 'number' ? Math.round(v * 10 ** d) / 10 ** d : (v ?? null);

export async function GET(_request: Request, { params }: { params: Promise<{ uid: string }> }) {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return new Response('Club inválido', { status: 400 });
  const team = await teamFromUid(parsed.data.uid);
  if (team.uid !== parsed.data.uid) return new Response('Club inexistente', { status: 404 });

  const [matches, players, catalog, standings, situations, values, predictions] = await Promise.all([
    getTeamMatches(team),
    getPlayerMaster(team, 'todas'),
    getCatalog('player', team), // los textos del club del libro, no del elegido en el navegador
    getStandings(team),
    getSituations(team),
    getMarketValues(team),
    getPredictions(team),
  ]);
  if (!matches.ok) return new Response(`Los datos no responden (${matches.code})`, { status: 503 });

  const sheets: Sheet[] = [
    {
      name: 'Partidos',
      boldRows: [0],
      rows: [
        ['Fecha', 'Competición', 'Rival', 'Condición', 'Goles a favor', 'Goles en contra'],
        ...matches.data.map((m): Cell[] => [
          m.date,
          m.competitionName,
          m.opponent,
          m.home ? 'Local' : 'Visitante',
          m.goalsFor,
          m.goalsAgainst,
        ]),
      ],
    },
  ];
  const keys = [...new Set(matches.data.flatMap((m) => Object.keys(m.stats)))].toSorted();
  if (keys.length) {
    sheets.push({
      name: 'Estadísticas por partido',
      boldRows: [0],
      rows: [
        ['Fecha', 'Competición', 'Rival', 'Local', ...keys],
        ...matches.data.map((m): Cell[] => [
          m.date,
          m.competitionName,
          m.opponent,
          m.home ? 'Sí' : 'No',
          ...keys.map((k) => round(m.stats[k])),
        ]),
      ],
    });
  }
  if (players.ok && players.data.length && catalog.ok) {
    // Solo las estadísticas que alguien del plantel tiene: el resto sería una columna vacía.
    const stats = catalog.data.filter(
      (s) => s.rule !== 'perfil' && s.rule !== 'nd' && players.data.some((p) => playerValue(p, s, false) !== null),
    );
    sheets.push({
      name: 'Jugadores',
      boldRows: [0],
      rows: [
        ['Jugador', 'Posición', 'Edad', 'Partidos', 'Minutos', ...stats.map((s) => s.name)],
        ...players.data.map((p): Cell[] => [
          p.name,
          p.position,
          p.age,
          p.matches,
          p.minutes,
          ...stats.map((s) => round(playerValue(p, s, false))),
        ]),
      ],
    });
  }
  if (standings.ok && standings.data.length) {
    const table: Cell[][] = [];
    const bold: number[] = [];
    for (const t of standings.data) {
      bold.push(table.length);
      table.push([t.name], ['#', 'Equipo', 'PJ', 'G', 'E', 'P', 'GF', 'GC', 'Pts']);
      table.push(
        ...t.rows.map((r): Cell[] => [
          r.rank,
          r.team_name,
          r.played,
          r.won,
          r.drawn,
          r.lost,
          r.goals_for,
          r.goals_against,
          r.points,
        ]),
        [],
      );
    }
    sheets.push({ name: 'Posiciones', rows: table, boldRows: bold });
  }
  if (situations.ok) {
    const rows = situations.data.cards.flatMap((c) =>
      c.rows.map((r): Cell[] => [c.title, r.param, r.n, r.w, r.d, r.l, round(r.ppg), round(r.delta)]),
    );
    if (rows.length) {
      sheets.push({
        name: 'Situaciones',
        boldRows: [0],
        rows: [
          ['Situación', 'Caso', 'Partidos', 'G', 'E', 'P', 'Puntos por partido', 'Diferencia con la temporada'],
          ...rows,
        ],
      });
    }
  }
  if (values.ok && values.data.rows.length) {
    sheets.push({
      name: 'Valor',
      boldRows: [0],
      rows: [
        ['Jugador', 'Posición', 'Valor (€)', 'Esperado (€)', 'Diferencia (%)'],
        ...values.data.rows.map((v): Cell[] => [
          v.name,
          v.position,
          v.actual,
          round(v.predicted, 0),
          round(v.residualPct),
        ]),
      ],
    });
  }
  const backtest = predictions.ok ? predictions.data.predictions.filter((p) => p.kind === 'backtest') : [];
  if (backtest.length) {
    sheets.push({
      name: 'Pronósticos',
      boldRows: [0],
      rows: [
        ['Fecha', 'Local', 'Visitante', 'P(local)', 'P(empate)', 'P(visitante)', 'Goles local', 'Goles visitante'],
        ...backtest.map((p): Cell[] => [
          p.date,
          p.home,
          p.away,
          round(p.pHome, 3),
          round(p.pDraw, 3),
          round(p.pAway, 3),
          p.actualHome,
          p.actualAway,
        ]),
      ],
    });
  }

  return new Response(buildXlsx(sheets), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="pelotheta-${team.uid}.xlsx"`,
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
