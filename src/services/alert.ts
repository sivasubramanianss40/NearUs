export type AlertButton = {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
};

export type AlertRequest = {
  id: number;
  title: string;
  message?: string;
  buttons: AlertButton[];
  cancelable: boolean;
};

type Listener = (request: AlertRequest | null) => void;
let listener: Listener | null = null;
let nextId = 0;
let activeId: number | null = null;
const queued: AlertRequest[] = [];

function flushNext() {
  if (!listener || activeId !== null) return;
  const next = queued.shift();
  if (next) {
    activeId = next.id;
    listener(next);
  } else {
    listener(null);
  }
}

export const Alert = {
  alert(title: string, message?: string, buttons?: AlertButton[], options?: { cancelable?: boolean }) {
    const request: AlertRequest = {
      id: ++nextId,
      title,
      message,
      buttons: buttons?.length ? buttons : [{ text: 'Got it' }],
      cancelable: options?.cancelable ?? false,
    };
    queued.push(request);
    flushNext();
  },
};

export function dismissActiveAlert(id: number) {
  if (activeId !== id) return;
  activeId = null;
  flushNext();
}

export function subscribeToAppAlerts(nextListener: Listener) {
  listener = nextListener;
  flushNext();
  return () => {
    if (listener === nextListener) {
      listener = null;
      activeId = null;
    }
  };
}
