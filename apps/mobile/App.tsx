import React, { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts, Manrope_500Medium, Manrope_700Bold, Manrope_800ExtraBold } from '@expo-google-fonts/manrope';
import JoinScreen from './src/screens/JoinScreen';
import ScanQrScreen from './src/screens/ScanQrScreen';
import CreateRoomScreen from './src/screens/CreateRoomScreen';
import RoomScreen from './src/screens/RoomScreen';
import { clearCurrent, loadCurrent, saveCurrent } from './src/state/rooms';
import type { RoomPackage } from './src/state/types';

type Route = { name: 'boot' } | { name: 'join' } | { name: 'scan' } | { name: 'create' } | { name: 'room'; pkg: RoomPackage };

export default function App() {
  const [fontsLoaded] = useFonts({ Manrope_500Medium, Manrope_700Bold, Manrope_800ExtraBold });
  const [route, setRoute] = useState<Route>({ name: 'boot' });

  // Reopen straight into the running action: no network needed, everything is in the local database.
  useEffect(() => {
    loadCurrent().then((pkg) => setRoute(pkg ? { name: 'room', pkg } : { name: 'join' }), () => setRoute({ name: 'join' }));
  }, []);

  const enter = (pkg: RoomPackage) => {
    void saveCurrent(pkg);
    setRoute({ name: 'room', pkg });
  };
  const leave = () => {
    void clearCurrent();
    setRoute({ name: 'join' });
  };

  if (!fontsLoaded || route.name === 'boot') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator />
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        {route.name === 'join' && <JoinScreen onJoined={enter} onScan={() => setRoute({ name: 'scan' })} onCreate={() => setRoute({ name: 'create' })} />}
        {route.name === 'scan' && <ScanQrScreen onScanned={enter} onClose={() => setRoute({ name: 'join' })} />}
        {route.name === 'create' && <CreateRoomScreen onCreated={enter} onBack={() => setRoute({ name: 'join' })} />}
        {route.name === 'room' && <RoomScreen pkg={route.pkg} onLeave={leave} />}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
