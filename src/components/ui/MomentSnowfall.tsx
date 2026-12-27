import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, PanResponder, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { tapHaptic } from '@/services/haptics';

export type SnowTouchEvent = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  seq: number;
};

type WindListener = (evt: SnowTouchEvent) => void;
const windListeners = new Set<WindListener>();

/** Emits a breeze impulse straight to subscribed flakes with ZERO React parent re-renders. */
export function emitSnowWind(evt: SnowTouchEvent): void {
  windListeners.forEach((fn) => fn(evt));
}

function subscribeSnowWind(listener: WindListener): () => void {
  windListeners.add(listener);
  return () => {
    windListeners.delete(listener);
  };
}

type FlakeSpec = {
  id: number;
  leftPct: number;
  size: number;
  opacity: number;
  duration: number;
  delay: number;
  driftX: number;
  tint: string;
};

// Slow, serene winter snowfall (11.6s–18.8s fall durations) in 3 depth layers
const FALLING_FLAKES: FlakeSpec[] = [
  { id: 0, leftPct: 4, size: 2.8, opacity: 0.62, duration: 13800, delay: 0, driftX: 18, tint: '#F4FBFA' },
  { id: 1, leftPct: 10, size: 1.9, opacity: 0.42, duration: 17600, delay: 1800, driftX: -14, tint: '#DCEEEA' },
  { id: 2, leftPct: 16, size: 3.6, opacity: 0.68, duration: 12200, delay: 600, driftX: 22, tint: '#FFFFFF' },
  { id: 3, leftPct: 22, size: 2.2, opacity: 0.48, duration: 16200, delay: 3200, driftX: -16, tint: '#E6F5F2' },
  { id: 4, leftPct: 28, size: 3.0, opacity: 0.60, duration: 14400, delay: 1400, driftX: 16, tint: '#FFFFFF' },
  { id: 5, leftPct: 34, size: 1.8, opacity: 0.38, duration: 18400, delay: 4200, driftX: -12, tint: '#D5EBE6' },
  { id: 6, leftPct: 40, size: 3.4, opacity: 0.66, duration: 12800, delay: 2400, driftX: 20, tint: '#F7FCFB' },
  { id: 7, leftPct: 46, size: 2.3, opacity: 0.48, duration: 15800, delay: 900, driftX: -18, tint: '#E8F6F3' },
  { id: 8, leftPct: 52, size: 2.9, opacity: 0.58, duration: 13600, delay: 3600, driftX: 14, tint: '#FFFFFF' },
  { id: 9, leftPct: 58, size: 2.0, opacity: 0.42, duration: 17200, delay: 400, driftX: -16, tint: '#D9EFEA' },
  { id: 10, leftPct: 64, size: 3.2, opacity: 0.64, duration: 12600, delay: 2800, driftX: 16, tint: '#F2FAF8' },
  { id: 11, leftPct: 70, size: 2.5, opacity: 0.50, duration: 15200, delay: 5100, driftX: -14, tint: '#FFFFFF' },
  { id: 12, leftPct: 76, size: 3.8, opacity: 0.62, duration: 11600, delay: 6400, driftX: 24, tint: '#FFFFFF' },
  { id: 13, leftPct: 82, size: 2.1, opacity: 0.44, duration: 16800, delay: 5800, driftX: -14, tint: '#E2F3EF' },
  { id: 14, leftPct: 88, size: 2.7, opacity: 0.54, duration: 14200, delay: 7200, driftX: 12, tint: '#F4FBFA' },
  { id: 15, leftPct: 94, size: 2.2, opacity: 0.46, duration: 16600, delay: 2100, driftX: -15, tint: '#FFFFFF' },
  { id: 16, leftPct: 7, size: 3.2, opacity: 0.58, duration: 13200, delay: 4900, driftX: 19, tint: '#FFFFFF' },
  { id: 17, leftPct: 19, size: 2.4, opacity: 0.46, duration: 15600, delay: 8100, driftX: -13, tint: '#E6F5F2' },
  { id: 18, leftPct: 31, size: 3.5, opacity: 0.64, duration: 12400, delay: 6800, driftX: 21, tint: '#F7FCFB' },
  { id: 19, leftPct: 43, size: 2.0, opacity: 0.40, duration: 18000, delay: 9400, driftX: -11, tint: '#DCEEEA' },
  { id: 20, leftPct: 55, size: 3.1, opacity: 0.56, duration: 14000, delay: 7600, driftX: 15, tint: '#FFFFFF' },
  { id: 21, leftPct: 67, size: 2.6, opacity: 0.52, duration: 14800, delay: 8900, driftX: -17, tint: '#F2FAF8' },
  { id: 22, leftPct: 79, size: 3.3, opacity: 0.60, duration: 13000, delay: 5400, driftX: 18, tint: '#FFFFFF' },
  { id: 23, leftPct: 91, size: 2.1, opacity: 0.44, duration: 17400, delay: 10200, driftX: -14, tint: '#E2F3EF' },
  { id: 24, leftPct: 25, size: 2.8, opacity: 0.54, duration: 14600, delay: 9800, driftX: 16, tint: '#F4FBFA' },
  { id: 25, leftPct: 73, size: 2.9, opacity: 0.56, duration: 13400, delay: 10800, driftX: -16, tint: '#FFFFFF' },
];

