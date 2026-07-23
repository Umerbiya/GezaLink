'use client';

import { useEffect, useRef } from 'react';

/**
 * Animated 3D dusk cityscape for the hero — buildings rise, windows light up,
 * and a glowing GezaLink map-pin pops in over the tallest tower (the brand
 * signature). Ported from the standalone Three.js scene and recolored to the
 * emerald brand + gold accent.
 *
 * `three` is loaded lazily inside the effect so it stays out of the initial
 * bundle. Falls back to the CSS gradient alone when WebGL is unavailable or the
 * scene throws, honors prefers-reduced-motion, and pauses when the tab hides.
 */
export function HeroCityscape() {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;

    let cancelled = false;
    let cleanup: (() => void) | undefined;

    const reveal = () => {
      requestAnimationFrame(() => {
        setTimeout(() => root.classList.add('is-loaded'), 150);
      });
    };

    const hasWebGL = () => {
      try {
        const c = document.createElement('canvas');
        return !!(window.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl')));
      } catch {
        return false;
      }
    };

    if (!hasWebGL()) {
      root.classList.add('no-webgl');
      reveal();
      return;
    }

    import('three')
      .then((THREE) => {
        if (cancelled) return;
        try {
          cleanup = initScene(THREE, root, canvas);
        } catch (err) {
          root.classList.add('no-webgl');
          if (typeof console !== 'undefined') console.error('Hero cityscape failed; showing gradient.', err);
        }
        reveal();
      })
      .catch(() => {
        root.classList.add('no-webgl');
        reveal();
      });

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);

  return (
    <div ref={rootRef} className="hero-city" aria-hidden="true">
      <canvas ref={canvasRef} className="hero-city__canvas" />
      <div className="hero-city__vignette" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Scene (returns a cleanup fn)
// ---------------------------------------------------------------------------

interface BuildingRec {
  mesh: import('three').Mesh;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  delay: number;
  riseDuration: number;
}

function initScene(
  THREE: typeof import('three'),
  root: HTMLDivElement,
  canvas: HTMLCanvasElement,
): () => void {
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isNarrow = window.matchMedia('(max-width: 720px)').matches;

  const CONFIG = {
    buildingCount: isNarrow ? 14 : 24,
    particleCount: prefersReducedMotion ? 0 : isNarrow ? 50 : 120,
    introDuration: prefersReducedMotion ? 0.5 : 2.6,
    windowsFadeStart: prefersReducedMotion ? 0.5 : 2.6,
    windowsFadeDuration: 1.3,
    orbitSpeed: prefersReducedMotion ? 0 : 0.028,
    fogColor: 0x125942, // emerald haze
    groundColor: 0x081311,
  };

  const clock = new THREE.Clock();
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(CONFIG.fogColor, 20, 52);

  const camera = new THREE.PerspectiveCamera(42, root.clientWidth / root.clientHeight || 1, 0.1, 200);
  const startCamPos = new THREE.Vector3(2, 13, 34);
  const restCamPos = new THREE.Vector3(4, 6.5, 21);
  const camTarget = new THREE.Vector3(1, 3.4, -2);
  camera.position.copy(startCamPos);
  camera.lookAt(camTarget);

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(root.clientWidth, root.clientHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  // Lights — emerald sky, warm-gold sun, emerald fill.
  const hemi = new THREE.HemisphereLight(0x2e8b6a, 0x101815, 0.7);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffe0b0, 1.9);
  sun.position.set(-18, 16, 12);
  sun.target.position.set(1, 0, -6);
  scene.add(sun.target);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 60;
  sun.shadow.camera.left = -26;
  sun.shadow.camera.right = 26;
  sun.shadow.camera.top = 26;
  sun.shadow.camera.bottom = -26;
  sun.shadow.bias = -0.0015;
  scene.add(sun);

  const fill = new THREE.DirectionalLight(0x2fa57d, 0.4);
  fill.position.set(14, 8, -10);
  scene.add(fill);

  // Ground.
  const groundGeo = new THREE.PlaneGeometry(140, 140);
  const groundMat = new THREE.MeshStandardMaterial({ color: CONFIG.groundColor, roughness: 0.95, metalness: 0.04 });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Buildings.
  const buildingPalette = [0x1c2823, 0x223029, 0x18221e, 0x283a32, 0x203028, 0x2a2e24];
  const buildingGeo = new THREE.BoxGeometry(1, 1, 1);
  const buildings: BuildingRec[] = [];
  const windowSlots: { x: number; y: number; z: number }[] = [];
  const buildingMats: import('three').Material[] = [];
  let heroBuildingIndex = 0;
  let heroBuildingHeight = 0;

  {
    const count = CONFIG.buildingCount;
    const placed: { x: number; z: number }[] = [];
    const minDist = 2.4;

    for (let i = 0; i < count; i++) {
      let x = 0;
      let z = 0;
      let tries = 0;
      let ok: boolean;
      do {
        x = (Math.random() - 0.42) * 30;
        z = -Math.random() * 20 + 2;
        ok = true;
        for (const p of placed) {
          const dx = p.x - x;
          const dz = p.z - z;
          if (Math.sqrt(dx * dx + dz * dz) < minDist) {
            ok = false;
            break;
          }
        }
        tries++;
      } while (!ok && tries < 20);
      placed.push({ x, z });

      const width = 1.4 + Math.random() * 2.0;
      const depth = 1.4 + Math.random() * 2.0;
      let height = 2.6 + Math.random() * 6.4;
      if (Math.random() < 0.18) height += Math.random() * 5;

      const color = buildingPalette[(Math.random() * buildingPalette.length) | 0];
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.08 });
      buildingMats.push(mat);
      const mesh = new THREE.Mesh(buildingGeo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.scale.set(width, 0.001, depth);
      mesh.position.set(x, 0.0005, z);
      scene.add(mesh);

      const delay = prefersReducedMotion ? 0 : Math.random() * 1.3;
      const riseDuration = prefersReducedMotion ? 0.01 : 0.9 + Math.random() * 0.6;
      buildings.push({ mesh, x, z, width, depth, height, delay, riseDuration });

      if (height > heroBuildingHeight && z < -6) {
        heroBuildingHeight = height;
        heroBuildingIndex = buildings.length - 1;
      }

      const cols = Math.max(1, Math.floor(width / 0.55));
      const rows = Math.max(1, Math.floor(height / 0.7));
      for (let cx = 0; cx < cols; cx++) {
        for (let ry = 0; ry < rows; ry++) {
          if (Math.random() > 0.42) continue;
          const wx = x - width / 2 + (cx + 0.5) * (width / cols);
          const wy = (ry + 0.6) * 0.7;
          if (wy > height - 0.3) continue;
          const wz = z + depth / 2 + 0.02;
          windowSlots.push({ x: wx, y: wy, z: wz });
        }
      }
    }

    if (heroBuildingHeight === 0) {
      let maxH = -1;
      let maxIdx = 0;
      buildings.forEach((b, bi) => {
        if (b.height > maxH) {
          maxH = b.height;
          maxIdx = bi;
        }
      });
      heroBuildingIndex = maxIdx;
      heroBuildingHeight = maxH;
    }
  }

  // Lit windows (warm gold).
  const windowGeo = new THREE.PlaneGeometry(0.34, 0.34);
  const windowMat = new THREE.MeshBasicMaterial({ color: 0xffc97a, transparent: true, opacity: 0, toneMapped: false });
  const windowMesh = new THREE.InstancedMesh(windowGeo, windowMat, Math.max(windowSlots.length, 1));
  windowMesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  windowSlots.forEach((slot, w) => {
    dummy.position.set(slot.x, slot.y, slot.z);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    windowMesh.setMatrixAt(w, dummy.matrix);
  });
  windowMesh.count = windowSlots.length;
  scene.add(windowMesh);

  // Glowing map-pin (emerald / brand).
  const heroB = buildings[heroBuildingIndex];
  const pinGroup = new THREE.Group();
  pinGroup.position.set(heroB.x, heroB.height, heroB.z);
  pinGroup.scale.set(0.001, 0.001, 0.001);
  scene.add(pinGroup);

  const pinMat = new THREE.MeshStandardMaterial({
    color: 0x22c08a,
    emissive: 0x22c08a,
    emissiveIntensity: 1.4,
    roughness: 0.3,
    metalness: 0.15,
  });
  const pinCone = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.62, 20), pinMat);
  pinCone.rotation.x = Math.PI;
  pinCone.position.y = 0.31;
  pinCone.castShadow = true;
  pinGroup.add(pinCone);

  const pinHead = new THREE.Mesh(new THREE.SphereGeometry(0.3, 20, 20), pinMat);
  pinHead.position.y = 0.78;
  pinHead.castShadow = true;
  pinGroup.add(pinHead);

  const ringMat1 = new THREE.MeshBasicMaterial({
    color: 0x22c08a,
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ringMat2 = ringMat1.clone();
  const ring1 = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 40), ringMat1);
  const ring2 = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 40), ringMat2);
  ring1.rotation.x = -Math.PI / 2;
  ring2.rotation.x = -Math.PI / 2;
  ring1.position.y = 0.02;
  ring2.position.y = 0.02;
  pinGroup.add(ring1, ring2);

  // Ambient particles (mint).
  let particles: import('three').Points | null = null;
  let particleTexture: import('three').Texture | null = null;
  const particleData: { speed: number; swaySpeed: number; swayAmp: number; phase: number; baseX: number }[] = [];

  if (CONFIG.particleCount > 0) {
    const makeParticleTexture = () => {
      const size = 64;
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const ctx = c.getContext('2d')!;
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0, 'rgba(210,245,225,1)');
      g.addColorStop(0.4, 'rgba(150,225,190,0.55)');
      g.addColorStop(1, 'rgba(150,225,190,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      return new THREE.CanvasTexture(c);
    };

    const pGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(CONFIG.particleCount * 3);
    for (let pi = 0; pi < CONFIG.particleCount; pi++) {
      const px = (Math.random() - 0.4) * 34;
      const py = Math.random() * 12;
      const pz = -Math.random() * 24 + 4;
      positions[pi * 3] = px;
      positions[pi * 3 + 1] = py;
      positions[pi * 3 + 2] = pz;
      particleData.push({
        speed: 0.25 + Math.random() * 0.5,
        swaySpeed: 0.4 + Math.random() * 0.6,
        swayAmp: 0.3 + Math.random() * 0.5,
        phase: Math.random() * Math.PI * 2,
        baseX: px,
      });
    }
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    particleTexture = makeParticleTexture();
    const pMat = new THREE.PointsMaterial({
      size: 0.16,
      map: particleTexture,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: 0x9fe8c8,
      sizeAttenuation: true,
    });
    particles = new THREE.Points(pGeo, pMat);
    scene.add(particles);
  }

  // Pointer parallax.
  const pointer = { x: 0, y: 0 };
  const pointerTarget = { x: 0, y: 0 };
  const allowParallax = !prefersReducedMotion && !('ontouchstart' in window);
  const onMouseMove = (e: MouseEvent) => {
    pointerTarget.x = e.clientX / window.innerWidth - 0.5;
    pointerTarget.y = e.clientY / window.innerHeight - 0.5;
  };
  if (allowParallax) window.addEventListener('mousemove', onMouseMove);

  const onResize = () => {
    const w = root.clientWidth;
    const h = root.clientHeight;
    if (w === 0 || h === 0) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  };
  window.addEventListener('resize', onResize);

  const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
  const easeOutBack = (t: number) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

  let elapsedTotal = 0;
  const idleAngleStart = Math.atan2(restCamPos.x - camTarget.x, restCamPos.z - camTarget.z);
  const restRadius = Math.sqrt(Math.pow(restCamPos.x - camTarget.x, 2) + Math.pow(restCamPos.z - camTarget.z, 2));
  const restY = restCamPos.y;
  let running = true;
  let rafId = 0;

  const animate = () => {
    rafId = requestAnimationFrame(animate);
    if (!running) return;

    const delta = Math.min(clock.getDelta(), 0.1);
    elapsedTotal += delta;

    if (allowParallax) {
      pointer.x = lerp(pointer.x, pointerTarget.x, delta * 2.2);
      pointer.y = lerp(pointer.y, pointerTarget.y, delta * 2.2);
    }

    for (const b of buildings) {
      const t = clamp01((elapsedTotal - b.delay) / b.riseDuration);
      const h = Math.max(b.height * easeOutCubic(t), 0.001);
      b.mesh.scale.y = h;
      b.mesh.position.y = h / 2;
    }

    const wt = clamp01((elapsedTotal - CONFIG.windowsFadeStart) / CONFIG.windowsFadeDuration);
    windowMat.opacity = easeOutCubic(wt) * 0.92;

    const pinPopStart = CONFIG.windowsFadeStart + 0.1;
    const pinT = clamp01((elapsedTotal - pinPopStart) / 0.6);
    const pinScale = Math.max(easeOutBack(pinT), 0.001);
    pinGroup.scale.set(pinScale, pinScale, pinScale);

    if (pinT >= 1) {
      const pulse = prefersReducedMotion ? 0 : Math.sin(elapsedTotal * 2.4) * 0.35;
      pinMat.emissiveIntensity = 1.35 + pulse;
      pinHead.position.y = 0.78 + (prefersReducedMotion ? 0 : Math.sin(elapsedTotal * 1.7) * 0.05);

      if (!prefersReducedMotion) {
        const ringCycle = 2.2;
        const r1p = ((elapsedTotal - pinPopStart) % ringCycle) / ringCycle;
        const r2p = ((elapsedTotal - pinPopStart + ringCycle * 0.5) % ringCycle) / ringCycle;
        ring1.scale.setScalar(lerp(0.5, 2.6, r1p));
        ringMat1.opacity = (1 - r1p) * 0.5;
        ring2.scale.setScalar(lerp(0.5, 2.6, r2p));
        ringMat2.opacity = (1 - r2p) * 0.5;
      } else {
        ringMat1.opacity = 0.18;
        ringMat2.opacity = 0;
        ring1.scale.setScalar(1);
      }
    }

    if (particles) {
      const posAttr = particles.geometry.attributes.position as import('three').BufferAttribute;
      for (let pj = 0; pj < particleData.length; pj++) {
        const d = particleData[pj];
        let y = posAttr.getY(pj) + d.speed * delta;
        if (y > 13) y = 0;
        const x = d.baseX + Math.sin(elapsedTotal * d.swaySpeed + d.phase) * d.swayAmp;
        posAttr.setXY(pj, x, y);
      }
      posAttr.needsUpdate = true;
    }

    if (elapsedTotal < CONFIG.introDuration) {
      const ct = easeOutCubic(clamp01(elapsedTotal / CONFIG.introDuration));
      camera.position.lerpVectors(startCamPos, restCamPos, ct);
    } else {
      const idleT = elapsedTotal - CONFIG.introDuration;
      const angle = idleAngleStart + idleT * CONFIG.orbitSpeed;
      const px = camTarget.x + Math.sin(angle) * restRadius;
      const pz = camTarget.z + Math.cos(angle) * restRadius;
      const py = restY + Math.sin(idleT * 0.25) * 0.35;
      camera.position.set(px, py, pz);
      if (allowParallax) {
        camera.position.x += pointer.x * 1.4;
        camera.position.y += -pointer.y * 0.7;
      }
    }
    camera.lookAt(camTarget);

    renderer.render(scene, camera);
  };

  const onVisibility = () => {
    if (document.hidden) {
      running = false;
    } else if (!running) {
      running = true;
      clock.getDelta();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  onResize();
  rafId = requestAnimationFrame(animate);

  return () => {
    cancelAnimationFrame(rafId);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('visibilitychange', onVisibility);
    renderer.dispose();
    buildingGeo.dispose();
    groundGeo.dispose();
    groundMat.dispose();
    windowGeo.dispose();
    windowMat.dispose();
    windowMesh.dispose();
    ringMat1.dispose();
    ringMat2.dispose();
    ring1.geometry.dispose();
    ring2.geometry.dispose();
    pinMat.dispose();
    pinCone.geometry.dispose();
    pinHead.geometry.dispose();
    buildingMats.forEach((m) => m.dispose());
    particles?.geometry.dispose();
    (particles?.material as import('three').Material | undefined)?.dispose?.();
    particleTexture?.dispose();
  };
}
