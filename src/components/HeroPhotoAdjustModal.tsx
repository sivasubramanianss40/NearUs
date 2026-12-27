import { useEffect, useRef, useState } from 'react';
import { Image, Modal, PanResponder, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { tapHaptic } from '@/services/haptics';
import { colors, fontFamily, radius } from '@/theme/tokens';

export type HeroPhotoAdjust = {
  /** Zoom multiplier >= 1.0 (1.0 = exact cover fit). */
  zoom: number;
  /** Normalized horizontal pan in [-1, 1] across extra cover overflow. */
  panX: number;
  /** Normalized vertical pan in [0, 1] where 0 = top-aligned, 0.5 = centered, 1 = bottom. */
  panY: number;
};

export const DEFAULT_HERO_ADJUST: HeroPhotoAdjust = {
  zoom: 1,
  panX: 0,
  panY: 0,
};

export function computeHeroImageStyle(
  photoNat: { w: number; h: number } | null,
  box: { w: number; h: number },
  adjust: HeroPhotoAdjust,
) {
  if (!photoNat || !photoNat.w || !photoNat.h || !box.w || !box.h) {
    return {
      position: 'absolute' as const,
      top: 0,
      left: 0,
      width: '100%' as const,
      height: '100%' as const,
    };
  }
  const safeZoom = Number.isFinite(adjust.zoom) ? Math.max(1, Math.min(2.6, adjust.zoom)) : 1;
  const baseScale = Math.max(box.w / photoNat.w, box.h / photoNat.h);
  const scale = baseScale * safeZoom;
  const dispW = Math.ceil(photoNat.w * scale);
  const dispH = Math.ceil(photoNat.h * scale);

  const extraX = Math.max(0, dispW - box.w);
  const extraY = Math.max(0, dispH - box.h);

  const clampedPanX = Number.isFinite(adjust.panX) ? Math.max(-1, Math.min(1, adjust.panX)) : 0;
  const clampedPanY = Number.isFinite(adjust.panY) ? Math.max(0, Math.min(1, adjust.panY)) : 0;

  const left = Math.round(-extraX / 2 + clampedPanX * (extraX / 2));
  const top = Math.round(-extraY * clampedPanY);

  return {
    position: 'absolute' as const,
    top,
    left,
    width: dispW,
    height: dispH,
  };
}

function touchDist(touches: readonly { pageX: number; pageY: number }[]): number {
  if (touches.length < 2) return 0;
  return Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);
}

type Props = {
  visible: boolean;
  uri: string;
  initialAdjust: HeroPhotoAdjust;
  initialPhotoNat?: { w: number; h: number } | null;
  previewBox: { w: number; h: number };
  greetingText: string;
  firstName: string;
  onClose: () => void;
  onSave: (next: HeroPhotoAdjust, measuredNat: { w: number; h: number } | null) => void;
};

