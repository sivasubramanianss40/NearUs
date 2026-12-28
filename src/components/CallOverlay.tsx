import { Component, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { supabase, uniqueChannelName } from '@/services/supabase';
import {
  answerCall,
  cameraFacingForType,
  declineCall,
  endCall,
  getCallDeliveryStatus,
  isAudioListenType,
  isCameraViewType,
  isOneWayCheckinType,
  loadCall,
  requestLiveKitToken,
  retryCallNotification,
  startCall,
  subscribeCallDeliveryStatus,
  type CallDeliveryStatus,
  type CallSession,
  type LiveKitTokenPayload,
} from '@/services/calls';
import { openCallOverlay } from '@/services/callOverlay';
import { ensureLiveKitGlobals, isLiveKitAvailable, startCallAudioSession, stopCallAudioSession } from '@/services/livekit';
import { startCallRingtone, stopCallRingtone } from '@/services/callRingtone';
import { setCallKeepAwake } from '@/services/keepAwake';
import { getCoupleE2EEKey } from '@/services/e2ee';
import type { LiveKitCallView as LiveKitCallViewType, LiveKitConnectionStatus } from '@/components/LiveKitCallView';
import { getAvatarUrl } from '@/services/profile';
import { readCachedAccount, resolveConnectedUser } from '@/services/sessionCache';
import { successHaptic, tapHaptic } from '@/services/haptics';
import { ScalePressable } from '@/components/ui/Motion';
import { Avatar } from '@/components/ui/Avatar';
import { colors, fontFamily } from '@/theme/tokens';
import { Alert } from '@/services/alert';

const RING_TIMEOUT_SEC = 45;

let cachedLiveKitComponent: typeof LiveKitCallViewType | null = null;
function getLiveKitViewComponent(): typeof LiveKitCallViewType | null {
  if (!isLiveKitAvailable()) return null;
  if (!cachedLiveKitComponent) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedLiveKitComponent = (require('@/components/LiveKitCallView') as { LiveKitCallView: typeof LiveKitCallViewType }).LiveKitCallView;
  }
  return cachedLiveKitComponent;
}

class CallMediaErrorBoundary extends Component<
  { children: ReactNode; onRecover: (err?: Error) => void },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error: Error) {
    this.props.onRecover(error);
  }
  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

class CallOverlayErrorBoundary extends Component<
  { children: ReactNode; onClose: () => void },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <View style={[styles.overlayWindow, styles.root]}>
          <View style={styles.center}>
            <View style={styles.emptyCard}>
              <Ionicons name="alert-circle-outline" size={28} color={colors.dangerText} />
              <Text style={styles.nameText}>Call screen interrupted</Text>
              <Text style={styles.emptySub} numberOfLines={6}>
                {this.state.error.message || 'An unexpected error occurred in the call screen.'}
              </Text>
              <ScalePressable
                accessibilityRole="button"
                onPress={this.props.onClose}
                containerStyle={styles.fullWidth}
                style={styles.primaryBar}
              >
                <Text style={styles.primaryBarText}>Close</Text>
              </ScalePressable>
            </View>
          </View>
        </View>
      );
    }
    return this.props.children;
  }
}

export type CallOverlayProps = {
  callId: string;
  initialFacing?: 'front' | 'back';
  onClose: () => void;
};

export function CallOverlay(props: CallOverlayProps) {
  return (
    <CallOverlayErrorBoundary onClose={props.onClose}>
      <CallOverlayInner {...props} />
    </CallOverlayErrorBoundary>
  );
}

