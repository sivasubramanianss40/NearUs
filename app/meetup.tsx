import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';
import Svg, { Defs, Line, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { supabase, uniqueChannelName } from '@/services/supabase';
import { loadPairing } from '@/services/pairing';
import { getAvatarUrl } from '@/services/profile';
import {
  QR_ROTATE_SECONDS,
  buildMeetupQrPayload,
  confirmMeetupNow,
  daysSinceLastMet,
  defaultMeetupState,
  endMeetupNow,
  getSecondsUntilNextQr,
  loadMeetupState,
  verifyMeetupQrPayload,
  type MeetupState,
} from '@/services/meetup';
import { readCachedAccount, resolveConnectedUser } from '@/services/sessionCache';
import { updateNearUsLastMetWidget } from '@/services/widget';
import { successHaptic, tapHaptic, warningHaptic } from '@/services/haptics';
import { MeetupQrScannerModal } from '@/components/MeetupQrScannerModal';
import { ScalePressable } from '@/components/ui/UiBundle';
import { Alert } from '@/services/alert';
import { colors, fontFamily, radius } from '@/theme/tokens';

const CONNECT_ROUTE = '/(tabs)/connect' as unknown as Href;
const HERO_PHOTO_KEY = (uid: string) => `nearus.home.partner-photo.${uid}`;

function formatElapsedTogether(startedAt: string | null, nowMs: number): string {
  if (!startedAt) return '';
  const start = new Date(startedAt).getTime();
  if (Number.isNaN(start)) return '';
  const mins = Math.max(0, Math.floor((nowMs - start) / 60_000));
  if (mins < 1) return 'Just arrived together';
  if (mins < 60) return `Together for ${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `Together for ${hrs}h ${rem}m` : `Together for ${hrs}h`;
}

export default function MeetupScreen() {
  const insets = useSafeAreaInsets();
  const [userId, setUserId] = useState<string | null>(null);
  const [coupleId, setCoupleId] = useState<string | null>(null);
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [partnerName, setPartnerName] = useState('your partner');
  const [partnerPhoto, setPartnerPhoto] = useState<string | null>(null);
  const [myPhoto, setMyPhoto] = useState<string | null>(null);
  const [pairedSince, setPairedSince] = useState<string | null>(null);
  const [meetup, setMeetup] = useState<MeetupState>(defaultMeetupState);
  const [qrPayload, setQrPayload] = useState<string>('');
  const [secondsLeft, setSecondsLeft] = useState<number>(getSecondsUntilNextQr());
  const [nowTick, setNowTick] = useState(Date.now());
  const [scannerOpen, setScannerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [farewellShown, setFarewellShown] = useState(false);

  const progressAnim = useRef(new Animated.Value(1)).current;
  const haloPulse = useRef(new Animated.Value(1)).current;
  const lastSlotRef = useRef<number>(-1);

  const hydrateAndLoad = useCallback(async () => {
    const cached = await readCachedAccount();
    if (cached) {
      setUserId(cached.userId);
      setCoupleId(cached.pairing?.id ?? null);
      setPartnerId(cached.partnerId);
      setPartnerName(cached.partnerName ?? 'your partner');
      setPartnerPhoto(cached.partnerAvatarUrl);
      setMyPhoto(cached.avatarUrl);
      setPairedSince(cached.pairing?.created_at ?? null);
      if (!cached.partnerAvatarUrl) {
        const savedHero = await AsyncStorage.getItem(HERO_PHOTO_KEY(cached.userId)).catch(() => null);
        if (savedHero) setPartnerPhoto(savedHero);
      }
      if (cached.pairing?.id) {
        const local = await loadMeetupState(cached.pairing.id);
        setMeetup(local);
      }
    }

    if (!supabase) return;
    try {
      const user = await resolveConnectedUser();
      if (!user) return;
      setUserId(user.id);
      const pairing = await loadPairing(user.id).catch(() => null);
      if (!pairing) return;
      const pId = pairing.pairing.user_one === user.id ? pairing.pairing.user_two : pairing.pairing.user_one;
      const [fresh, savedHero, remoteAvatar] = await Promise.all([
        loadMeetupState(pairing.pairing.id),
        AsyncStorage.getItem(HERO_PHOTO_KEY(user.id)).catch(() => null),
        getAvatarUrl(pairing.partner.avatar_url).catch(() => null),
      ]);
      setCoupleId(pairing.pairing.id);
      setPartnerId(pId);
      setPartnerName(pairing.partner.display_name);
      setPairedSince(pairing.pairing.created_at);
      setPartnerPhoto(remoteAvatar ?? savedHero);
      setMeetup(fresh);
    } catch {
      // Keep cached state seamlessly.
    }
  }, []);

  useEffect(() => {
    void hydrateAndLoad();
  }, [hydrateAndLoad]);

  // Subtle breathing halo when together.
  useEffect(() => {
    if (!meetup.currentlyTogether) {
      haloPulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(haloPulse, { toValue: 1.08, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(haloPulse, { toValue: 1, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    const tick = setInterval(() => setNowTick(Date.now()), 30_000);
    return () => {
      loop.stop();
      clearInterval(tick);
    };
  }, [meetup.currentlyTogether, haloPulse]);

  // Listen for live meet-up confirmation/farewell on partner's phone.
  useEffect(() => {
    if (!coupleId || !supabase) return;
    const ch = supabase
      .channel(uniqueChannelName(`meetup:${coupleId}`))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'meetups', filter: `couple_id=eq.${coupleId}` },
        () => {
          void loadMeetupState(coupleId).then((next) => {
            setMeetup(next);
            if (next.currentlyTogether) setFarewellShown(false);
          });
        },
      )
      .subscribe();
    return () => { void supabase?.removeChannel(ch); };
  }, [coupleId]);

  // Rotate live QR pass every 10 seconds while apart.
  useEffect(() => {
    if (!coupleId || !userId || meetup.currentlyTogether) return;

    let cancelled = false;
    const tick = async () => {
      const now = Date.now();
      const slot = Math.floor(now / (QR_ROTATE_SECONDS * 1000));
      const rem = getSecondsUntilNextQr(now);
      if (!cancelled) setSecondsLeft(rem);

      if (slot !== lastSlotRef.current) {
        lastSlotRef.current = slot;
        const payload = await buildMeetupQrPayload(coupleId, userId, now);
        if (!cancelled) setQrPayload(payload);
        progressAnim.stopAnimation();
        progressAnim.setValue(rem / QR_ROTATE_SECONDS);
        Animated.timing(progressAnim, {
          toValue: 0,
          duration: rem * 1000,
          easing: Easing.linear,
          useNativeDriver: false,
        }).start();
      }
    };

    void tick();
    const timer = setInterval(() => { void tick(); }, 500);
    return () => {
      cancelled = true;
      clearInterval(timer);
      progressAnim.stopAnimation();
    };
  }, [coupleId, userId, meetup.currentlyTogether, progressAnim]);

  const gapDays = daysSinceLastMet(meetup.lastMetAt, pairedSince);
  const firstNamePartner = partnerName.trim().split(' ')[0] || 'your partner';

  const handleScannedQr = async (raw: string) => {
    if (!coupleId || !partnerId || !userId || busy) return;
    setBusy(true);
    try {
      const check = await verifyMeetupQrPayload(raw, coupleId, partnerId, userId);
      if (!check.ok) {
        warningHaptic();
        Alert.alert('Could not verify pass', check.reason);
        return;
      }
      const next = await confirmMeetupNow(coupleId, gapDays ?? 0);
      setMeetup(next);
      setFarewellShown(false);
      void updateNearUsLastMetWidget(
        'Together now',
        `${next.meetCount} ${next.meetCount === 1 ? 'meet-up' : 'meet-ups'} together`,
        true,
      ).catch(() => undefined);
      successHaptic();
      Alert.alert(
        'Happy for your meet-up',
        `After ${next.lastGapDays ?? 0} ${(next.lastGapDays ?? 0) === 1 ? 'day' : 'days'} apart, hold every moment close with ${firstNamePartner}.`,
      );
    } catch (error) {
      Alert.alert('Could not confirm meet-up', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleByePress = () => {
    if (!coupleId || busy) return;
    tapHaptic();
    Alert.alert(
      'Bye, take care?',
      `Heading back to long distance with ${firstNamePartner}. We’ll gently restart your “Last met” counter from today.`,
      [
        { text: 'Stay together', style: 'cancel' },
        {
          text: 'Bye, take care',
          onPress: () => {
            void (async () => {
              setBusy(true);
              try {
                const next = await endMeetupNow(coupleId);
                setMeetup(next);
                setFarewellShown(true);
                lastSlotRef.current = -1;
                void updateNearUsLastMetWidget(
                  'Today',
                  `${next.meetCount} ${next.meetCount === 1 ? 'meet-up' : 'meet-ups'} together`,
                  false,
                ).catch(() => undefined);
                successHaptic();
              } finally {
                setBusy(false);
              }
            })();
          },
        },
      ],
    );
  };

  const metTimeLabel = meetup.activeMeetupStartedAt
    ? new Date(meetup.activeMeetupStartedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : '';
  const elapsedLabel = formatElapsedTogether(meetup.activeMeetupStartedAt, nowTick);

  return (
    <View style={styles.root}>
      {/* Subtle atmospheric top sheen — calm obsidian depth, no flat blobs */}
      <Svg style={styles.topGlow} width="100%" height={240} pointerEvents="none">
        <Defs>
          <LinearGradient id="meetTopGlow" x1="50%" y1="0%" x2="50%" y2="100%">
            <Stop offset="0%" stopColor={meetup.currentlyTogether ? '#2DD4BF' : '#0F766E'} stopOpacity={meetup.currentlyTogether ? '0.16' : '0.11'} />
            <Stop offset="100%" stopColor="#09100F" stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="240" fill="url(#meetTopGlow)" />
      </Svg>

      <ScrollView
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 10, 20),
            paddingBottom: Math.max(insets.bottom + 28, 36),
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Minimal top navigation */}
        <View style={styles.header}>
          <ScalePressable
            accessibilityRole="button"
            accessibilityLabel="Back to Home"
            onPress={() => { tapHaptic(); router.back(); }}
            style={styles.backBtn}
          >
            <Ionicons name="chevron-back" size={20} color={colors.text} />
          </ScalePressable>
          <Text style={styles.headerTitle}>Meet-up</Text>
          <View style={[styles.modePill, meetup.currentlyTogether && styles.modePillLive]}>
            <View style={[styles.modeDot, meetup.currentlyTogether && styles.modeDotLive]} />
            <Text style={[styles.modeText, meetup.currentlyTogether && styles.modeTextLive]}>
              {meetup.currentlyTogether ? 'Together' : 'Miles apart'}
            </Text>
          </View>
        </View>

        {!coupleId || !partnerId ? (
          <View style={styles.card}>
            <View style={styles.emptyHeart}>
              <Ionicons name="heart-outline" size={22} color={colors.accent} />
            </View>
            <Text style={styles.cardTitle}>Pair first</Text>
            <Text style={styles.poeticBody}>
              Connect with your partner to count down every mile and celebrate when you finally meet.
            </Text>
            <ScalePressable
              accessibilityRole="button"
              onPress={() => router.push(CONNECT_ROUTE)}
              containerStyle={styles.fullWidth}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>Go to Connect</Text>
            </ScalePressable>
          </View>
        ) : meetup.currentlyTogether ? (
          <>
            {/* Precious Together Celebration Card */}
            <View style={styles.togetherHero}>
              <View style={styles.celebrationPortrait}>
                <Animated.View style={[styles.haloRing, { transform: [{ scale: haloPulse }] }]} />
                <View style={styles.togetherAvatarRing}>
                  {partnerPhoto ? (
                    <Image source={{ uri: partnerPhoto }} style={styles.togetherAvatar} resizeMode="cover" />
                  ) : (
                    <View style={styles.avatarFallback}>
                      <Ionicons name="heart" size={24} color={colors.accent} />
                    </View>
                  )}
                </View>
                <View style={styles.heartBadge}>
                  <Ionicons name="heart" size={12} color={colors.background} />
                </View>
              </View>

              <Text style={styles.kicker}>WE’RE HAPPY FOR YOU</Text>
              <Text style={styles.celebrationTitle}>Finally in the same place</Text>
              <Text style={styles.poeticBody}>
                {meetup.lastGapDays !== null && meetup.lastGapDays > 0
                  ? `After ${meetup.lastGapDays} ${meetup.lastGapDays === 1 ? 'day' : 'days'} apart, you and ${firstNamePartner} are finally together. Hold this moment close.`
                  : `You and ${firstNamePartner} are finally close. Enjoy every single second.`}
              </Text>

              <View style={styles.metaStrip}>
                {elapsedLabel ? <Text style={styles.metaChip}>{elapsedLabel}</Text> : null}
                {metTimeLabel ? <Text style={styles.metaChipMuted}>Met · {metTimeLabel}</Text> : null}
              </View>
            </View>

            {/* Tender Farewell Card */}
            <View style={styles.farewellCard}>
              <Text style={styles.farewellTitle}>When the goodbye comes</Text>
              <Text style={styles.farewellBody}>
                Take one more photo, hold on a little longer, then tap below when it’s time to head back.
              </Text>
              <ScalePressable
                accessibilityRole="button"
                disabled={busy}
                onPress={handleByePress}
                containerStyle={styles.fullWidth}
                style={styles.byeBtn}
              >
                <Ionicons name="hand-left-outline" size={16} color="#DCE6E2" />
                <Text style={styles.byeBtnText}>Bye, take care</Text>
              </ScalePressable>
            </View>
          </>
        ) : (
          <>
            {/* Intimate Long-Distance Hero — Portrait Bridge */}
            <View style={styles.heroCard}>
              <View style={styles.bridgeRow}>
                <View style={styles.selfPortraitRing}>
                  {myPhoto ? (
                    <Image source={{ uri: myPhoto }} style={styles.bridgeAvatar} resizeMode="cover" />
                  ) : (
                    <View style={styles.avatarFallbackSmall}>
                      <Ionicons name="person-outline" size={16} color="#DCE6E2" />
                    </View>
                  )}
                </View>

                <View style={styles.bridgeLineWrap}>
                  <Svg width={92} height={18} viewBox="0 0 92 18">
                    <Line
                      x1={2}
                      y1={9}
                      x2={90}
                      y2={9}
                      stroke="rgba(220, 230, 226, 0.25)"
                      strokeWidth={1.2}
                      strokeDasharray="3 4"
                    />
                  </Svg>
                  <View style={styles.bridgeHeart}>
                    <Ionicons name="heart" size={11} color={colors.accent} />
                  </View>
                </View>

                <View style={styles.partnerPortraitRing}>
                  {partnerPhoto ? (
                    <Image source={{ uri: partnerPhoto }} style={styles.bridgeAvatar} resizeMode="cover" />
                  ) : (
                    <View style={styles.avatarFallbackSmall}>
                      <Ionicons name="person-outline" size={16} color={colors.accent} />
                    </View>
                  )}
                </View>
              </View>

              <Text style={styles.kicker}>
                {farewellShown ? 'SAFE TRAVELS' : 'COUNTING TO THE NEXT HUG'}
              </Text>

              <View style={styles.dayRow}>
                <Text style={styles.bigNumber}>
                  {gapDays === null ? '—' : gapDays === 0 ? 'Today' : `${gapDays}`}
                </Text>
                {gapDays !== null && gapDays > 0 ? (
                  <Text style={styles.bigUnit}>{gapDays === 1 ? 'day apart' : 'days apart'}</Text>
                ) : null}
              </View>

              <Text style={styles.poeticBody}>
                {farewellShown
                  ? `Until the next hello with ${firstNamePartner} — even miles apart, you’re close.`
                  : gapDays && gapDays > 0
                    ? `Every quiet day has been leading to this moment with ${firstNamePartner}.`
                    : `Whenever you meet ${firstNamePartner}, tap below to share the moment together.`}
              </Text>

              {meetup.meetCount > 0 ? (
                <Text style={styles.subtleMeta}>
                  {meetup.meetCount} {meetup.meetCount === 1 ? 'meet-up' : 'meet-ups'} remembered
                </Text>
              ) : null}
            </View>

            {/* Keepsake Live Meet-up Pass (refreshes every 10s) */}
            <View style={styles.passCard}>
              <View style={styles.passTop}>
                <View style={styles.flex}>
                  <Text style={styles.passTitle}>Yes, we met now</Text>
                  <Text style={styles.passSub}>Live pass · refreshes in {secondsLeft}s</Text>
                </View>
                <View style={styles.timerChip}>
                  <Text style={styles.timerText}>{secondsLeft}s</Text>
                </View>
              </View>

              {/* Ticket perforation hairline */}
              <View style={styles.perforation}>
                <View style={styles.notchLeft} />
                <View style={styles.perfLine} />
                <View style={styles.notchRight} />
              </View>

              <View style={styles.qrFrame}>
                {qrPayload ? (
                  <QRCode value={qrPayload} size={156} backgroundColor="#FFFFFF" color="#09100F" />
                ) : (
                  <View style={styles.qrPlaceholder} />
                )}
              </View>

              <View style={styles.progressTrack}>
                <Animated.View
                  style={[
                    styles.progressFill,
                    { width: progressAnim.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) },
                  ]}
                />
              </View>

              <Text style={styles.passHint}>
                Scan either phone’s code to reset the counter together.
              </Text>

              <ScalePressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => { tapHaptic(); setScannerOpen(true); }}
                containerStyle={styles.fullWidth}
                style={styles.primaryBtn}
              >
                <Ionicons name="qr-code-outline" size={17} color={colors.accent} />
                <Text style={styles.primaryBtnText}>Scan {firstNamePartner}’s pass</Text>
              </ScalePressable>
            </View>

            {/* Always-accessible farewell option (e.g. if saying goodbye without scanning first) */}
            <View style={styles.farewellCard}>
              <Text style={styles.farewellTitle}>Heading back to long distance?</Text>
              <Text style={styles.farewellBody}>
                Tap below when you leave — we’ll gently reset your “Last met” counter to today.
              </Text>
              <ScalePressable
                accessibilityRole="button"
                disabled={busy}
                onPress={handleByePress}
                containerStyle={styles.fullWidth}
                style={styles.byeBtn}
              >
                <Ionicons name="hand-left-outline" size={16} color="#DCE6E2" />
                <Text style={styles.byeBtnText}>Bye, take care</Text>
              </ScalePressable>
            </View>
          </>
        )}
      </ScrollView>

      <MeetupQrScannerModal
        visible={scannerOpen}
        partnerName={firstNamePartner}
        onClose={() => setScannerOpen(false)}
        onScanRaw={(raw) => void handleScannedQr(raw)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  topGlow: { position: 'absolute', top: 0, left: 0, right: 0 },
  screen: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 14 },
  flex: { flex: 1, minWidth: 0 },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 4,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(16, 26, 24, 0.85)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  headerTitle: {
    flex: 1,
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 18,
    fontWeight: '600',
    letterSpacing: -0.25,
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 15,
    backgroundColor: 'rgba(16, 26, 24, 0.85)',
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  modePillLive: {
    backgroundColor: 'rgba(45, 212, 191, 0.12)',
    borderColor: 'rgba(45, 212, 191, 0.34)',
  },
  modeDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.textSubtle },
  modeDotLive: { backgroundColor: colors.accent },
  modeText: { fontFamily: fontFamily.medium, color: colors.textMuted, fontSize: 11, fontWeight: '500' },
  modeTextLive: { color: colors.accent },

  heroCard: {
    backgroundColor: 'rgba(16, 26, 24, 0.92)',
    borderRadius: 26,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 22,
    paddingVertical: 26,
    alignItems: 'center',
    gap: 10,
  },
  bridgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  selfPortraitRing: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: 'rgba(220, 230, 226, 0.32)',
    padding: 2,
    overflow: 'hidden',
    backgroundColor: colors.surfaceRaised,
  },
  partnerPortraitRing: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: 'rgba(45, 212, 191, 0.56)',
    padding: 2,
    overflow: 'hidden',
    backgroundColor: colors.surfaceRaised,
  },
  bridgeAvatar: {
    width: '100%',
    height: '100%',
    borderRadius: 22,
  },
  avatarFallbackSmall: {
    flex: 1,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  bridgeLineWrap: {
    width: 92,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bridgeHeart: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#0E1A18',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.34)',
    alignItems: 'center',
    justifyContent: 'center',
  },

  kicker: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 1.3,
  },
  dayRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  bigNumber: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 38,
    fontWeight: '700',
    letterSpacing: -1,
  },
  bigUnit: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 17,
  },
  poeticBody: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 286,
  },
  subtleMeta: {
    fontFamily: fontFamily.medium,
    color: colors.textSubtle,
    fontSize: 11.5,
    marginTop: 4,
  },

  passCard: {
    backgroundColor: colors.surface,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 20,
    alignItems: 'center',
    gap: 12,
    overflow: 'hidden',
  },
  passTop: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  passTitle: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 16.5,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  passSub: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12,
    marginTop: 1,
  },
  timerChip: {
    height: 28,
    minWidth: 42,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  timerText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  perforation: {
    alignSelf: 'stretch',
    height: 16,
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: -20,
  },
  notchLeft: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.background,
    marginLeft: -7,
  },
  perfLine: {
    flex: 1,
    height: 1,
    borderStyle: 'dashed',
    borderWidth: 0.7,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    marginHorizontal: 8,
  },
  notchRight: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.background,
    marginRight: -7,
  },
  qrFrame: {
    padding: 14,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrPlaceholder: {
    width: 156,
    height: 156,
    borderRadius: 12,
    backgroundColor: '#E6ECE9',
  },
  progressTrack: {
    width: 184,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.accent,
    borderRadius: 2,
  },
  passHint: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12,
    textAlign: 'center',
    maxWidth: 250,
  },

  togetherHero: {
    backgroundColor: 'rgba(16, 26, 24, 0.94)',
    borderRadius: 26,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.24)',
    paddingHorizontal: 22,
    paddingVertical: 30,
    alignItems: 'center',
    gap: 10,
  },
  celebrationPortrait: {
    width: 96,
    height: 96,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  haloRing: {
    position: 'absolute',
    width: 92,
    height: 92,
    borderRadius: 46,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.36)',
    backgroundColor: 'rgba(45, 212, 191, 0.08)',
  },
  togetherAvatarRing: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2,
    borderColor: colors.accent,
    padding: 2,
    overflow: 'hidden',
    backgroundColor: colors.surfaceRaised,
  },
  togetherAvatar: { width: '100%', height: '100%', borderRadius: 34 },
  avatarFallback: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  heartBadge: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.accent,
    borderWidth: 2,
    borderColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  celebrationTitle: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 23,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: -0.4,
  },
  metaStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 6,
  },
  metaChip: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 12,
    fontWeight: '500',
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    overflow: 'hidden',
  },
  metaChipMuted: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    overflow: 'hidden',
  },

  farewellCard: {
    backgroundColor: colors.surface,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 20,
    paddingVertical: 20,
    alignItems: 'center',
    gap: 8,
  },
  farewellTitle: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 15.5,
    fontWeight: '600',
  },
  farewellBody: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    maxWidth: 280,
    marginBottom: 4,
  },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 22,
    alignItems: 'center',
    gap: 10,
  },
  emptyHeart: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
  },

  fullWidth: { alignSelf: 'stretch' },
  primaryBtn: {
    width: '100%',
    height: 48,
    borderRadius: 14,
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.36)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 2,
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  primaryBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 14.5,
    fontWeight: '600',
    textAlign: 'center',
    includeFontPadding: false,
  },
  byeBtn: {
    width: '100%',
    height: 48,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  byeBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 14.5,
    fontWeight: '600',
    textAlign: 'center',
    includeFontPadding: false,
  },
});
