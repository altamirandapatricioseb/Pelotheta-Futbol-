import { StatsLab } from '@/components/stats/stats-lab';
import { isLeagueId } from '@/lib/compare/league-series';
import { pairAnalyses, pickSamples, type Sample } from '@/lib/compare/two-sample';
import type { ErrorCode } from '@/lib/errors';
import type { Analysis } from '@/lib/models/analyses';
import { getPlayerDetail } from '@/lib/data/player';
import type { Metadata } from 'next';
import { z } from 'zod';

import { ExcelDownloads } from '@/components/excel-downloads';
import { CompareView, type BreakdownData } from '@/components/compare/compare-view';
import { parseRefs, PERIODS, windowCode, type Period } from '@/lib/compare/compare';
import { getCatalog } from '@/lib/data/catalog';
import { getBreakdown, getLeagueRatings, getPlayerPositions } from '@/lib/data/compare';
import { getCompetitions, getLeagueReference, getPlayerMaster } from '@/lib/data/players';
import { ErrorNotice } from '@/components/error-notice';
import { getSelectedTeam } from '@/lib/selected-team';
import { ID_RE, toId } from '@/lib/team-cookie';

export const metadata: Metadata = {
  description:
    'Comparación de un jugador contra la media del equipo, de una línea, de su posición, de su línea en la liga u otro jugador, por categoría y con el desglose de cada estadística.',
};

const PERIOD_IDS = PERIODS.map((p) => p.id) as [Period, ...Period[]];

// Los parámetros de la URL vienen de afuera: se validan antes de usarlos (14.3). Los ids de jugador
// pueden ser texto (fuente de otro club); cada referencia de `con` se valida otra vez en parseRefs.
const searchSchema = z.object({
  jugador: z.string().regex(ID_RE).transform(toId).optional().catch(undefined),
  con: z.string().max(300).optional().catch(undefined),
  vista: z
    .string()
    .regex(/^[a-z]{3,20}$/)
    .catch('resumen'),
  stat: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,60}$/)
    .optional()
    .catch(undefined),
  periodo: z.enum(PERIOD_IDS).catch('temporada'),
  comp: z
    .string()
    .regex(/^[a-z0-9_-]{1,60}$/)
    .catch('todas'),
  modo: z.enum(['totales', 'por90']).catch('por90'),
  min: z.coerce.number().int().min(0).max(6000).catch(180),
  prom: z.enum(['simple', 'ponderado']).catch('simple'),
  ver: z.enum(['todas', 'posicion']).catch('posicion'),
});

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

