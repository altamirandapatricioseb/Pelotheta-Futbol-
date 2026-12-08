'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { SEASON_COOKIE } from '@/lib/season';

/** Selector de temporada (etapas 7 y 9): el mismo para todos los clubes. Guarda la cookie y vuelve a
 * pedir la página; con una sola temporada con datos no se muestra. */
export function SeasonPicker({ seasons, selected }: { seasons: number[]; selected: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  if (seasons.length < 2) return null;
  return (
    <label className="season-picker">
      <span className="sr-only">Temporada</span>
      <select
        className="season-picker__select focus-ring"
        value={selected}
        onChange={(event) => {
          document.cookie = `${SEASON_COOKIE}=${event.target.value}; path=/; max-age=31536000; samesite=lax`;
          // En una ficha la temporada va en la URL (enlace compartido): se saca para que mande la nueva.
          if (params.has(SEASON_COOKIE)) {
            const next = new URLSearchParams(params);
            next.delete(SEASON_COOKIE);
            router.replace(`${pathname}?${next.toString()}`);
          } else {
            router.refresh();
          }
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
