import React, { useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text } from 'react-native';
import { fonts } from '../theme';

// Przytrzymanie 2 s (ochrona przed przypadkowym kliknięciem w kieszeni). Wypełnienie pokazuje postęp.
export default function SosButton({ onTrigger, holdMs = 2000 }: { onTrigger: () => void; holdMs?: number }) {
  const prog = useRef(new Animated.Value(0)).current;
  const anim = useRef<Animated.CompositeAnimation | null>(null);

  const start = () => {
    anim.current = Animated.timing(prog, { toValue: 1, duration: holdMs, easing: Easing.linear, useNativeDriver: false });
    anim.current.start(({ finished }) => {
      if (finished) {
        prog.setValue(0);
        onTrigger();
      }
    });
  };
  const cancel = () => {
    anim.current?.stop();
    prog.setValue(0);
  };
  const height = prog.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="SOS"
      accessibilityHint="Przytrzymaj 2 sekundy, aby wysłać alarm"
      onPressIn={start}
      onPressOut={cancel}
      style={styles.btn}
    >
      <Animated.View style={[styles.fill, { height }]} />
      <Text style={styles.text}>SOS</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#D93025', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: '#7A0F08' },
  text: { fontFamily: fonts.black, fontSize: 16, color: '#FFFFFF' },
});