export default async function CompararPage({ searchParams }: PageProps) {
  const team = await getSelectedTeam();
  const raw = await searchParams;
  const params = searchSchema.parse({
    jugador: one(raw.jugador),
    con: one(raw.con),
    vista: one(raw.vista),
    stat: one(raw.stat),
    periodo: one(raw.periodo),
    comp: one(raw.comp),
    modo: one(raw.modo),
    min: one(raw.min),
    prom: one(raw.prom),
    ver: one(raw.ver),
  });
  // Los últimos 5 o 10 partidos y el último mes son de todas las competiciones.
  const competition = params.periodo === 'temporada' ? params.comp : 'todas';
  const refs = parseRefs(params.con);
  const [players, catalog, positions, competitions, league] = await Promise.all([
    getPlayerMaster(team, windowCode(params.periodo, competition)),
    getCatalog('player'),
    getPlayerPositions(team),
    getCompetitions(team),
    getLeagueReference(team),
  ]);
  const failed = [players, catalog, positions].flatMap((r) => (r.ok ? [] : [r]))[0];
  const main = players.ok ? players.data.find((p) => p.playerId === params.jugador) : undefined;

  // El desglose necesita la serie partido a partido del jugador y, si hay, del otro jugador.
  let breakdown: BreakdownData | null = null;
  let breakdownError: ErrorCode | null = null;
  const stat = catalog.ok ? catalog.data.find((s) => s.id === params.stat && s.available) : undefined;
  if (params.vista === 'desglose' && main && stat) {
    const other = refs.find((r) => r.kind === 'jugador')?.playerId;
    const ids = [main.playerId, ...(other !== undefined && other !== main.playerId ? [other] : [])];
    const result = await getBreakdown(team, stat.id, ids);
    if (result.ok) breakdown = { statId: stat.id, playerIds: ids, ...result.data };
    else breakdownError = result.code;
  }

  // Con otro jugador (del plantel o de la liga): las pruebas de dos muestras con las notas partido a
  // partido o, si alguno no tiene 3, con la estadística del desglose. null = no hay otro jugador elegido.
  const otherId = refs.find((r) => r.kind === 'jugador')?.playerId;
  let lab: Analysis[] | null = null;
  if (main && otherId !== undefined && otherId !== main.playerId) {
    const ratingsOf = async (id: typeof otherId): Promise<Sample | null> => {
      if (isLeagueId(id)) {
        const r = await getLeagueRatings(team, id);
        return r ? { name: r.name, values: r.ratings } : null;
      }
      const d = await getPlayerDetail(team, id);
      return d?.ok
        ? {
            name: d.data.player.shortName ?? d.data.player.name,
            values: d.data.matches.flatMap((m) => (m.rating === null ? [] : [m.rating])),
          }
        : null;
    };
    const [ra, rb] = await Promise.all([ratingsOf(main.playerId), ratingsOf(otherId)]);
    const otherRow = [...(players.ok ? players.data : []), ...(league.ok ? league.data : [])].find(
      (p) => p.playerId === otherId,
    );
    const nameA = main.shortName ?? main.name;
    const nameB = otherRow?.shortName ?? otherRow?.name ?? 'Otro jugador';
    const seriesOf = (id: typeof otherId, name: string): Sample => ({
      name,
      values: (breakdown?.series[String(id)] ?? []).flatMap((p) => (p.value === null ? [] : [p.value])),
    });
    const pick = pickSamples(
      ra && rb ? [ra, rb] : null,
      breakdown && stat ? [seriesOf(main.playerId, nameA), seriesOf(otherId, nameB)] : null,
    );
    // Sin 3 partidos de cada uno quedan las mismas tarjetas, vacías y con el motivo (las notas que hay).
    lab = pick
      ? pairAnalyses(pick.samples[0], pick.samples[1], pick.metric === 'rating' ? null : (stat?.name ?? null))
      : pairAnalyses(ra ?? { name: nameA, values: [] }, rb ?? { name: nameB, values: [] }, null);
  }

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">
            <span className="title-trace">Comparar</span>
          </h1>
          <p className="mt-2 text-muted">
            {team.name} · un jugador contra la media del equipo, de una línea, de su posición u otro jugador, por
            categoría
          </p>
        </div>
        <ExcelDownloads team={team} />
      </div>
      {failed ? (
        <ErrorNotice code={failed.code} />
      ) : players.ok && catalog.ok && positions.ok ? (
        // Sin partidos en el período, la interfaz queda igual: el selector y el resumen muestran el vacío.
        <CompareView
          teamName={team.name}
          players={players.data}
          league={league.ok ? league.data : []}
          catalog={catalog.data}
          positions={positions.data}
          competitions={competitions.ok ? competitions.data : []}
          initial={{
            mainId: main?.playerId ?? null,
            refs,
            view: params.vista,
            stat: stat?.id ?? null,
            period: params.periodo,
            competition,
            per90: params.modo === 'por90',
            minMinutes: params.min,
            mode: params.prom,
            all: params.ver === 'todas',
          }}
          breakdown={breakdown}
          breakdownError={breakdownError}
        />
      ) : null}
      {lab ? <StatsLab analyses={lab} /> : null}
    </div>
  );
}
