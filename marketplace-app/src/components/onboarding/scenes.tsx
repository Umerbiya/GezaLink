import { KeyRound, MapPin, ScanEye, Sofa, Sparkles } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Animated, Easing, View, type ViewStyle } from 'react-native';

import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * ────────────────────────────────────────────────────────────────────────────
 *  Gezalink onboarding — "faux-3D" scenes
 * ────────────────────────────────────────────────────────────────────────────
 *  These scenes fake depth with the React Native `Animated` API using only
 *  transform + opacity on the native driver (perspective / rotateY / rotateX /
 *  translateY / scale). That's the ONLY animation path proven stable in Expo Go
 *  on this project — real WebGL (expo-gl / @react-three/fiber) and Reanimated
 *  layout/scroll worklets have hard-crashed Expo Go here before.
 *
 *  ➜ UPGRADING TO REAL 3D LATER (dev build / EAS only):
 *    Each scene below is a self-contained component. To swap in a real model,
 *    replace the body of a *Scene component with an R3F canvas, e.g.
 *
 *      import { Canvas } from '@react-three/fiber/native';
 *      import { useGLTF } from '@react-three/drei/native';
 *      // const { scene } = useGLTF(require('@/assets/models/house.glb'));
 *      return (
 *        <Canvas camera={{ position: [0, 1.5, 4], fov: 45 }}>
 *          <ambientLight intensity={0.6} />
 *          <directionalLight position={[3, 5, 2]} intensity={1.1} />
 *          <primitive object={scene} />   // ← your house.glb / room.glb / keys.glb
 *        </Canvas>
 *      );
 *
 *    Keep the same component signature so `onboarding.tsx` doesn't change, and
 *    gate the import behind an Expo-Go check (see the app's notes on native
 *    modules) so it never loads under Expo Go.
 * ────────────────────────────────────────────────────────────────────────────
 */

/** Seamless 0→1→0 ambient loop value (native-driver friendly). */
function useLoopValue(duration: number, delay = 0) {
  const [value] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const anim = Animated.loop(
      Animated.timing(value, {
        toValue: 1,
        duration,
        delay,
        easing: Easing.inOut(Easing.sin),
        useNativeDriver: true,
      }),
    );
    anim.start();
    return () => anim.stop();
  }, [value, duration, delay]);
  return value;
}

interface FloatProps {
  children: React.ReactNode;
  /** Vertical bob in px. */
  amplitude?: number;
  /** Full cycle time in ms. */
  duration?: number;
  delay?: number;
  /** Degrees of left/right rotateY sway (0 = none). Adds perspective for depth. */
  sway?: number;
  style?: ViewStyle;
}

/**
 * Ambient float wrapper: bobs vertically and (optionally) sways in Y with
 * perspective, so flat shapes read as dimensional objects hovering in space.
 * Vary `duration`/`delay`/`amplitude` across layers to create parallax depth.
 */
function Float({ children, amplitude = 10, duration = 3200, delay = 0, sway = 0, style }: FloatProps) {
  const t = useLoopValue(duration, delay);
  const translateY = t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, -amplitude, 0] });
  const rotateY = t.interpolate({
    inputRange: [0, 0.25, 0.5, 0.75, 1],
    outputRange: [`0deg`, `${sway}deg`, `0deg`, `-${sway}deg`, `0deg`],
  });
  const transform: ViewStyle['transform'] =
    sway > 0
      ? [{ perspective: 900 }, { translateY }, { rotateY }]
      : [{ perspective: 900 }, { translateY }];
  return <Animated.View style={[style, { transform }]}>{children}</Animated.View>;
}

/** Soft radial-ish glow disc behind the hero object; gently breathes. */
function Glow({ color, size = 240, delay = 0 }: { color: string; size?: number; delay?: number }) {
  const t = useLoopValue(4200, delay);
  const opacity = t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.35, 0.6, 0.35] });
  const scale = t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.92, 1.06, 0.92] });
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: color,
        opacity,
        transform: [{ scale }],
      }}
    />
  );
}

/** Grounding contact shadow that tightens as the hero rises — a cheap depth cue. */
function GroundShadow({ hero, color }: { hero: Animated.Value; color: string }) {
  const scaleX = hero.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 0.8, 1] });
  const opacity = hero.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.22, 0.12, 0.22] });
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        bottom: 24,
        width: 150,
        height: 20,
        borderRadius: 10,
        backgroundColor: color,
        opacity,
        transform: [{ scaleX }],
      }}
    />
  );
}

/** Small triangle (used for the roof pitch). RN triangles = a zero-size bordered box. */
function Triangle({ base, height, color }: { base: number; height: number; color: string }) {
  return (
    <View
      style={{
        width: 0,
        height: 0,
        borderLeftWidth: base / 2,
        borderRightWidth: base / 2,
        borderBottomWidth: height,
        borderLeftColor: 'transparent',
        borderRightColor: 'transparent',
        borderBottomColor: color,
      }}
    />
  );
}

