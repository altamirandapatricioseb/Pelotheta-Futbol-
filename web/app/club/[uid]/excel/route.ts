import { z } from 'zod';

import { SYSTEM_NAME } from '@/config/brand';
import { getCatalog } from '@/lib/data/catalog';
import { getMarketValues, getPredictions } from '@/lib/data/models';
import { getCompetitions, getPlayerMaster } from '@/lib/data/players';
import { getSituations } from '@/lib/data/situations';
import { getStandings, getTeamMatches } from '@/lib/data/team';
import { buildXlsx, type Cell, type Sheet } from '@/lib/export/xlsx';
import { teamFromUid } from '@/lib/selected-team';
import { CLUB_UID_RE } from '@/lib/team-cookie';

import {
  bookStats,
  catalogSheet,
  comparisonSheet,
  indexSheet,
  masterSheet,
  minMinutes,
  percentileSheet,
  round,
} from './sheets';

// Libro de Excel de cualquier club, armado a pedido con los mismos datos que muestran sus interfaces
// (las mismas funciones que Equipo, Jugadores, Situaciones, Valor y Predictor). Uno global y uno por
// competición (`?comp=<código>`), como los de Boca. Cada hoja está siempre: sin datos, solo su encabezado.
const paramsSchema = z.object({ uid: z.string().regex(CLUB_UID_RE) });
const compSchema = z.string().regex(/^[\w-]{1,60}$/);

const NOTES: Record<string, string> = {
  Metadatos: 'Fuente, fecha, alcance y notas',
  Partidos: 'Resultados del club partido a partido',
  'Estadísticas por partido': 'Estadísticas de equipo de cada partido, con las claves de la fuente',
  'Tabla maestra': 'Jugadores en filas y estadísticas en columnas (por 90 cuando corresponde)',
  Catálogo: 'Cada estadística con su descripción, su fórmula y su fuente',
  Comparación: 'Medias del equipo y de cada línea, por grupo de estadísticas',
  Percentiles: 'Percentil de cada jugador entre los del plantel con el mínimo de minutos',
  Posiciones: 'Tablas de posiciones de la liga',
  Situaciones: 'Rendimiento del club según la situación del partido',
  Valor: 'Valor de mercado real y esperado por el modelo propio',
  Pronósticos: 'Backtest del predictor de partidos',
};

export async function GET(request: Request, { params }: { params: Promise<{ uid: string }> }) {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return new Response('Club inválido', { status: 400 });
  const team = await teamFromUid(parsed.data.uid);
  if (team.uid !== parsed.data.uid) return new Response('Club inexistente', { status: 404 });
  const comp = compSchema.safeParse(new URL(request.url).searchParams.get('comp') ?? 'todas');
  if (!comp.success) return new Response('Competición inválida', { status: 400 });
  const code = comp.data;

  const [matches, players, catalog, standings, situations, values, predictions, competitions] = await Promise.all([
    getTeamMatches(team),
    getPlayerMaster(team, code),
    getCatalog('player', team), // los textos del club del libro, no del elegido en el navegador
    getStandings(team),
    getSituations(team),
    getMarketValues(team),
    getPredictions(team),
    getCompetitions(team),
  ]);
  if (!matches.ok) return new Response(`Los datos no responden (${matches.code})`, { status: 503 });
  const compName =
    code === 'todas'
      ? 'Todas las competiciones'
      : ((competitions.ok ? competitions.data.find((c) => c.code === code)?.name : undefined) ??
        matches.data.find((m) => m.competitionCode === code)?.competitionName);
  if (!compName) return new Response('Competición inexistente', { status: 404 });
  const played = code === 'todas' ? matches.data : matches.data.filter((m) => m.competitionCode === code);
  const squad = players.ok ? players.data.toSorted((a, b) => b.minutes - a.minutes) : [];
  const stats = catalog.ok ? bookStats(catalog.data) : [];

  const sheets: Sheet[] = [
    {
      name: 'Metadatos',
      boldRows: [0],
      rows: [
        ['Dato', 'Valor'],
        ['Sistema', SYSTEM_NAME],
        ['Club', team.name],
        ['Alcance', compName],
        ['Generado', new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'],
        ['Jugadores', squad.length],
        ['Mínimo para medias y percentiles', `${String(minMinutes(squad))} minutos`],
        ['Valores', 'Por 90 minutos cuando la estadística lo admite; porcentajes y promedios, tal cual.'],
        ['Fuentes', 'La de cada estadística está en la hoja Catálogo. Lo desconocido queda vacío, nunca en 0.'],
      ],
    },
    {
      name: 'Partidos',
      boldRows: [0],
      rows: [
        ['Fecha', 'Competición', 'Rival', 'Condición', 'Goles a favor', 'Goles en contra'],
        ...played.map((m): Cell[] => [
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
  const keys = [...new Set(played.flatMap((m) => Object.keys(m.stats)))].toSorted();
  sheets.push({
    name: 'Estadísticas por partido',
    boldRows: [0],
    rows: [
      ['Fecha', 'Competición', 'Rival', 'Local', ...keys],
      ...played.map((m): Cell[] => [
        m.date,
        m.competitionName,
        m.opponent,
        m.home ? 'Sí' : 'No',
        ...keys.map((k) => round(m.stats[k])),
      ]),
    ],
  });
  sheets.push(
    masterSheet(squad, stats),
    catalogSheet(stats),
    comparisonSheet(squad, stats),
    percentileSheet(squad, stats),
  );
  {
    const table: Cell[][] = [];
    const bold: number[] = [];
    for (const t of standings.ok ? standings.data : []) {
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
    sheets.push({
      name: 'Posiciones',
      rows: table.length ? table : [['Sin tabla de posiciones para este club.']],
      boldRows: bold,
    });
  }
  {
    const rows = (situations.ok ? situations.data.cards : []).flatMap((c) =>
      c.rows.map((r): Cell[] => [c.title, r.param, r.n, r.w, r.d, r.l, round(r.ppg), round(r.delta)]),
    );
    sheets.push({
      name: 'Situaciones',
      boldRows: [0],
      rows: [
        ['Situación', 'Caso', 'Partidos', 'G', 'E', 'P', 'Puntos por partido', 'Diferencia con la temporada'],
        ...rows,
      ],
    });
  }
  sheets.push({
    name: 'Valor',
    boldRows: [0],
    rows: [
      ['Jugador', 'Posición', 'Valor (€)', 'Esperado (€)', 'Diferencia (%)'],
      ...(values.ok ? values.data.rows : []).map((v): Cell[] => [
        v.name,
        v.position,
        v.actual,
        round(v.predicted, 0),
        round(v.residualPct),
      ]),
    ],
  });
  const backtest = predictions.ok ? predictions.data.predictions.filter((p) => p.kind === 'backtest') : [];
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

  return new Response(buildXlsx([indexSheet(sheets, NOTES), ...sheets]), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="pelotheta-${team.uid}${code === 'todas' ? '' : `-${code}`}.xlsx"`,
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