function CallOverlayInner({ callId, initialFacing = 'front', onClose }: CallOverlayProps) {
  const insets = useSafeAreaInsets();
  const [cameraPerm, requestCameraPerm] = useCameraPermissions();
  const [micPerm, requestMicPerm] = useMicrophonePermissions();

  const [userId, setUserId] = useState<string | null>(null);
  const [call, setCall] = useState<CallSession | null>(null);
  const [partnerName, setPartnerName] = useState('Your partner');
  const [partnerPhoto, setPartnerPhoto] = useState<string | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<'front' | 'back'>(initialFacing);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [mediaState, setMediaState] = useState<'idle' | 'ready' | 'pending'>('idle');
  const [mediaDetail, setMediaDetail] = useState<string | null>(null);
  const [livekitSession, setLivekitSession] = useState<LiveKitTokenPayload | null>(null);
  const [e2eeKey, setE2eeKey] = useState<string | null>(null);
  const [permDenied, setPermDenied] = useState<'mic' | 'camera' | null>(null);
  const [micGranted, setMicGranted] = useState(false);
  const [camGranted, setCamGranted] = useState(false);
  const [deliveryStatus, setDeliveryStatus] = useState<CallDeliveryStatus | null>(null);
  const [retryingAlert, setRetryingAlert] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const [releasingRingingCam, setReleasingRingingCam] = useState(false);

  const connectStartedRef = useRef(false);
  const permsRequestedRef = useRef(false);
  const permsPromiseRef = useRef<Promise<{ mic: boolean; cam: boolean }> | null>(null);
  const timeoutFiredRef = useRef(false);
  const leavingRef = useRef(false);
  const mountedRef = useRef(true);
  const prefetchedTokenRef = useRef<{ callId: string; payload: LiveKitTokenPayload } | null>(null);
  const ensurePermsRef = useRef<((isVideoCall: boolean) => Promise<{ mic: boolean; cam: boolean }>) | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Reset per-call refs whenever navigating to a new call (e.g. "Call again")
  useEffect(() => {
    connectStartedRef.current = false;
    permsRequestedRef.current = false;
    permsPromiseRef.current = null;
    timeoutFiredRef.current = false;
    leavingRef.current = false;
    setClosing(false);
    setReleasingRingingCam(false);
    setLivekitSession(null);
    setE2eeKey(null);
    setElapsedSec(0);
    setMediaState('idle');
    setMediaDetail(null);
    setPermDenied(null);
    setCameraFacing(initialFacing);
    setDeliveryStatus(callId ? getCallDeliveryStatus(callId) : null);
    setRetryingAlert(false);
    if (prefetchedTokenRef.current?.callId !== callId) {
      prefetchedTokenRef.current = null;
    }
  }, [callId]);

  // Subscribe to background push delivery status updates dispatched by startCall()
  useEffect(() => {
    if (!callId) return;
    return subscribeCallDeliveryStatus(callId, (status) => {
      if (mountedRef.current) setDeliveryStatus(status);
    });
  }, [callId]);

  const loadState = useCallback(async () => {
    if (!supabase || !callId) {
      setLoading(false);
      return;
    }
    try {
      // Frame-0 instant partner name hydration from cache (no waiting on profile query)
      void readCachedAccount()
        .then((cached) => {
          if (!mountedRef.current || !cached) return;
          if (cached.partnerName) setPartnerName((prev) => (prev === 'Your partner' ? cached.partnerName! : prev));
        })
        .catch(() => undefined);

      // Fetch user and call session in parallel instead of sequentially
      const [user, session] = await Promise.all([
        resolveConnectedUser(),
        loadCall(callId),
      ]);
      if (!mountedRef.current) return;
      if (user) setUserId(user.id);
      setCall(session);
      setLoading(false);

      if (session && user) {
        const oneWayCam = isCameraViewType(session.call_type);
        const oneWayAud = isAudioListenType(session.call_type);
        const iAmViewer = (oneWayCam || oneWayAud) && session.caller_id === user.id;
        setCameraOn(session.call_type === 'video' || (oneWayCam && !iAmViewer && session.status === 'active'));
        setSpeakerOn(session.call_type === 'video' || (oneWayAud && iAmViewer));
        if (oneWayCam) {
          setCameraFacing(cameraFacingForType(session.call_type));
        }
        const otherId = session.caller_id === user.id ? session.callee_id : session.caller_id;
        // Prefetch LiveKit token while ringing so connect is INSTANT the moment answered
        if (session.status === 'ringing') {
          void requestLiveKitToken(session.couple_id, session.id)
            .then((payload) => {
              if (mountedRef.current) {
                prefetchedTokenRef.current = { callId: session.id, payload };
              }
            })
            .catch(() => undefined);
        }
        const { data: profile } = await supabase
          .from('profiles')
          .select('display_name,avatar_url')
          .eq('id', otherId)
          .maybeSingle();
        if (!mountedRef.current) return;
        if (profile?.display_name) setPartnerName(profile.display_name);
        if (profile?.avatar_url) {
          const av = await getAvatarUrl(profile.avatar_url).catch(() => null);
          if (av && mountedRef.current) setPartnerPhoto(av);
        }
      }
    } catch (error) {
      Alert.alert('Could not load call', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [callId]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    if (!supabase || !callId) return;
    const channel = supabase
      .channel(uniqueChannelName(`call:${callId}`))
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'call_sessions', filter: `id=eq.${callId}` },
        (payload) => {
          if (!leavingRef.current && mountedRef.current) {
            setCall(payload.new as CallSession);
          }
        },
      )
      .subscribe();
    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [callId]);

  // Safety poll while ringing so a dropped Realtime packet never leaves caller/callee stuck.
  const pollingStatus = call?.status ?? null;
  useEffect(() => {
    if (!supabase || !callId || pollingStatus !== 'ringing') return;
    let active = true;
    const timer = setInterval(() => {
      void loadCall(callId)
        .then((latest) => {
          if (active && !leavingRef.current && mountedRef.current && latest && latest.status !== 'ringing') {
            setCall(latest);
          }
        })
        .catch(() => undefined);
    }, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [callId, pollingStatus]);

  // Request microphone (and camera for video calls) right when call screen opens.
  // Reuses any in-flight promise so Android never receives two overlapping permission prompts.
  const ensureCallPermissions = useCallback((isVideoCall: boolean): Promise<{ mic: boolean; cam: boolean }> => {
    if (permsPromiseRef.current) return permsPromiseRef.current;
    const job = (async () => {
      const mic = micPerm?.granted ? micPerm : await requestMicPerm();
      if (mountedRef.current) setMicGranted(Boolean(mic.granted));
      if (!mic.granted) {
        if (mountedRef.current) {
          setCamGranted(false);
          setPermDenied('mic');
          setMediaState('pending');
          setMediaDetail('Microphone access is required for voice and video calls. Enable it in Settings.');
        }
        return { mic: false, cam: false };
      }
      if (isVideoCall) {
        const cam = cameraPerm?.granted ? cameraPerm : await requestCameraPerm();
        if (mountedRef.current) setCamGranted(Boolean(cam.granted));
        if (!cam.granted) {
          if (mountedRef.current) {
            setCameraOn(false);
            setPermDenied('camera');
            setMediaState('pending');
            setMediaDetail('Camera access is off. Voice works, or enable Camera in Settings for HD video.');
          }
          return { mic: true, cam: false };
        }
        if (mountedRef.current) setPermDenied(null);
        return { mic: true, cam: true };
      }
      if (mountedRef.current) setPermDenied(null);
      return { mic: true, cam: false };
    })();
    permsPromiseRef.current = job;
    void job.finally(() => {
      if (permsPromiseRef.current === job) permsPromiseRef.current = null;
    });
    return job;
  }, [micPerm, cameraPerm, requestMicPerm, requestCameraPerm]);

  ensurePermsRef.current = ensureCallPermissions;

  useEffect(() => {
    if (!call || ['ended', 'declined', 'missed'].includes(call.status) || permsRequestedRef.current) return;
    const oneWayCam = isCameraViewType(call.call_type);
    const oneWayAud = isAudioListenType(call.call_type);
    const oneWay = oneWayCam || oneWayAud;
    const iAmViewer = oneWay && userId && call.caller_id === userId;
    if (oneWay && !userId) return;
    permsRequestedRef.current = true;
    // Viewer / listener never needs mic or camera permissions for one-way check-in.
    if (iAmViewer) return;
    if (oneWayCam) {
      void (async () => {
        const cam = cameraPerm?.granted ? cameraPerm : await requestCameraPerm();
        setCamGranted(Boolean(cam.granted));
        if (!cam.granted) {
          setCameraOn(false);
          setPermDenied('camera');
          setMediaState('pending');
          setMediaDetail('Camera access is required to share your live view. Enable it in Settings.');
        } else {
          setPermDenied(null);
        }
      })();
      return;
    }
    if (oneWayAud) {
      void (async () => {
        const mic = micPerm?.granted ? micPerm : await requestMicPerm();
        setMicGranted(Boolean(mic.granted));
        if (!mic.granted) {
          setPermDenied('mic');
          setMediaState('pending');
          setMediaDetail('Microphone access is required to share your audio check-in.');
        } else {
          setPermDenied(null);
        }
      })();
      return;
    }
    void ensureCallPermissions(call.call_type === 'video');
  }, [call?.id, call?.status, call?.call_type, call?.caller_id, userId, cameraPerm, micPerm, requestCameraPerm, requestMicPerm, ensureCallPermissions]);

  // Connect LiveKit HD token once per active call.
  // Depend on primitive fields (NOT the call object) so Realtime UPDATE rows never
  // cancel and silently discard the in-flight token fetch!
  const activeCallId = call?.id ?? null;
  const activeCoupleId = call?.couple_id ?? null;
  const activeCallStatus = call?.status ?? null;
  const activeCallType = call?.call_type ?? null;

  useEffect(() => {
    if (!activeCallId || !activeCoupleId || activeCallStatus !== 'active' || connectStartedRef.current) return;
    if (isOneWayCheckinType(activeCallType) && !userId) return;
    connectStartedRef.current = true;

    const connect = async () => {
      const oneWayCam = isCameraViewType(activeCallType);
      const oneWayAud = isAudioListenType(activeCallType);
      const oneWay = oneWayCam || oneWayAud;
      const isViewerRole = oneWay && userId === call?.caller_id;
      const isSharerRole = oneWay && userId !== call?.caller_id;
      const isVideoCall = activeCallType === 'video' || oneWayCam;

      if (isSharerRole && oneWayCam) {
        if (!camGranted && !cameraPerm?.granted) {
          const cam = await requestCameraPerm();
          if (mountedRef.current) setCamGranted(Boolean(cam.granted));
          if (!cam.granted && mountedRef.current) {
            setPermDenied('camera');
            setMediaState('pending');
            setMediaDetail('Camera permission is required to share your live view.');
          }
        }
      } else if (isSharerRole && oneWayAud) {
        if (!micGranted && !micPerm?.granted) {
          const mic = await requestMicPerm();
          if (mountedRef.current) setMicGranted(Boolean(mic.granted));
          if (!mic.granted && mountedRef.current) {
            setPermDenied('mic');
            setMediaState('pending');
            setMediaDetail('Microphone permission is required to share your audio check-in.');
          }
        }
      } else if (!isViewerRole && ensurePermsRef.current) {
        await ensurePermsRef.current(activeCallType === 'video');
      }
      try {
        // Actually unmount any ringing CameraView preview FIRST so Android Camera2
        // releases the hardware before LiveKit/WebRTC tries to open it.
        if (isVideoCall && !isViewerRole && mountedRef.current) {
          setReleasingRingingCam(true);
        }
        const prefetched =
          prefetchedTokenRef.current?.callId === activeCallId
            ? prefetchedTokenRef.current.payload
            : null;
        const [payload, coupleKey] = await Promise.all([
          prefetched ? Promise.resolve(prefetched) : requestLiveKitToken(activeCoupleId, activeCallId),
          getCoupleE2EEKey(activeCoupleId).catch(() => null),
          isVideoCall && !isViewerRole ? new Promise<void>((resolve) => setTimeout(resolve, 180)) : Promise.resolve(),
        ]);
        if (!mountedRef.current) return;
        const nativeReady = ensureLiveKitGlobals() && isLiveKitAvailable();
        if (nativeReady) {
          if (!oneWayCam) {
            await startCallAudioSession(activeCallType === 'video' || (oneWayAud && isViewerRole));
          }
          if (mountedRef.current) {
            setE2eeKey(coupleKey?.keyB64 ?? null);
            setLivekitSession(payload);
            setMediaState('ready');
            setMediaDetail(null);
          }
        } else {
          setMediaState('ready');
          setMediaDetail(
            'LiveKit room token is ready, but this app build does not include the native WebRTC module yet. Rebuild the APK to stream live HD video.',
          );
        }
      } catch (error) {
        if (mountedRef.current) {
          connectStartedRef.current = false; // Allow retry if status re-triggers
          setMediaState('pending');
          setMediaDetail(
            error instanceof Error
              ? `Signaling connected. Live HD media pending: ${error.message}`
              : 'LiveKit credentials are not configured on Supabase yet.',
          );
        }
      }
    };

    void connect();
  }, [activeCallId, activeCoupleId, activeCallStatus, activeCallType, userId, call?.caller_id]);

  // Always keep the screen awake during an active or ringing call so Android
  // never sleeps to black mid-conversation, then restore user's Settings toggle on exit.
  useEffect(() => {
    void setCallKeepAwake(true);
    return () => {
      void setCallKeepAwake(false);
    };
  }, []);

  // Tear down native call AudioSession & ringtone when call ends or screen unmounts
  const statusForTeardown = call?.status ?? null;
  useEffect(() => {
    if (statusForTeardown && ['ended', 'declined', 'missed'].includes(statusForTeardown)) {
      stopCallRingtone();
      setLivekitSession(null);
      void stopCallAudioSession();
    }
  }, [call?.id, statusForTeardown]);

  // Continuous default ringtone only for incoming voice/video calls (not calm one-way check-in requests).
  const ringUserId = userId;
  useEffect(() => {
    if (!call || !ringUserId) return;
    if (call.status === 'ringing' && call.callee_id === ringUserId && !isOneWayCheckinType(call.call_type)) {
      startCallRingtone();
      return () => {
        stopCallRingtone();
      };
    }
    stopCallRingtone();
  }, [call?.id, call?.status, call?.callee_id, call?.call_type, ringUserId]);

  useEffect(() => {
    return () => {
      stopCallRingtone();
      void stopCallAudioSession();
    };
  }, []);

  const handleLiveKitStatus = useCallback((status: LiveKitConnectionStatus, detail?: string) => {
    if (status === 'connected') {
      setMediaState('ready');
      setMediaDetail(null);
    } else if (status === 'error') {
      setMediaState('pending');
      setMediaDetail(detail ? `Live HD error: ${detail}` : 'Could not connect to LiveKit media server.');
    }
  }, []);

  const handleFlipCamera = useCallback(() => {
    setCameraFacing((f) => (f === 'front' ? 'back' : 'front'));
  }, []);

  const handleRoomDisconnected = useCallback((err?: Error) => {
    if (leavingRef.current || !mountedRef.current) return;
    setLivekitSession(null);
    void stopCallAudioSession();
    if (err) {
      setMediaState('pending');
      setMediaDetail(`Media error: ${err.message || 'Live call view crashed.'}`);
    }
  }, []);

  // Active call timer
  const callStatus = call?.status ?? null;
  const callAnsweredAt = call?.answered_at ?? null;
  useEffect(() => {
    if (callStatus !== 'active' || !callAnsweredAt) return;
    const start = new Date(callAnsweredAt).getTime();
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [call?.id, callStatus, callAnsweredAt]);

  // Auto-end ringing calls after 45s so they never stay stuck indefinitely
  useEffect(() => {
    if (!call || call.status !== 'ringing' || timeoutFiredRef.current) return;
    const isCaller = userId && call.caller_id === userId;
    if (!isCaller) return;

    const elapsedMs = Date.now() - new Date(call.started_at).getTime();
    const remainingMs = Math.max(0, RING_TIMEOUT_SEC * 1000 - elapsedMs);
    const timer = setTimeout(() => {
      if (timeoutFiredRef.current) return;
      timeoutFiredRef.current = true;
      void endCall(call.id).catch(() => undefined);
      setCall((prev) => (prev && prev.status === 'ringing' ? { ...prev, status: 'missed' } : prev));
    }, remainingMs);

    return () => clearTimeout(timer);
  }, [call, userId]);

  const leave = useCallback((hadVideoSurface = false) => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    stopCallRingtone();
    setClosing(true);
    setLivekitSession(null);
    setCameraOn(false);
    void stopCallAudioSession();
    const exit = () => {
      onClose();
    };
    if (hadVideoSurface) {
      // Unmount native SurfaceView layers (CameraView / VideoTrack) for two frames
      // while keeping the solid obsidian call backdrop painted so SurfaceFlinger
      // finishes releasing the hardware layer before revealing (tabs) underneath.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => exit());
      });
    } else {
      exit();
    }
  }, [onClose]);

  function onHangup() {
    if (!call || busy || leavingRef.current) return;
    tapHaptic();
    const targetId = call.id;
    const hadVideo = Boolean(liveKitActive || showRingingCamera || showActiveFallbackPip);
    // Fire DB update in background so leaving the call screen is instantaneous (no blank wait).
    void endCall(targetId).catch(() => undefined);
    leave(hadVideo);
  }

  async function onAccept() {
    if (!call || busy) return;
    tapHaptic();
    stopCallRingtone();
    setBusy(true);
    try {
      await answerCall(call.id);
      successHaptic();
      if (isCameraViewType(call.call_type)) {
        setCameraOn(true);
      }
      setCall({ ...call, status: 'active', answered_at: new Date().toISOString() });
    } catch (error) {
      Alert.alert('Could not answer call', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function onDecline() {
    if (!call || busy || leavingRef.current) return;
    tapHaptic();
    const targetId = call.id;
    const hadVideo = Boolean(liveKitActive || showRingingCamera || showActiveFallbackPip);
    // Fire decline in background so tapping Decline returns to the app immediately with zero black delay.
    void declineCall(targetId).catch(() => undefined);
    leave(hadVideo);
  }

  async function onCallAgain() {
    if (!call || busy) return;
    tapHaptic();
    setBusy(true);
    try {
      const nextId = await startCall(call.call_type);
      openCallOverlay(nextId);
    } catch (error) {
      Alert.alert('Could not start call', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function onRetryAlert() {
    if (!call || retryingAlert) return;
    tapHaptic();
    setRetryingAlert(true);
    try {
      const next = await retryCallNotification(call.id);
      setDeliveryStatus(next);
    } finally {
      setRetryingAlert(false);
    }
  }

  const formatTimer = (sec: number) =>
    `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

  const isCallee = !!(call && userId && call.callee_id === userId);
  const isEnded = !!(call && ['ended', 'declined', 'missed'].includes(call.status));
  const isOneWayCamera = isCameraViewType(call?.call_type);
  const isOneWayAudio = isAudioListenType(call?.call_type);
  const isOneWayCheckin = isOneWayCamera || isOneWayAudio;
  const isViewer = Boolean(isOneWayCheckin && !isCallee);
  const isSharer = Boolean(isOneWayCheckin && isCallee);
  const isVideo = call?.call_type === 'video' || isOneWayCamera;
  const requestedLens = cameraFacingForType(call?.call_type);
  const liveKitRole: 'call' | 'viewer' | 'sharer' = isViewer ? 'viewer' : isSharer ? 'sharer' : 'call';
  const liveKitActive = Boolean(!closing && call?.status === 'active' && livekitSession && isLiveKitAvailable());
  const LiveKitViewComponent = liveKitActive ? getLiveKitViewComponent() : null;
  const hasCamPermission = Boolean(cameraPerm?.granted || camGranted);
  // Never turn on ringing camera preview for one-way check-ins or while releasing Camera2 for WebRTC.
  const showRingingCamera = Boolean(!closing && !releasingRingingCam && !isOneWayCheckin && call?.status === 'ringing' && isVideo && cameraOn && hasCamPermission && !liveKitActive);
  const showActiveFallbackPip = Boolean(!closing && !isOneWayCheckin && call?.status === 'active' && isVideo && cameraOn && hasCamPermission && !liveKitActive);

  // Intercept Android hardware back button while the call overlay is open.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      leave(Boolean(liveKitActive || showRingingCamera || showActiveFallbackPip));
      return true;
    });
    return () => sub.remove();
  }, [leave, liveKitActive, showRingingCamera, showActiveFallbackPip]);

  const statusLabel = !call
    ? ''
    : call.status === 'active'
      ? isViewer
        ? isOneWayAudio
          ? `Listening live · ${formatTimer(elapsedSec)}`
          : `Live view · ${formatTimer(elapsedSec)}`
        : isSharer
          ? isOneWayAudio
            ? `Sharing audio · ${formatTimer(elapsedSec)}`
            : `Sharing ${cameraFacing} camera · ${formatTimer(elapsedSec)}`
          : formatTimer(elapsedSec)
      : call.status === 'ringing'
        ? isSharer
          ? isOneWayAudio
            ? 'Requested a one-way audio check-in'
            : `Wants to view your ${requestedLens} camera`
          : isViewer
            ? `Waiting for ${partnerName.split(' ')[0]} to allow…`
            : isCallee
              ? `Incoming ${call.call_type} call`
              : 'Ringing…'
        : call.status === 'declined'
          ? 'Declined'
          : call.status === 'missed'
            ? 'No answer'
            : isOneWayCamera
              ? 'Camera check-in ended'
              : isOneWayAudio
                ? 'Audio check-in ended'
                : 'Call ended';

  return (
    <View
      style={[
        styles.overlayWindow,
        styles.root,
        {
          paddingTop: Math.max(insets.top + 18, 28),
          paddingBottom: Math.max(insets.bottom + 24, 34),
        },
      ]}
    >
      {/* LiveKit full-screen HD call / one-way camera check-in stage */}
      {liveKitActive && livekitSession && LiveKitViewComponent ? (
        <CallMediaErrorBoundary onRecover={handleRoomDisconnected}>
          <LiveKitViewComponent
            serverUrl={livekitSession.url}
            token={livekitSession.token}
            e2eeKey={e2eeKey}
            isVideo={isVideo}
            role={liveKitRole}
            audioAllowed={isOneWayAudio ? isSharer && Boolean(micPerm?.granted || micGranted) : !isOneWayCamera && Boolean(micPerm?.granted || micGranted)}
            videoAllowed={isOneWayCamera && isSharer ? Boolean(cameraPerm?.granted || camGranted) : !isViewer && isVideo && Boolean(cameraPerm?.granted || camGranted)}
            micMuted={isOneWayCamera || (isOneWayAudio && isViewer) ? true : micMuted}
            speakerOn={isOneWayCamera ? false : isOneWayAudio && isViewer ? speakerOn : speakerOn}
            cameraOn={isViewer || isOneWayAudio ? false : cameraOn}
            cameraFacing={cameraFacing}
            partnerName={partnerName}
            partnerPhoto={partnerPhoto}
            timerText={formatTimer(elapsedSec)}
            onFlipCamera={handleFlipCamera}
            onConnectionStatus={handleLiveKitStatus}
            onRoomDisconnected={handleRoomDisconnected}
          />
        </CallMediaErrorBoundary>
      ) : null}

      {/* Full-screen live camera preview while ringing (like WhatsApp / FaceTime) */}
      {showRingingCamera ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <CameraView style={StyleSheet.absoluteFill} facing={cameraFacing} />
          <View style={styles.ringingScrim} />
        </View>
      ) : null}

      {/* Top bar */}
      <View style={styles.topRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close call screen"
          onPress={() => leave(Boolean(liveKitActive || showRingingCamera || showActiveFallbackPip))}
          style={styles.topIconBtn}
        >
          <Ionicons name="chevron-down" size={20} color={colors.text} />
        </Pressable>
        <Text style={styles.callTypeLabel}>
          {isViewer
            ? isOneWayAudio
              ? 'AUDIO LISTEN ONLY'
              : `${requestedLens.toUpperCase()} CAMERA VIEW`
            : isSharer
              ? isOneWayAudio
                ? 'SHARING AUDIO'
                : 'SHARING CAMERA'
              : isOneWayCamera
                ? 'CAMERA CHECK-IN'
                : isOneWayAudio
                  ? 'AUDIO CHECK-IN'
                  : isVideo
                    ? 'VIDEO CALL'
                    : 'VOICE CALL'}
        </Text>
        {showRingingCamera ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Switch camera"
            onPress={() => {
              tapHaptic();
              setCameraFacing((f) => (f === 'front' ? 'back' : 'front'));
            }}
            style={styles.topIconBtn}
          >
            <Ionicons name="camera-reverse-outline" size={18} color={colors.text} />
          </Pressable>
        ) : (
          <View style={styles.topSpacer} />
        )}
      </View>

      {/* Local camera preview PiP (fallback when active without LiveKit) */}
      {showActiveFallbackPip ? (
        <View style={[styles.previewCard, { top: Math.max(insets.top + 68, 80) }]}>
          <CameraView style={StyleSheet.absoluteFill} facing={cameraFacing} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Switch camera"
            onPress={() => {
              tapHaptic();
              setCameraFacing((f) => (f === 'front' ? 'back' : 'front'));
            }}
            style={styles.flipPipBtn}
          >
            <Ionicons name="camera-reverse-outline" size={16} color={colors.text} />
          </Pressable>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} size="large" />
          <Text style={[styles.statusText, { marginTop: 14 }]}>Connecting…</Text>
        </View>
      ) : !call ? (
        <View style={styles.center}>
          <View style={styles.emptyCard}>
            <Text style={styles.nameText}>Call unavailable</Text>
            <Text style={styles.emptySub}>This call session could not be found or has expired.</Text>
            <ScalePressable
              accessibilityRole="button"
              onPress={() => leave()}
              containerStyle={styles.fullWidth}
              style={styles.primaryBar}
            >
              <Text style={styles.primaryBarText}>Back to NearUs</Text>
            </ScalePressable>
          </View>
        </View>
      ) : liveKitActive ? (
        <View style={styles.flex} pointerEvents="none" />
      ) : (
        <>
          {/* Center calm portrait + status */}
          <View style={styles.centerStage}>
            <View style={styles.avatarRing}>
              <Avatar uri={partnerPhoto} name={partnerName} size={106} accent borderWidth={0} />
            </View>
            <Text style={styles.nameText} numberOfLines={1}>{partnerName}</Text>
            <Text style={[styles.statusText, call.status === 'active' && styles.statusActive]}>
              {statusLabel}
            </Text>

            {call.status === 'ringing' && !isCallee && deliveryStatus ? (
              <Pressable
                accessibilityRole="button"
                disabled={deliveryStatus.state !== 'failed' || retryingAlert}
                onPress={() => void onRetryAlert()}
                style={styles.mediaPill}
              >
                <View
                  style={[
                    styles.mediaDot,
                    deliveryStatus.state === 'sent' && styles.mediaDotReady,
                    deliveryStatus.state === 'suppressed' && styles.mediaDotWarn,
                    deliveryStatus.state === 'failed' && styles.mediaDotErr,
                  ]}
                />
                <Text style={styles.mediaPillText} numberOfLines={2}>
                  {deliveryStatus.state === 'sent'
                    ? `Alert delivered to ${partnerName.split(' ')[0]}’s phone`
                    : deliveryStatus.state === 'suppressed'
                      ? deliveryStatus.suppressed === 'no_registered_devices'
                        ? 'No push device registered on her phone'
                        : deliveryStatus.suppressed === 'quiet_hours'
                          ? 'Quiet hours on · ringing in app only'
                          : 'Call alerts off · ringing in app only'
                      : deliveryStatus.state === 'failed'
                        ? (retryingAlert ? 'Retrying alert…' : 'Alert not confirmed · tap to retry')
                        : 'Sending alert…'}
                </Text>
              </Pressable>
            ) : null}

            {permDenied && !isEnded ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void Linking.openSettings()}
                style={styles.mediaPill}
              >
                <Ionicons name={permDenied === 'camera' ? 'videocam-off-outline' : 'mic-off-outline'} size={14} color="#FFB8B8" />
                <Text style={styles.mediaPillText}>
                  {permDenied === 'camera' ? 'Camera off · Open Settings' : 'Mic off · Open Settings'}
                </Text>
              </Pressable>
            ) : call.status === 'active' && mediaState !== 'idle' ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  if (mediaDetail) Alert.alert('HD call status', mediaDetail);
                }}
                style={styles.mediaPill}
              >
                <View style={[styles.mediaDot, mediaState === 'ready' && styles.mediaDotReady]} />
                <Text style={styles.mediaPillText}>
                  {mediaState === 'ready' ? 'HD signaling ready · tap for info' : 'Media pending · tap for info'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </>
      )}

      {!loading && call ? (
        /* Bottom controls */
        <View style={styles.controlsWrap}>
            {isEnded ? (
              <View style={styles.endedActions}>
                <ScalePressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void onCallAgain()}
                  containerStyle={styles.flex}
                  style={styles.primaryBar}
                >
                  <Ionicons name={isVideo ? 'videocam' : isOneWayAudio ? 'mic' : 'call'} size={17} color="#061412" />
                  <Text style={styles.primaryBarText}>
                    {isOneWayCamera ? 'View again' : isOneWayAudio ? 'Listen again' : 'Call again'}
                  </Text>
                </ScalePressable>
                <ScalePressable
                  accessibilityRole="button"
                  onPress={() => leave()}
                  containerStyle={styles.flex}
                  style={styles.secondaryBar}
                >
                  <Text style={styles.secondaryBarText}>Done</Text>
                </ScalePressable>
              </View>
            ) : call.status === 'ringing' && isCallee ? (
              <View style={styles.actionRow}>
                <View style={styles.controlCol}>
                  <ScalePressable
                    accessibilityRole="button"
                    accessibilityLabel={isSharer ? 'Decline camera view' : 'Decline call'}
                    disabled={busy}
                    onPress={() => void onDecline()}
                    style={[styles.circleBtn, styles.hangupBtn]}
                  >
                    <Ionicons name="close" size={28} color="#FFFFFF" />
                  </ScalePressable>
                  <Text style={styles.controlLabel}>Decline</Text>
                </View>
                <View style={styles.controlCol}>
                  <ScalePressable
                    accessibilityRole="button"
                    accessibilityLabel={isSharer ? 'Allow and share camera' : 'Answer call'}
                    disabled={busy}
                    onPress={() => void onAccept()}
                    style={[styles.circleBtn, styles.answerBtn]}
                  >
                    <Ionicons name={isVideo ? 'videocam' : 'call'} size={26} color="#061412" />
                  </ScalePressable>
                  <Text style={styles.controlLabel}>{isSharer ? 'Allow & share' : 'Answer'}</Text>
                </View>
              </View>
            ) : isOneWayCheckin ? (
              <View style={styles.actionRow}>
                {isSharer && isOneWayCamera ? (
                  <View style={styles.controlCol}>
                    <ScalePressable
                      accessibilityRole="button"
                      accessibilityLabel="Switch camera"
                      onPress={() => {
                        tapHaptic();
                        setCameraFacing((f) => (f === 'front' ? 'back' : 'front'));
                      }}
                      style={[styles.circleBtn, styles.neutralBtn]}
                    >
                      <Ionicons name="camera-reverse-outline" size={23} color={colors.text} />
                    </ScalePressable>
                    <Text style={styles.controlLabel}>Flip</Text>
                  </View>
                ) : null}
                {isViewer && isOneWayAudio ? (
                  <View style={styles.controlCol}>
                    <ScalePressable
                      accessibilityRole="button"
                      accessibilityLabel={speakerOn ? 'Switch to earpiece' : 'Turn speaker on'}
                      onPress={() => {
                        tapHaptic();
                        setSpeakerOn((s) => !s);
                      }}
                      style={[styles.circleBtn, styles.neutralBtn, speakerOn && styles.toggledBtn]}
                    >
                      <Ionicons name={speakerOn ? 'volume-high' : 'volume-low-outline'} size={23} color={speakerOn ? '#09100F' : colors.text} />
                    </ScalePressable>
                    <Text style={styles.controlLabel}>{speakerOn ? 'Speaker' : 'Earpiece'}</Text>
                  </View>
                ) : null}
                <View style={styles.controlCol}>
                  <ScalePressable
                    accessibilityRole="button"
                    accessibilityLabel={isSharer ? 'Stop sharing' : isOneWayAudio ? 'Stop listening' : 'Stop viewing'}
                    disabled={busy}
                    onPress={() => void onHangup()}
                    style={[styles.circleBtn, styles.hangupBtn]}
                  >
                    <Ionicons name="close" size={28} color="#FFFFFF" />
                  </ScalePressable>
                  <Text style={styles.controlLabel}>
                    {isSharer ? 'Stop sharing' : isOneWayAudio ? 'Stop listening' : 'Stop viewing'}
                  </Text>
                </View>
              </View>
            ) : (
              <View style={styles.activeControls}>
                <View style={styles.actionRow}>
                  <View style={styles.controlCol}>
                    <ScalePressable
                      accessibilityRole="button"
                      accessibilityLabel={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                      onPress={() => {
                        tapHaptic();
                        setMicMuted((m) => !m);
                      }}
                      style={[styles.circleBtn, styles.neutralBtn, micMuted && styles.toggledBtn]}
                    >
                      <Ionicons name={micMuted ? 'mic-off' : 'mic-outline'} size={23} color={micMuted ? '#09100F' : colors.text} />
                    </ScalePressable>
                    <Text style={styles.controlLabel}>{micMuted ? 'Muted' : 'Mute'}</Text>
                  </View>

                  <View style={styles.controlCol}>
                    <ScalePressable
                      accessibilityRole="button"
                      accessibilityLabel={speakerOn ? 'Switch to earpiece' : 'Turn speaker on'}
                      onPress={() => {
                        tapHaptic();
                        setSpeakerOn((s) => !s);
                      }}
                      style={[styles.circleBtn, styles.neutralBtn, speakerOn && styles.toggledBtn]}
                    >
                      <Ionicons name={speakerOn ? 'volume-high' : 'volume-low-outline'} size={23} color={speakerOn ? '#09100F' : colors.text} />
                    </ScalePressable>
                    <Text style={styles.controlLabel}>{speakerOn ? 'Speaker' : 'Earpiece'}</Text>
                  </View>

                  {isVideo ? (
                    <View style={styles.controlCol}>
                      <ScalePressable
                        accessibilityRole="button"
                        accessibilityLabel={cameraOn ? 'Turn camera off' : 'Turn camera on'}
                        onPress={async () => {
                          tapHaptic();
                          if (!cameraOn && !cameraPerm?.granted) {
                            const res = await requestCameraPerm();
                            if (!res.granted) return;
                          }
                          setCameraOn((c) => !c);
                        }}
                        style={[styles.circleBtn, styles.neutralBtn, !cameraOn && styles.toggledBtn]}
                      >
                        <Ionicons name={cameraOn ? 'videocam-outline' : 'videocam-off'} size={23} color={!cameraOn ? '#09100F' : colors.text} />
                      </ScalePressable>
                      <Text style={styles.controlLabel}>{cameraOn ? 'Camera' : 'Cam off'}</Text>
                    </View>
                  ) : null}

                  <View style={styles.controlCol}>
                    <ScalePressable
                      accessibilityRole="button"
                      accessibilityLabel="End call"
                      disabled={busy}
                      onPress={() => void onHangup()}
                      style={[styles.circleBtn, styles.hangupBtn]}
                    >
                      <Ionicons name="call" size={24} color="#FFFFFF" style={styles.endIcon} />
                    </ScalePressable>
                    <Text style={styles.controlLabel}>End</Text>
                  </View>
                </View>
              </View>
            )}
          </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  overlayWindow: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1200,
    elevation: 1200,
  },
  root: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: 24,
    justifyContent: 'space-between',
  },
  flex: { flex: 1 },
  fullWidth: { width: '100%', alignSelf: 'stretch' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: colors.surface,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 24,
    alignItems: 'center',
    gap: 12,
  },
  emptySub: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 13.5,
    lineHeight: 19,
    textAlign: 'center',
  },

  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 20,
  },
  topIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  callTypeLabel: {
    fontFamily: fontFamily.medium,
    color: colors.textSubtle,
    fontSize: 11.5,
    fontWeight: '600',
    letterSpacing: 1.4,
  },
  ringingScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(9, 16, 15, 0.42)',
  },
  topSpacer: { width: 40 },

  previewCard: {
    position: 'absolute',
    right: 20,
    width: 112,
    height: 156,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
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
  },

  centerStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    zIndex: 4,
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
  statusText: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  statusActive: {
    color: colors.accent,
  },
  mediaPill: {
    marginTop: 8,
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
  mediaDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.textSubtle,
  },
  mediaDotReady: {
    backgroundColor: colors.accent,
  },
  mediaDotWarn: {
    backgroundColor: '#F59E0B',
  },
  mediaDotErr: {
    backgroundColor: '#EF4444',
  },
  mediaPillText: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 12,
  },

  controlsWrap: {
    width: '100%',
    maxWidth: 380,
    alignSelf: 'center',
    zIndex: 20,
  },
  activeControls: {
    gap: 16,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-evenly',
  },
  controlCol: {
    alignItems: 'center',
    gap: 8,
    minWidth: 68,
  },
  circleBtn: {
    width: 62,
    height: 62,
    borderRadius: 31,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  neutralBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  toggledBtn: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  hangupBtn: {
    backgroundColor: '#C84444',
  },
  answerBtn: {
    backgroundColor: colors.accent,
  },
  endIcon: {
    transform: [{ rotate: '135deg' }],
  },
  controlLabel: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 12,
  },

  endedActions: {
    flexDirection: 'row',
    gap: 12,
  },
  primaryBar: {
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    overflow: 'hidden',
  },
  primaryBarText: {
    fontFamily: fontFamily.medium,
    color: '#061412',
    fontSize: 14.5,
    fontWeight: '600',
  },
  secondaryBar: {
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  secondaryBarText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 14.5,
    fontWeight: '600',
  },
});