const STAGE = 'h-72 w-full items-center justify-center';

/**
 * STEP 1 — "Find Your Dream Home"
 * A composed, dimensional house (pitched roof + body + door/windows) hovering
 * over a contact shadow, with a floating location pin at a different depth.
 * ➜ Drop-in point for `house.glb` — replace this component's return with an R3F Canvas.
 */
export function HouseScene() {
  const colors = useThemeColors();
  const hero = useLoopValue(3600);
  const heroY = hero.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, -12, 0] });
  const heroSway = hero.interpolate({
    inputRange: [0, 0.25, 0.5, 0.75, 1],
    outputRange: [`0deg`, `4deg`, `0deg`, `-4deg`, `0deg`],
  });

  return (
    <View className={STAGE}>
      <Glow color={colors.brand.light} size={260} />
      <GroundShadow hero={hero} color={colors.ink.DEFAULT} />

      {/* Floating location pin — bobs faster/higher than the house for parallax. */}
      <Float amplitude={14} duration={2600} style={{ position: 'absolute', top: 18 }}>
        <View
          className="items-center justify-center rounded-full"
          style={{
            width: 52,
            height: 52,
            backgroundColor: colors.brand.primary,
            shadowColor: colors.brand.dark,
            shadowOpacity: 0.35,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 8 },
            elevation: 8,
          }}
        >
          <MapPin size={26} color={colors.white} strokeWidth={2.4} />
        </View>
      </Float>

      {/* The house group: bob + gentle Y sway, with perspective for a 3D read. */}
      <Animated.View
        style={{
          alignItems: 'center',
          transform: [{ perspective: 900 }, { translateY: heroY }, { rotateY: heroSway }],
        }}
      >
        {/* Roof */}
        <View style={{ zIndex: 2 }}>
          <Triangle base={168} height={70} color={colors.brand.primary} />
        </View>
        {/* Body */}
        <View
          className="items-center justify-center rounded-2xl"
          style={{
            width: 148,
            height: 108,
            marginTop: -6,
            backgroundColor: colors.card.bg,
            borderWidth: 1,
            borderColor: colors.card.border,
            shadowColor: colors.ink.DEFAULT,
            shadowOpacity: 0.12,
            shadowRadius: 18,
            shadowOffset: { width: 0, height: 12 },
            elevation: 10,
          }}
        >
          {/* Windows */}
          <View className="flex-row gap-4" style={{ marginBottom: 10 }}>
            {[0, 1].map((i) => (
              <View
                key={i}
                className="rounded-md"
                style={{ width: 30, height: 30, backgroundColor: colors.brand.light }}
              />
            ))}
          </View>
          {/* Door */}
          <View
            className="rounded-t-lg"
            style={{ width: 34, height: 40, backgroundColor: colors.brand.primary }}
          />
        </View>
      </Animated.View>

      <Sparkle colors={colors} top={54} right={44} delay={0} />
      <Sparkle colors={colors} top={150} left={38} delay={900} size={16} />
    </View>
  );
}

/**
 * STEP 2 — "Immersive Virtual Tours"
 * A room frame (back wall + floor in perspective) with furniture floating at
 * staggered depths and a rotating 360°/scan badge — evokes a live virtual tour.
 * ➜ Drop-in point for `room.glb` / floating furniture models.
 */
export function RoomScene() {
  const colors = useThemeColors();
  const spin = useLoopValue(6000);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: [`0deg`, `360deg`] });

  return (
    <View className={STAGE}>
      <Glow color={colors.brand.light} size={260} />

      {/* Room shell — tilted back on X for a one-point-perspective interior. */}
      <View
        style={{
          transform: [{ perspective: 800 }, { rotateX: `18deg` }],
        }}
      >
        <View
          className="items-center justify-end rounded-2xl overflow-hidden"
          style={{
            width: 210,
            height: 150,
            backgroundColor: colors.brand.tint,
            borderWidth: 1,
            borderColor: colors.card.border,
          }}
        >
          {/* Floor plane */}
          <View style={{ width: '100%', height: 46, backgroundColor: colors.brand.light }} />
        </View>
      </View>

      {/* Floating furniture — each layer bobs on its own clock for parallax depth. */}
      <Float amplitude={9} duration={3000} style={{ position: 'absolute', bottom: 70, left: 74 }}>
        <View
          className="items-center justify-center rounded-xl"
          style={{
            width: 64,
            height: 40,
            backgroundColor: colors.brand.primary,
            shadowColor: colors.brand.dark,
            shadowOpacity: 0.3,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 8 },
            elevation: 8,
          }}
        >
          <Sofa size={26} color={colors.white} strokeWidth={2.2} />
        </View>
      </Float>

      {/* Rotating 360° tour badge — the "immersive" hook. */}
      <Float amplitude={12} duration={2600} delay={300} style={{ position: 'absolute', top: 40, right: 46 }}>
        <Animated.View
          className="items-center justify-center rounded-full"
          style={{
            width: 56,
            height: 56,
            backgroundColor: colors.card.bg,
            borderWidth: 2,
            borderColor: colors.brand.primary,
            borderStyle: 'dashed',
            transform: [{ rotate }],
            shadowColor: colors.ink.DEFAULT,
            shadowOpacity: 0.15,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 8 },
            elevation: 8,
          }}
        >
          <ScanEye size={26} color={colors.brand.primary} strokeWidth={2.2} />
        </Animated.View>
      </Float>

      <Sparkle colors={colors} top={40} left={44} delay={600} />
    </View>
  );
}

