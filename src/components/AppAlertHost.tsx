import { useEffect, useRef, useState } from 'react';
import { Animated, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { AlertRequest, subscribeToAppAlerts } from '@/services/alert';
import { colors, radius, spacing } from '@/theme/tokens';

export function AppAlertHost() {
  const [request, setRequest] = useState<AlertRequest | null>(null);
  const opacity = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.94)).current;

  useEffect(() => subscribeToAppAlerts(setRequest), []);
  useEffect(() => {
    if (!request) return;
    opacity.setValue(0);
    scale.setValue(0.94);
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, damping: 20, stiffness: 240, mass: 0.8, useNativeDriver: true }),
    ]).start();
  }, [request?.id, opacity, scale]);

  if (!request) return null;
  const dismiss = () => setRequest(null);

  return <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={() => { if (request.cancelable) dismiss(); }}>
    <View style={styles.root}>
      <Animated.View pointerEvents="none" style={[styles.scrim, { opacity: opacity.interpolate({ inputRange: [0, 1], outputRange: [0, 0.68] }) }]} />
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="Close dialog" onPress={() => { if (request.cancelable) dismiss(); }} />
      <Animated.View accessibilityViewIsModal accessibilityRole="alert" style={[styles.card, { opacity, transform: [{ scale }] }]}>
        <View style={styles.mark}><View style={styles.ring} /><View style={[styles.ring, styles.ringOverlap]} /></View>
        <Text style={styles.title}>{request.title}</Text>
        {request.message ? <Text style={styles.message}>{request.message}</Text> : null}
        <View style={styles.actions}>
          {request.buttons.map((button, index) => {
            const primary = button.style !== 'cancel' && button.style !== 'destructive' && index === request.buttons.length - 1;
            return <Pressable
              key={`${button.text}-${index}`}
              accessibilityRole="button"
              onPress={() => {
                dismiss();
                if (button.onPress) setTimeout(() => button.onPress?.(), 0);
              }}
              style={({ pressed }) => [styles.button, primary && styles.primaryButton, button.style === 'destructive' && styles.destructiveButton, pressed && styles.pressed]}
            >
              <Text style={[styles.buttonText, primary && styles.primaryText, button.style === 'destructive' && styles.destructiveText]}>{button.text}</Text>
            </Pressable>;
          })}
        </View>
      </Animated.View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: '#030807' },
  card: { width: '100%', maxWidth: 440, backgroundColor: colors.surface, borderRadius: 28, borderWidth: 1, borderColor: colors.border, padding: spacing.lg, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 30, shadowOffset: { width: 0, height: 16 }, elevation: 18 },
  mark: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  ring: { width: 17, height: 17, borderRadius: 9, borderWidth: 2, borderColor: colors.accent, marginHorizontal: -2 },
  ringOverlap: { borderColor: colors.lime },
  title: { color: colors.text, fontSize: 20, lineHeight: 27, fontWeight: '800', letterSpacing: -0.3, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  message: { color: colors.textMuted, fontSize: 14, lineHeight: 21, marginTop: 8, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  actions: { gap: 9, marginTop: 22 },
  button: { minHeight: 48, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border },
  primaryButton: { backgroundColor: colors.lime, borderColor: colors.lime },
  destructiveButton: { backgroundColor: '#351F1F', borderColor: '#663333' },
  buttonText: { color: colors.text, fontSize: 14, fontWeight: '700', textAlign: 'center', fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  primaryText: { color: colors.background },
  destructiveText: { color: '#FFB5AF' },
  pressed: { transform: [{ scale: 0.98 }], opacity: 0.88 },
});