const SingleFlake = memo(function SingleFlake({
  spec,
  fallHeight,
  screenWidth,
}: {
  spec: FlakeSpec;
  fallHeight: number;
  screenWidth: number;
}) {
  const prog = useRef(new Animated.Value(0)).current;
  const pushX = useRef(new Animated.Value(0)).current;
  const pushY = useRef(new Animated.Value(0)).current;
  const cycleStartRef = useRef(Date.now() + spec.delay);
  const animatingWindRef = useRef(false);

  useEffect(() => {
    let active = true;
    const loopOnce = () => {
      if (!active) return;
      cycleStartRef.current = Date.now();
      prog.setValue(0);
      Animated.timing(prog, {
        toValue: 1,
        duration: spec.duration,
        easing: Easing.linear,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished && active) loopOnce();
      });
    };

    cycleStartRef.current = Date.now() + spec.delay;
    prog.setValue(0);
    Animated.timing(prog, {
      toValue: 1,
      duration: spec.duration,
      delay: spec.delay,
      easing: Easing.linear,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && active) loopOnce();
    });

    return () => {
      active = false;
      prog.stopAnimation();
    };
  }, [prog, spec.duration, spec.delay]);

  // Pure pub/sub wind reaction: 0 idle JS callbacks/sec (was ~1,560/sec with prog.addListener!).
  useEffect(() => {
    return subscribeSnowWind((windEvent) => {
      const elapsed = Date.now() - cycleStartRef.current;
      if (elapsed < 0) return; // Still waiting for initial delay.
      const progress = Math.min(1, Math.max(0, elapsed / spec.duration));
      const flakeX = (spec.leftPct / 100) * screenWidth;
      const flakeY = -18 + progress * (fallHeight + 18);
      const dx = flakeX - windEvent.x;
      const dy = flakeY - windEvent.y;
      const dist = Math.hypot(dx, dy);
      const radius = 128;
      if (dist > radius || animatingWindRef.current) return;

      const falloff = Math.pow(1 - dist / radius, 1.35);
      const radialPushX = dist > 1 ? (dx / dist) * 20 * falloff : 0;
      const radialPushY = dist > 1 ? (dy / dist) * 14 * falloff : 0;
      const impX = Math.max(-72, Math.min(72, windEvent.vx * 3.8 * falloff + radialPushX));
      const impY = Math.max(-44, Math.min(44, windEvent.vy * 2.2 * falloff + radialPushY));

      animatingWindRef.current = true;
      Animated.sequence([
        Animated.parallel([
          Animated.timing(pushX, {
            toValue: impX,
            duration: 240,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(pushY, {
            toValue: impY,
            duration: 240,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]),
        Animated.parallel([
          Animated.timing(pushX, {
            toValue: 0,
            duration: 1650,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(pushY, {
            toValue: 0,
            duration: 1650,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
        ]),
      ]).start(() => {
        animatingWindRef.current = false;
      });
    });
  }, [spec.leftPct, spec.duration, screenWidth, fallHeight, pushX, pushY]);

  const translateY = prog.interpolate({
    inputRange: [0, 1],
    outputRange: [-18, fallHeight],
  });
  const translateX = prog.interpolate({
    inputRange: [0, 0.25, 0.5, 0.75, 1],
    outputRange: [0, spec.driftX, -spec.driftX * 0.3, -spec.driftX, spec.driftX * 0.4],
  });
  const opacity = prog.interpolate({
    inputRange: [0, 0.1, 0.85, 1],
    outputRange: [0, spec.opacity, spec.opacity * 0.8, 0],
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 0,
        left: `${spec.leftPct}%`,
        width: spec.size,
        height: spec.size,
        borderRadius: spec.size / 2,
        backgroundColor: spec.tint,
        opacity,
        transform: [
          { translateX },
          { translateX: pushX },
          { translateY },
          { translateY: pushY },
        ],
      }}
    />
  );
});

/**
 * Calm, realistic slow snowfall drifting down the screen toward the navbar.
 * Reacts passively to finger swipes via pub/sub so parent screens never re-render.
 */
export const HomeSnowfallOverlay = memo(function HomeSnowfallOverlay({
  height = 780,
  width = 390,
  bottomInset = 0,
}: {
  height?: number;
  width?: number;
  bottomInset?: number;
}) {
  const reduced = useReducedMotion();
  if (reduced) return null;
  const effectiveFall = Math.max(240, height - bottomInset);

  return (
    <View style={[styles.overlayWrap, { bottom: bottomInset }]} pointerEvents="none">
      {FALLING_FLAKES.map((flake) => (
        <SingleFlake
          key={flake.id}
          spec={flake}
          fallHeight={effectiveFall}
          screenWidth={width}
        />
      ))}
    </View>
  );
});

// ---------------------------------------------------------------------------
// Realistic heightmap snowbank sitting flush on top of the rounded navbar pill
// ---------------------------------------------------------------------------

const SEGMENTS = 24;
const SVG_HEIGHT = 24;
const PILL_RADIUS = 31; // matches pillBar borderRadius: 31 in app/(tabs)/_layout.tsx
const MAX_SNOW_HEIGHT = 13.5;

/** Subtle baseline y matching the exact top arc of a rounded rectangle pill. */
function pillTopY(x: number, w: number, baseY: number): number {
  if (x < PILL_RADIUS) {
    const dx = PILL_RADIUS - x;
    const drop = PILL_RADIUS - Math.sqrt(Math.max(0, PILL_RADIUS * PILL_RADIUS - dx * dx));
    return baseY + drop * 0.55;
  }
  if (x > w - PILL_RADIUS) {
    const dx = x - (w - PILL_RADIUS);
    const drop = PILL_RADIUS - Math.sqrt(Math.max(0, PILL_RADIUS * PILL_RADIUS - dx * dx));
    return baseY + drop * 0.55;
  }
  return baseY;
}

/** Gentle natural multi-sine shape multiplier with silky tapered zero-thickness shoulders. */
function shapeWeight(i: number): number {
  const t = i / (SEGMENTS - 1);
  // Steep smooth taper to zero at both left/right ends so snow melts into the curved pill rim
  const edge = Math.pow(Math.sin(Math.PI * t), 1.28);
  const bump =
    0.76 +
    0.16 * Math.sin(t * Math.PI * 3.1 + 0.4) +
    0.12 * Math.cos(t * Math.PI * 5.2 - 0.8);
  return Math.max(0, Math.min(1, edge * bump));
}

/** Builds a silky quadratic Bezier contour path hugging the pill top border with feathered ends. */
function buildSnowPaths(heights: number[], w: number): { fill: string; crest: string } {
  const startX = 18;
  const endX = w - 18;
  const span = endX - startX;
  const baseLine = SVG_HEIGHT - 6; // aligns dead-on with the pill's top 1px border

  const pts: { x: number; y: number; h: number }[] = [];
  for (let i = 0; i < SEGMENTS; i++) {
    const t = i / (SEGMENTS - 1);
    const x = startX + t * span;
    const base = pillTopY(x, w, baseLine);
    // Force exact zero height at outer anchor points for seamless feathered tips
    const endFade = i === 0 || i === SEGMENTS - 1 ? 0 : i === 1 || i === SEGMENTS - 2 ? 0.42 : 1;
    const h = Math.max(0, heights[i] * endFade) * MAX_SNOW_HEIGHT;
    pts.push({ x, y: base - h, h });
  }

  // Smooth top crest via midpoint quadratic curves
  let crest = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    crest += ` Q ${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)}, ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  crest += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;

  // Close along the exact bottom pill rim curvature so zero gap ever shows
  let bottom = '';
  for (let i = pts.length - 1; i >= 0; i--) {
    const x = pts[i].x;
    const by = pillTopY(x, w, baseLine) + 0.9;
    bottom += ` L ${x.toFixed(1)} ${by.toFixed(1)}`;
  }

  const fill = `${crest}${bottom} Z`;
  return { fill, crest };
}

type Puff = {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  anim: Animated.Value;
};

function PuffFlake({ puff, onDone }: { puff: Puff; onDone: (id: number) => void }) {
  useEffect(() => {
    Animated.timing(puff.anim, {
      toValue: 1,
      duration: 680 + (puff.id % 3) * 140,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start(() => onDone(puff.id));
  }, [puff, onDone]);

  const tx = puff.anim.interpolate({ inputRange: [0, 1], outputRange: [0, puff.vx] });
  const ty = puff.anim.interpolate({ inputRange: [0, 1], outputRange: [0, puff.vy] });
  const op = puff.anim.interpolate({ inputRange: [0, 0.15, 0.78, 1], outputRange: [0.95, 0.85, 0.4, 0] });

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: puff.x,
        top: puff.y,
        width: puff.size,
        height: puff.size,
        borderRadius: puff.size / 2,
        backgroundColor: '#F6FCFB',
        opacity: op,
        transform: [{ translateX: tx }, { translateY: ty }],
      }}
    />
  );
}

/**
 * Pixel-perfect, gradually accumulating, spot-brushable snowdrift resting flush
 * along the top edge of the floating bottom navigation pill.
 * Swipe over any spot to brush ONLY that part away — leaving untouched snow standing.
 */
export function NavbarSnowCap({ barWidth }: { barWidth: number }) {
  const reduced = useReducedMotion();
  const w = Math.max(220, Math.min(420, barWidth));
  const wRef = useRef(w);
  wRef.current = w;

  const heightsRef = useRef<number[]>(
    Array.from({ length: SEGMENTS }, (_, i) => (reduced ? 0.65 * shapeWeight(i) : 0)),
  );
  const [heights, setHeights] = useState<number[]>(heightsRef.current);
  const [puffs, setPuffs] = useState<Puff[]>([]);
  const puffSeqRef = useRef(0);
  const lastHapticRef = useRef(0);
  const lastTouchXRef = useRef<number | null>(null);

  const removePuff = useCallback((id: number) => {
    setPuffs((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const spawnPuffAt = useCallback((localX: number, dir: number) => {
    const nowId = ++puffSeqRef.current;
    const spawned: Puff[] = [0, 1, 2].map((k) => ({
      id: nowId * 10 + k,
      x: Math.max(8, Math.min(wRef.current - 8, localX + (k - 1) * 7)),
      y: 12 + (k % 2) * 3,
      vx: dir * (16 + k * 9) + (k - 1) * 6,
      vy: 20 + k * 14,
      size: 2.2 + (k % 2) * 1.1,
      anim: new Animated.Value(0),
    }));
    setPuffs((prev) => [...prev.slice(-18), ...spawned]);
  }, []);

  // Gradual realistic snowfall accumulation + angle-of-repose slumping + gravity shedding
  useEffect(() => {
    if (reduced) return;
    let interval: ReturnType<typeof setInterval> | null = null;
    const startDelay = setTimeout(() => {
      interval = setInterval(() => {
        if (AppState.currentState !== 'active') return;
        const cur = heightsRef.current.slice();
        let changed = false;

        // 1. Add subtle fresh dustings to 3 random spots (takes ~30s to build lushly)
        for (let s = 0; s < 3; s++) {
          const idx = 1 + Math.floor(Math.random() * (SEGMENTS - 2));
          const cap = Math.min(1.06, shapeWeight(idx) * 1.12);
          if (cur[idx] < cap) {
            cur[idx] = Math.min(cap, cur[idx] + 0.04 + Math.random() * 0.025);
            changed = true;
          }
        }

        // 2. Angle-of-repose avalanche: steep slopes slump naturally into lower neighbors
        const slope = cur.slice();
        const maxSlope = 0.14;
        for (let i = 1; i < SEGMENTS - 1; i++) {
          const diffL = cur[i] - cur[i - 1];
          const diffR = cur[i] - cur[i + 1];
          if (diffL > maxSlope) {
            const slide = (diffL - maxSlope) * 0.32;
            slope[i] -= slide;
            slope[i - 1] += slide * 0.85;
            changed = true;
          }
          if (diffR > maxSlope) {
            const slide = (diffR - maxSlope) * 0.32;
            slope[i] -= slide;
            slope[i + 1] += slide * 0.85;
            changed = true;
          }
        }

        // 3. Heavy-pile gravity shedding: when a spot gets heavy, small clumps slip off & fall
        const curW = wRef.current;
        for (let i = 2; i < SEGMENTS - 2; i++) {
          if (slope[i] > 0.84 && Math.random() < 0.24) {
            const shed = 0.08 + Math.random() * 0.06;
            slope[i] = Math.max(0.25, slope[i] - shed);
            const t = i / (SEGMENTS - 1);
            const x = 18 + t * (curW - 36);
            spawnPuffAt(x, Math.random() < 0.5 ? -0.35 : 0.35);
            changed = true;
          }
        }

        // 4. Keep both ends feathered smoothly to zero
        slope[0] = 0;
        slope[SEGMENTS - 1] = 0;

        // 5. Gentle diffusion pass so snow contour stays velvety and rounded
        const next = slope.slice();
        for (let i = 1; i < SEGMENTS - 1; i++) {
          const avg = (slope[i - 1] + slope[i] * 2 + slope[i + 1]) / 4;
          if (Math.abs(avg - slope[i]) > 0.006) {
            next[i] = slope[i] + (avg - slope[i]) * 0.24;
            changed = true;
          }
        }

        if (changed) {
          heightsRef.current = next;
          setHeights(next);
        }
      }, 650);
    }, 1800);

    return () => {
      clearTimeout(startDelay);
      if (interval) clearInterval(interval);
    };
  }, [reduced, spawnPuffAt]);

  const brushAt = useCallback((localX: number, dir: number) => {
    const curW = wRef.current;
    const startX = 16;
    const span = Math.max(1, curW - 32);
    const norm = Math.max(0, Math.min(1, (localX - startX) / span));
    const centerIdx = norm * (SEGMENTS - 1);

    const cur = heightsRef.current.slice();
    let brushedAmount = 0;

    // Only carve away snow within a tight local brush radius (~2.1 segments)
    for (let i = 0; i < SEGMENTS; i++) {
      const dist = Math.abs(i - centerIdx);
      if (dist <= 2.1 && cur[i] > 0.01) {
        const falloff = Math.cos((dist / 2.2) * (Math.PI / 2));
        const remove = Math.min(cur[i], falloff * 0.62);
        cur[i] = Math.max(0, cur[i] - remove);
        brushedAmount += remove;
      }
    }

    if (brushedAmount > 0.04) {
      heightsRef.current = cur;
      setHeights(cur);
      spawnPuffAt(localX, dir);
      const now = Date.now();
      if (now - lastHapticRef.current > 120) {
        lastHapticRef.current = now;
        tapHaptic();
      }
    }
  }, [spawnPuffAt]);

  const hasAnySnow = heights.some((h) => h > 0.03);
  const hasAnySnowRef = useRef(hasAnySnow);
  hasAnySnowRef.current = hasAnySnow;

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (evt, gs) => {
        if (!hasAnySnowRef.current || evt.nativeEvent.touches.length !== 1) return false;
        return Math.abs(gs.dx) > 4 || Math.abs(gs.dy) > 6;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt) => {
        const x = evt.nativeEvent.locationX + 12;
        lastTouchXRef.current = x;
        brushAt(x, 1);
      },
      onPanResponderMove: (evt, gs) => {
        const x = evt.nativeEvent.locationX + 12;
        const prevX = lastTouchXRef.current ?? x;
        const dir = x >= prevX ? 1 : -1;
        lastTouchXRef.current = x;
        brushAt(x, dir || (gs.dx >= 0 ? 1 : -1));
      },
      onPanResponderRelease: () => {
        lastTouchXRef.current = null;
      },
      onPanResponderTerminate: () => {
        lastTouchXRef.current = null;
      },
    }),
  ).current;

  const { fill, crest } = buildSnowPaths(heights, w);

  return (
    <View style={[styles.navCapAnchor, { width: w }]} pointerEvents="box-none">
      {/* Pixel-perfect layered snowdrift aligned directly on the pill's top edge */}
      {hasAnySnow ? (
        <View pointerEvents="none" style={styles.svgWrap}>
          <Svg width={w} height={SVG_HEIGHT} viewBox={`0 0 ${w} ${SVG_HEIGHT}`}>
            <Defs>
              <LinearGradient id="snowBodyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.98" />
                <Stop offset="52%" stopColor="#EBF5F3" stopOpacity="0.90" />
                <Stop offset="88%" stopColor="#B8D7D1" stopOpacity="0.62" />
                <Stop offset="100%" stopColor="#8DB8B0" stopOpacity="0.18" />
              </LinearGradient>
            </Defs>
            {/* Main soft snowbank body */}
            <Path d={fill} fill="url(#snowBodyGrad)" />
            {/* Crisp luminous frosted crest highlight */}
            <Path
              d={crest}
              stroke="rgba(255, 255, 255, 0.92)"
              strokeWidth={1.1}
              strokeLinecap="round"
              fill="none"
            />
          </Svg>
        </View>
      ) : null}

      {/* Exact localized swipe/brush strip hugging the top rim of the navbar */}
      {hasAnySnow && !reduced ? (
        <View
          style={styles.swipeStrip}
          {...panResponder.panHandlers}
          accessibilityLabel="Swipe across snow to brush away that spot"
        />
      ) : null}

      {/* Falling spark particles brushed off right under your finger */}
      {puffs.map((p) => (
        <PuffFlake key={p.id} puff={p} onDone={removePuff} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  overlayWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    zIndex: 4,
    elevation: 0,
  },
  navCapAnchor: {
    // baseLine is at SVG_HEIGHT - 6 (y = 18), so top = -18 places the snow bottom
    // pixel-for-pixel onto the navbar pill's exact top border (y = 0).
    position: 'absolute',
    top: -(SVG_HEIGHT - 6),
    height: SVG_HEIGHT,
    alignSelf: 'center',
    zIndex: 20,
  },
  svgWrap: {
    width: '100%',
    height: SVG_HEIGHT,
  },
  swipeStrip: {
    position: 'absolute',
    top: 2,
    left: 12,
    right: 12,
    height: 26,
  },
});
