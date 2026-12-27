import { NativeModules, Platform } from 'react-native';

let globalsRegistered = false;
let audioSessionActive = false;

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
        audioTypeOptions: AndroidAudioTypePresets.communication,
      },
      ios: {
        defaultOutput: preferSpeaker ? 'speaker' : 'earpiece',
      },
    });
    await AudioSession.startAudioSession();
    audioSessionActive = true;
    await applyCallAudioOutput(preferSpeaker);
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
      const outputs = await AudioSession.getAudioOutputs().catch(() => [] as string[]);
      if (speakerOn && outputs.includes('speaker')) {
        await AudioSession.selectAudioOutput('speaker');
      } else if (!speakerOn) {
        if (outputs.includes('bluetooth')) await AudioSession.selectAudioOutput('bluetooth');
        else if (outputs.includes('headset')) await AudioSession.selectAudioOutput('headset');
        else if (outputs.includes('earpiece')) await AudioSession.selectAudioOutput('earpiece');
      }
    } else if (Platform.OS === 'ios') {
      await AudioSession.selectAudioOutput(speakerOn ? 'force_speaker' : 'default');
    }
  } catch {
    // Ignore routing errors on devices without an earpiece or Bluetooth.
  }
}

export async function stopCallAudioSession(): Promise<void> {
  if (!audioSessionActive) return;
  audioSessionActive = false;
  const livekit = loadLiveKitRuntime();
  if (!livekit) return;
  try {
    const { AudioSession } = livekit;
    await AudioSession.stopAudioSession();
  } catch {
    // Ignore stop errors if session was already torn down.
  }
}