export function HeroPhotoAdjustModal({
  visible,
  uri,
  initialAdjust,
  initialPhotoNat = null,
  previewBox,
  greetingText,
  firstName,
  onClose,
  onSave,
}: Props) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [adjust, setAdjust] = useState<HeroPhotoAdjust>(initialAdjust);
  const [photoNat, setPhotoNat] = useState<{ w: number; h: number } | null>(initialPhotoNat);

  // Use Home's EXACT hero width & height so the crop matches pixel-for-pixel.
  const previewW = previewBox.w > 0 ? previewBox.w : width;
  const maxSafeH = Math.max(260, height - (Math.max(insets.top + 10, 20) + Math.max(insets.bottom + 20, 28) + 210));
  const previewH = previewBox.h > 0 ? Math.min(previewBox.h, maxSafeH) : Math.min(360, maxSafeH);

  const adjustRef = useRef(adjust);
  const photoNatRef = useRef(photoNat);
  const previewWRef = useRef(previewW);
  const previewHRef = useRef(previewH);
  const dragStartRef = useRef<{ panX: number; panY: number; zoom: number; dx: number; dy: number } | null>(null);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const wasPinchingRef = useRef(false);

  adjustRef.current = adjust;
  photoNatRef.current = photoNat;
  previewWRef.current = previewW;
  previewHRef.current = previewH;

  useEffect(() => {
    if (visible) {
      setAdjust(initialAdjust);
      if (initialPhotoNat?.w && initialPhotoNat?.h) setPhotoNat(initialPhotoNat);
    }
  }, [visible, initialAdjust, initialPhotoNat]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt) => {
        const cur = adjustRef.current;
        dragStartRef.current = { panX: cur.panX, panY: cur.panY, zoom: cur.zoom, dx: 0, dy: 0 };
        wasPinchingRef.current = evt.nativeEvent.touches.length >= 2;
        if (evt.nativeEvent.touches.length >= 2) {
          pinchStartRef.current = { dist: touchDist(evt.nativeEvent.touches), zoom: cur.zoom };
        } else {
          pinchStartRef.current = null;
        }
      },
      onPanResponderMove: (evt, gs) => {
        const touches = evt.nativeEvent.touches;
        const nat = photoNatRef.current;
        const curH = previewHRef.current;

        if (touches.length >= 2) {
          wasPinchingRef.current = true;
          const d = touchDist(touches);
          if (!pinchStartRef.current || pinchStartRef.current.dist <= 0) {
            pinchStartRef.current = { dist: d, zoom: adjustRef.current.zoom };
            return;
          }
          const nextZoom = Math.max(1, Math.min(2.6, pinchStartRef.current.zoom * (d / pinchStartRef.current.dist)));
          setAdjust((prev) => ({ ...prev, zoom: nextZoom }));
          return;
        }

        // Re-anchor drag origin cleanly after a pinch so lifting one finger never snaps the photo.
        if (wasPinchingRef.current || !dragStartRef.current) {
          wasPinchingRef.current = false;
          pinchStartRef.current = null;
          const cur = adjustRef.current;
          dragStartRef.current = { panX: cur.panX, panY: cur.panY, zoom: cur.zoom, dx: gs.dx, dy: gs.dy };
          return;
        }

        const start = dragStartRef.current;
        const cur = adjustRef.current;
        const curW = previewWRef.current;
        const baseScale = nat ? Math.max(curW / nat.w, curH / nat.h) : 1;
        const dispW = nat ? Math.ceil(nat.w * baseScale * cur.zoom) : curW;
        const dispH = nat ? Math.ceil(nat.h * baseScale * cur.zoom) : curH;
        const extraX = Math.max(0, dispW - curW);
        const extraY = Math.max(0, dispH - curH);

        const moveX = gs.dx - start.dx;
        const moveY = gs.dy - start.dy;

        const nextPanX = extraX > 1
          ? Math.max(-1, Math.min(1, start.panX + moveX / (extraX / 2)))
          : 0;
        const nextPanY = extraY > 1
          ? Math.max(0, Math.min(1, start.panY - moveY / extraY))
          : 0;

        setAdjust((prev) => ({ ...prev, panX: nextPanX, panY: nextPanY }));
      },
      onPanResponderRelease: () => {
        dragStartRef.current = null;
        pinchStartRef.current = null;
        wasPinchingRef.current = false;
      },
      onPanResponderTerminate: () => {
        dragStartRef.current = null;
        pinchStartRef.current = null;
        wasPinchingRef.current = false;
      },
    }),
  ).current;

  const imgStyle = computeHeroImageStyle(photoNat, { w: previewW, h: previewH }, adjust);

  const nudgeZoom = (delta: number) => {
    tapHaptic();
    setAdjust((prev) => ({
      ...prev,
      zoom: Math.max(1, Math.min(2.6, Number((prev.zoom + delta).toFixed(2)))),
    }));
  };

  return (
    <Modal visible={visible} animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={[styles.root, { paddingTop: Math.max(insets.top + 10, 20), paddingBottom: Math.max(insets.bottom + 20, 28) }]}>
        {/* Top bar */}
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel adjustment"
            onPress={onClose}
            style={styles.headerBtn}
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
          <Text style={styles.title}>Adjust photo</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save photo position"
            onPress={() => { tapHaptic(); onSave(adjust, photoNat); onClose(); }}
            style={[styles.headerBtn, styles.saveBtn]}
          >
            <Text style={styles.saveText}>Save</Text>
          </Pressable>
        </View>

        <Text style={styles.hint}>Drag to reposition · pinch or use − / + to zoom</Text>

        {/* Live 1:1 Home greeting frame preview */}
        <View style={styles.previewWrap}>
          <View style={[styles.frame, { width: previewW, height: previewH }]} {...panResponder.panHandlers}>
            <Image
              source={{ uri }}
              style={imgStyle}
              resizeMode="cover"
              onLoad={(e) => {
                const src = e.nativeEvent.source;
                if (src?.width && src?.height) setPhotoNat({ w: src.width, h: src.height });
              }}
            />
            <View pointerEvents="none" style={styles.frameHairlineTop} />
            <View pointerEvents="none" style={styles.frameHairlineBottom} />
            <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
              <Defs>
                <LinearGradient id="adjLeft" x1="0%" y1="50%" x2="72%" y2="50%">
                  <Stop offset="0%" stopColor="#09100F" stopOpacity="0.92" />
                  <Stop offset="40%" stopColor="#09100F" stopOpacity="0.62" />
                  <Stop offset="76%" stopColor="#09100F" stopOpacity="0.14" />
                  <Stop offset="100%" stopColor="#09100F" stopOpacity="0" />
                </LinearGradient>
                <LinearGradient id="adjTop" x1="50%" y1="0%" x2="50%" y2="30%">
                  <Stop offset="0%" stopColor="#09100F" stopOpacity="0.58" />
                  <Stop offset="100%" stopColor="#09100F" stopOpacity="0" />
                </LinearGradient>
                <LinearGradient id="adjBottom" x1="50%" y1="56%" x2="50%" y2="100%">
                  <Stop offset="0%" stopColor="#09100F" stopOpacity="0" />
                  <Stop offset="68%" stopColor="#09100F" stopOpacity="0.72" />
                  <Stop offset="100%" stopColor="#09100F" stopOpacity="1" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#adjLeft)" />
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#adjTop)" />
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#adjBottom)" />
            </Svg>

            {/* Subtle greeting guide so user frames face perfectly */}
            <View style={styles.guideOverlay} pointerEvents="none">
              <Text style={styles.guideGreet}>{greetingText},</Text>
              <Text style={styles.guideName}>{firstName}</Text>
            </View>
          </View>
        </View>

        {/* Controls */}
        <View style={styles.controls}>
          <View style={styles.presetRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => { tapHaptic(); setAdjust((p) => ({ ...p, panY: 0, panX: 0 })); }}
              style={[styles.presetPill, adjust.panY < 0.08 && styles.presetPillActive]}
            >
              <Text style={[styles.presetText, adjust.panY < 0.08 && styles.presetTextActive]}>Top</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => { tapHaptic(); setAdjust((p) => ({ ...p, panY: 0.5, panX: 0 })); }}
              style={[styles.presetPill, Math.abs(adjust.panY - 0.5) < 0.08 && styles.presetPillActive]}
            >
              <Text style={[styles.presetText, Math.abs(adjust.panY - 0.5) < 0.08 && styles.presetTextActive]}>Center</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => { tapHaptic(); setAdjust(DEFAULT_HERO_ADJUST); }}
              style={styles.presetPill}
            >
              <Text style={styles.presetText}>Reset</Text>
            </Pressable>
          </View>

          <View style={styles.zoomRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Zoom out"
              disabled={adjust.zoom <= 1}
              onPress={() => nudgeZoom(-0.15)}
              style={[styles.zoomBtn, adjust.zoom <= 1 && styles.zoomDisabled]}
            >
              <Ionicons name="remove" size={18} color={colors.text} />
            </Pressable>
            <View style={styles.zoomTrackWrap}>
              <View style={styles.zoomTrack}>
                <View style={[styles.zoomFill, { width: `${((adjust.zoom - 1) / 1.6) * 100}%` }]} />
              </View>
              <Text style={styles.zoomVal}>{adjust.zoom.toFixed(1)}×</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Zoom in"
              disabled={adjust.zoom >= 2.6}
              onPress={() => nudgeZoom(0.15)}
              style={[styles.zoomBtn, adjust.zoom >= 2.6 && styles.zoomDisabled]}
            >
              <Ionicons name="add" size={18} color={colors.text} />
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'space-between',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    gap: 12,
  },
  headerBtn: {
    minWidth: 68,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  saveBtn: {
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderColor: 'rgba(45, 212, 191, 0.36)',
  },
  cancelText: { fontFamily: fontFamily.medium, color: colors.textMuted, fontSize: 13.5, fontWeight: '500' },
  saveText: { fontFamily: fontFamily.medium, color: colors.accent, fontSize: 13.5, fontWeight: '600' },
  title: { fontFamily: fontFamily.medium, color: colors.text, fontSize: 16.5, fontWeight: '600' },
  hint: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12.5,
    textAlign: 'center',
    marginTop: 6,
  },

  previewWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  frame: {
    overflow: 'hidden',
    backgroundColor: colors.surface,
    position: 'relative',
  },
  frameHairlineTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: 'rgba(45, 212, 191, 0.34)',
  },
  frameHairlineBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: 'rgba(45, 212, 191, 0.34)',
  },
  guideOverlay: {
    position: 'absolute',
    left: 20,
    bottom: 34,
    opacity: 0.72,
  },
  guideGreet: { fontFamily: fontFamily.regular, color: '#B7C9C4', fontSize: 14 },
  guideName: { fontFamily: fontFamily.bold, color: colors.text, fontSize: 22, fontWeight: '700', letterSpacing: -0.4 },

  controls: {
    paddingHorizontal: 20,
    gap: 16,
  },
  presetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  presetPill: {
    height: 36,
    paddingHorizontal: 18,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  presetPillActive: {
    backgroundColor: colors.accentSoft,
    borderColor: 'rgba(45, 212, 191, 0.34)',
  },
  presetText: { fontFamily: fontFamily.medium, color: colors.textMuted, fontSize: 13, fontWeight: '500' },
  presetTextActive: { color: colors.accent, fontWeight: '600' },

  zoomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  zoomBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  zoomDisabled: { opacity: 0.35 },
  zoomTrackWrap: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
  },
  zoomTrack: {
    width: '100%',
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    overflow: 'hidden',
  },
  zoomFill: {
    height: '100%',
    backgroundColor: colors.accent,
    borderRadius: 2,
  },
  zoomVal: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 12,
  },
});
