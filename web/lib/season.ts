// Temporada en curso, con la misma regla que pipeline/season.py: las ligas de la Conmebol van por año
// calendario y arrancan entre fines de enero y marzo, así que la temporada cambia el 1 de febrero.
// shortcut: se calcula al cargar el módulo; una instancia que siga viva al 1 de febrero muestra el año
// anterior hasta el próximo deploy o arranque en frío.
export function currentSeason(today: Date = new Date()): number {
  return today.getMonth() >= 1 ? today.getFullYear() : today.getFullYear() - 1;
}

export const SEASON = currentSeason();
