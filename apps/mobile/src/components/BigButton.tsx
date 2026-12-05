import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { colors, radius, size, typo } from '../theme';

type Props = {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  disabled?: boolean;
};

const variants = {
  primary: { bg: colors.primary, fg: colors.onPrimary },
  secondary: { bg: colors.surface, fg: colors.text },
  danger: { bg: colors.danger, fg: '#FFFFFF' },
  ghost: { bg: 'transparent', fg: colors.text },
};

export default function BigButton({ label, onPress, variant = 'primary', disabled }: Props) {
  const v = variants[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.base, { backgroundColor: v.bg }, (pressed || disabled) && { opacity: disabled ? 0.4 : 0.85 }]}
    >
      <Text style={[typo.btn, { color: v.fg, textAlign: 'center' }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: size.touch, borderRadius: radius.button, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8 },
});
