export type ActiveCallOverlay = {
  callId: string;
  facing?: 'front' | 'back';
};

type Listener = (state: ActiveCallOverlay | null) => void;

let current: ActiveCallOverlay | null = null;
const listeners = new Set<Listener>();

function emit() {
  listeners.forEach((fn) => fn(current));
}

export function getActiveCallOverlay(): ActiveCallOverlay | null {
  return current;
}

export function subscribeCallOverlay(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Opens the full-screen call UI as a direct React overlay inside RootLayout
 * (bypassing react-native-screens Stack transitions, which produced an empty
 * #09100F ScreenFragment on RN 0.76 New Arch Android).
 */
export function openCallOverlay(callId: string, facing?: 'front' | 'back'): void {
  if (!callId) return;
  current = { callId, facing };
  emit();
}

export function closeCallOverlay(): void {
  if (current === null) return;
  current = null;
  emit();
}
