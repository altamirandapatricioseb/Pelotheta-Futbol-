import { StatsLab } from '@/components/stats/stats-lab';
import { teamAnalyses } from '@/lib/models/analyses';
import type { Metadata } from 'next';
import { z } from 'zod';

import { ExcelDownloads } from '@/components/excel-downloads';
import { StandingsTable } from '@/components/team/standings-table';
import { TeamTableView } from '@/components/team/team-table';
import { getCatalog, getStatSets } from '@/lib/data/catalog';
import { getLeagueClubs, getStandings, getTeamMatches, getTeamWindowValues } from '@/lib/data/team';
import { ErrorNotice } from '@/components/error-notice';
import { Section } from '@/components/models/common';
import { ProbabilityPanel } from '@/components/models/probability-panel';
import { getStatTests } from '@/lib/data/models';
import { getSelectedSeason } from '@/lib/selected-season';
import { getSelectedTeam } from '@/lib/selected-team';
import { SEASON } from '@/lib/season';

export const metadata: Metadata = {
  description: `Tablas del equipo elegido en ${String(SEASON)} por categoría: resultados, goles, remates, posesión, defensa, balón parado, tramos, rachas y posiciones.`,
};

// Los parámetros de la URL vienen de afuera: se validan contra listas cerradas (14.3).
const searchSchema = z.object({
  conjunto: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,40}$/)
    .optional()
    .catch(undefined),
  vista: z.enum(['partido', 'rival', 'mes', 'competicion', 'acumulada']).catch('partido'),
});

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function EquipoPage({ searchParams }: PageProps) {
  const [team, season] = await Promise.all([getSelectedTeam(), getSelectedSeason()]);
  const raw = await searchParams;
  const params = searchSchema.parse({ conjunto: raw.conjunto, vista: raw.vista });
  const [matches, catalog, sets, windowValues, clubs, standings, tests] = await Promise.all([
    getTeamMatches(team),
    getCatalog('team'),
    getStatSets('team'),
    getTeamWindowValues(team),
    getLeagueClubs(team),
    getStandings(team),
    getStatTests(team),
  ]);
  const failed = [matches, catalog, sets, windowValues].flatMap((r) => (r.ok ? [] : [r]))[0];

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">
            <span className="title-trace">Equipo</span>
          </h1>
          <p className="mt-2 text-muted">
            {team.name} {season} · partidos oficiales · una categoría por vez
          </p>
        </div>
        <ExcelDownloads team={team} />
      </div>
      {failed ? (
        <ErrorNotice code={failed.code} />
      ) : matches.ok && catalog.ok && sets.ok && windowValues.ok ? (
        <TeamTableView
          season={season}
          teamName={team.name}
          matches={matches.data}
          catalog={catalog.data}
          sets={sets.data}
          windowValues={windowValues.data}
          clubs={clubs.ok ? clubs.data : []}
          initialSet={params.conjunto ?? null}
          initialView={params.vista}
        />
      ) : null}
      <Section
        id="posiciones"
        title="Posiciones"
        intro="La tabla anual de la liga (la que publica la fuente o la suma de los torneos del año), el torneo en curso con sus zonas y los promedios."
      >
        {standings.ok ? (
          <StandingsTable tables={standings.data} teamName={team.name} />
        ) : (
          <ErrorNotice code={standings.code} />
        )}
      </Section>
      <Section
        id="probabilidad"
        title="Probabilidad"
        intro="Pruebas de hipótesis e intervalos con los partidos de liga. El detalle y el predictor de partidos que se apoya en estas distribuciones están en Predictor."
      >
        {!tests.ok ? (
          <ErrorNotice code={tests.code} />
        ) : tests.data.length || team.isBoca ? (
          <ProbabilityPanel tests={tests.data} updated={null} />
        ) : (
          // Fuera de Boca las pruebas se calculan acá con los partidos de liga: falta muestra, no una corrida.
          <p className="text-muted">Hacen falta al menos 8 partidos de liga de {team.name} para las pruebas.</p>
        )}
      </Section>
      {matches.ok ? (
        <StatsLab
          analyses={teamAnalyses(matches.data)}
          empty={`Hacen falta al menos 8 partidos de ${team.name} para los análisis.`}
        />
      ) : null}
    </div>
  );
}
