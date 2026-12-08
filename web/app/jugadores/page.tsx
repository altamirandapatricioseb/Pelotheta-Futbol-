import { StatsLab } from '@/components/stats/stats-lab';
import { squadAnalyses } from '@/lib/models/analyses';
import type { Metadata } from 'next';
import Link from 'next/link';
import { z } from 'zod';

import { ExcelDownloads } from '@/components/excel-downloads';
import { PlayerMasterView } from '@/components/players/player-master';
import { getCatalog, getStatSets } from '@/lib/data/catalog';
import { getClubPlayerData, getCompetitions, getLeagueName, getPlayerMaster } from '@/lib/data/players';
import { ErrorNotice } from '@/components/error-notice';
import { getSelectedSeason } from '@/lib/selected-season';
import { getSelectedTeam } from '@/lib/selected-team';
import { SEASON } from '@/lib/season';
import { leagueLabel } from '@/lib/stats/player-match';
import { ID_RE, toId } from '@/lib/team-cookie';

export const metadata: Metadata = {
  description: `Tabla maestra del plantel ${String(SEASON)}: estadísticas por categoría, por 90 minutos, métricas propias y proyección.`,
};

// Los parámetros de la URL vienen de afuera: se validan antes de usarlos (14.3). La competición puede
// ser un código de Boca (`liga_profesional`) o de liga del archivo (`bra-serie-a`).
const searchSchema = z.object({
  comp: z
    .string()
    .regex(/^[a-z0-9_-]{1,60}$/)
    .catch('todas'),
  jugador: z.string().regex(ID_RE).transform(toId).optional().catch(undefined),
  estadistica: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,60}$/)
    .optional()
    .catch(undefined),
  conjunto: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,40}$/)
    .optional()
    .catch(undefined),
});

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function JugadoresPage({ searchParams }: PageProps) {
  const [team, season] = await Promise.all([getSelectedTeam(), getSelectedSeason()]);
  const raw = await searchParams;
  const params = searchSchema.parse({
    comp: typeof raw.comp === 'string' ? raw.comp : 'todas',
    jugador: raw.jugador,
    estadistica: raw.estadistica,
    conjunto: raw.conjunto,
  });
  const [players, competitions, catalog, sets, club, leagueName] = await Promise.all([
    getPlayerMaster(team, params.comp),
    getCompetitions(team),
    getCatalog('player'),
    getStatSets('player'),
    team.isBoca ? null : getClubPlayerData(team).catch(() => null),
    getLeagueName(team),
  ]);
  const options = competitions.ok ? competitions.data : [];
  const active = options.find((c) => c.code === params.comp);
  const activeName = active?.name ?? 'Todas las competiciones';
  const failed = [players, catalog, sets].flatMap((r) => (r.ok ? [] : [r]))[0];
  // Fuera de Boca, la «Fuente» de la tabla es la de las filas del club.
  const sources = club?.sources.length ? club.sources.join(', ') : null;
  const empty =
    !team.isBoca && !sources
      ? `Ninguna fuente abierta publica datos por jugador de ${leagueLabel(leagueName)} ni de sus copas.`
      : active && !active.withPlayers
        ? `${team.name} jugó ${activeName}, pero ninguna fuente abierta publica sus datos por jugador.`
        : 'Todavía no hay partidos cargados para esta competición. Se completan con la próxima actualización.';

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">
            <span className="title-trace">Jugadores</span>
          </h1>
          <p className="mt-2 text-muted">
            {team.name} {season} · partidos oficiales · una categoría por vez
          </p>
        </div>
        <ExcelDownloads team={team} />
        <nav aria-label="Competición" className="flex flex-wrap gap-2">
          <CompetitionChip code="todas" label="Todas" active={params.comp === 'todas'} />
          {options.map((c) => (
            <CompetitionChip
              key={c.code}
              code={c.code}
              label={c.name}
              active={params.comp === c.code}
              matches={c.matches}
            />
          ))}
        </nav>
      </div>

      {failed ? (
        <ErrorNotice code={failed.code} />
      ) : players.ok && catalog.ok && sets.ok && players.data.length > 0 ? (
        <PlayerMasterView
          season={season}
          key={params.comp}
          players={players.data}
          catalog={catalog.data}
          sets={sets.data}
          competitionName={activeName}
          initialPlayerId={params.jugador ?? null}
          initialStat={params.estadistica ?? null}
          initialSet={params.conjunto ?? null}
          sources={sources}
        />
      ) : (
        <p className="under-construction text-muted">{empty}</p>
      )}
      {players.ok ? <StatsLab analyses={squadAnalyses(players.data)} /> : null}
    </div>
  );
}

function CompetitionChip({
  code,
  label,
  active,
  matches,
}: {
  code: string;
  label: string;
  active: boolean;
  matches?: number;
}) {
  // Nombres largos de la fuente se acortan para que los chips entren en una línea.
  const short = label.replace('CONMEBOL ', '').replace('Liga Profesional Argentina', 'Liga Profesional');
  return (
    <Link
      href={code === 'todas' ? '/jugadores' : `/jugadores?comp=${encodeURIComponent(code)}`}
      className="chip focus-ring"
      aria-current={active ? 'true' : undefined}
      scroll={false}
    >
      {short}
      {matches !== undefined ? <span className="tabular">{matches}</span> : null}
    </Link>
  );
}
