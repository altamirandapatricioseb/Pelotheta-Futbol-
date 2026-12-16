'use client';

// Selector de equipo en cuatro pantallas: país, categoría, equipo y temporada. Cada paso es una URL
// (/elegir?pais=…&categoria=…&equipo=…&temporada=…), así que el botón «atrás» funciona y se puede
// compartir. Lo que no tiene datos se ve pero no se puede elegir. Con la temporada se entra a las
// interfaces por /elegir/entrar, que fija club y temporada en el servidor.

import { AnimatePresence, motion, MotionConfig, stagger, type Variants } from 'motion/react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect } from 'react';

import { categoryAvailable, countryAvailable, resolveChoice, type Category, type Country } from '@/config/teams';

import { type GapKey, gapText } from '@/lib/data/season-gaps';
import { SEASON } from '@/lib/season';

import { ThetaLoader } from './theta-mark';

const EASE = [0.16, 1, 0.3, 1] as const;

// La pantalla entra destapándose desde arriba (máscara) y las fichas suben escalonadas.
const SCREEN: Variants = {
  hidden: { clipPath: 'inset(0 0 100% 0)', y: 24 },
  show: {
    clipPath: 'inset(0 0 0% 0)',
    y: 0,
    transition: { duration: 0.7, ease: EASE, delayChildren: stagger(0.045, { startDelay: 0.1 }) },
  },
  exit: { opacity: 0, y: -24, transition: { duration: 0.3, ease: 'easeIn' } },
};
const TILE: Variants = {
  hidden: { opacity: 0, y: 28 },
  show: { opacity: 1, y: 0, transition: { duration: 0.7, ease: EASE } },
};

interface TileProps {
  name: string;
  meta: string;
  href: string;
  available: boolean;
  code?: string;
  /** Lo que falta en esta temporada: punto rojo y el detalle en el tooltip. */
  gap?: readonly GapKey[];
}

function Tile({ name, meta, href, available, code, gap }: TileProps) {
  const body = (
    <>
      {code ? <span className="show-tile__code">{code}</span> : null}
      <span className="show-tile__name">{name}</span>
      <span className="show-tile__meta">{available ? meta : 'Sin datos todavía'}</span>
      {gap?.length ? (
        <span className="show-tile__gap" title={gapText(gap)}>
          <span aria-hidden="true">●</span> {gapText(gap)}
        </span>
      ) : null}
    </>
  );
  return (
    <motion.li variants={TILE}>
      {available ? (
        <Link href={href} className="show-tile focus-ring">
          {body}
        </Link>
      ) : (
        <span className="show-tile" aria-disabled="true">
          {body}
        </span>
      )}
    </motion.li>
  );
}

const plural = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

export function TeamChooser({ countries, seasons }: { countries: readonly Country[]; seasons: readonly number[] }) {
  const params = useSearchParams();
  const { country, category, team } = resolveChoice(
    params.get('pais'),
    params.get('categoria'),
    params.get('equipo'),
    countries,
  );
  // Con una sola temporada con datos (la en curso) no hay nada que elegir.
  const picked = Number(params.get('temporada'));
  const season = seasons.includes(picked) ? picked : seasons.length < 2 ? SEASON : null;
  // Navegación completa: el servidor fija las cookies y no se reusa la página guardada del club anterior.
  useEffect(() => {
    if (team && season !== null)
      window.location.replace(`/elegir/entrar?equipo=${team.slug}&temporada=${String(season)}`);
  }, [team, season]);
  const step = team ? (season === null ? 3 : 4) : category ? 2 : country ? 1 : 0;
  const title =
    ['Elegí el país', 'Elegí la categoría', 'Elegí el equipo', 'Elegí la temporada', team?.name ?? ''][step] ?? '';

  const crumbs: { label: string; href: string }[] = [
    { label: 'País', href: '/elegir' },
    ...(country ? [{ label: country.name, href: `/elegir?pais=${country.slug}` }] : []),
    ...(country && category
      ? [{ label: category.name, href: `/elegir?pais=${country.slug}&categoria=${category.slug}` }]
      : []),
    ...(country && category && team
      ? [{ label: team.name, href: `/elegir?pais=${country.slug}&categoria=${category.slug}&equipo=${team.slug}` }]
      : []),
  ];

  const tiles = (c?: Country, k?: Category) => {
    if (c && k && team) {
      return seasons.map((y) => (
        <Tile
          key={y}
          name={String(y)}
          meta={y === SEASON ? 'En curso' : 'Temporada cerrada'}
          href={`/elegir?pais=${c.slug}&categoria=${k.slug}&equipo=${team.slug}&temporada=${String(y)}`}
          available
          gap={team.gaps?.[y]}
        />
      ));
    }
    if (c && k) {
      return k.teams.map((t) => (
        <Tile
          key={t.slug}
          name={t.name}
          meta="Con datos"
          href={`/elegir?pais=${c.slug}&categoria=${k.slug}&equipo=${t.slug}`}
          available={t.available}
          gap={t.gaps?.[SEASON]}
        />
      ));
    }
    if (c) {
      return c.categories.map((k) => (
        <Tile
          key={k.slug}
          name={k.name}
          meta={plural(k.teams.filter((t) => t.available).length, 'equipo con datos', 'equipos con datos')}
          href={`/elegir?pais=${c.slug}&categoria=${k.slug}`}
          available={categoryAvailable(k)}
        />
      ));
    }
    return countries.map((x) => (
      <Tile
        key={x.slug}
        name={x.name}
        code={x.code}
        meta={plural(x.categories.length, 'categoría', 'categorías')}
        href={`/elegir?pais=${x.slug}`}
        available={countryAvailable(x)}
      />
    ));
  };

  return (
    <MotionConfig reducedMotion="never">
      <div className="show-choose">
        <nav aria-label="Lo elegido hasta ahora" className="flex flex-wrap items-center justify-between gap-4">
          <ol className="show-crumbs">
            <AnimatePresence initial={false}>
              {crumbs.map((c, i) => (
                <motion.li
                  key={c.href}
                  layout
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  transition={{ duration: 0.35, ease: EASE }}
                >
                  {i > 0 ? <span aria-hidden="true">/</span> : null}
                  {i === crumbs.length - 1 && step === 4 ? (
                    <span>{c.label}</span>
                  ) : (
                    <Link href={c.href} className="focus-ring">
                      {c.label}
                    </Link>
                  )}
                </motion.li>
              ))}
            </AnimatePresence>
          </ol>
          <p className="show-steps">
            <span className="sr-only">Paso {String(Math.min(step + 1, 4))} de 4</span>
            {[0, 1, 2, 3].map((i) => (
              <i key={i} data-on={i <= step || undefined} aria-hidden="true" />
            ))}
          </p>
        </nav>

        <AnimatePresence mode="wait" initial={false}>
          <motion.section key={step} variants={SCREEN} initial="hidden" animate="show" exit="exit" aria-live="polite">
            <h1 className="show-title">{title}</h1>
            {step < 4 ? (
              <ul className="show-tiles">{tiles(country, category)}</ul>
            ) : (
              // Hasta que llegan las interfaces del club (lectura del Parquet en el servidor).
              <ThetaLoader label={`Cargando ${team?.name ?? 'el club'}`} />
            )}
          </motion.section>
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
