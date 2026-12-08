// Pruebas de dos muestras de Comparar (cajas, IC 95 % y t/F/z de `compareAnalyses`) sobre la calificación o,
// si alguno de los dos no tiene 3 partidos con nota, sobre la estadística elegida en el desglose.

import { compareAnalyses, type Analysis } from '@/lib/models/analyses';

export const MIN_MATCHES = 3;

export interface Sample {
  name: string;
  values: number[];
}

/**
 * Las pruebas con la nota (`metric` null) o con otra estadística: con menos de 3 partidos de alguno, las
 * mismas tarjetas con su motivo. Una estadística cualquiera no tiene umbral como el 7 de la nota: va sin
 * la fila «Partidos con N o más».
 */
export function pairAnalyses(a: Sample, b: Sample, metric: string | null): Analysis[] {
  const ra = { name: a.name, ratings: a.values };
  const rb = { name: b.name, ratings: b.values };
  if (metric === null) return compareAnalyses(ra, rb);
  const lower = metric.toLocaleLowerCase('es-AR');
  return compareAnalyses(ra, rb, { label: metric, good: 0 }).map((x): Analysis => {
    if (x.kind === 'tests') return { ...x, rows: x.rows.filter((r) => r.letter !== 'z') };
    if (x.kind === 'box') return { ...x, intro: `Diagramas de caja de ${lower} de cada uno en los partidos que jugó.` };
    return x;
  });
}

/** Qué se compara: la nota si los dos tienen 3 partidos con nota; si no, la serie del desglose si alcanza. */
export function pickSamples(
  ratings: readonly [Sample, Sample] | null,
  series: readonly [Sample, Sample] | null,
): { samples: readonly [Sample, Sample]; metric: 'rating' | 'serie' } | null {
  const enough = (p: readonly [Sample, Sample] | null): p is readonly [Sample, Sample] =>
    p !== null && p[0].values.length >= MIN_MATCHES && p[1].values.length >= MIN_MATCHES;
  if (enough(ratings)) return { samples: ratings, metric: 'rating' };
  if (enough(series)) return { samples: series, metric: 'serie' };
  return null;
}
