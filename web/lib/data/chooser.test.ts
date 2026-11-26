import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { getChooserCountries } = await import('./chooser');

const FIXTURES = fileURLToPath(new URL('./__fixtures__/', import.meta.url));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('selector de equipo', () => {
  it('conserva todas las categorías del sistema (el ascenso también) y suma los clubes del archivo', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => Promise.resolve(new Response(readFileSync(FIXTURES + (url.split('/').pop() ?? ''))))),
    );
    const argentina = (await getChooserCountries()).find((c) => c.code === 'ARG');
    const slugs = argentina?.categories.map((k) => k.slug) ?? [];
    expect(slugs).toEqual(expect.arrayContaining(['primera-nacional', 'primera-b', 'federal-a']));
    // La liga de los archivos de prueba no es del sistema: entra al final, con sus clubes elegibles.
    const extra = argentina?.categories.find((k) => k.slug === 'arg-liga');
    expect(extra?.teams.every((t) => t.available)).toBe(true);
    expect(argentina?.categories.find((k) => k.slug === 'primera-b')?.teams).toEqual([]);
  });
});
