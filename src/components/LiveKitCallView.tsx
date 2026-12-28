import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import {
  LiveKitRoom,
  RNE2EEManager,
  RNKeyProvider,
  VideoTrack,
  isTrackReference,
  useConnectionState,
  useLocalParticipant,
  useRemoteParticipants,
  useTracks,
} from '@livekit/react-native';
import { ConnectionState, MediaDeviceFailure, Track, VideoPresets, type RoomOptions } from 'livekit-client';
import { applyCallAudioOutput } from '@/services/livekit';
import { tapHaptic } from '@/services/haptics';
import { Alert } from '@/services/alert';
import { Avatar } from '@/components/ui/Avatar';
import { colors, fontFamily } from '@/theme/tokens';

export type LiveKitConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'error';

type LiveKitCallViewProps = {
  serverUrl: string;
  token: string;
  e2eeKey?: string | null;
  isVideo: boolean;
  /** 'viewer' = watch partner camera only; 'sharer' = stream own camera only; default = two-way call. */
  role?: 'call' | 'viewer' | 'sharer';
  audioAllowed: boolean;
  videoAllowed: boolean;
  micMuted: boolean;
  speakerOn: boolean;
  cameraOn: boolean;
  cameraFacing: 'front' | 'back';
  partnerName: string;
  partnerPhoto: string | null;
  timerText: string;
  onFlipCamera: () => void;
  onConnectionStatus: (status: LiveKitConnectionStatus, detail?: string) => void;
  onRoomDisconnected: () => void;
};

const BASE_ROOM_OPTIONS: RoomOptions = {
  adaptiveStream: true,
  dynacast: true,
  videoCaptureDefaults: {
    resolution: VideoPresets.h720.resolution,
  },
  publishDefaults: {
    videoSimulcastLayers: [VideoPresets.h360, VideoPresets.h540],
  },
};

export function LiveKitCallView(props: LiveKitCallViewProps) {
  if (props.e2eeKey) {
    return <EncryptedLiveKitRoom {...props} e2eeKey={props.e2eeKey} />;
  }
  return <LiveKitRoomShell {...props} connect roomOptions={BASE_ROOM_OPTIONS} e2eeActive={false} />;
}

/**
 * Mounted only when the couple has enabled E2EE so the native WebRTC AES-GCM
 * key is applied exactly ONCE before LiveKitRoom even mounts (avoiding the
 * duplicate setSharedKey race and connect=false -> disconnect -> connect cycle).
 */
