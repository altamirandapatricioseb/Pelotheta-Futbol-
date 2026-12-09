// Temporada en curso, con la misma regla que pipeline/season.py: las ligas de la Conmebol van por año
// calendario y arrancan entre fines de enero y marzo, así que la temporada cambia el 1 de febrero.
// shortcut: se calcula al cargar el módulo; una instancia que siga viva al 1 de febrero muestra el año
// anterior hasta el próximo deploy o arranque en frío.
export function currentSeason(today: Date = new Date()): number {
  return today.getMonth() >= 1 ? today.getFullYear() : today.getFullYear() - 1;
}

export const SEASON = currentSeason();

// Selector de temporada (etapas 7 y 9): cookie como la del club, la misma para todos los clubes. El
// historial abierto arranca en 1985 (pipeline/backfill.py, FIRST_YEAR).
export const SEASON_COOKIE = 'temporada';
export const FIRST_SEASON = 1985;

/** Año de la cookie o de la URL; la temporada en curso si falta o no es un año del archivo. */
export function parseSeason(raw: string | null | undefined, current: number = SEASON): number {
  const year = raw && /^\d{4}$/.test(raw) ? Number(raw) : current;
  return year >= FIRST_SEASON && year <= current ? year : current;
}

/** ¿El archivo de esta ruta (`…/temporada=2024/…`) es de la temporada elegida? La en curso suma los
 * archivos fechados después (próximos partidos de enero) y los que no tienen temporada. */
export function inSeason(ruta: string, season: number, current: number = SEASON): boolean {
  const found = /temporada=(\d{4})/.exec(ruta);
  if (!found) return season === current;
  const year = Number(found[1]);
  return season === current ? year >= current : year === season;
}

/** ¿Los modelos suman la temporada anterior? De febrero a junio: con pocos partidos, el pool de la liga es chico. */
export const withPreviousSeason = (today: Date = new Date()): boolean => today.getMonth() >= 1 && today.getMonth() <= 5;
