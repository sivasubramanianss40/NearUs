import { useRef } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { AmbientCanvas } from '@/components/ui/LiquidGlass';
import { ModernButton } from '@/components/ui/Primitives';
import { extractInviteCode, isValidInviteCode } from '@/utils/format';
import { colors, radius, touchTarget, typography } from '@/theme/tokens';

type Props = {
  visible: boolean;
  onClose: () => void;
  onScanCode: (code: string) => void;
};

export function QrScannerModal({ visible, onClose, onScanCode }: Props) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const handledRef = useRef(false);

  const handleBarcode = ({ data }: { data: string }) => {
    if (handledRef.current) return;
    const code = extractInviteCode(data);
    if (!isValidInviteCode(code)) return;
    handledRef.current = true;
    onScanCode(code);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onShow={() => { handledRef.current = false; }}
      onRequestClose={onClose}
    >
      <AmbientCanvas mood="teal">
        <View style={[styles.root, { paddingTop: Math.max(insets.top + 12, 24), paddingBottom: Math.max(insets.bottom + 20, 28) }]}>
          <View style={styles.header}>
            <Text style={styles.title}>Scan invitation QR</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close scanner" onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color={colors.text} />
            </Pressable>
          </View>
          {!permission?.granted ? (
            <View style={styles.center}>
              <Text style={styles.body}>Allow camera access to scan your partner’s NearUs invitation QR code.</Text>
              <ModernButton label="Allow camera" icon="camera-outline" onPress={() => void requestPermission()} />
            </View>
          ) : (
            <View style={styles.cameraWrap}>
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={handleBarcode}
              />
              <View style={styles.frame} pointerEvents="none" />
            </View>
          )}
          <Text style={styles.hint}>Point your camera at the QR code shown on your partner’s NearUs screen.</Text>
        </View>
      </AmbientCanvas>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 20, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: colors.text, ...typography.title },
  closeBtn: {
    width: touchTarget,
    height: touchTarget,
    borderRadius: touchTarget / 2,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 24 },
  body: { color: colors.textMuted, ...typography.body, textAlign: 'center' },
  cameraWrap: {
    flex: 1,
    borderRadius: radius.xl,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  frame: { width: 224, height: 224, borderRadius: 28, borderWidth: 2.5, borderColor: colors.lime },
  hint: { color: colors.textMuted, ...typography.caption, textAlign: 'center' },
});
