import { StyleSheet, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { colors, radius } from '@/theme/tokens';

export function InviteQrCard({ code }: { code: string }) {
  const value = `nearus://join?code=${encodeURIComponent(code)}`;
  return (
    <View style={styles.wrap} accessibilityLabel={`QR invitation code ${code}`}>
      <QRCode value={value} size={156} backgroundColor="#FFFFFF" color={colors.background} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 4,
  },
});
