import { StatsLab } from '@/components/stats/stats-lab';
import { playerAnalyses } from '@/lib/models/analyses';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PlayerDetailView } from '@/components/players/player-detail';
import { getAlternatives, getMarketValues } from '@/lib/data/models';
import { getPlayerDetail } from '@/lib/data/player';
import { ErrorNotice } from '@/components/error-notice';
import { getSelectedTeam } from '@/lib/selected-team';
import { findByName } from '@/lib/stats/player-match';
import { ID_RE, toId } from '@/lib/team-cookie';

export const metadata: Metadata = {
  description: 'Un jugador del plantel: ficha, conclusiones, todas sus estadísticas y sus partidos.',
};

interface PageProps {
  params: Promise<{ id: string }>;
}

// El id viene de la URL: se decodifica y se valida antes de usarlo (14.3). Número en Boca, texto de la
// fuente en el resto de los clubes.
function parseId(raw: string) {
  try {
    const id = decodeURIComponent(raw);
    return ID_RE.test(id) ? toId(id) : null;
  } catch {
    return null;
  }
}

export default async function JugadorPage({ params }: PageProps) {
  const id = parseId((await params).id);
  if (id === null) notFound();
  const team = await getSelectedTeam();
  const [detail, values, alternatives] = await Promise.all([
    getPlayerDetail(team, id),
    getMarketValues(team),
    getAlternatives(team),
  ]);
  if (detail === null) notFound();
  if (!detail.ok) {
    return <ErrorNotice code={detail.code} />;
  }
  // Fuera de Boca el valor de mercado puede tener otro id (sin perfil, uno por nombre) y otra forma del
  // nombre (Transfermarkt lo trae completo; la planilla, «A. García Basso»).
  const { player, matches } = detail.data;
  const market = values.ok
    ? (values.data.rows.find((r) => r.playerId === id) ??
      (team.isBoca ? undefined : findByName(values.data.rows, player.name, (r) => r.name)))
    : undefined;
  const mine = new Set([String(id), String(market?.playerId ?? id)]);
  return (
    <div className="grid gap-10">
      <PlayerDetailView
        data={detail.data}
        teamName={team.name}
        market={market}
        alternatives={
          alternatives.ok
            ? alternatives.data.alternatives
                .filter((a) => mine.has(String(a.playerId)))
                .sort((a, b) => b.similarity - a.similarity)
            : []
        }
      />
      {/* Los partidos de copa sin fila de partido no tienen localía: no entran en local/visitante. */}
      <StatsLab analyses={playerAnalyses(matches.flatMap((m) => (m.home === null ? [] : [{ ...m, home: m.home }])))} />
    </div>
  );
}
