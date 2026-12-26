import { useRef } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, fontFamily, radius } from '@/theme/tokens';

type Props = {
  visible: boolean;
  partnerName: string;
  onClose: () => void;
  onScanRaw: (raw: string) => void;
};

export function MeetupQrScannerModal({ visible, partnerName, onClose, onScanRaw }: Props) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const handledRef = useRef(false);

  const handleBarcode = ({ data }: { data: string }) => {
    if (handledRef.current) return;
    handledRef.current = true;
    onScanRaw(data);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      animationType="fade"
      statusBarTranslucent
      onShow={() => { handledRef.current = false; }}
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.root,
          { paddingTop: Math.max(insets.top + 12, 24), paddingBottom: Math.max(insets.bottom + 20, 28) },
        ]}
      >
        <View style={styles.header}>
          <Text style={styles.title}>Scan {partnerName}’s QR</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close scanner"
            onPress={onClose}
            style={styles.closeBtn}
          >
            <Ionicons name="close" size={20} color={colors.text} />
          </Pressable>
        </View>

        {!permission?.granted ? (
          <View style={styles.center}>
            <View style={styles.permIcon}>
              <Ionicons name="camera-outline" size={24} color={colors.accent} />
            </View>
            <Text style={styles.permTitle}>Camera access needed</Text>
            <Text style={styles.body}>
              Allow camera access to scan the live meet-up QR on {partnerName}’s phone.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void requestPermission()}
              style={styles.permBtn}
            >
              <Text style={styles.permBtnText}>Allow camera</Text>
            </Pressable>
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

        <Text style={styles.hint}>
          Codes refresh every 10 seconds to make sure you’re really together.
        </Text>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: 20,
    gap: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  title: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 20,
    fontWeight: '600',
    letterSpacing: -0.3,
    flexShrink: 1,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 24,
  },
  permIcon: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  permTitle: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 17,
    fontWeight: '600',
  },
  body: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 280,
  },
  permBtn: {
    marginTop: 6,
    height: 46,
    paddingHorizontal: 22,
    borderRadius: 14,
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.36)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  permBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 14.5,
    fontWeight: '600',
  },
  cameraWrap: {
    flex: 1,
    borderRadius: radius.xl,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  frame: {
    width: 224,
    height: 224,
    borderRadius: 28,
    borderWidth: 2,
    borderColor: colors.accent,
  },
  hint: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 12.5,
    textAlign: 'center',
  },
});