function EncryptedLiveKitRoom(props: LiveKitCallViewProps & { e2eeKey: string }) {
  const [e2eeState] = useState(() => {
    const keyProvider = new RNKeyProvider({});
    const e2eeManager = new RNE2EEManager(keyProvider, false);
    return { keyProvider, e2eeManager };
  });
  const [keyReady, setKeyReady] = useState(false);

  useEffect(() => {
    let active = true;
    void e2eeState.keyProvider
      .setSharedKey(props.e2eeKey)
      .then(() => {
        if (active) setKeyReady(true);
      })
      .catch((err: unknown) => {
        if (active) {
          props.onConnectionStatus(
            'error',
            err instanceof Error ? `E2EE setup failed: ${err.message}` : 'E2EE key setup failed.',
          );
          setKeyReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, [e2eeState.keyProvider, props.e2eeKey]);

  useEffect(() => {
    return () => {
      e2eeState.keyProvider.dispose();
    };
  }, [e2eeState.keyProvider]);

  const roomOptions = useMemo<RoomOptions>(
    () => ({
      ...BASE_ROOM_OPTIONS,
      encryption: { e2eeManager: e2eeState.e2eeManager },
    }),
    [e2eeState.e2eeManager],
  );

  if (!keyReady) {
    return (
      <View style={[StyleSheet.absoluteFill, styles.stageRoot]}>
        <View style={styles.portraitStage}>
          <Avatar uri={props.partnerPhoto} name={props.partnerName} size={106} accent borderWidth={0} />
          <Text style={styles.nameText} numberOfLines={1}>{props.partnerName}</Text>
          <View style={styles.hdPill}>
            <Ionicons name="lock-closed" size={11} color={colors.accent} />
            <Text style={styles.hdPillText}>Securing E2EE call…</Text>
          </View>
        </View>
      </View>
    );
  }

  return <LiveKitRoomShell {...props} connect roomOptions={roomOptions} e2eeActive />;
}

function LiveKitRoomShell({
  serverUrl,
  token,
  connect,
  roomOptions,
  e2eeActive,
  isVideo,
  role = 'call',
  audioAllowed,
  videoAllowed,
  micMuted,
  speakerOn,
  cameraOn,
  cameraFacing,
  partnerName,
  partnerPhoto,
  timerText,
  onFlipCamera,
  onConnectionStatus,
  onRoomDisconnected,
}: LiveKitCallViewProps & {
  connect: boolean;
  roomOptions: RoomOptions;
  e2eeActive: boolean;
}) {
  const [roomError, setRoomError] = useState<string | null>(null);

  // Freeze initial capture options at mount so 1s timer ticks and mid-call
  // mute/camera toggles never force useLiveKitRoom to re-call room.connect()
  // or tear down RoomEvent listeners while speaking.
  const initialVideoRef = useRef<boolean | null>(null);
  const initialAudioRef = useRef<boolean | null>(null);
  const initialFacingRef = useRef<'front' | 'back' | null>(null);
  if (initialVideoRef.current === null) {
    initialVideoRef.current = role !== 'viewer' && isVideo && videoAllowed && cameraOn;
  }
  if (initialAudioRef.current === null) {
    initialAudioRef.current = (role === 'call' || (!isVideo && role === 'sharer')) && audioAllowed && !micMuted;
  }
  if (initialFacingRef.current === null) {
    initialFacingRef.current = cameraFacing;
  }

  const audioOption = useMemo(
    () =>
      initialAudioRef.current
        ? {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          }
        : false,
    [],
  );
  const videoOption = useMemo(
    () =>
      initialVideoRef.current
        ? {
            resolution: VideoPresets.h720.resolution,
            facingMode: (initialFacingRef.current === 'front' ? 'user' : 'environment') as 'user' | 'environment',
          }
        : false,
    [],
  );

  // Keep callback identities stable for the entire call lifetime.
  // In @livekit/components-react, changing onError re-runs room.connect()!
  const onConnectionStatusRef = useRef(onConnectionStatus);
  const onRoomDisconnectedRef = useRef(onRoomDisconnected);
  onConnectionStatusRef.current = onConnectionStatus;
  onRoomDisconnectedRef.current = onRoomDisconnected;

  const handleConnected = useCallback(() => {
    setRoomError(null);
    onConnectionStatusRef.current('connected');
  }, []);

  const handleDisconnected = useCallback(() => {
    onRoomDisconnectedRef.current();
  }, []);

  const handleMediaDeviceFailure = useCallback((failure?: MediaDeviceFailure) => {
    const msg = failure === MediaDeviceFailure.PermissionDenied
      ? 'Camera or mic permission denied in Android Settings.'
      : failure === MediaDeviceFailure.DeviceInUse
        ? 'Camera or microphone is being used by another app.'
        : 'Could not start camera or microphone.';
    setRoomError(msg);
    onConnectionStatusRef.current('error', msg);
  }, []);

  const handleError = useCallback((err: Error) => {
    setRoomError(err.message || 'Could not connect to LiveKit.');
    onConnectionStatusRef.current('error', err.message);
  }, []);

  return (
    <LiveKitRoom
      serverUrl={serverUrl}
      token={token}
      connect={connect}
      audio={audioOption}
      video={videoOption}
      options={roomOptions}
      onConnected={handleConnected}
      onDisconnected={handleDisconnected}
      onMediaDeviceFailure={handleMediaDeviceFailure}
      onError={handleError}
    >
      <LiveKitCallStage
        isVideo={isVideo}
        role={role}
        e2eeActive={e2eeActive}
        audioAllowed={audioAllowed}
        videoAllowed={videoAllowed}
        micMuted={micMuted}
        speakerOn={speakerOn}
        cameraOn={cameraOn}
        cameraFacing={cameraFacing}
        partnerName={partnerName}
        partnerPhoto={partnerPhoto}
        timerText={timerText}
        roomError={roomError}
        onFlipCamera={onFlipCamera}
        onConnectionStatus={onConnectionStatus}
      />
    </LiveKitRoom>
  );
}

type StageProps = Omit<LiveKitCallViewProps, 'serverUrl' | 'token' | 'e2eeKey' | 'onRoomDisconnected'> & {
  roomError: string | null;
  e2eeActive: boolean;
};

function LiveKitCallStage({
  isVideo,
  role = 'call',
  e2eeActive,
  audioAllowed,
  videoAllowed,
  micMuted,
  speakerOn,
  cameraOn,
  cameraFacing,
  partnerName,
  partnerPhoto,
  timerText,
  roomError,
  onFlipCamera,
  onConnectionStatus,
}: StageProps) {
  const insets = useSafeAreaInsets();
  const connectionState = useConnectionState();
  const { localParticipant } = useLocalParticipant();
  const remoteParticipants = useRemoteParticipants();
  const tracks = useTracks([Track.Source.Camera], { onlySubscribed: false });
  const prevFacingRef = useRef<'front' | 'back'>(cameraFacing);

  const remoteTrack = tracks.find(
    (t) => isTrackReference(t) && !t.participant.isLocal && !t.publication.isMuted,
  );
  const localFromList = tracks.find(
    (t) => isTrackReference(t) && t.participant.isLocal,
  );
  const localPub = localParticipant.getTrackPublication(Track.Source.Camera);
  const localTrack =
    localFromList ??
    (localPub && localPub.videoTrack
      ? {
          participant: localParticipant,
          publication: localPub,
          source: Track.Source.Camera as const,
        }
      : undefined);
  const partnerJoined = remoteParticipants.length > 0;
  const partnerSpeaking = remoteParticipants.some((p) => p.isSpeaking);

  // Reflect LiveKit connection state cleanly to the parent call screen
  useEffect(() => {
    if (connectionState === ConnectionState.Connected) {
      onConnectionStatus('connected');
    } else if (
      connectionState === ConnectionState.Reconnecting ||
      connectionState === ConnectionState.SignalReconnecting
    ) {
      onConnectionStatus('reconnecting');
    } else if (connectionState === ConnectionState.Connecting) {
      onConnectionStatus('connecting');
    }
  }, [connectionState, onConnectionStatus]);

  // Sync mute state to LiveKit local mic track (never publishes audio for viewer or camera-only sharer)
  useEffect(() => {
    const canPublishAudio = role === 'call' || (!isVideo && role === 'sharer');
    if (!canPublishAudio || connectionState !== ConnectionState.Connected || !audioAllowed) return;
    void localParticipant.setMicrophoneEnabled(!micMuted).catch(() => undefined);
  }, [role, isVideo, connectionState, localParticipant, audioAllowed, micMuted]);

  // Sync camera enabled state to LiveKit local video track (never publishes camera for viewer)
  useEffect(() => {
    if (role === 'viewer' || !isVideo || !videoAllowed || connectionState !== ConnectionState.Connected) return;
    void localParticipant.setCameraEnabled(cameraOn).catch(() => undefined);
  }, [role, isVideo, videoAllowed, connectionState, localParticipant, cameraOn]);

  // Sync speaker / earpiece routing (also enabled for one-way audio check-in listener)
  useEffect(() => {
    if (role !== 'call' && !(role === 'viewer' && !isVideo)) return;
    void applyCallAudioOutput(speakerOn);
  }, [role, isVideo, speakerOn]);

  // Flip front / back camera on live WebRTC track
  useEffect(() => {
    if (prevFacingRef.current === cameraFacing) return;
    prevFacingRef.current = cameraFacing;
    if (!isVideo || !cameraOn) return;

    const pub = localParticipant.getTrackPublication(Track.Source.Camera);
    const mediaTrack = pub?.videoTrack?.mediaStreamTrack as
      | (MediaStreamTrack & { _switchCamera?: () => void })
      | undefined;

    if (typeof mediaTrack?._switchCamera === 'function') {
      try {
        mediaTrack._switchCamera();
        return;
      } catch {
        // Fall through to restartTrack
      }
    }
    const videoTrack = pub?.videoTrack as
      | { restartTrack?: (opts: { facingMode: string }) => Promise<void> }
      | undefined;
    if (typeof videoTrack?.restartTrack === 'function') {
      void videoTrack
        .restartTrack({ facingMode: cameraFacing === 'front' ? 'user' : 'environment' })
        .catch(() => undefined);
    }
  }, [cameraFacing, cameraOn, isVideo, localParticipant]);

  const showRemoteVideo = Boolean(
    role !== 'sharer' &&
    isVideo &&
    remoteTrack &&
    isTrackReference(remoteTrack) &&
    remoteTrack.publication.track?.mediaStream,
  );
  const showSharerFull = Boolean(
    role === 'sharer' &&
    isVideo &&
    cameraOn &&
    localTrack &&
    isTrackReference(localTrack) &&
    localTrack.publication.track?.mediaStream,
  );
  const showLocalPip = Boolean(
    role === 'call' &&
    isVideo &&
    cameraOn &&
    localTrack &&
    isTrackReference(localTrack) &&
    localTrack.publication.track?.mediaStream,
  );

  const statusLine = role === 'viewer'
    ? !partnerJoined
      ? isVideo ? 'Waiting for partner’s camera…' : 'Waiting for partner’s mic…'
      : connectionState === ConnectionState.Reconnecting
        ? 'Reconnecting…'
        : isVideo ? `Live view · ${timerText}` : `Listening live · ${timerText}`
    : role === 'sharer'
      ? isVideo ? `Sharing ${cameraFacing} camera · ${timerText}` : `Sharing audio · ${timerText}`
      : !partnerJoined
        ? 'Waiting for partner to join…'
        : connectionState === ConnectionState.Reconnecting
          ? 'Reconnecting HD…'
          : timerText;

  return (
    <View style={[StyleSheet.absoluteFill, (showSharerFull || showRemoteVideo) ? styles.stageTransparent : styles.stageRoot]}>
      {/* Full-screen remote HD video (or sharer's own live camera preview) */}
      {showSharerFull && localTrack && isTrackReference(localTrack) ? (
        <View style={[StyleSheet.absoluteFill, styles.stageTransparent]}>
          <VideoTrack
            trackRef={localTrack}
            style={StyleSheet.absoluteFillObject}
            objectFit="cover"
            mirror={cameraFacing === 'front'}
            zOrder={0}
          />
          <View style={styles.remoteScrimTop} />
          <View style={styles.remoteScrimBottom} />
        </View>
      ) : showRemoteVideo && remoteTrack && isTrackReference(remoteTrack) ? (
        <View style={[StyleSheet.absoluteFill, styles.stageTransparent]}>
          <VideoTrack trackRef={remoteTrack} style={StyleSheet.absoluteFillObject} objectFit="cover" zOrder={0} />
          <View style={styles.remoteScrimTop} />
          <View style={styles.remoteScrimBottom} />
        </View>
      ) : (
        /* Calm portrait stage for audio calls or when partner camera is off */
        <View style={styles.portraitStage}>
          <View style={[styles.avatarRing, partnerSpeaking && styles.avatarRingSpeaking]}>
            <Avatar uri={partnerPhoto} name={partnerName} size={106} accent borderWidth={0} />
          </View>
          <Text style={styles.nameText} numberOfLines={1}>
            {partnerName}
          </Text>
          <Text style={[styles.timerText, partnerJoined && styles.timerActive]}>
            {statusLine}
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={!roomError}
            onPress={() => {
              if (roomError) Alert.alert('HD call connection error', roomError);
            }}
            style={styles.hdPill}
          >
            <View
              style={[
                styles.hdDot,
                roomError && styles.hdDotError,
                !roomError && connectionState === ConnectionState.Connected && styles.hdDotLive,
                !roomError && connectionState === ConnectionState.Reconnecting && styles.hdDotWarn,
              ]}
            />
            {e2eeActive && !roomError ? (
              <Ionicons name="lock-closed" size={11} color={colors.accent} />
            ) : null}
            <Text style={styles.hdPillText}>
              {roomError
                ? 'HD connection issue · tap for info'
                : connectionState === ConnectionState.Connected
                  ? partnerJoined
                    ? role === 'viewer'
                      ? (e2eeActive ? 'LISTEN ONLY · E2EE' : 'LISTEN ONLY · live')
                      : role === 'sharer'
                        ? (e2eeActive ? 'SHARING AUDIO · E2EE' : 'SHARING AUDIO · live')
                        : isVideo
                          ? (e2eeActive ? 'HD video · E2EE · camera off' : 'HD video · partner camera off')
                          : (e2eeActive ? 'HD voice · E2EE' : 'HD voice connected')
                    : (e2eeActive ? 'HD room ready · E2EE' : 'HD room ready')
                  : connectionState === ConnectionState.Reconnecting
                    ? 'Reconnecting…'
                    : (e2eeActive ? 'Connecting E2EE…' : 'Connecting HD…')}
            </Text>
          </Pressable>
        </View>
      )}

      {/* Subtle partner overlay badge when remote video or sharer camera fills the screen */}
      {showRemoteVideo || showSharerFull ? (
        <View style={[styles.remoteHeader, { top: Math.max(insets.top + 68, 80) }]}>
          <Text style={styles.remoteName} numberOfLines={1}>
            {showSharerFull ? 'You are sharing' : partnerName}
          </Text>
          <View style={styles.remoteMetaRow}>
            {e2eeActive ? <Ionicons name="lock-closed" size={11} color={colors.accent} /> : null}
            <Text style={styles.remoteTimer}>
              {role === 'viewer'
                ? `${e2eeActive ? 'VIEW ONLY · E2EE · ' : 'VIEW ONLY · '}${timerText}`
                : e2eeActive
                  ? `${statusLine} · E2EE`
                  : statusLine}
            </Text>
          </View>
        </View>
      ) : null}

      {/* Local camera preview PiP */}
      {showLocalPip && localTrack && isTrackReference(localTrack) ? (
        <View style={[styles.pipCard, { top: Math.max(insets.top + 68, 80) }]}>
          <VideoTrack
            trackRef={localTrack}
            style={StyleSheet.absoluteFillObject}
            objectFit="cover"
            mirror={cameraFacing === 'front'}
            zOrder={1}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Switch camera"
            onPress={() => {
              tapHaptic();
              onFlipCamera();
            }}
            style={styles.flipPipBtn}
          >
            <Ionicons name="camera-reverse-outline" size={16} color={colors.text} />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stageRoot: {
    backgroundColor: colors.background,
  },
  stageTransparent: {
    backgroundColor: 'transparent',
  },
  portraitStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 24,
  },
  avatarRing: {
    width: 116,
    height: 116,
    borderRadius: 58,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    padding: 4,
    backgroundColor: colors.surface,
    overflow: 'hidden',
    marginBottom: 4,
  },
  avatarRingSpeaking: {
    borderColor: colors.accent,
    borderWidth: 2,
  },
  avatarImg: {
    width: '100%',
    height: '100%',
    borderRadius: 54,
  },
  avatarFallback: {
    flex: 1,
    borderRadius: 54,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameText: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: -0.5,
    textAlign: 'center',
  },
  timerText: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  timerActive: {
    color: colors.accent,
  },
  hdPill: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  hdDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.textSubtle,
  },
  hdDotLive: {
    backgroundColor: colors.accent,
  },
  hdDotWarn: {
    backgroundColor: '#F59E0B',
  },
  hdDotError: {
    backgroundColor: '#EF4444',
  },
  hdPillText: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 12,
  },
  remoteScrimTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 140,
    backgroundColor: 'rgba(9, 16, 15, 0.42)',
  },
  remoteScrimBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 190,
    backgroundColor: 'rgba(9, 16, 15, 0.56)',
  },
  remoteHeader: {
    position: 'absolute',
    left: 20,
    maxWidth: 210,
    gap: 2,
    zIndex: 8,
  },
  remoteName: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  remoteMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  remoteTimer: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 13.5,
    fontVariant: ['tabular-nums'],
  },
  pipCard: {
    position: 'absolute',
    right: 20,
    width: 112,
    height: 156,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    backgroundColor: colors.surface,
    zIndex: 10,
  },
  flipPipBtn: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(9, 16, 15, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 12,
  },
});
