import { z } from 'zod';

import { seasonLines, STATS } from '@/components/club/club-player-stats';
import { buildXlsx, type Cell, type Sheet } from '@/lib/export/xlsx';
import {
  getClub,
  getClubPlayerLines,
  getClubPlayerMatches,
  getClubPredictions,
  getClubTeamMatches,
} from '@/lib/data/parquet';

// Libro de Excel de cualquier club, armado a pedido con lo mismo que muestran sus interfaces (etapa 5).
const paramsSchema = z.object({ uid: z.string().regex(/^[a-z]{3}-[a-z0-9-]{1,80}$/) });

const round = (v: number | null | undefined, d = 2): Cell =>
  v === null || v === undefined ? null : Math.round(v * 10 ** d) / 10 ** d;

export async function GET(_request: Request, { params }: { params: Promise<{ uid: string }> }) {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return new Response('Club inválido', { status: 400 });
  const result = await getClub(parsed.data.uid);
  if (!result.ok) return new Response('El archivo abierto no responde (PEL-ARC-001)', { status: 503 });
  const club = result.data;
  if (club === null) return new Response('Club inexistente', { status: 404 });

  const [team, privateRows, lines, predictions] = await Promise.all([
    getClubTeamMatches(club.uid, club.name),
    getClubPlayerMatches(club.uid, club.name),
    getClubPlayerLines(club.uid, club.name),
    getClubPredictions(club.uid, club.name),
  ]);
  const sheets: Sheet[] = [
    {
      name: 'Partidos',
      boldRows: [0],
      rows: [
        ['Fecha', 'Competición', 'Rival', 'Condición', 'Goles a favor', 'Goles en contra'],
        ...club.matches.map((m): Cell[] => [
          m.date,
          m.competition,
          m.opponent,
          m.home === null ? null : m.home ? 'Local' : 'Visitante',
          m.goalsFor,
          m.goalsAgainst,
        ]),
      ],
    },
  ];
  if (team.ok && team.data.length) {
    const keys = [...new Set(team.data.flatMap((m) => Object.keys(m.stats)))].sort();
    sheets.push({
      name: 'Estadísticas por partido',
      boldRows: [0],
      rows: [
        ['Fecha', 'Competición', 'Rival', 'Local', ...keys],
        ...team.data.map((m): Cell[] => [
          m.date,
          m.competitionName,
          m.opponent,
          m.home ? 'Sí' : 'No',
          ...keys.map((k) => round(m.stats[k])),
        ]),
      ],
    });
  }
  const rows = privateRows.ok && privateRows.data?.length ? privateRows.data : lines.ok ? lines.data : [];
  if (rows.length) {
    sheets.push({
      name: 'Jugadores',
      boldRows: [0],
      rows: [
        ['Jugador', 'Posición', 'Partidos', 'Minutos', 'Nota', ...STATS.map(([, label]) => label)],
        ...seasonLines(rows).map((l): Cell[] => [
          l.playerName,
          l.position,
          l.matches,
          l.minutes,
          round(l.rating),
          ...STATS.map(([k]) => round(l.stats[k])),
        ]),
      ],
    });
  }
  if (club.standings.length) {
    const table: Cell[][] = [];
    const bold: number[] = [];
    for (const t of club.standings) {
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
  if (club.situation) {
    sheets.push({
      name: 'Situaciones',
      boldRows: [0],
      rows: [
        ['Dato', 'Valor'],
        ...Object.entries(club.situation).map(([k, v]): Cell[] => [
          k,
          typeof v === 'number' || typeof v === 'string' ? v : null,
        ]),
      ],
    });
  }
  if (club.values.length) {
    sheets.push({
      name: 'Valor',
      boldRows: [0],
      rows: [
        ['Jugador', 'Edad', 'Valor (€)', 'Esperado (€)', 'Diferencia (%)'],
        ...club.values.map((v): Cell[] => [v.player_name, v.age, v.value_eur, v.predicted_eur, v.gap_pct]),
      ],
    });
  }
  if (predictions.ok && predictions.data.length) {
    sheets.push({
      name: 'Pronósticos',
      boldRows: [0],
      rows: [
        ['Fecha', 'Local', 'Visitante', 'P(local)', 'P(empate)', 'P(visitante)', 'Goles local', 'Goles visitante'],
        ...predictions.data.map((p): Cell[] => [
          p.match_date,
          p.home_team,
          p.away_team,
          round(p.p_home, 3),
          round(p.p_draw, 3),
          round(p.p_away, 3),
          p.actual_home,
          p.actual_away,
        ]),
      ],
    });
  }

  return new Response(buildXlsx(sheets), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="pelotheta-${club.uid}.xlsx"`,
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
