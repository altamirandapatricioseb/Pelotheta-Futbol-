'use client';

import { usePathname, useSearchParams } from 'next/navigation';

import { INTERFACES, isActive } from '@/config/navigation';
import { SEASON, SEASON_COOKIE } from '@/lib/season';

/** Selector de temporada (etapas 7 y 9): el mismo para todos los clubes. Guarda la cookie y vuelve a
 * cargar la página entera (el header también cambia: club, pestañas); con una sola temporada no se muestra. */
export function SeasonPicker({ seasons, selected }: { seasons: number[]; selected: number }) {
  const pathname = usePathname();
  const params = useSearchParams();
  if (seasons.length < 2) return null;
  return (
    <label className="season-picker">
      <span className="sr-only">Temporada</span>
      <select
        className="season-picker__select focus-ring"
        value={selected}
        aria-label="Temporada"
        onChange={(event) => {
          const year = Number(event.target.value);
          document.cookie = `${SEASON_COOKIE}=${String(year)}; path=/; max-age=31536000; samesite=lax`;
          // Una pestaña de modelos no existe en una temporada cerrada: se va a Gráficos.
          const live = INTERFACES.some((i) => i.live && isActive(pathname, i.href));
          if (year !== SEASON && live) {
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- recarga entera: el header (layout) cambia
            window.location.assign('/graficos');
            return;
          }
          // En una ficha la temporada va en la URL (enlace compartido): se saca para que mande la nueva.
          const next = new URLSearchParams(params);
          next.delete(SEASON_COOKIE);
          const query = next.toString();
          window.location.assign(query ? `${pathname}?${query}` : pathname);
        }}
      >
        {seasons.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </label>
  );
}
