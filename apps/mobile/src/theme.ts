export const colors = {
  bg: '#FFFFFF',
  surface: '#EEF1F0',
  tint: '#EAF8F1',
  line: '#E3E8E6',
  text: '#101820',
  muted: '#5E5E5E',
  primary: '#34D186',
  onPrimary: '#101820',
  danger: '#D93025',
  warn: '#F5A623',
};

export const radius = { button: 16, tile: 16, sheet: 28, pill: 999 };
export const size = { touch: 60 };

// Nazwy czcionek z @expo-google-fonts/manrope (ładowane w App.tsx)
export const fonts = {
  medium: 'Manrope_500Medium',
  bold: 'Manrope_700Bold',
  black: 'Manrope_800ExtraBold',
};

export const typo = {
  h1: { fontFamily: fonts.black, fontSize: 30, lineHeight: 36, color: colors.text },
  h2: { fontFamily: fonts.black, fontSize: 22, lineHeight: 28, color: colors.text },
  body: { fontFamily: fonts.medium, fontSize: 16, lineHeight: 22, color: colors.muted },
  label: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 18, color: colors.muted },
  btn: { fontFamily: fonts.black, fontSize: 20, color: colors.text },
  value: { fontFamily: fonts.black, fontSize: 20, lineHeight: 24, color: colors.text },
} as const;
