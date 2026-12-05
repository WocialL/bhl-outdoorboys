import React, { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BigButton from './BigButton';
import { colors, fonts, radius, typo } from '../theme';

type Props = { visible: boolean; onSave: (note: string) => void; onSkip: () => void };

// Krótka, opcjonalna notatka do żółtej pinezki „Znaleziono ślad”.
export default function NoteModal({ visible, onSave, onSkip }: Props) {
  const insets = useSafeAreaInsets();
  const [note, setNote] = useState('');
  const done = (n: string) => {
    setNote('');
    n ? onSave(n) : onSkip();
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onSkip}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.backdrop} onPress={onSkip} accessibilityLabel="Zamknij" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.handle} />
          <Text style={typo.h2}>Znaleziono ślad</Text>
          <Text style={typo.body}>Dodaj krótką notatkę (opcjonalnie).</Text>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="np. niebieska rękawiczka"
            placeholderTextColor="#7A8288"
            maxLength={80}
            style={styles.input}
            accessibilityLabel="Notatka do pinezki"
            returnKeyType="done"
            onSubmitEditing={() => done(note.trim())}
          />
          <BigButton label="Zapisz pinezkę" onPress={() => done(note.trim())} />
          <BigButton label="Pomiń notatkę" variant="ghost" onPress={() => done('')} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(16,24,32,0.35)' },
  sheet: { backgroundColor: colors.bg, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, padding: 20, paddingTop: 12, gap: 12 },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: 4 },
  input: { height: 60, borderRadius: radius.button, backgroundColor: colors.surface, paddingHorizontal: 16, fontFamily: fonts.bold, fontSize: 18, color: colors.text },
});
