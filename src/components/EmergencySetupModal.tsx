import { useEffect, useState } from 'react';
import { AppState, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  isEmergencyDndBypassGranted,
  openDndAccessSettings,
  openEmergencyChannelSettings,
} from '@/services/emergencyAlarm';
import { tapHaptic } from '@/services/haptics';
import { ScalePressable } from '@/components/ui/Motion';
import { colors, fontFamily } from '@/theme/tokens';

type Props = {
  visible: boolean;
  onClose: () => void;
};

/**
 * Guided step-by-step Android sheet explaining the exact toggles to enable
 * so NearUs Emergency SOS alerts play aloud and pop up over DND & mute.
 */
export function EmergencySetupModal({ visible, onClose }: Props) {
  const [dndGranted, setDndGranted] = useState<boolean | null>(null);

  useEffect(() => {
    if (!visible) return;
    const check = () => {
      void isEmergencyDndBypassGranted().then(setDndGranted).catch(() => undefined);
    };
    check();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => sub.remove();
  }, [visible]);

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
          <View style={styles.head}>
            <View style={styles.flex}>
              <Text style={styles.kicker}>ANDROID SETUP</Text>
              <Text style={styles.title}>SOS sound & DND override</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close setup guide"
              onPress={onClose}
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={18} color={colors.text} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.steps} showsVerticalScrollIndicator={false}>
            {/* Step 1 */}
            <View style={styles.stepCard}>
              <View style={styles.stepHead}>
                <View style={styles.stepNum}><Text style={styles.stepNumText}>1</Text></View>
                <Text style={styles.stepTitle}>Turn on Emergency SOS Alerts</Text>
              </View>
              <Text style={styles.stepSub}>Tap below, then enable these toggles inside Android Settings:</Text>
              <View style={styles.bulletList}>
                <Bullet text="Show notifications — ON" />
                <Bullet text="Pop on screen / Banners — ON" />
                <Bullet text="Lock screen notifications — Show" />
                <Bullet text="Override Do Not Disturb — ON" />
              </View>
              <ScalePressable
                accessibilityRole="button"
                onPress={() => { tapHaptic(); void openEmergencyChannelSettings(); }}
                containerStyle={styles.fullWidth}
                style={styles.primaryBtn}
              >
                <Ionicons name="notifications-outline" size={16} color="#061412" />
                <Text style={styles.primaryBtnText}>Open SOS channel settings</Text>
              </ScalePressable>
            </View>

            {/* Step 2 */}
            <View style={styles.stepCard}>
              <View style={styles.stepHead}>
                <View style={styles.stepNum}><Text style={styles.stepNumText}>2</Text></View>
                <Text style={[styles.stepTitle, styles.flex]}>Allow Do Not Disturb access</Text>
                {dndGranted === true ? (
                  <View style={styles.okPill}><Text style={styles.okPillText}>ON</Text></View>
                ) : null}
              </View>
              <Text style={styles.stepSub}>
                Find <Text style={styles.bold}>NearUs</Text> in the list and switch it <Text style={styles.bold}>ON</Text>. This lets an SOS siren ring aloud even when your phone is muted or in DND.
              </Text>
              <ScalePressable
                accessibilityRole="button"
                onPress={() => { tapHaptic(); void openDndAccessSettings(); }}
                containerStyle={styles.fullWidth}
                style={styles.secondaryBtn}
              >
                <Ionicons name="volume-high-outline" size={16} color={colors.accent} />
                <Text style={styles.secondaryBtnText}>Open DND access list</Text>
              </ScalePressable>
            </View>

            {/* Expo Go note */}
            <View style={styles.noteBox}>
              <Ionicons name="information-circle-outline" size={16} color={colors.textSubtle} />
              <Text style={styles.noteText}>
                Inside Expo Go, Android shows Expo Go’s notification settings. Once the standalone NearUs APK is installed, you’ll see NearUs directly along with the custom <Text style={styles.bold}>nearus_emergency</Text> siren.
              </Text>
            </View>
          </ScrollView>

          <ScalePressable
            accessibilityRole="button"
            onPress={onClose}
            containerStyle={styles.fullWidth}
            style={styles.doneBtn}
          >
            <Text style={styles.doneBtnText}>Done</Text>
          </ScalePressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Bullet({ text }: { text: string }) {
  return (
    <View style={styles.bulletRow}>
      <View style={styles.bulletDot} />
      <Text style={styles.bulletText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 9, 8, 0.78)',
    justifyContent: 'center',
    padding: 20,
  },
  sheet: {
    backgroundColor: '#0E1816',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    padding: 18,
    maxHeight: '84%',
    gap: 14,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  flex: { flex: 1 },
  fullWidth: { width: '100%', alignSelf: 'stretch' },
  kicker: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 1.1,
  },
  title: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
    marginTop: 2,
    letterSpacing: -0.3,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { flexGrow: 0 },
  steps: { gap: 12 },
  stepCard: {
    backgroundColor: 'rgba(9, 16, 15, 0.65)',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 10,
  },
  stepHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stepNum: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(45, 212, 191, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.34)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumText: {
    fontFamily: fontFamily.bold,
    color: colors.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  stepTitle: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 14.5,
    fontWeight: '600',
  },
  stepSub: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 12.5,
    lineHeight: 18,
  },
  bold: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontWeight: '600',
  },
  bulletList: { gap: 6, paddingLeft: 2 },
  bulletRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bulletDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.accent,
  },
  bulletText: {
    fontFamily: fontFamily.medium,
    color: '#DCE6E2',
    fontSize: 12.5,
  },
  okPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(45, 212, 191, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.35)',
  },
  okPillText: {
    fontFamily: fontFamily.bold,
    color: colors.accent,
    fontSize: 10.5,
    fontWeight: '700',
  },
  primaryBtn: {
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    overflow: 'hidden',
  },
  primaryBtnText: {
    fontFamily: fontFamily.medium,
    color: '#061412',
    fontSize: 13.5,
    fontWeight: '600',
  },
  secondaryBtn: {
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.28)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    overflow: 'hidden',
  },
  secondaryBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 13.5,
    fontWeight: '600',
  },
  noteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  noteText: {
    flex: 1,
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 11.5,
    lineHeight: 16,
  },
  doneBtn: {
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  doneBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
});