/**
 * STEP 3 — "Secure Your Keys"
 * A padlock (shackle + body + keyhole) with a key rotating as if turning in the
 * lock, wrapped in a pulsing "secured" ring.
 * ➜ Drop-in point for `keys.glb` / an animated lock model.
 */
export function KeysScene() {
  const colors = useThemeColors();
  const turn = useLoopValue(3400);
  // Key eases in toward the lock and turns ~25°, then relaxes — a "locking" beat.
  const keyRotate = turn.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [`-8deg`, `25deg`, `-8deg`],
  });
  const keyX = turn.interpolate({ inputRange: [0, 0.5, 1], outputRange: [6, -2, 6] });

  const ring = useLoopValue(2600);
  const ringOpacity = ring.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.15, 0.5, 0.15] });
  const ringScale = ring.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.9, 1.12, 0.9] });

  return (
    <View className={STAGE}>
      <Glow color={colors.brand.light} size={240} />

      {/* Pulsing "secured" ring behind the lock. */}
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          width: 180,
          height: 180,
          borderRadius: 90,
          borderWidth: 3,
          borderColor: colors.brand.primary,
          opacity: ringOpacity,
          transform: [{ scale: ringScale }],
        }}
      />

      <Float amplitude={10} duration={3600} sway={5}>
        {/* Padlock */}
        <View className="items-center">
          {/* Shackle — a thick arc faked with a rounded top-only border ring. */}
          <View
            style={{
              width: 56,
              height: 48,
              borderTopLeftRadius: 28,
              borderTopRightRadius: 28,
              borderWidth: 10,
              borderBottomWidth: 0,
              borderColor: colors.gold,
              marginBottom: -6,
            }}
          />
          {/* Body */}
          <View
            className="items-center justify-center rounded-2xl"
            style={{
              width: 96,
              height: 82,
              backgroundColor: colors.brand.primary,
              shadowColor: colors.brand.dark,
              shadowOpacity: 0.35,
              shadowRadius: 16,
              shadowOffset: { width: 0, height: 12 },
              elevation: 10,
            }}
          >
            {/* Keyhole */}
            <View className="items-center">
              <View
                className="rounded-full"
                style={{ width: 16, height: 16, backgroundColor: colors.brand.dark }}
              />
              <View
                style={{
                  width: 8,
                  height: 16,
                  marginTop: -2,
                  backgroundColor: colors.brand.dark,
                  borderBottomLeftRadius: 3,
                  borderBottomRightRadius: 3,
                }}
              />
            </View>
          </View>
        </View>
      </Float>

      {/* The key — turns toward the lock. */}
      <Animated.View
        style={{
          position: 'absolute',
          right: 66,
          bottom: 78,
          transform: [{ translateX: keyX }, { rotate: keyRotate }],
        }}
      >
        <View
          className="items-center justify-center rounded-full"
          style={{
            width: 48,
            height: 48,
            backgroundColor: colors.card.bg,
            borderWidth: 2,
            borderColor: colors.gold,
            shadowColor: colors.ink.DEFAULT,
            shadowOpacity: 0.18,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 6 },
            elevation: 8,
          }}
        >
          <KeyRound size={26} color={colors.gold} strokeWidth={2.4} />
        </View>
      </Animated.View>

      <Sparkle colors={colors} top={44} left={50} delay={0} />
      <Sparkle colors={colors} top={70} right={48} delay={800} size={16} />
    </View>
  );
}

/** Twinkling accent sparkle — pure opacity/scale, positioned by the caller. */
function Sparkle({
  colors,
  size = 20,
  delay = 0,
  top,
  left,
  right,
}: {
  colors: ReturnType<typeof useThemeColors>;
  size?: number;
  delay?: number;
  top?: number;
  left?: number;
  right?: number;
}) {
  const t = useLoopValue(2200, delay);
  const opacity = t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.2, 1, 0.2] });
  const scale = t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.7, 1, 0.7] });
  return (
    <Animated.View
      pointerEvents="none"
      style={{ position: 'absolute', top, left, right, opacity, transform: [{ scale }] }}
    >
      <Sparkles size={size} color={colors.gold} strokeWidth={2.2} />
    </Animated.View>
  );
}
