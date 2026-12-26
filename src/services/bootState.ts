type Listener = (ready: boolean) => void;

let bootReady = false;
const listeners = new Set<Listener>();

export function isBootReady(): boolean {
  return bootReady;
}

export function markBootReady(): void {
  if (bootReady) return;
  bootReady = true;
  listeners.forEach((fn) => fn(true));
}

export function subscribeBootReady(listener: Listener): () => void {
  listeners.add(listener);
  if (bootReady) listener(true);
  return () => {
    listeners.delete(listener);
  };
}
