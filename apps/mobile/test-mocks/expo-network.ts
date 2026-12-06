export function addNetworkStateListener(_listener: (state: { isConnected: boolean; isInternetReachable: boolean | null }) => void) {
  return { remove() {} };
}
