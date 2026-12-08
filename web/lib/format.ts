// Formato argentino (sección 9.10): fechas dd/mm/aaaa, huso horario de Buenos Aires y
// coma decimal. Se centraliza para que todo el sitio escriba igual.

const TIME_ZONE = 'America/Argentina/Buenos_Aires';

/** Huso de cada país del selector (SelectedTeam.country): la hora de un partido va en la del club. */
export const COUNTRY_TIME_ZONES: Readonly<Record<string, string>> = {
  Argentina: TIME_ZONE,
  Brasil: 'America/Sao_Paulo',
  Uruguay: 'America/Montevideo',
  Chile: 'America/Santiago',
  Colombia: 'America/Bogota',
  Paraguay: 'America/Asuncion',
  Ecuador: 'America/Guayaquil',
  Perú: 'America/Lima',
  Bolivia: 'America/La_Paz',
  Venezuela: 'America/Caracas',
};

/** Huso del país del club; Buenos Aires si no se conoce. */
export const timeZoneOf = (country: string | null | undefined) => (country && COUNTRY_TIME_ZONES[country]) || TIME_ZONE;

const formatters = new Map<string, Intl.DateTimeFormat>();
const dateTimeFormatter = (timeZone: string) => {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('es-AR', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    formatters.set(timeZone, f);
  }
  return f;
};

/** Texto que se usa en todo el sitio cuando un dato no está disponible. */
export const NOT_AVAILABLE = 'n/d';

/** Fecha y hora; `timeZone` para la hora local de un partido (timeZoneOf del país del club). */
export function formatDateTime(iso: string | null | undefined, timeZone: string = TIME_ZONE): string {
  if (!iso) return NOT_AVAILABLE;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return NOT_AVAILABLE;
  return dateTimeFormatter(timeZone).format(date);
}

const integerFormatter = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
const decimalFormatter = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Números con separador argentino (1.234) y `n/d` para los ausentes. */
export function formatNumber(value: number | null | undefined, decimals: 0 | 1 = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return NOT_AVAILABLE;
  return (decimals === 0 ? integerFormatter : decimalFormatter).format(value);
}

/** Días enteros desde una fecha (null si la fecha no es válida). */
export function daysSince(iso: string, now: Date = new Date()): number | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return Math.floor((now.getTime() - date.getTime()) / 86_400_000);
}

/** «hoy», «hace 1 día», «hace 12 días»: indicador de frescura de los datos (9.10). */
export function formatRelativeDays(iso: string, now: Date = new Date()): string {
  const days = daysSince(iso, now);
  if (days === null) return NOT_AVAILABLE;
  if (days <= 0) return 'hoy';
  return days === 1 ? 'hace 1 día' : `hace ${String(days)} días`;
}
