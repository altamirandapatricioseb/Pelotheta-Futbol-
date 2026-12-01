import { StatsLab } from '@/components/stats/stats-lab';
import { matchAnalyses } from '@/lib/models/analyses';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { MatchView } from '@/components/match/match-view';
import { getMatchPage } from '@/lib/data/match';
import { getPredictions } from '@/lib/data/models';
import { ErrorNotice } from '@/components/error-notice';
import { getSelectedTeam } from '@/lib/selected-team';
import { ID_RE, toId } from '@/lib/team-cookie';

export const metadata: Metadata = {
  description:
    'Un partido del equipo elegido: marcador, goles, cara a cara, jugadores y estadísticas contra su promedio.',
};

interface PageProps {
  params: Promise<{ id: string }>;
}

/** Id de la URL (número en Boca, id de la fuente en el resto), validado antes de usarlo (14.3). */
function idOf(raw: string) {
  try {
    const id = decodeURIComponent(raw);
    return ID_RE.test(id) ? toId(id) : null;
  } catch {
    return null;
  }
}

export default async function PartidoPage({ params }: PageProps) {
  const id = idOf((await params).id);
  if (id === null) notFound();
  const team = await getSelectedTeam();
  const [page, predictions] = await Promise.all([getMatchPage(team, id), getPredictions(team)]);
  if (page === null) notFound();
  if (!page.ok) {
    return <ErrorNotice code={page.code} />;
  }
  // El backtest del predictor guarda la previa de cada partido de liga; la fecha puede diferir en un
  // día entre fuentes (StrikerAPI fecha en UTC).
  const day = Date.parse(page.data.match.date);
  const pre = predictions.ok
    ? predictions.data.predictions.find(
        (p) => p.kind === 'backtest' && p.date !== null && Math.abs(Date.parse(p.date) - day) <= 86_400_000,
      )
    : undefined;
  return (
    <div className="grid gap-10">
      <MatchView data={page.data} pre={pre} />
      <StatsLab analyses={matchAnalyses(page.data.match, page.data.season)} />
    </div>
  );
}
