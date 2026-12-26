type Listener = () => void;
let listener: Listener | null = null;

export function triggerQuickLove() {
  listener?.();
}

export function subscribeQuickLove(next: Listener) {
  listener = next;
  return () => {
    if (listener === next) listener = null;
  };
}
