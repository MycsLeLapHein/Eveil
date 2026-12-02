export type ThemeMode = 'light' | 'dark' | 'system';

export type AccentPaletteId =
  | 'vermillon'
  | 'homme-acier'
  | 'homme-foret'
  | 'femme-rose'
  | 'femme-prune';

export interface PaletteTone {
  accent: string;
  canvas: string;
  subtle: string;
  accentSoft: string;
  accentBorder: string;
}

export interface AccentPaletteMeta {
  id: AccentPaletteId;
  label: string;
  light: PaletteTone;
  dark: PaletteTone;
}

export const ACCENT_PALETTES: AccentPaletteMeta[] = [
  {
    id: 'vermillon',
    label: 'Vermillon',
    light: {
      accent: '#C83A1E',
      canvas: '#FAF9F6',
      subtle: '#F2EFE9',
      accentSoft: 'rgba(200, 58, 30, 0.09)',
      accentBorder: 'rgba(200, 58, 30, 0.28)',
    },
    dark: {
      accent: '#D94C30',
      canvas: '#141413',
      subtle: '#1E1C1A',
      accentSoft: 'rgba(217, 76, 48, 0.14)',
      accentBorder: 'rgba(217, 76, 48, 0.34)',
    },
  },
  {
    id: 'homme-acier',
    label: 'Bleu Acier',
    light: {
      accent: '#1D4E89',
      canvas: '#F6F8FB',
      subtle: '#EBF0F6',
      accentSoft: 'rgba(29, 78, 137, 0.09)',
      accentBorder: 'rgba(29, 78, 137, 0.28)',
    },
    dark: {
      accent: '#3574B8',
      canvas: '#12151A',
      subtle: '#1A2029',
      accentSoft: 'rgba(53, 116, 184, 0.16)',
      accentBorder: 'rgba(53, 116, 184, 0.36)',
    },
  },
  {
    id: 'homme-foret',
    label: 'Vert Forêt',
    light: {
      accent: '#1F5E45',
      canvas: '#F6FAF8',
      subtle: '#EAF2EE',
      accentSoft: 'rgba(31, 94, 69, 0.09)',
      accentBorder: 'rgba(31, 94, 69, 0.28)',
    },
    dark: {
      accent: '#2A825D',
      canvas: '#121714',
      subtle: '#19221D',
      accentSoft: 'rgba(42, 130, 93, 0.16)',
      accentBorder: 'rgba(42, 130, 93, 0.36)',
    },
  },
  {
    id: 'femme-rose',
    label: 'Rose Poudré',
    light: {
      accent: '#B54364',
      canvas: '#FBF7F8',
      subtle: '#F4EAEF',
      accentSoft: 'rgba(181, 67, 100, 0.09)',
      accentBorder: 'rgba(181, 67, 100, 0.28)',
    },
    dark: {
      accent: '#C44D71',
      canvas: '#171315',
      subtle: '#231B1F',
      accentSoft: 'rgba(196, 77, 113, 0.16)',
      accentBorder: 'rgba(196, 77, 113, 0.36)',
    },
  },
  {
    id: 'femme-prune',
    label: 'Prune Velours',
    light: {
      accent: '#783B6E',
      canvas: '#FAF7FB',
      subtle: '#F1EAF3',
      accentSoft: 'rgba(120, 59, 110, 0.09)',
      accentBorder: 'rgba(120, 59, 110, 0.28)',
    },
    dark: {
      accent: '#98528F',
      canvas: '#161318',
      subtle: '#211B24',
      accentSoft: 'rgba(152, 82, 143, 0.16)',
      accentBorder: 'rgba(152, 82, 143, 0.36)',
    },
  },
];

export function resolvePaletteTone(paletteId: AccentPaletteId, isDark: boolean): PaletteTone {
  const found = ACCENT_PALETTES.find((p) => p.id === paletteId) ?? ACCENT_PALETTES[0];
  return isDark ? found.dark : found.light;
}
