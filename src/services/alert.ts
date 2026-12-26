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

type Listener = (request: AlertRequest) => void;
let listener: Listener | null = null;
let nextId = 0;
const queued: AlertRequest[] = [];

export const Alert = {
  alert(title: string, message?: string, buttons?: AlertButton[], options?: { cancelable?: boolean }) {
    const request: AlertRequest = {
      id: ++nextId,
      title,
      message,
      buttons: buttons?.length ? buttons : [{ text: 'Got it' }],
      cancelable: options?.cancelable ?? false,
    };
    if (listener) listener(request);
    else queued.push(request);
  },
};

export function subscribeToAppAlerts(nextListener: Listener) {
  listener = nextListener;
  while (queued.length) nextListener(queued.shift()!);
  return () => { if (listener === nextListener) listener = null; };
}
