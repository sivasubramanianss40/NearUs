import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import * as ExpoLinking from 'expo-linking';
import { router, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { startEmergency } from '@/services/emergency';
import { dispatchEmergencyNotification } from '@/services/notifications';
import { publishCurrentLocation } from '@/services/location';
import { updateNearUsEmergencyWidget } from '@/services/widget';
import { subscribeShakeSos, syncShakeSosSetting } from '@/services/shakeSos';
import { readCachedAccount } from '@/services/sessionCache';
import { tapHaptic, warningHaptic } from '@/services/haptics';
import { ScalePressable } from '@/components/ui/Motion';
import { colors, fontFamily } from '@/theme/tokens';
import { Alert } from '@/services/alert';

/**
 * Global shake-to-SOS confirmation modal.
 * When the user shakes their phone firmly inside NearUs, pops a clean modal
 * where a SINGLE tap activates SOS immediately (alert + GPS + live tracking).
 */
export function ShakeSosPrompt() {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [partnerFirst, setPartnerFirst] = useState('your partner');
  const openRef = useRef(false);
  openRef.current = visible;

  const openPrompt = useCallback(() => {
    if (openRef.current) return;
    void (async () => {
      const cached = await readCachedAccount().catch(() => null);
      if (!cached?.userId) return; // Ignore when signed out.
      if (cached.partnerName) {
        setPartnerFirst(cached.partnerName.trim().split(' ')[0] || 'your partner');
      } else {
        setPartnerFirst('your partner');
      }
      warningHaptic();
      setVisible(true);
    })();
  }, []);

  useEffect(() => {
    void syncShakeSosSetting();
    const unsub = subscribeShakeSos(openPrompt);
    // Also handle deep-link launch when the user taps the background shake notification (nearus://?shakeSos=1).
    const handleUrl = (url: string | null) => {
      if (url && /[?&]shakeSos=1/i.test(url)) {
        openPrompt();
      }
    };
    void ExpoLinking.getInitialURL().then(handleUrl).catch(() => undefined);
    const linkSub = ExpoLinking.addEventListener('url', ({ url }) => handleUrl(url));
    return () => {
      unsub();
      linkSub.remove();
    };
  }, [openPrompt]);

  async function turnOnSos() {
    if (busy) return;
    setBusy(true);
    warningHaptic();
    try {
      const { eventId } = await startEmergency('sos');
      void updateNearUsEmergencyWidget('SOS active · tap to manage').catch(() => undefined);
      if (eventId) {
        void dispatchEmergencyNotification(eventId).catch(() => undefined);
      }
      void publishCurrentLocation().catch(() => undefined);
      setVisible(false);
      router.push(
        (eventId ? `/emergency?pushEventId=${encodeURIComponent(eventId)}` : '/emergency') as unknown as Href,
      );
    } catch (error) {
      setVisible(false);
      Alert.alert(
        'Could not activate SOS',
        `${error instanceof Error ? error.message : 'Check your connection.'}\n\nOpening Emergency screen so you can call 112 or SMS.`,
      );
      router.push('/emergency');
    } finally {
      setBusy(false);
    }
  }

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => { if (!busy) setVisible(false); }}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => { if (!busy) setVisible(false); }}
        />
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={styles.iconBox}>
              <Ionicons name="warning" size={22} color={colors.dangerText} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.kicker}>SHAKE DETECTED</Text>
              <Text style={styles.title}>Turn on Emergency SOS?</Text>
            </View>
          </View>

          <Text style={styles.body}>
            Tap once below to immediately alert {partnerFirst} and start live 10-second GPS sharing.
          </Text>

          <ScalePressable
            accessibilityRole="button"
            accessibilityLabel="Turn on Emergency SOS now"
            disabled={busy}
            onPress={() => void turnOnSos()}
            containerStyle={styles.fullWidth}
            style={styles.sosBtn}
          >
            <Ionicons name="shield" size={18} color="#FFFFFF" />
            <Text style={styles.sosBtnText}>
              {busy ? 'Activating SOS…' : 'Turn on SOS now'}
            </Text>
          </ScalePressable>

          <View style={styles.secondaryRow}>
            <ScalePressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => {
                tapHaptic();
                setVisible(false);
              }}
              containerStyle={styles.flex}
              style={styles.cancelBtn}
            >
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </ScalePressable>
            <ScalePressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => {
                tapHaptic();
                setVisible(false);
                void Linking.openURL('tel:112');
              }}
              containerStyle={styles.flex}
              style={styles.call112Btn}
            >
              <Ionicons name="call" size={15} color={colors.dangerText} />
              <Text style={styles.call112Text}>Call 112</Text>
            </ScalePressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 8, 8, 0.80)',
    justifyContent: 'center',
    paddingHorizontal: 22,
  },
  card: {
    backgroundColor: '#120B0C',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    padding: 20,
    gap: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  flex: { flex: 1, minWidth: 0 },
  fullWidth: { width: '100%', alignSelf: 'stretch' },
  iconBox: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: 'rgba(217, 74, 74, 0.20)',
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kicker: {
    fontFamily: fontFamily.medium,
    color: colors.dangerText,
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 1.1,
  },
  title: {
    fontFamily: fontFamily.bold,
    color: '#FFFFFF',
    fontSize: 19,
    fontWeight: '700',
    letterSpacing: -0.3,
    marginTop: 1,
  },
  body: {
    fontFamily: fontFamily.regular,
    color: 'rgba(255, 255, 255, 0.78)',
    fontSize: 13.5,
    lineHeight: 19,
  },
  sosBtn: {
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.danger,
    borderWidth: 1,
    borderColor: '#FF7579',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    overflow: 'hidden',
  },
  sosBtnText: {
    fontFamily: fontFamily.bold,
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '700',
    includeFontPadding: false,
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
  cancelBtn: {
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  cancelBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 14,
    fontWeight: '500',
  },
  call112Btn: {
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(217, 74, 74, 0.18)',
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    overflow: 'hidden',
  },
  call112Text: {
    fontFamily: fontFamily.medium,
    color: colors.dangerText,
    fontSize: 14,
    fontWeight: '600',
  },
});
