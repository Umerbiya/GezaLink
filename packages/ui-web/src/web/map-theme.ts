import type { Map as MLMap, StyleSpecification } from 'maplibre-gl';

// OpenFreeMap vector basemaps: muted light and dark, so the brand pins and area circles read on both.
const LIGHT_STYLE = 'https://tiles.openfreemap.org/styles/positron';
const DARK_STYLE = 'https://tiles.openfreemap.org/styles/dark';

const isDark = () => document.documentElement.classList.contains('dark');

/** The basemap for the current theme. Client only. */
export const mapStyleUrl = () => (isDark() ? DARK_STYLE : LIGHT_STYLE);

/**
 * Swaps the basemap when the site theme changes (the `dark` class on <html>). `overlaySources` are the sources the
 * caller added itself: they and their layers are carried over, which a plain `setStyle` would drop.
 * Returns the cleanup.
 */
export function followMapTheme(map: MLMap, overlaySources: string[] = []): () => void {
  let dark = isDark();
  const observer = new MutationObserver(() => {
    if (isDark() === dark) return;
    dark = !dark;
    map.setStyle(mapStyleUrl(), {
      transformStyle: (previous, next): StyleSpecification => {
        if (!previous) return next;
        const sources = { ...next.sources };
        for (const id of overlaySources) {
          const source = previous.sources[id];
          if (source) sources[id] = source;
        }
        const overlays = previous.layers.filter((l) => 'source' in l && overlaySources.includes(l.source as string));
        return { ...next, sources, layers: [...next.layers, ...overlays] };
      },
    });
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}
