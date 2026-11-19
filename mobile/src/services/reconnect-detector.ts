// The parts of expo-network's state that decide whether the phone is online
export type NetworkSnapshot = {
  isConnected?: boolean;
  isInternetReachable?: boolean;
};

// Online means connected, and not known to be cut off from the internet.
// (Some platforms leave isInternetReachable unset; that counts as reachable.)
export function isOnline(state: NetworkSnapshot): boolean {
  return state.isConnected === true && state.isInternetReachable !== false;
}

// Returns a function to feed every network state into. It calls `onReconnect`
// only when the phone goes from offline to online. The first state it sees
// just sets the starting point, so opening the app online isn't a reconnect,
// and repeated "online" updates don't trigger it again.
export function createReconnectDetector(onReconnect: () => void) {
  let wasOnline: boolean | null = null;

  return (state: NetworkSnapshot) => {
    const online = isOnline(state);
    const reconnected = wasOnline === false && online;
    wasOnline = online;
    if (reconnected) onReconnect();
  };
}
