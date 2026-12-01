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
 * en el bucket público `exports` de Supabase Storage. El resto de los clubes: el libro que se arma a
 * pedido con lo mismo que muestran sus interfaces (`/club/<club>/excel`).
 */
export async function ExcelDownloads({ team }: { team: SelectedTeam }) {
  const env = readPublicEnv();
  const base = `${env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, '')}/storage/v1/object/public/exports`;
  const competitions = team.isBoca ? await getCompetitions(team) : null;
  const books = team.isBoca
    ? [
        { href: `${base}/${bookFile('todas')}`, name: 'Todas las competiciones' },
        ...(competitions?.ok
          ? competitions.data.map((c) => ({ href: `${base}/${bookFile(c.code)}`, name: c.name }))
          : []),
      ]
    : [{ href: `/club/${team.uid}/excel`, name: 'Todas las competiciones' }];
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
            : `Libro de ${team.name} con partidos, estadísticas, jugadores, posiciones y modelos. Se arma con los datos de hoy.`}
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
