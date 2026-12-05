import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radius } from '../theme';

export default function Toast({ text, onUndo, style }: { text: string; onUndo?: () => void; style?: object }) {
  return (
    <View style={[styles.toast, style]} accessibilityLiveRegion="polite">
      <Text style={styles.text}>{text}</Text>
      {onUndo && (
        <Pressable onPress={onUndo} accessibilityRole="button" accessibilityLabel="Cofnij" hitSlop={8}>
          <Text style={styles.undo}>Cofnij</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute', left: 16, right: 16, minHeight: 52, borderRadius: radius.button, backgroundColor: colors.text,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, gap: 12,
  },
  text: { flex: 1, fontFamily: fonts.bold, fontSize: 16, color: '#FFFFFF' },
  undo: { fontFamily: fonts.black, fontSize: 16, color: colors.primary, padding: 8 },
});
