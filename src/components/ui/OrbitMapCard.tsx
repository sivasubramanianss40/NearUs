import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Image, Linking, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Svg, { Line } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import type { LocationUpdate } from '@/services/location';
import { formatTelemetry } from '@/services/telemetry';
import { tapHaptic } from '@/services/haptics';
import { formatRelativeTime, isLocationStale } from '@/utils/format';
import { SkeletonBlock } from '@/components/ui/Skeleton';
import { colors, fontFamily, radius } from '@/theme/tokens';

export type MapLayer = 'satellite' | 'street' | 'dark';

const LAYER_KEY = 'nearus.orbit.map-layer';
const BASE_TILE_SIZE = 256;
const CARD_HEIGHT = 336;
const MIN_ZOOM = 3;
const MAX_ZOOM = 19;

const LAYER_META: Record<MapLayer, { label: string; maxNative: number; tint: string }> = {
  satellite: { label: 'Sat', maxNative: 19, tint: 'rgba(6, 14, 13, 0.18)' },
  street: { label: 'Street', maxNative: 17, tint: 'rgba(9, 16, 15, 0.08)' },
  dark: { label: 'Dark', maxNative: 16, tint: 'rgba(8, 24, 22, 0.28)' },
};

const LAYER_ORDER: MapLayer[] = ['satellite', 'street', 'dark'];

