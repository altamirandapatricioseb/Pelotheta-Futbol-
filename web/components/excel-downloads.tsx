import { CaretDownIcon, FileXlsIcon } from '@phosphor-icons/react/dist/ssr';

import { getCompetitions } from '@/lib/data/players';
import { readPublicEnv } from '@/lib/env';
import type { SelectedTeam } from '@/lib/selected-team';

/** Nombre del libro en el bucket `exports` (igual que `pipeline/excel.py: file_name`). */
export function bookFile(code: string): string {
  return code === 'todas' ? 'pelotheta-global.xlsx' : `pelotheta-${code}.xlsx`;
}

/**
 * «Descargar Excel» (sección 10). Boca: los libros que arma el pipeline con gráficos nativos, hojas
 * interactivas (Comparador y Dispersión) y una hoja por gráfico, uno global y uno por competición,
 * en el bucket público `exports` de Supabase Storage. El resto de los clubes: los mismos libros (global y
 * por competición) armados a pedido con lo que muestran sus interfaces (`/club/<club>/excel?comp=`).
 */
export async function ExcelDownloads({ team }: { team: SelectedTeam }) {
  const env = readPublicEnv();
  const base = `${env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, '')}/storage/v1/object/public/exports`;
  // Mismo menú para todos: el global y uno por competición. Boca baja los del pipeline; el resto, los de la route.
  const href = (code: string) =>
    team.isBoca
      ? `${base}/${bookFile(code)}`
      : `/club/${team.uid}/excel${code === 'todas' ? '' : `?comp=${encodeURIComponent(code)}`}`;
  const competitions = await getCompetitions(team);
  const books = [
    { href: href('todas'), name: 'Todas las competiciones' },
    ...(competitions.ok ? competitions.data.map((c) => ({ href: href(c.code), name: c.name })) : []),
  ];
  return (
    <details className="downloads">
      <summary className="chip focus-ring">
        <FileXlsIcon size={16} aria-hidden="true" />
        Descargar Excel
        <CaretDownIcon size={12} aria-hidden="true" />
      </summary>
      <div className="downloads__menu">
        <p className="text-xs text-muted">
          {team.isBoca
            ? 'Libros con gráficos nativos, Comparador y Dispersión interactivos. Se actualizan con cada carga de datos.'
            : `Libros de ${team.name}, global y por competición: partidos, tabla maestra, catálogo, comparación, percentiles, posiciones y modelos. Se arman con los datos de hoy.`}
        </p>
        <ul>
          {books.map((b) => (
            <li key={b.href}>
              {/* Archivos: <a download> y no <Link>, para que el navegador los descargue. */}
              <a href={b.href} download className="focus-ring">
                <FileXlsIcon size={16} aria-hidden="true" />
                {b.name.replace('CONMEBOL ', '').replace('Liga Profesional Argentina', 'Liga Profesional')}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
