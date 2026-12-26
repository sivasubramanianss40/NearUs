import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors, fontFamily } from '@/theme/tokens';

type NearUsPreloaderProps = {
  ready?: boolean;
  minDurationMs?: number;
  onHidden?: () => void;
};

/**
 * Cinematic NearUs preloader inspired by assets/preloader-nearus.mp4:
 * Intertwining lime (#D8F36A) and teal (#2DD4BF) energy ribbons sweep from
 * opposite sides across an obsidian canvas and weave into the NearUs
 * double-pin heart icon before smoothly crossfading into Home.
 */
export function NearUsPreloader({
  ready = false,
  minDurationMs = 1400,
  onHidden,
}: NearUsPreloaderProps) {
  const reduced = useReducedMotion();

  const overlayOpacity = useRef(new Animated.Value(1)).current;
  const waveLeftX = useRef(new Animated.Value(reduced ? 0 : -140)).current;
  const waveRightX = useRef(new Animated.Value(reduced ? 0 : 140)).current;
  const waveOpacity = useRef(new Animated.Value(0)).current;
  const markOpacity = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const markScale = useRef(new Animated.Value(reduced ? 1 : 0.86)).current;
  const dotLeftScale = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const dotRightScale = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const glowScale = useRef(new Animated.Value(0.7)).current;
  const glowOpacity = useRef(new Animated.Value(0)).current;
  const wordOpacity = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const wordLift = useRef(new Animated.Value(reduced ? 0 : 8)).current;

  const minDoneRef = useRef(reduced);
  const fadingRef = useRef(false);
  const readyRef = useRef(ready);
  readyRef.current = ready;

  const tryExit = useRef(() => {
    if (fadingRef.current || !minDoneRef.current || !readyRef.current) return;
    fadingRef.current = true;
    Animated.timing(overlayOpacity, {
      toValue: 0,
      duration: reduced ? 120 : 340,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) onHidden?.();
    });
  }).current;

  useEffect(() => {
    if (reduced) {
      minDoneRef.current = true;
      tryExit();
      return;
    }

    const sequence = Animated.parallel([
      // Stage 1: Flowing lime & teal ribbon arcs sweep in from opposite edges
      Animated.sequence([
        Animated.timing(waveOpacity, {
          toValue: 0.92,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.delay(460),
        Animated.timing(waveOpacity, {
          toValue: 0,
          duration: 360,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
      Animated.timing(waveLeftX, {
        toValue: 0,
        duration: 740,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(waveRightX, {
        toValue: 0,
        duration: 740,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),

      // Stage 2: Exact NearUs interlocking heart mark weaves in & blooms
      Animated.sequence([
        Animated.delay(360),
        Animated.parallel([
          Animated.timing(markOpacity, {
            toValue: 1,
            duration: 360,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.spring(markScale, {
            toValue: 1,
            damping: 16,
            stiffness: 180,
            mass: 0.85,
            useNativeDriver: true,
          }),
        ]),
      ]),

      // Stage 3: Both soul dots settle inside their pins
      Animated.sequence([
        Animated.delay(580),
        Animated.parallel([
          Animated.spring(dotLeftScale, {
            toValue: 1,
            damping: 13,
            stiffness: 240,
            mass: 0.65,
            useNativeDriver: true,
          }),
          Animated.sequence([
            Animated.delay(70),
            Animated.spring(dotRightScale, {
              toValue: 1,
              damping: 13,
              stiffness: 240,
              mass: 0.65,
              useNativeDriver: true,
            }),
          ]),
        ]),
      ]),

      // Stage 4: Subtle cinematic radial bloom behind the unified icon
      Animated.sequence([
        Animated.delay(560),
        Animated.parallel([
          Animated.timing(glowOpacity, {
            toValue: 0.34,
            duration: 180,
            useNativeDriver: true,
          }),
          Animated.timing(glowScale, {
            toValue: 1.5,
            duration: 620,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]),
        Animated.timing(glowOpacity, {
          toValue: 0,
          duration: 300,
          useNativeDriver: true,
        }),
      ]),

      // Stage 5: Calm wordmark rise
      Animated.sequence([
        Animated.delay(540),
        Animated.parallel([
          Animated.timing(wordOpacity, {
            toValue: 1,
            duration: 380,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(wordLift, {
            toValue: 0,
            duration: 380,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]),
      ]),
    ]);

    sequence.start();

    const breatheTimer = setTimeout(() => {
      if (fadingRef.current) return;
      Animated.loop(
        Animated.sequence([
          Animated.timing(markScale, {
            toValue: 1.035,
            duration: 820,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(markScale, {
            toValue: 1,
            duration: 820,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      ).start();
    }, 1250);

    const minTimer = setTimeout(() => {
      minDoneRef.current = true;
      tryExit();
    }, minDurationMs);

    return () => {
      clearTimeout(breatheTimer);
      clearTimeout(minTimer);
      sequence.stop();
    };
  }, [
    reduced,
    minDurationMs,
    waveLeftX,
    waveRightX,
    waveOpacity,
    markOpacity,
    markScale,
    dotLeftScale,
    dotRightScale,
    glowScale,
    glowOpacity,
    wordOpacity,
    wordLift,
    tryExit,
  ]);

  useEffect(() => {
    if (ready) tryExit();
  }, [ready, tryExit]);

  return (
    <Animated.View
      style={[styles.overlay, { opacity: overlayOpacity }]}
      pointerEvents={ready ? 'none' : 'auto'}
    >
      <View style={styles.center}>
        <View style={styles.stage}>
          {/* Subtle atmospheric bloom */}
          <Animated.View
            style={[
              styles.glowHalo,
              {
                opacity: glowOpacity,
                transform: [{ scale: glowScale }],
              },
            ]}
          />

          {/* Flowing left lime ribbon stream (inspired by preloader-nearus.mp4) */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.ribbonLayer,
              { opacity: waveOpacity, transform: [{ translateX: waveLeftX }] },
            ]}
          >
            <Svg width={260} height={124} viewBox="0 0 260 124">
              <Path
                d="M-10 88 C32 34, 86 12, 126 52 C148 74, 162 96, 198 86"
                stroke="#D8F36A"
                strokeWidth={2.2}
                strokeLinecap="round"
                fill="none"
                opacity={0.92}
              />
              <Path
                d="M0 100 C44 46, 94 26, 134 62 C156 82, 174 98, 212 92"
                stroke="#D8F36A"
                strokeWidth={1.1}
                strokeLinecap="round"
                fill="none"
                opacity={0.48}
              />
            </Svg>
          </Animated.View>

          {/* Flowing right teal ribbon stream */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.ribbonLayer,
              { opacity: waveOpacity, transform: [{ translateX: waveRightX }] },
            ]}
          >
            <Svg width={260} height={124} viewBox="0 0 260 124">
              <Path
                d="M270 36 C228 90, 174 112, 134 72 C112 50, 98 28, 62 38"
                stroke="#2DD4BF"
                strokeWidth={2.2}
                strokeLinecap="round"
                fill="none"
                opacity={0.95}
              />
              <Path
                d="M260 24 C216 78, 166 98, 126 62 C104 42, 86 26, 48 32"
                stroke="#2DD4BF"
                strokeWidth={1.1}
                strokeLinecap="round"
                fill="none"
                opacity={0.48}
              />
            </Svg>
          </Animated.View>

          {/* Exact NearUs intertwining brand mark (ribbons + animated soul dots) */}
          <Animated.View
            style={[
              styles.markWrap,
              { opacity: markOpacity, transform: [{ scale: markScale }] },
            ]}
          >
            <Svg width={86} height={86} viewBox="0 0 1024 1024">
              <Path fill="#0F766E" d="M823.6 136.7 C823.6 136.7 845.6 147.1 855.5 153.5 C865.4 159.9 874.0 166.5 883.5 175.6 C892.9 184.6 904.4 197.5 912.7 208.3 C921.1 219.1 927.5 229.0 933.9 241.0 C940.4 253.1 947.0 268.3 951.7 281.3 C956.5 294.4 960.0 308.1 962.7 320.2 C965.4 332.2 967.1 340.7 968.2 354.2 C969.4 367.7 970.1 385.3 969.5 402.0 C968.8 418.7 967.2 437.9 964.3 455.6 C961.5 473.3 957.1 491.8 952.1 509.2 C947.1 526.6 940.6 544.8 933.9 560.9 C927.1 576.9 924.5 585.2 911.4 606.4 C898.4 627.7 871.2 675.7 854.8 689.7 C838.4 703.6 823.6 691.2 812.0 691.0 C800.4 690.8 793.0 690.2 784.5 688.5 C775.9 686.8 769.4 685.5 760.4 680.6 C751.4 675.8 735.5 664.7 730.0 659.0 C724.5 653.3 727.4 649.1 727.0 646.0 C726.7 642.9 728.0 640.0 728.0 640.0 L732.6 644.3 C732.6 644.3 732.8 647.2 737.7 642.7 C742.5 638.2 752.7 628.2 762.2 617.2 C771.6 606.2 785.6 588.7 794.9 575.9 C804.2 563.0 810.4 553.8 818.2 539.2 C826.1 524.7 835.6 506.4 842.5 487.6 C849.4 468.8 856.5 442.4 860.1 425.3 C863.7 408.2 863.9 397.4 864.4 384.0 C865.0 370.6 865.4 359.5 863.5 344.0 C861.6 328.5 857.0 304.7 853.0 290.0 C849.1 275.4 845.9 267.7 839.7 255.3 C833.6 242.9 824.6 226.9 816.0 215.0 C807.4 203.2 795.8 191.3 787.5 183.5 C779.2 175.7 772.4 169.1 765.6 167.6 C758.7 166.0 746.0 174.0 746.0 174.0 C746.0 174.0 745.3 173.1 745.4 171.8 C745.5 170.4 746.7 165.7 746.7 165.7 C746.7 165.7 752.6 165.9 755.3 164.3 C758.0 162.7 753.1 159.3 763.0 156.1 C773.0 152.8 805.9 146.7 815.5 144.5 C825.2 142.2 820.0 143.6 821.3 142.3 C822.6 141.0 823.6 136.7 823.6 136.7 Z"/>
              <Path fill="#0F766E" d="M189.0 140.1 C205.8 137.9 239.4 150.5 251.5 153.5 C263.7 156.5 260.6 156.5 262.8 158.2 C265.0 159.9 264.6 162.4 264.8 164.0 C265.0 165.6 264.0 168.0 264.0 168.0 C264.0 168.0 260.0 166.3 255.6 168.7 C251.2 171.0 245.2 175.0 237.4 182.4 C229.6 189.8 216.5 203.6 208.6 213.6 C200.8 223.6 195.7 231.9 189.9 242.9 C184.2 254.0 178.6 263.2 173.6 280.6 C168.6 297.9 161.9 328.4 159.7 348.0 C157.4 367.7 158.9 385.5 159.9 399.6 C160.8 413.8 161.3 417.9 165.3 433.9 C169.4 449.8 176.5 476.8 184.5 496.5 C192.5 516.2 201.8 534.1 213.8 553.2 C225.8 572.3 245.0 597.3 257.0 612.0 C268.9 626.8 280.8 637.3 286.3 642.8 C291.7 648.2 290.0 645.1 290.0 645.1 L296.0 640.0 C296.0 640.0 297.2 643.1 297.0 646.0 C296.7 648.9 298.3 652.8 294.5 657.5 C290.6 662.2 281.4 669.8 273.6 674.6 C265.9 679.4 256.7 683.8 247.5 686.5 C238.4 689.2 230.9 690.4 218.0 690.9 C205.1 691.5 186.1 702.8 169.2 689.7 C152.3 676.7 128.1 632.2 115.3 611.7 C102.6 591.1 99.2 583.0 91.8 565.3 C84.3 547.7 75.8 524.5 70.2 504.7 C64.6 485.0 60.4 462.3 57.7 445.5 C55.1 428.8 54.4 418.1 54.0 403.0 C53.6 387.9 54.3 367.7 55.4 354.0 C56.6 340.3 58.2 332.9 61.1 320.1 C64.1 307.3 69.5 288.2 73.6 276.5 C77.6 264.7 80.3 259.1 85.8 248.7 C91.2 238.3 99.3 224.1 106.7 213.6 C114.0 203.2 123.1 193.0 130.3 185.3 C137.4 177.6 140.4 174.5 150.1 167.0 C159.8 159.6 172.3 142.4 189.0 140.1 Z"/>
              <Path fill="#2DD4BF" d="M283.2 116.0 C299.0 115.7 314.5 116.4 332.9 120.1 C351.4 123.7 375.4 129.9 395.1 137.9 C414.8 146.0 433.6 155.5 452.4 168.7 C471.2 181.8 509.2 217.7 509.2 217.7 L518.0 214.0 C518.0 214.0 523.8 220.3 518.3 229.3 C512.7 238.4 494.7 254.9 484.2 269.2 C473.7 283.4 461.3 308.0 454.8 315.8 C448.3 323.5 444.7 316.3 444.7 316.3 C444.7 316.3 442.1 308.4 435.5 299.5 C428.8 290.7 416.1 274.7 404.5 262.5 C392.9 250.4 377.9 236.5 365.1 225.9 C352.3 215.2 345.6 208.8 326.9 198.1 C308.1 187.5 274.1 169.7 251.6 161.5 C229.1 153.3 201.3 151.3 190.5 148.4 C179.7 145.5 186.0 144.0 186.0 144.0 C186.0 144.0 187.6 140.7 196.0 137.1 C204.5 133.5 222.9 125.7 237.3 122.2 C251.6 118.7 267.5 116.4 283.2 116.0 Z"/>
              <Path fill="#2DD4BF" d="M569.2 310.2 C574.8 305.2 580.2 310.7 580.2 310.7 C580.2 310.7 572.8 300.5 582.1 320.9 C591.4 341.3 617.7 390.7 636.6 434.4 C655.5 478.2 680.7 550.4 696.8 586.1 C712.9 621.8 726.2 638.3 734.2 650.8 C742.2 663.3 737.2 656.9 745.2 661.8 C753.1 666.7 770.4 676.7 782.5 680.5 C794.5 684.3 806.9 684.9 818.0 685.0 C829.1 685.1 843.7 681.0 850.0 681.1 C856.3 681.2 856.2 685.7 856.2 685.7 C856.2 685.7 840.2 707.6 828.8 719.7 C817.3 731.9 804.2 744.8 786.6 759.5 C769.0 774.3 740.9 795.5 722.0 809.0 C703.2 822.6 689.8 831.1 672.5 841.5 C655.2 851.9 635.5 863.0 617.0 872.0 C598.5 881.0 570.7 892.5 560.4 896.1 C550.0 899.7 554.3 894.0 554.3 894.0 C554.3 894.0 567.0 845.6 570.5 825.8 C574.1 806.0 575.3 800.7 575.6 774.0 C576.0 747.3 574.8 693.1 572.7 664.0 C570.6 635.0 566.5 618.1 562.8 598.0 C559.1 578.0 557.1 566.8 550.2 542.7 C543.2 518.6 526.7 469.7 520.8 452.2 C514.8 434.8 514.3 436.8 514.3 436.8 L508.0 441.4 C508.0 441.4 506.8 436.8 507.1 432.0 C507.3 427.2 507.4 419.6 509.5 412.5 C511.7 405.4 514.0 400.8 520.0 389.0 C526.1 377.2 538.1 354.2 546.2 341.2 C554.3 328.2 563.5 315.2 569.2 310.2 Z"/>
              <Path fill="#2DD4BF" d="M291.7 644.7 L296.7 646.2 C296.7 646.2 297.6 657.1 294.9 662.0 C292.3 666.8 287.7 671.5 280.9 675.8 C274.0 680.2 265.6 685.3 253.5 688.5 C241.5 691.6 221.4 694.6 208.0 695.0 C194.6 695.4 178.8 692.0 172.1 690.8 C165.5 689.6 167.9 687.7 167.9 687.7 C167.9 687.7 168.2 681.8 176.1 681.2 C184.1 680.6 204.2 684.4 216.0 683.9 C227.8 683.5 237.8 681.8 247.6 678.5 C257.3 675.2 267.6 669.4 274.9 663.8 C282.1 658.3 291.7 644.7 291.7 644.7 Z"/>
              <Path fill="#D8F36A" d="M727.1 116.0 C744.8 116.2 772.0 119.4 788.1 122.7 C804.3 126.0 818.0 132.6 825.0 136.0 C831.9 139.4 830.2 143.4 830.2 143.4 C830.2 143.4 777.5 154.7 765.7 158.7 C753.9 162.7 767.1 162.7 758.5 167.6 C749.9 172.6 730.0 179.3 713.7 188.7 C697.4 198.2 673.7 214.3 659.8 224.8 C645.8 235.2 643.5 236.5 629.0 252.0 C614.6 267.6 584.8 303.4 572.2 319.1 C559.5 334.8 559.9 334.4 552.2 347.2 C544.5 359.9 537.4 367.4 525.3 396.3 C513.3 425.2 489.3 492.2 479.3 522.2 C469.4 552.2 469.1 558.7 465.0 578.0 C460.8 597.4 457.0 618.7 454.2 639.7 C451.4 660.7 449.1 682.9 448.0 705.2 C447.0 727.6 446.8 753.2 448.0 775.1 C449.2 797.0 452.1 819.3 455.2 838.0 C458.4 856.6 465.8 878.6 467.2 888.0 C468.5 897.4 463.5 894.8 463.5 894.8 C463.5 894.8 469.9 901.0 454.7 894.2 C439.6 887.4 399.6 869.3 371.7 853.3 C343.7 837.4 307.9 813.4 285.4 797.6 C262.9 781.8 251.6 772.1 235.4 757.6 C219.2 743.1 198.1 721.7 187.1 709.9 C176.1 698.1 168.7 686.0 168.7 686.0 C168.7 686.0 183.2 684.6 190.0 685.1 C196.8 685.5 202.9 688.5 210.1 688.7 C217.3 689.0 223.1 689.5 233.5 686.5 C244.0 683.5 264.3 675.8 273.6 670.6 C282.9 665.4 286.7 659.0 289.8 654.8 C292.9 650.7 287.4 653.9 292.3 645.2 C297.2 636.6 301.4 643.1 319.5 602.4 C337.6 561.8 381.5 446.8 402.1 399.0 C422.7 351.3 434.6 330.2 444.2 313.0 C453.7 295.8 454.2 303.1 459.8 294.9 C465.5 286.6 468.7 276.4 478.2 263.2 C487.7 249.9 503.7 229.4 517.7 214.7 C531.7 200.0 545.4 186.8 563.3 174.2 C581.1 161.7 606.4 147.4 625.8 138.8 C645.2 130.1 664.1 125.7 680.8 121.9 C697.5 118.2 709.4 115.9 727.1 116.0 Z"/>
            </Svg>

            {/* Left lime soul dot blooming cleanly inside left pin */}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.leftDotWrap,
                { transform: [{ scale: dotLeftScale }] },
              ]}
            >
              <Svg width={14} height={14} viewBox="0 0 14 14">
                <Circle cx={7} cy={7} r={6.4} fill="#D8F36A" />
              </Svg>
            </Animated.View>

            {/* Right teal soul dot blooming cleanly inside right pin */}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.rightDotWrap,
                { transform: [{ scale: dotRightScale }] },
              ]}
            >
              <Svg width={14} height={14} viewBox="0 0 14 14">
                <Circle cx={7} cy={7} r={6.4} fill="#2DD4BF" />
              </Svg>
            </Animated.View>
          </Animated.View>
        </View>

        <Animated.View
          style={[
            styles.copyWrap,
            { opacity: wordOpacity, transform: [{ translateY: wordLift }] },
          ]}
        >
          <Text style={styles.wordmark}>NearUs</Text>
          <Text style={styles.caption}>Closer, every day</Text>
        </Animated.View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#050A09',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
  },
  center: {
    alignItems: 'center',
    gap: 18,
  },
  stage: {
    width: 260,
    height: 124,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  glowHalo: {
    position: 'absolute',
    width: 82,
    height: 82,
    borderRadius: 41,
    backgroundColor: 'rgba(45, 212, 191, 0.22)',
  },
  ribbonLayer: {
    position: 'absolute',
    width: 260,
    height: 124,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markWrap: {
    width: 86,
    height: 86,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  leftDotWrap: {
    position: 'absolute',
    left: (275.2 / 1024) * 86 - 7,
    top: (386.8 / 1024) * 86 - 7,
    width: 14,
    height: 14,
  },
  rightDotWrap: {
    position: 'absolute',
    left: (748.0 / 1024) * 86 - 7,
    top: (386.8 / 1024) * 86 - 7,
    width: 14,
    height: 14,
  },
  copyWrap: {
    alignItems: 'center',
    gap: 4,
  },
  wordmark: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  caption: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 12.5,
    letterSpacing: 0.25,
  },
});
