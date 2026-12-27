import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { AlertRequest, dismissActiveAlert, subscribeToAppAlerts } from '@/services/alert';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors, elevation, fontFamily } from '@/theme/tokens';

export function AppAlertHost() {
  const [request, setRequest] = useState<AlertRequest | null>(null);
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const opacity = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.96)).current;
  const translateY = useRef(new Animated.Value(8)).current;

  useEffect(() => subscribeToAppAlerts(setRequest), []);

  useEffect(() => {
    if (!request) return;
    if (reduced) {
      opacity.setValue(1);
      scale.setValue(1);
      translateY.setValue(0);
      return;
    }
    opacity.setValue(0);
    scale.setValue(0.96);
    translateY.setValue(8);
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 150,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.spring(scale, {
        toValue: 1,
        damping: 22,
        stiffness: 300,
        mass: 0.8,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [request?.id, opacity, scale, translateY, reduced]);

  if (!request) return null;
  const dismiss = () => dismissActiveAlert(request.id);
  const isRow = request.buttons.length <= 2;

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={() => { if (request.cancelable) dismiss(); }}
    >
      <View style={[styles.root, { paddingBottom: Math.max(insets.bottom + 16, 24) }]}>
        <Animated.View pointerEvents="none" style={[styles.scrim, { opacity }]} />
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="Close dialog"
          onPress={() => { if (request.cancelable) dismiss(); }}
        />

        <Animated.View
          accessibilityViewIsModal
          accessibilityRole="alert"
          style={[
            styles.card,
            { opacity, transform: [{ translateY }, { scale }] },
          ]}
        >
          <View style={styles.copy}>
            <View style={styles.titleRow}>
              <Text style={styles.title}>{request.title}</Text>
              {request.cancelable ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close dialog"
                  hitSlop={10}
                  onPress={dismiss}
                  style={styles.closeBtn}
                >
                  <Ionicons name="close" size={18} color={colors.textMuted} />
                </Pressable>
              ) : null}
            </View>
            {request.message ? <Text style={styles.message}>{request.message}</Text> : null}
          </View>

          <View style={[styles.actions, isRow && styles.actionsRow]}>
            {request.buttons.map((button, index) => {
              const isDestructive = button.style === 'destructive';
              const isCancel = button.style === 'cancel';
              const isPrimary = !isCancel && !isDestructive && index === request.buttons.length - 1;
              return (
                <Pressable
                  key={`${button.text}-${index}`}
                  accessibilityRole="button"
                  onPress={() => {
                    dismiss();
                    if (button.onPress) setTimeout(() => button.onPress?.(), 0);
                  }}
                  style={({ pressed }) => [
                    styles.button,
                    isRow && styles.buttonRow,
                    isPrimary && styles.primaryButton,
                    isDestructive && styles.destructiveButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                    style={[
                      styles.buttonText,
                      isCancel && styles.cancelText,
                      isPrimary && styles.primaryText,
                      isDestructive && styles.destructiveText,
                    ]}
                  >
                    {button.text}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(4, 9, 8, 0.72)',
  },
  card: {
    width: '100%',
    maxWidth: 336,
    backgroundColor: 'rgba(14, 24, 22, 0.98)',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.10)',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 18,
    overflow: 'hidden',
    ...elevation.floating,
  },
  copy: {
    gap: 6,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  title: {
    flex: 1,
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '600',
    letterSpacing: -0.25,
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -2,
  },
  message: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 13.5,
    lineHeight: 19.5,
  },
  actions: {
    gap: 8,
    marginTop: 18,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  button: {
    height: 44,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.09)',
    overflow: 'hidden',
  },
  buttonRow: {
    flex: 1,
  },
  primaryButton: {
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderColor: 'rgba(45, 212, 191, 0.34)',
  },
  destructiveButton: {
    backgroundColor: colors.dangerSurface,
    borderColor: colors.dangerBorder,
  },
  buttonText: {
    fontFamily: fontFamily.medium,
    color: '#DCE6E2',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  cancelText: {
    color: colors.textMuted,
    fontWeight: '500',
  },
  primaryText: {
    color: colors.accent,
  },
  destructiveText: {
    color: colors.dangerText,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.98 }],
  },
});
