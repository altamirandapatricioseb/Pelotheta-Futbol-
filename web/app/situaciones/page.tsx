import { StatsLab } from '@/components/stats/stats-lab';
import { situationAnalyses } from '@/lib/models/analyses';
import type { Metadata } from 'next';

import { SituationsBoard } from '@/components/situations/board';
import { getSituations } from '@/lib/data/situations';
import { ErrorNotice } from '@/components/error-notice';
import { getSelectedTeam } from '@/lib/selected-team';
import { SEASON } from '@/lib/season';

export async function generateMetadata(): Promise<Metadata> {
  const team = await getSelectedTeam();
  return {
    description: `Más de 100 situaciones de partido de ${team.name} ${String(SEASON)}: qué pasa cuando empieza perdiendo, cuando convierte primero, con uno menos o según el rival.`,
  };
}

export default async function Page() {
  const team = await getSelectedTeam();
  const result = await getSituations(team);
  if (!result.ok) {
    return <ErrorNotice code={result.code} />;
  }
  return (
    <div className="grid gap-10">
      <SituationsBoard
        // Boca conserva sus textos de siempre («¿qué le pasa a Boca?»).
        team={team.isBoca ? 'Boca' : team.name}
        cards={result.data.cards}
        matches={result.data.matches}
        baseWinPct={result.data.baseWinPct}
        conclusions={result.data.conclusions}
      />
      <StatsLab
        analyses={situationAnalyses(
          result.data.cards.flatMap((c) => c.rows.map((r) => ({ ...r, title: c.title }))),
          result.data.baseWinPct,
        )}
      />
    </div>
  );
}