function tileUrls(layer: MapLayer, z: number, x: number, y: number): { baseUrl: string; overlayUrl?: string } {
  switch (layer) {
    case 'satellite':
      return {
        baseUrl: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
        overlayUrl: `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/${z}/${y}/${x}`,
      };
    case 'street':
      return {
        baseUrl: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
      };
    case 'dark':
      return {
        baseUrl: `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
        overlayUrl: `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/${z}/${y}/${x}`,
      };
  }
}

function clampLat(lat: number): number {
  return Math.max(-85.0511, Math.min(85.0511, lat));
}

function latLonToWorldPx(lat: number, lon: number, zoom: number, tileSize = BASE_TILE_SIZE): { x: number; y: number } {
  const scale = tileSize * 2 ** zoom;
  const x = ((lon + 180) / 360) * scale;
  const latRad = (clampLat(lat) * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * scale;
  return { x, y };
}

function computeAutoZoom(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
  viewW: number,
  viewH: number,
): number {
  const usableW = Math.max(120, viewW - 120);
  const usableH = Math.max(100, viewH - 200);
  for (let z = 17; z >= MIN_ZOOM; z--) {
    const p1 = latLonToWorldPx(a.latitude, a.longitude, z);
    const p2 = latLonToWorldPx(b.latitude, b.longitude, z);
    if (Math.abs(p1.x - p2.x) <= usableW && Math.abs(p1.y - p2.y) <= usableH) {
      return z;
    }
  }
  return MIN_ZOOM;
}

function touchDistance(touches: readonly { pageX: number; pageY: number }[]): number {
  if (touches.length < 2) return 0;
  return Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);
}

type OrbitMapCardProps = {
  mine?: LocationUpdate;
  partner?: LocationUpdate;
  partnerName: string;
  partnerPhoto?: string | null;
  partnerPlace?: string | null;
  myPlace?: string | null;
  distanceText?: string;
  bearing?: string;
  loading?: boolean;
};

/**
 * High-detail interactive live map card using free unwatermarked Esri layers:
 * - Satellite Hybrid (real imagery + street labels up to native zoom 19)
 * - Street (neighborhoods, road names, blocks up to native zoom 17)
 * - Dark (minimal monochrome dark canvas up to native zoom 16)
 *
 * Shows both pins simultaneously with a live midpoint distance pill, skeleton state
 * while locating, two-finger pinch-to-zoom, +/− zoom up to level 19, and zero API keys.
 */
export function OrbitMapCard({
  mine,
  partner,
  partnerName,
  partnerPhoto,
  partnerPlace,
  myPlace,
  distanceText,
  bearing,
  loading = false,
}: OrbitMapCardProps) {
  const [box, setBox] = useState({ w: 340, h: CARD_HEIGHT });
  const [mode, setMode] = useState<'auto' | 'partner'>('auto');
  const [layer, setLayer] = useState<MapLayer>('satellite');
  const [zoomOffset, setZoomOffset] = useState(0);

  const pinchScale = useRef(new Animated.Value(1)).current;
  const pinchStartDistRef = useRef<number | null>(null);
  const currentRatioRef = useRef(1);
  const zoomRef = useRef(16);

  const focusPoint = partner ?? mine;
  const bothPresent = !!(mine && partner);
  const partnerStale = partner ? isLocationStale(partner.updated_at) : false;
  const telemetry = partner ? formatTelemetry(partner) : mine ? formatTelemetry(mine) : '';

  useEffect(() => {
    void AsyncStorage.getItem(LAYER_KEY)
      .then((saved) => {
        if (saved === 'satellite' || saved === 'street' || saved === 'dark') {
          setLayer(saved);
        }
      })
      .catch(() => undefined);
  }, []);

  const selectLayer = (next: MapLayer) => {
    tapHaptic();
    setLayer(next);
    void AsyncStorage.setItem(LAYER_KEY, next).catch(() => undefined);
  };

  useEffect(() => {
    setZoomOffset(0);
  }, [
    partner?.latitude?.toFixed(3),
    partner?.longitude?.toFixed(3),
    mine?.latitude?.toFixed(3),
    mine?.longitude?.toFixed(3),
    mode,
  ]);

  const baseZoom = useMemo(() => {
    if (!focusPoint) return 16;
    return bothPresent && mode === 'auto'
      ? computeAutoZoom(mine!, partner!, box.w, box.h)
      : 16;
  }, [focusPoint, bothPresent, mode, mine, partner, box.w, box.h]);

  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, baseZoom + zoomOffset));
  zoomRef.current = zoom;

  const commitZoomDelta = (delta: number) => {
    if (!delta) return;
    setZoomOffset((prev) => {
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, baseZoom + prev + delta));
      return nextZoom - baseZoom;
    });
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponderCapture: (evt) => evt.nativeEvent.touches.length >= 2,
      onMoveShouldSetPanResponderCapture: (evt) => evt.nativeEvent.touches.length >= 2,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: (evt) => {
        const d = touchDistance(evt.nativeEvent.touches);
        pinchStartDistRef.current = d > 0 ? d : null;
        currentRatioRef.current = 1;
      },
      onPanResponderMove: (evt) => {
        const touches = evt.nativeEvent.touches;
        if (touches.length < 2) return;
        const dist = touchDistance(touches);
        if (pinchStartDistRef.current === null || pinchStartDistRef.current <= 0) {
          pinchStartDistRef.current = dist;
          return;
        }
        const rawRatio = dist / pinchStartDistRef.current;
        const clampedRatio = Math.max(0.35, Math.min(3.2, rawRatio));
        currentRatioRef.current = clampedRatio;
        pinchScale.setValue(clampedRatio);
      },
      onPanResponderRelease: () => {
        const ratio = currentRatioRef.current;
        pinchStartDistRef.current = null;
        currentRatioRef.current = 1;
        pinchScale.setValue(1);
        const delta = Math.round(Math.log2(ratio));
        if (delta !== 0) {
          tapHaptic();
          setZoomOffset((prev) => {
            const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoomRef.current + delta));
            return prev + (next - zoomRef.current);
          });
        }
      },
      onPanResponderTerminate: () => {
        pinchStartDistRef.current = null;
        currentRatioRef.current = 1;
        pinchScale.setValue(1);
      },
    }),
  ).current;

  const mapState = useMemo(() => {
    if (!focusPoint) return null;

    const maxNative = LAYER_META[layer].maxNative;
    const tileZoom = Math.min(maxNative, zoom);
    const overZoomScale = 2 ** (zoom - tileZoom);
    const renderedTileSize = BASE_TILE_SIZE * overZoomScale;

    let centerLat = focusPoint.latitude;
    let centerLon = focusPoint.longitude;
    const worldScale = renderedTileSize * 2 ** tileZoom;

    if (bothPresent && mode === 'auto') {
      const pm = latLonToWorldPx(mine!.latitude, mine!.longitude, tileZoom, renderedTileSize);
      const pp = latLonToWorldPx(partner!.latitude, partner!.longitude, tileZoom, renderedTileSize);
      const cx = (pm.x + pp.x) / 2;
      // Offset south so both pins sit clearly above the frosted bottom overlay strip.
      const cy = (pm.y + pp.y) / 2 + 44;
      centerLon = (cx / worldScale) * 360 - 180;
      const n = Math.PI - (2 * Math.PI * cy) / worldScale;
      centerLat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    } else {
      const p = latLonToWorldPx(focusPoint.latitude, focusPoint.longitude, tileZoom, renderedTileSize);
      const cy = p.y + 42;
      const n = Math.PI - (2 * Math.PI * cy) / worldScale;
      centerLat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    }

    const centerPx = latLonToWorldPx(centerLat, centerLon, tileZoom, renderedTileSize);
    const originX = centerPx.x - box.w / 2;
    const originY = centerPx.y - box.h / 2;

    const maxTile = 2 ** tileZoom;
    const minTileX = Math.floor(originX / renderedTileSize);
    const maxTileX = Math.floor((originX + box.w) / renderedTileSize);
    const minTileY = Math.max(0, Math.floor(originY / renderedTileSize));
    const maxTileY = Math.min(maxTile - 1, Math.floor((originY + box.h) / renderedTileSize));

    const tiles: {
      key: string;
      baseUrl: string;
      overlayUrl?: string;
      left: number;
      top: number;
      size: number;
    }[] = [];

    for (let tx = minTileX; tx <= maxTileX; tx++) {
      const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
      for (let ty = minTileY; ty <= maxTileY; ty++) {
        const urls = tileUrls(layer, tileZoom, wrappedX, ty);
        tiles.push({
          key: `${layer}-${tileZoom}-${wrappedX}-${ty}`,
          baseUrl: urls.baseUrl,
          overlayUrl: urls.overlayUrl,
          left: tx * renderedTileSize - originX,
          top: ty * renderedTileSize - originY,
          size: renderedTileSize + 0.5,
        });
      }
    }

    const toScreen = (pt: LocationUpdate) => {
      const w = latLonToWorldPx(pt.latitude, pt.longitude, tileZoom, renderedTileSize);
      return { x: w.x - originX, y: w.y - originY };
    };

    return {
      tiles,
      myPos: mine ? toScreen(mine) : null,
      partnerPos: partner ? toScreen(partner) : null,
    };
  }, [focusPoint, layer, zoom, bothPresent, mine, partner, mode, box.w, box.h]);

  if (loading) {
    return (
      <View style={styles.skeletonCard}>
        <View style={styles.skeletonTop}>
          <SkeletonBlock width={128} height={32} borderRadius={16} />
          <View style={styles.skeletonControls}>
            <SkeletonBlock width={34} height={34} borderRadius={17} />
            <SkeletonBlock width={34} height={34} borderRadius={17} />
          </View>
        </View>
        <View style={styles.skeletonCenter}>
          <SkeletonBlock width={46} height={46} borderRadius={23} />
          <Text style={styles.skeletonLabel}>Getting live location…</Text>
        </View>
        <View style={styles.skeletonOverlay}>
          <View style={styles.overlayTop}>
            <SkeletonBlock width={110} height={16} borderRadius={8} />
            <SkeletonBlock width={72} height={12} borderRadius={6} />
          </View>
          <SkeletonBlock width="68%" height={12} borderRadius={6} />
        </View>
      </View>
    );
  }

  if (!focusPoint || !mapState) {
    return (
      <View style={styles.emptyCard}>
        <View style={styles.emptyIconWrap}>
          <Ionicons name="location-outline" size={22} color={colors.accent} />
        </View>
        <Text style={styles.emptyTitle}>No live location yet</Text>
        <Text style={styles.emptySub}>
          Turn on location sharing below, or wait for {partnerName} to share theirs.
        </Text>
      </View>
    );
  }

  const showMidPill = !!(
    mapState.myPos
    && mapState.partnerPos
    && distanceText
    && Math.hypot(mapState.myPos.x - mapState.partnerPos.x, mapState.myPos.y - mapState.partnerPos.y) >= 74
  );
  const midX = mapState.myPos && mapState.partnerPos ? (mapState.myPos.x + mapState.partnerPos.x) / 2 : 0;
  const midY = mapState.myPos && mapState.partnerPos ? (mapState.myPos.y + mapState.partnerPos.y) / 2 : 0;

  const placeLabel = partner
    ? (partnerPlace || `${partner.latitude.toFixed(4)}, ${partner.longitude.toFixed(4)}`)
    : (myPlace || `${focusPoint.latitude.toFixed(4)}, ${focusPoint.longitude.toFixed(4)}`);

  const headline = distanceText
    ? `${distanceText}${bearing ? ` · ${bearing}` : ''}`
    : partner
      ? partnerName
      : 'Your location';

  const updatedLabel = partner
    ? `${partnerStale ? 'Stale' : 'Live'} · ${formatRelativeTime(partner.updated_at)}`
    : `You · ${formatRelativeTime(focusPoint.updated_at)}`;

  return (
    <View
      style={styles.card}
      collapsable={false}
      {...panResponder.panHandlers}
      onLayout={(e) => {
        const { width: lw, height: lh } = e.nativeEvent.layout;
        if (lw > 0 && lh > 0) setBox({ w: lw, h: lh });
      }}
    >
      {/* Pinch-scalable tile layer */}
      <Animated.View
        style={[StyleSheet.absoluteFill, { transform: [{ scale: pinchScale }] }]}
        pointerEvents="box-none"
      >
        {mapState.tiles.map((tile) => (
          <Image
            key={`${tile.key}-base`}
            source={{ uri: tile.baseUrl }}
            style={[styles.tile, { left: tile.left, top: tile.top, width: tile.size, height: tile.size }]}
            resizeMode="cover"
          />
        ))}
        {mapState.tiles.map((tile) =>
          tile.overlayUrl ? (
            <Image
              key={`${tile.key}-ov`}
              source={{ uri: tile.overlayUrl }}
              style={[styles.overlayTile, { left: tile.left, top: tile.top, width: tile.size, height: tile.size }]}
              resizeMode="cover"
            />
          ) : null,
        )}
        <View style={[styles.mapTint, { backgroundColor: LAYER_META[layer].tint }]} pointerEvents="none" />

        {mapState.myPos && mapState.partnerPos ? (
          <Svg style={StyleSheet.absoluteFill} width={box.w} height={box.h} pointerEvents="none">
            <Line
              x1={mapState.myPos.x}
              y1={mapState.myPos.y}
              x2={mapState.partnerPos.x}
              y2={mapState.partnerPos.y}
              stroke="rgba(45, 212, 191, 0.88)"
              strokeWidth={2}
              strokeDasharray="5 6"
              strokeLinecap="round"
            />
          </Svg>
        ) : null}

        {mapState.myPos ? (
          <View style={[styles.selfPinWrap, { left: mapState.myPos.x - 10, top: mapState.myPos.y - 10 }]}>
            <View style={styles.selfPin} />
          </View>
        ) : null}

        {showMidPill ? (
          <View style={[styles.midPill, { left: midX - 36, top: midY - 12 }]}>
            <Text style={styles.midPillText} numberOfLines={1}>{distanceText}</Text>
          </View>
        ) : null}

        {/* Partner photo/avatar pin marker moves in lockstep during pinch */}
        {mapState.partnerPos ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${partnerName} in Maps`}
            onPress={() => {
              if (!partner) return;
              tapHaptic();
              void Linking.openURL(`https://maps.google.com/?q=${partner.latitude},${partner.longitude}`);
            }}
            style={[
              styles.partnerPinRing,
              partnerStale && styles.partnerPinRingStale,
              { left: mapState.partnerPos.x - 21, top: mapState.partnerPos.y - 21 },
            ]}
          >
            {partnerPhoto ? (
              <Image source={{ uri: partnerPhoto }} style={styles.partnerPinImg} resizeMode="cover" />
            ) : (
              <View style={styles.partnerPinFallback}>
                <Ionicons name="person" size={16} color={colors.accent} />
              </View>
            )}
          </Pressable>
        ) : null}
      </Animated.View>

      {/* Minimal top-left layer switcher (Sat / Street / Dark) */}
      <View style={styles.layerBar}>
        {LAYER_ORDER.map((item) => {
          const active = layer === item;
          return (
            <Pressable
              key={item}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${LAYER_META[item].label} map view`}
              onPress={() => selectLayer(item)}
              style={[styles.layerChip, active && styles.layerChipActive]}
            >
              <Text style={[styles.layerText, active && styles.layerTextActive]}>
                {LAYER_META[item].label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Compact floating corner controls */}
      <View style={styles.cornerControls}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Zoom in"
          disabled={zoom >= MAX_ZOOM}
          onPress={() => { tapHaptic(); commitZoomDelta(1); }}
          style={({ pressed }) => [styles.cornerBtn, zoom >= MAX_ZOOM && styles.disabledBtn, pressed && styles.pressed]}
        >
          <Ionicons name="add" size={17} color={colors.text} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Zoom out"
          disabled={zoom <= MIN_ZOOM}
          onPress={() => { tapHaptic(); commitZoomDelta(-1); }}
          style={({ pressed }) => [styles.cornerBtn, zoom <= MIN_ZOOM && styles.disabledBtn, pressed && styles.pressed]}
        >
          <Ionicons name="remove" size={17} color={colors.text} />
        </Pressable>
        {bothPresent ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={mode === 'auto' ? `Focus on ${partnerName}` : 'Fit both locations'}
            onPress={() => {
              tapHaptic();
              setMode((m) => (m === 'auto' ? 'partner' : 'auto'));
              setZoomOffset(0);
            }}
            style={({ pressed }) => [styles.cornerBtn, pressed && styles.pressed]}
          >
            <Ionicons
              name={mode === 'auto' ? 'locate-outline' : 'scan-outline'}
              size={15}
              color={colors.accent}
            />
          </Pressable>
        ) : null}
        {partner ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${partnerName} in Maps`}
            onPress={() => {
              tapHaptic();
              void Linking.openURL(`https://maps.google.com/?q=${partner.latitude},${partner.longitude}`);
            }}
            style={({ pressed }) => [styles.cornerBtn, pressed && styles.pressed]}
          >
            <Ionicons name="open-outline" size={14} color={colors.text} />
          </Pressable>
        ) : null}
      </View>

      {/* Clean frosted bottom live location strip */}
      <View style={styles.overlay}>
        <View style={styles.overlayTop}>
          <View style={styles.titleRow}>
            <View style={[styles.liveDot, partner && !partnerStale && styles.liveDotActive]} />
            <Text style={styles.headline} numberOfLines={1}>{headline}</Text>
          </View>
          <Text style={[styles.updated, partner && !partnerStale && styles.updatedActive]} numberOfLines={1}>
            {updatedLabel}
          </Text>
        </View>
        <View style={styles.overlayBottom}>
          <Text style={styles.place} numberOfLines={1}>{placeLabel}</Text>
          <Text style={styles.attribution}>© Esri · {zoom}× </Text>
        </View>
        {telemetry ? (
          <Text style={styles.telemetry} numberOfLines={1}>{telemetry}</Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    height: CARD_HEIGHT,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#0C1514',
    overflow: 'hidden',
    position: 'relative',
  },
  tile: {
    position: 'absolute',
    backgroundColor: '#0C1514',
  },
  overlayTile: {
    position: 'absolute',
  },
  mapTint: {
    ...StyleSheet.absoluteFillObject,
  },

  layerBar: {
    position: 'absolute',
    top: 12,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(10, 18, 17, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 16,
    padding: 3,
    gap: 2,
    overflow: 'hidden',
  },
  layerChip: {
    height: 26,
    paddingHorizontal: 10,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  layerChipActive: {
    backgroundColor: 'rgba(45, 212, 191, 0.18)',
  },
  layerText: {
    fontFamily: fontFamily.medium,
    fontSize: 11,
    fontWeight: '500',
    color: colors.textMuted,
  },
  layerTextActive: {
    color: colors.accent,
    fontWeight: '600',
  },

  emptyCard: {
    minHeight: 204,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 28,
    gap: 8,
  },
  emptyIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  emptySub: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 18.5,
    textAlign: 'center',
    maxWidth: 260,
  },

  cornerControls: {
    position: 'absolute',
    top: 12,
    right: 12,
    gap: 7,
  },
  cornerBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(10, 18, 17, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  disabledBtn: { opacity: 0.35 },
  pressed: { opacity: 0.72 },

  selfPinWrap: {
    position: 'absolute',
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(45, 212, 191, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selfPin: {
    width: 11,
    height: 11,
    borderRadius: 5.5,
    backgroundColor: '#F3F7F6',
    borderWidth: 2,
    borderColor: colors.accentDeep,
  },
  partnerPinRing: {
    position: 'absolute',
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2,
    borderColor: colors.accent,
    backgroundColor: '#0C1514',
    padding: 2,
    overflow: 'hidden',
  },
  partnerPinRingStale: {
    borderColor: colors.textSubtle,
  },
  partnerPinImg: {
    width: '100%',
    height: '100%',
    borderRadius: 19,
  },
  partnerPinFallback: {
    flex: 1,
    borderRadius: 19,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },

  overlay: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 12,
    backgroundColor: 'rgba(10, 18, 17, 0.90)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.11)',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 3,
    overflow: 'hidden',
  },
  overlayTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: colors.textSubtle,
  },
  liveDotActive: {
    backgroundColor: colors.accent,
  },
  headline: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.25,
    flexShrink: 1,
  },
  updated: {
    fontFamily: fontFamily.medium,
    color: colors.textSubtle,
    fontSize: 11.5,
    fontWeight: '500',
  },
  updatedActive: {
    color: colors.accent,
  },
  overlayBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  place: {
    fontFamily: fontFamily.regular,
    color: '#C7D6D1',
    fontSize: 13,
    flex: 1,
  },
  attribution: {
    fontFamily: fontFamily.regular,
    fontSize: 9.5,
    color: 'rgba(182, 199, 194, 0.55)',
  },
  telemetry: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 11.5,
    marginTop: 1,
  },

  midPill: {
    position: 'absolute',
    minWidth: 72,
    height: 24,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(10, 18, 17, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.44)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  midPillText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 11,
    fontWeight: '600',
  },

  skeletonCard: {
    height: CARD_HEIGHT,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 12,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  skeletonTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  skeletonControls: { gap: 7 },
  skeletonCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  skeletonLabel: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 12.5,
  },
  skeletonOverlay: {
    backgroundColor: 'rgba(10, 18, 17, 0.88)',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
});
