import { NativeModules, Platform } from 'react-native';
import { requireNativeModule } from 'expo';

type NativeCallAudioModule = {
  setCallCommunicationDevice?: (preferSpeaker: boolean) => Promise<boolean>;
  clearCallCommunicationDevice?: () => Promise<void>;
};

let globalsRegistered = false;
let audioSessionActive = false;
let audioRouteRetryTimer: ReturnType<typeof setTimeout> | null = null;
let cachedAudioMod: NativeCallAudioModule | null | undefined;

function getNativeCallAudio(): NativeCallAudioModule | null {
  if (Platform.OS !== 'android') return null;
  if (cachedAudioMod !== undefined) return cachedAudioMod;
  try {
    const mod = requireNativeModule<NativeCallAudioModule>('NearUsWidget');
    cachedAudioMod = typeof mod.setCallCommunicationDevice === 'function' ? mod : null;
  } catch {
    cachedAudioMod = null;
  }
  return cachedAudioMod;
}

/** Returns true only when the native LiveKit binary is compiled into this build. */
export function isLiveKitAvailable(): boolean {
  return Boolean(NativeModules.LivekitReactNativeModule);
}

/**
 * Registers WebRTC/LiveKit globals once when running in a build that links
 * @livekit/react-native. Safe no-op in Expo Go or older APKs.
 */
export function ensureLiveKitGlobals(): boolean {
  if (!isLiveKitAvailable()) return false;
  if (globalsRegistered) return true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const livekit = require('@livekit/react-native') as { registerGlobals?: () => void };
    if (typeof livekit.registerGlobals === 'function') {
      livekit.registerGlobals();
      globalsRegistered = true;
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

type LiveKitRuntime = typeof import('@livekit/react-native');

function loadLiveKitRuntime(): LiveKitRuntime | null {
  if (!isLiveKitAvailable()) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@livekit/react-native') as LiveKitRuntime;
  } catch {
    return null;
  }
}

/**
 * Starts and configures the native call AudioSession for HD voice/video calls.
 * Routes audio to Bluetooth/headset when connected, otherwise speaker or earpiece.
 */
export async function startCallAudioSession(preferSpeaker: boolean): Promise<void> {
  const livekit = loadLiveKitRuntime();
  if (!livekit) return;
  try {
    const { AudioSession, AndroidAudioTypePresets } = livekit;
    await AudioSession.configureAudio({
      android: {
        preferredOutputList: preferSpeaker
          ? ['bluetooth', 'headset', 'speaker', 'earpiece']
          : ['bluetooth', 'headset', 'earpiece', 'speaker'],
        audioTypeOptions: {
          ...AndroidAudioTypePresets.communication,
          forceHandleAudioRouting: true,
        },
      },
      ios: {
        defaultOutput: preferSpeaker ? 'speaker' : 'earpiece',
      },
    });
    await AudioSession.startAudioSession();
    audioSessionActive = true;
    // AudioSwitchManager.start() posts asynchronously on Android's main Looper,
    // so apply route immediately and retry once it finishes initializing.
    if (audioRouteRetryTimer) clearTimeout(audioRouteRetryTimer);
    await new Promise<void>((resolve) => setTimeout(resolve, 160));
    if (!audioSessionActive) return;
    await applyCallAudioOutput(preferSpeaker);
    audioRouteRetryTimer = setTimeout(() => {
      audioRouteRetryTimer = null;
      if (audioSessionActive) void applyCallAudioOutput(preferSpeaker);
    }, 600);
  } catch {
    // Non-fatal: call can continue with default OS routing.
  }
}

export async function applyCallAudioOutput(speakerOn: boolean): Promise<void> {
  const livekit = loadLiveKitRuntime();
  if (!livekit) return;
  try {
    const { AudioSession } = livekit;
    if (Platform.OS === 'android') {
      const nativeAudio = getNativeCallAudio();
      // On Android 12+ (API 31+), explicitly enforce setCommunicationDevice so
      // speakerphone/video calls don't stay stuck on earpiece routing (which causes
      // OEM ROMs like ColorOS/Motorola to trigger proximity screen-off blackouts).
      const outputs = await AudioSession.getAudioOutputs().catch(() => [] as string[]);
      if (speakerOn) {
        if (outputs.includes('speaker')) await AudioSession.selectAudioOutput('speaker').catch(() => undefined);
      } else {
        if (outputs.includes('bluetooth')) await AudioSession.selectAudioOutput('bluetooth').catch(() => undefined);
        else if (outputs.includes('headset')) await AudioSession.selectAudioOutput('headset').catch(() => undefined);
        else if (outputs.includes('earpiece')) await AudioSession.selectAudioOutput('earpiece').catch(() => undefined);
      }
      if (nativeAudio?.setCallCommunicationDevice) {
        await nativeAudio.setCallCommunicationDevice(speakerOn).catch(() => undefined);
      }
    } else if (Platform.OS === 'ios') {
      await AudioSession.selectAudioOutput(speakerOn ? 'force_speaker' : 'default');
    }
  } catch {
    // Ignore routing errors on devices without an earpiece or Bluetooth.
  }
}

export async function stopCallAudioSession(): Promise<void> {
  if (audioRouteRetryTimer) {
    clearTimeout(audioRouteRetryTimer);
    audioRouteRetryTimer = null;
  }
  if (!audioSessionActive) return;
  audioSessionActive = false;
  const nativeAudio = getNativeCallAudio();
  if (nativeAudio?.clearCallCommunicationDevice) {
    await nativeAudio.clearCallCommunicationDevice().catch(() => undefined);
  }
  const livekit = loadLiveKitRuntime();
  if (!livekit) return;
  try {
    const { AudioSession } = livekit;
    await AudioSession.stopAudioSession();
  } catch {
    // Ignore stop errors if session was already torn down.
  }
}
