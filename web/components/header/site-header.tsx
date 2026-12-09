'use client';

import { ListIcon, XIcon } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

import { interfacesFor, isActive } from '@/config/navigation';

import { InterfaceIcon } from './interface-icon';
import { ThemeToggle } from './theme-toggle';

interface SiteHeaderProps {
  teamMark: React.ReactNode;
  systemMark: React.ReactNode;
  /** Selector de temporada, el mismo para todos los clubes. */
  seasonPicker?: React.ReactNode;
  /** Temporada cerrada elegida: sin las pestañas de modelos ni Actualizar. */
  past?: boolean;
}

const UNDERLINE_SPRING = { type: 'spring', stiffness: 420, damping: 36 } as const;

/**
 * Header fijo (9.1): se compacta al bajar. El subrayado de la pestaña activa se desliza entre
 * pestañas con `layoutId`. La última actualización y el estado de la fuente se muestran solo en
 * Actualizar (pedido del dueño, 28-oct).
 */
export function SiteHeader({ teamMark, systemMark, seasonPicker, past = false }: SiteHeaderProps) {
  const tabs = interfacesFor(past);
  const pathname = usePathname();
  const [compact, setCompact] = useState(false);
  // Sin equipo elegido no hay header: la portada y el selector llevan su propia barra (LandingBar).
  const hidden = pathname === '/' || pathname === '/elegir';
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPath, setMenuPath] = useState(pathname);

  // Al cambiar de página se cierra el menú del celular (ajuste de estado durante el render,
  // la forma que recomienda React en vez de un efecto).
  if (menuPath !== pathname) {
    setMenuPath(pathname);
    setMenuOpen(false);
  }

  useEffect(() => {
    const onScroll = () => {
      setCompact(window.scrollY > 24);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  if (hidden) return null;
  return (
    <header className="site-header" data-compact={compact || undefined}>
      <div className="site-header__bar">
        {/* El equipo se cambia acá: las interfaces son las mismas para todos y solo cambian los datos. */}
        <Link href="/elegir" className="site-header__side focus-ring rounded-md" title="Cambiar de equipo">
          {teamMark}
          <span className="sr-only">, cambiar de equipo</span>
        </Link>

        <nav aria-label="Interfaces" className="site-header__nav">
          <ul className="flex h-full items-stretch gap-1">
            {tabs.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <li key={item.href} className="relative">
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className="nav-tab focus-ring"
                    data-active={active || undefined}
                  >
                    <InterfaceIcon name={item.icon} weight={active ? 'fill' : 'regular'} />
                    <span>{item.label}</span>
                  </Link>
                  {active ? (
                    <motion.span layoutId="nav-underline" className="nav-underline" transition={UNDERLINE_SPRING} />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="site-header__side site-header__side--end">
          {seasonPicker}
          <Link href="/" className="focus-ring rounded-md">
            {systemMark}
            <span className="sr-only">, ir a la portada</span>
          </Link>
          <ThemeToggle />
          <button
            type="button"
            className="menu-button focus-ring"
            aria-expanded={menuOpen}
            aria-controls="menu-movil"
            onClick={() => {
              setMenuOpen((open) => !open);
            }}
          >
            {menuOpen ? <XIcon size={22} aria-hidden="true" /> : <ListIcon size={22} aria-hidden="true" />}
            <span className="sr-only">{menuOpen ? 'Cerrar menú' : 'Abrir menú'}</span>
          </button>
        </div>
      </div>

      {menuOpen ? (
        <nav id="menu-movil" aria-label="Interfaces en el celular" className="mobile-menu">
          <ul>
            {tabs.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className="mobile-menu__link focus-ring"
                  >
                    <InterfaceIcon name={item.icon} weight={active ? 'fill' : 'regular'} />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      ) : null}
    </header>
  );
}
