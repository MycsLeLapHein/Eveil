export type ThemeMode = 'light' | 'dark' | 'system';

export type AccentPaletteId =
  | 'vermillon'
  | 'homme-acier'
  | 'homme-foret'
  | 'femme-rose'
  | 'femme-prune';

export interface AccentPaletteMeta {
  id: AccentPaletteId;
  label: string;
  group: 'classique' | 'homme' | 'femme';
  lightHex: string;
  darkHex: string;
}

export const ACCENT_PALETTES: AccentPaletteMeta[] = [
  {
    id: 'vermillon',
    label: 'Vermillon',
    group: 'classique',
    lightHex: '#C83A1E',
    darkHex: '#E25134',
  },
  {
    id: 'homme-acier',
    label: 'Bleu Acier',
    group: 'homme',
    lightHex: '#1D4E89',
    darkHex: '#3B82C4',
  },
  {
    id: 'homme-foret',
    label: 'Vert Forêt',
    group: 'homme',
    lightHex: '#1F5E45',
    darkHex: '#2F8A64',
  },
  {
    id: 'femme-rose',
    label: 'Rose Poudré',
    group: 'femme',
    lightHex: '#B54364',
    darkHex: '#D46082',
  },
  {
    id: 'femme-prune',
    label: 'Prune Velours',
    group: 'femme',
    lightHex: '#783B6E',
    darkHex: '#A85E9B',
  },
];

export function resolveAccentHex(paletteId: AccentPaletteId, isDark: boolean): string {
  const found = ACCENT_PALETTES.find((p) => p.id === paletteId) ?? ACCENT_PALETTES[0];
  return isDark ? found.darkHex : found.lightHex;
}
