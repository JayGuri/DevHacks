import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { NodeInfo, RunEvent, UpdateEvent } from "../api";
import { sampleDigits } from "../node/DrawPad";

/*
 * The 3D view of a run. Each device is a toy robot; each update is a parcel it throws at the shared
 * model in the middle. Everything that happens here was a real event in the run.
 */

const FLIGHT = 0.95; // seconds a parcel is in the air
const SHIELD = 2.75; // radius
const HITS = 6; // ripples the shield can show at once
const SHARDS = 180;
const GRID = 28; // the digit in the middle, in blocks
const CORE = new THREE.Vector3(0, 3.35, 0);

const MINT = new THREE.Color("#19c98b");
const CORAL = new THREE.Color("#ff4f43");
const AMBER = new THREE.Color("#ffb629");
const BLUE = new THREE.Color("#2f6df6");
const SHELLS = ["#fff1d9", "#5bb8ff", "#ffc93c", "#6fdcaa"].map((c) => new THREE.Color(c));
const GREY = new THREE.Color("#8b97a5");

export type Chapter = "overview" | "data" | "lie" | "result" | "join" | "run";
export interface Stage {
  nodes(nodes: NodeInfo[]): void;
  play(event: RunEvent): void;
  accuracy(protectedModel: number, unprotected: number | null): void;
  symbol(pixels: ArrayLike<number>): void;
  chapter(chapter: Chapter): void;
  options(o: { dark: boolean; shield: boolean; selected: string | null; still: boolean; shift: number; drop: number; paused: boolean }): void;
  /** Confetti, for a run that worked. */
  cheer(): void;
  /** Tickle a robot. */
  poke(id: string): void;
  at(x: number, y: number): string | null;
  /** Where labels go, in pixels: a device's head, or one of the two models. */
  place(what: string): { x: number; y: number } | null;
  resize(width: number, height: number): void;
  dispose(): void;
}

/** Height of something dropped from above, `age` seconds after letting go: it falls, then bounces twice. */
const falling = (age: number) => {
  if (age <= 0) return 13;
  if (age < 0.5) return 13 * (1 - (age / 0.5) ** 2);
  age -= 0.5;
  for (const [length, height] of [[0.42, 1.3], [0.26, 0.35]]) {
    if (age < length) return height * 4 * (age / length) * (1 - age / length);
    age -= length;
  }
  return 0;
};
/** Grows past its size and settles back. */
const spring = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2);
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
/** Move towards a target at a rate that does not depend on the frame rate. */
const damp = (from: number, to: number, speed: number, dt: number) => to + (from - to) * Math.exp(-speed * dt);

function glowTexture() {
  const canvas = Object.assign(document.createElement("canvas"), { width: 64, height: 64 });
  const g = canvas.getContext("2d")!;
  const light = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  light.addColorStop(0, "#fff");
  light.addColorStop(0.3, "#ffffff90");
  light.addColorStop(1, "#ffffff00");
  g.fillStyle = light;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

type Look = "plain" | "happy" | "blink" | "dizzy";
type Mood = "calm" | "sleepy" | "evil" | "live" | "out";

/** The screen a robot has for a face. */
function faceTexture(mood: Mood, look: Look) {
  const happy = look === "happy";
  const canvas = Object.assign(document.createElement("canvas"), { width: 256, height: 192 });
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#0b1a30";
  g.fillRect(0, 0, 256, 192);
  const ink = { calm: "#7ff3cf", sleepy: "#ffd27a", evil: "#ff6a5e", live: "#8fc0ff", out: "#7a8798" }[mood];
  g.strokeStyle = g.fillStyle = ink;
  g.lineWidth = 13;
  g.lineCap = "round";
  g.shadowColor = ink;
  g.shadowBlur = 16;
  const line = (...p: number[]) => { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
  for (const [x, side] of [[78, 1], [178, -1]]) {
    if (mood === "out" || look === "dizzy") { line(x - 16, 62, x + 16, 94); line(x + 16, 62, x - 16, 94); continue; }
    if ((mood === "sleepy" && !happy) || look === "blink") { line(x - 20, 82, x + 20, 82); continue; }
    if (happy && mood !== "evil") { g.beginPath(); g.arc(x, 88, 20, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); continue; }
    g.beginPath(); g.ellipse(x, 84, 14, 21, 0, 0, 7); g.fill();
    if (mood === "evil") { g.lineWidth = 12; line(x - 28, 48 - side * 4 + (side > 0 ? 0 : 14), x + 28, 48 + side * 4 + (side > 0 ? 14 : 0)); g.lineWidth = 13; }
  }
  g.beginPath();
  if (look === "dizzy") { g.ellipse(128, 142, 15, 12, 0, 0, 7); g.stroke(); }
  else if (mood === "evil") { line(88, 146, 108, 132, 128, 146, 148, 132, 168, 146); }
  else if (mood === "out") line(100, 144, 156, 144);
  else { g.arc(128, happy ? 116 : 122, happy ? 34 : 24, Math.PI * 0.15, Math.PI * 0.85); g.stroke(); }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function numberTexture(text: string) {
  const canvas = Object.assign(document.createElement("canvas"), { width: 128, height: 64 });
  const g = canvas.getContext("2d")!;
  g.font = "700 50px 'Bricolage Grotesque Variable', sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "#10243e";
  g.fillText(text, 64, 35);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

interface Robot {
  id: string; mood: Mood; group: THREE.Group; body: THREE.Group; shell: THREE.MeshStandardMaterial; screen: THREE.MeshBasicMaterial;
  bulb: THREE.Mesh; home: THREE.Vector3; hop: number; shake: number; happy: number; phase: number; size: number;
  arms: THREE.Mesh[]; look: Look; at: THREE.Vector3; born: number; spin: number;
}
interface Parcel { mesh: THREE.Mesh; glow: THREE.Sprite; trail: THREE.Sprite[]; from: THREE.Vector3; t: number; event: UpdateEvent | null; colour: THREE.Color }

const SHIELD_SHADER = {
  vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vP;
    void main(){ vP = position; vec4 m = modelViewMatrix * vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-m.xyz); gl_Position = projectionMatrix*m; }`,
  fragmentShader: `uniform float time; uniform vec4 hits[${HITS}]; uniform float strength; uniform vec3 tint; uniform float base; varying vec3 vN; varying vec3 vV; varying vec3 vP;
    void main(){
      float rim = pow(1. - abs(dot(vN, vV)), 3.2);
      vec3 colour = tint; float a = rim * .55 + base;
      for (int i = 0; i < ${HITS}; i++) {
        float age = time - hits[i].w; if (age < 0. || age > 1.3) continue;
        float d = acos(clamp(dot(normalize(vP), hits[i].xyz), -1., 1.));
        float ring = smoothstep(.17, 0., abs(d - age * 1.7)) * (1. - age / 1.3);
        float flash = smoothstep(.5, 0., d) * smoothstep(.35, 0., age);
        float k = clamp(ring + flash, 0., 1.); colour = mix(colour, vec3(1., .22, .16), k); a += k * .85;
      }
      gl_FragColor = vec4(colour, clamp(a, 0., .92) * strength);
    }`,
};

/** Drawing this without graphics hardware takes most of a second per frame. Chrome does not refuse, so ask. */
function hasGraphics() {
  const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
  const info = gl?.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl?.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return gl !== null && !/swiftshader|llvmpipe|software|basic render/i.test(name);
}

/** Throws if this machine can't draw the scene. Calls `tooSlow` if it turns out to struggle anyway. */
export function createStage(canvas: HTMLCanvasElement, tooSlow: () => void): Stage {
  if (!hasGraphics()) throw new Error("No graphics hardware");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, failIfMajorPerformanceCaveat: true, powerPreference: "high-performance" });
  let density = Math.min(devicePixelRatio, 2);
  renderer.setPixelRatio(density);
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 90);
  const maker = new THREE.PMREMGenerator(renderer);
  const room = maker.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = room.texture;
  maker.dispose();

  const sun = new THREE.DirectionalLight("#fff1d8", 2.4);
  sun.position.set(7, 14, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: 1, far: 40 });
  sun.shadow.radius = 6;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  const coreLight = new THREE.PointLight("#5aa2ff", 0, 14, 1.6);
  coreLight.position.copy(CORE).z += 1.4;
  scene.add(sun, coreLight);

  // -- the island everyone stands on --
  const standard = (color: THREE.ColorRepresentation, roughness = 0.42, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });
  const floorPaint = standard("#ffffff", 0.7);
  const edgePaint = standard("#ffc83d", 0.4);
  const railPaint = new THREE.MeshBasicMaterial({ color: "#b9d3e6" });
  const island = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(8.9, 8.9, 0.5, 96), floorPaint);
  floor.position.y = -0.25;
  floor.receiveShadow = true;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(8.9, 0.19, 16, 128).rotateX(Math.PI / 2), edgePaint);
  rim.position.y = -0.08;
  const under = new THREE.Mesh(new THREE.CylinderGeometry(8.7, 5.2, 1.7, 96), standard("#2f6df6", 0.5));
  under.position.y = -1.3;
  island.add(floor, rim, under);
  for (const r of [3.1, 5.05]) {
    const rail = new THREE.Mesh(new THREE.RingGeometry(r - 0.035, r + 0.035, 96).rotateX(-Math.PI / 2), railPaint);
    rail.position.y = 0.012;
    island.add(rail);
  }
  scene.add(island);

  // -- clouds by day, stars by night --
  const cloudPaint = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1, transparent: true, emissive: "#cfe6fb", emissiveIntensity: 0.45 });
  const puff = new THREE.SphereGeometry(1, 20, 14);
  const clouds = Array.from({ length: 9 }, (_, i) => {
    const cloud = new THREE.Group();
    for (const [x, y, s] of [[-1.25, 0, 0.75], [0, 0.28, 1.1], [1.3, 0.02, 0.8], [2.1, -0.12, 0.5]]) {
      const ball = new THREE.Mesh(puff, cloudPaint);
      ball.position.set(x, y, 0);
      ball.scale.set(s, s * 0.78, s * 0.7);
      cloud.add(ball);
    }
    cloud.scale.setScalar(0.7 + ((i * 37) % 10) / 14);
    cloud.userData = { angle: Math.PI + (i - 4) * 0.42, far: 19 + ((i * 53) % 9), y: -2.5 + ((i * 71) % 10) };
    scene.add(cloud);
    return cloud;
  });
  const starPlaces = new Float32Array(420 * 3);
  for (let i = 0; i < 420; i++) new THREE.Vector3().setFromSphericalCoords(42, Math.acos(0.95 - Math.random() * 1.35), Math.random() * Math.PI * 2).toArray(starPlaces, i * 3);
  const starPaint = new THREE.PointsMaterial({ color: "#dcebff", size: 2, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false });
  const stars = new THREE.Points(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(starPlaces, 3)), starPaint);
  scene.add(stars);

  // -- the two models --
  const block = new RoundedBoxGeometry(1, 1, 1, 2, 0.16);
  const makeModel = (tint: string) => {
    const group = new THREE.Group();
    const blocks = new THREE.InstancedMesh(block, new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.05, emissive: tint, emissiveIntensity: 0.2 }), GRID * GRID);
    blocks.frustumCulled = false;
    for (let i = 0; i < GRID * GRID; i++) blocks.setColorAt(i, BLUE);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 1.15, 0.7, 48), standard("#10243e", 0.35));
    stem.position.y = 0.35 - CORE.y;
    stem.castShadow = stem.receiveShadow = true;
    const cup = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.09, 12, 48).rotateX(Math.PI / 2), edgePaint);
    cup.position.y = 0.72 - CORE.y;
    group.add(blocks, stem, cup);
    group.position.copy(CORE);
    scene.add(group);
    return { group, blocks, level: 0.1, target: 0.1, ink: new Float32Array(784), pulse: 0 };
  };
  const model = makeModel("#1f5fd0");
  const twin = makeModel("#b5305e");
  twin.group.scale.setScalar(0.001);
  const good = new THREE.Color("#3f8bff"), bad = new THREE.Color("#e0487a"), goodInk = new THREE.Color("#0b3aa8"), badInk = new THREE.Color("#a3123f"), noise = Float32Array.from({ length: 784 }, () => Math.random());
  let symbol: ArrayLike<number> = new Float32Array(784);
  let split = 0, splitTo = 0, paired = false;
  const dummy = new THREE.Object3D(), tint = new THREE.Color();
  const cell = 3.3 / GRID;

  /** The digit is as clear as the model is accurate: noise at chance, clean at 90%. */
  const drawModel = (m: typeof model, colour: THREE.Color, deep: THREE.Color, time: number, dt: number) => {
    m.level = damp(m.level, m.target, 2.2, dt);
    m.pulse = Math.max(0, m.pulse - dt * 1.6);
    const clear = clamp((m.level - 0.12) / 0.72);
    for (let i = 0; i < 784; i++) {
      const [cx, cy] = [(i % GRID) - 13.5, 13.5 - Math.floor(i / GRID)];
      const fuzz = 0.5 + 0.5 * Math.sin(time * (1.1 + noise[i] * 2.3) + noise[(i * 7) % 784] * 40);
      const inside = Math.hypot(cx, cy) < 14 ? 1 : 0;
      const want = clamp(symbol[i] * (0.25 + 0.75 * clear) + (1 - clear) * fuzz * fuzz * 0.85) * inside;
      m.ink[i] = damp(m.ink[i], want, 5, dt);
      const v = m.ink[i];
      const ripple = m.pulse > 0 ? Math.max(0, 1 - Math.abs(Math.hypot(cx, cy) - (1 - m.pulse) * 22) / 3) * m.pulse : 0;
      const s = cell * (0.14 + 0.92 * v) * inside;
      dummy.position.set(cx * cell, cy * cell, v * 0.32 + ripple * 0.35 + (1 - clear) * (noise[i] - 0.5) * 0.7);
      dummy.scale.set(s, s, s * (1 + v * 2.2));
      dummy.updateMatrix();
      m.blocks.setMatrixAt(i, dummy.matrix);
      // By night the ink glows white; by day it is deep colour, so it stands out either way.
      m.blocks.setColorAt(i, tint.copy(colour).lerp(night > 0.5 ? WHITE : deep, v * (night > 0.5 ? 0.7 : 0.9)).lerp(WHITE, ripple * 0.5));
    }
    m.blocks.instanceMatrix.needsUpdate = true;
    m.blocks.instanceColor!.needsUpdate = true;
  };
  const WHITE = new THREE.Color("#ffffff");

  const hits = Array.from({ length: HITS }, () => new THREE.Vector4(0, 1, 0, -9));
  let nextHit = 0;
  const shield = new THREE.Mesh(new THREE.SphereGeometry(SHIELD, 64, 40), new THREE.ShaderMaterial({
    ...SHIELD_SHADER, transparent: true, depthWrite: false, side: THREE.FrontSide,
    uniforms: { time: { value: 0 }, hits: { value: hits }, strength: { value: 1 }, tint: { value: new THREE.Color("#5fb4ff") }, base: { value: 0.05 } },
  }));
  shield.position.copy(CORE);
  scene.add(shield);
  const armour = shield.material as THREE.ShaderMaterial;

  // -- shards from refused parcels --
  const shards = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.13), new THREE.MeshStandardMaterial({ color: CORAL, emissive: CORAL, emissiveIntensity: 0.7, roughness: 0.4 }), SHARDS);
  shards.frustumCulled = false;
  const pieces = Array.from({ length: SHARDS }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0 }));
  let nextShard = 0;
  scene.add(shards);

  // -- robots --
  const parts = {
    body: new RoundedBoxGeometry(1.14, 1.02, 0.78, 5, 0.2), face: new THREE.PlaneGeometry(0.84, 0.52), bezel: new RoundedBoxGeometry(0.98, 0.64, 0.08, 3, 0.1),
    foot: new THREE.CapsuleGeometry(0.12, 0.12, 4, 12), stem: new THREE.CylinderGeometry(0.025, 0.025, 0.28, 8), bulb: new THREE.SphereGeometry(0.095, 20, 14),
    arm: new THREE.CapsuleGeometry(0.085, 0.26, 4, 12).translate(0, -0.18, 0), horn: new THREE.ConeGeometry(0.13, 0.42, 20), dome: new THREE.SphereGeometry(0.8, 28, 20),
    hat: new THREE.ConeGeometry(0.24, 0.5, 28), plate: new THREE.PlaneGeometry(0.46, 0.23), ring: new THREE.RingGeometry(0.86, 1.02, 48).rotateX(-Math.PI / 2),
    parcel: new RoundedBoxGeometry(0.36, 0.36, 0.36, 3, 0.09), card: new THREE.PlaneGeometry(0.82, 0.82),
  };
  const dark = standard("#10243e", 0.3), horn = standard("#fff1d6", 0.35), turtle = standard("#2fae74", 0.5), hat = standard("#2f6df6", 0.35);
  const glow = glowTexture();
  const faces = new Map<string, THREE.Texture>();
  const face = (mood: Mood, look: Look) => {
    const key = `${mood} ${look}`;
    if (!faces.has(key)) faces.set(key, faceTexture(mood, look));
    return faces.get(key)!;
  };
  const ring = new THREE.Mesh(parts.ring, new THREE.MeshBasicMaterial({ color: "#ffb400", transparent: true }));
  ring.visible = false;
  scene.add(ring);
  let clock = 0;
  let robots: Robot[] = [];
  const byId = new Map<string, Robot>();

  const makeRobot = (n: NodeInfo, i: number): Robot => {
    const mood: Mood = n.kind === "byzantine" ? "evil" : n.kind === "slow" ? "sleepy" : n.kind === "live" ? "live" : "calm";
    const group = new THREE.Group(), body = new THREE.Group();
    const shell = standard(mood === "evil" ? CORAL : mood === "live" ? "#ffffff" : SHELLS[i % SHELLS.length], 0.32);
    const screen = new THREE.MeshBasicMaterial({ map: face(mood, "plain"), toneMapped: false });
    const put = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = body) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };
    put(parts.body, shell, 0, 0.8, 0);
    put(parts.bezel, dark, 0, 0.92, 0.37);
    put(parts.face, screen, 0, 0.92, 0.415).castShadow = false;
    const arms: THREE.Mesh[] = [];
    const number = n.kind === "live" ? "" : String(Number(n.id.slice(1)));
    if (number) put(parts.plate, new THREE.MeshBasicMaterial({ map: numberTexture(number), transparent: true }), 0, 0.46, 0.395).castShadow = false;
    for (const s of [-1, 1]) {
      put(parts.foot, dark, s * 0.27, 0.16, 0.04, group);
      arms.push(put(parts.arm, shell, s * 0.59, 0.86, 0.08));
      if (mood === "evil") put(parts.horn, horn, s * 0.36, 1.36, 0).rotation.z = -s * 0.42;
    }
    put(parts.stem, dark, 0, 1.36, 0);
    const bulb = put(parts.bulb, new THREE.MeshStandardMaterial({ color: "#fff", emissive: mood === "evil" ? CORAL : mood === "sleepy" ? AMBER : MINT, emissiveIntensity: 0.6 }), 0, 1.53, 0);
    if (mood === "sleepy") { const d = put(parts.dome, turtle, 0, 0.86, -0.34); d.scale.z = 0.6; }
    if (mood === "live") put(parts.hat, hat, 0, 1.45, 0);
    group.add(body);
    group.traverse((o) => (o.userData.id = n.id));
    scene.add(group);
    return { id: n.id, mood, group, body, shell, screen, bulb, home: new THREE.Vector3(), hop: 0, shake: 0, happy: 0, phase: i * 1.7, size: 1, arms, look: "plain", at: new THREE.Vector3(NaN), born: Math.max(clock, 0.1) + (robots.length ? 0.25 : i * 0.055), spin: 0 };
  };
  const removeRobot = (r: Robot) => {
    scene.remove(r.group);
    r.shell.dispose();
    r.screen.dispose();
    r.group.traverse((o) => { if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshBasicMaterial && o.geometry === parts.plate) { o.material.map?.dispose(); o.material.dispose(); } });
    (r.bulb.material as THREE.Material).dispose();
  };

  // -- examples that float beside a device in the "data stays put" chapter --
  const cards = sampleDigits("train").slice(1, 6).map(({ pixels }, i) => {
    const side = Object.assign(document.createElement("canvas"), { width: 128, height: 128 });
    const g = side.getContext("2d")!;
    g.fillStyle = "#0b1a30";
    g.beginPath();
    g.roundRect(0, 0, 128, 128, 22);
    g.fill();
    for (let k = 0; k < 784; k++) { g.fillStyle = `rgba(255,255,255,${pixels[k]})`; g.fillRect(8 + (k % 28) * 4, 8 + Math.floor(k / 28) * 4, 4.2, 4.2); }
    const map = new THREE.CanvasTexture(side);
    map.colorSpace = THREE.SRGBColorSpace;
    const card = new THREE.Mesh(parts.card, new THREE.MeshBasicMaterial({ map, transparent: true, opacity: 0, toneMapped: false }));
    card.userData.slot = i;
    scene.add(card);
    return card;
  });

  // -- a ring that runs across the floor whenever the model moves on, and confetti --
  const wave = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 96).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#3f9bff", transparent: true, depthWrite: false }));
  wave.position.y = 0.025;
  let waveAt = -9, jolt = 0;
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: "#2f7dff", transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  const party = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.17, 0.11), new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.6 }), 320);
  party.frustumCulled = false;
  party.visible = false;
  const bits = Array.from({ length: 320 }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0 }));
  const paper = ["#ffc93c", "#5bb8ff", "#19c98b", "#ff6a5e", "#ffffff"];
  bits.forEach((_, i) => party.setColorAt(i, tint.set(paper[i % paper.length])));
  scene.add(wave, halo, party);

  // -- parcels --
  const idle: Parcel[] = [], flying: Parcel[] = [];
  const throwParcel = (robot: Robot, event: UpdateEvent) => {
    const parcel = idle.pop() ?? {
      mesh: new THREE.Mesh(parts.parcel, new THREE.MeshStandardMaterial({ roughness: 0.3 })),
      glow: new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })),
      trail: Array.from({ length: 6 }, () => new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, transparent: true, depthWrite: false }))),
      from: new THREE.Vector3(), t: 0, event: null, colour: new THREE.Color(),
    };
    parcel.colour.copy(event.accepted ? (event.staleness > 1 ? AMBER : MINT) : CORAL);
    const material = parcel.mesh.material as THREE.MeshStandardMaterial;
    material.color.copy(parcel.colour);
    material.emissive.copy(parcel.colour);
    material.emissiveIntensity = 0.55;
    parcel.mesh.castShadow = true;
    parcel.glow.material.color.copy(parcel.colour);
    parcel.trail.forEach((s) => s.material.color.copy(parcel.colour));
    parcel.from.copy(robot.at).setY(1.9 * robot.size);
    parcel.t = 0;
    parcel.event = event;
    scene.add(parcel.mesh, parcel.glow, ...parcel.trail);
    flying.push(parcel);
    robot.hop = 1;
  };
  const arc = (p: Parcel, t: number, out: THREE.Vector3) => out.lerpVectors(p.from, model.group.position, t).setY(THREE.MathUtils.lerp(p.from.y, model.group.position.y, t) + Math.sin(Math.PI * t) * 1.9);
  const land = (p: Parcel, where: THREE.Vector3, time: number) => {
    const event = p.event!;
    const robot = byId.get(event.node);
    if (event.accepted) {
      model.pulse = 1;
      if (robot) robot.happy = 1.4;
    } else {
      const normal = where.clone().sub(model.group.position).normalize();
      hits[nextHit = (nextHit + 1) % HITS].set(normal.x, normal.y, normal.z, time);
      for (let k = 0; k < 14; k++) {
        const piece = pieces[nextShard = (nextShard + 1) % SHARDS];
        piece.p.copy(where);
        piece.v.set(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).multiplyScalar(4).addScaledVector(normal, 3.2);
        piece.life = 1;
      }
      if (robot) robot.shake = 1;
      if (chapter === "lie") jolt = 1;
    }
    scene.remove(p.mesh, p.glow, ...p.trail);
    idle.push(p);
  };

  // -- camera --
  const spot = new THREE.Vector3(0, 9, 24), look = new THREE.Vector3(0, 2, 0), spotTo = new THREE.Vector3(), lookTo = new THREE.Vector3();
  let chapter: Chapter = "overview", focus = 0, width = 1, height = 1, shift = 0, shiftNow = 0, drop = 0, dropNow = 0, turn = 0, turnTo = 0;
  const pointer = { x: 0, y: 0, down: false, lastX: 0 };
  const star = (kind: Mood) => robots.filter((r) => r.mood === kind).sort((a, b) => b.home.z - a.home.z)[0] ?? robots[0];
  const aim = (time: number, still: boolean) => {
    const narrow = clamp(1.25 / camera.aspect, 1, 1.75); // phones stand further back
    const sway = still ? 0 : Math.sin(time * 0.16) * 0.2;
    const away = new THREE.Vector3();
    const hero = chapter === "data" ? star("calm") : chapter === "lie" ? star("evil") : chapter === "join" ? star("live") : null;
    if (hero) {
      away.copy(hero.home).setY(0).normalize();
      const across = new THREE.Vector3(away.z, 0, -away.x);
      if (chapter === "data") {
        spotTo.copy(hero.home).addScaledVector(away, 7.6 * narrow).addScaledVector(across, Math.sin(time * 0.3) * (still ? 0 : 0.4)).setY(2.3);
        lookTo.copy(hero.home).setY(1.5);
      } else if (chapter === "join") {
        spotTo.copy(hero.home).addScaledVector(away, 9.5 * narrow).addScaledVector(across, Math.sin(time * 0.25) * (still ? 0 : 0.8) - 1.5).setY(3.6);
        lookTo.copy(hero.home).multiplyScalar(0.8).setY(1.8);
      } else {
        spotTo.copy(hero.home).addScaledVector(away, 7.4 * narrow).addScaledVector(across, 3.6).setY(3.4);
        lookTo.copy(hero.home).multiplyScalar(0.62).setY(1.95);
      }
    } else if (chapter === "result") {
      spotTo.set(Math.sin(sway) * 14, 6.2 * narrow, 17.5 * narrow);
      lookTo.set(0, 2.6, 0);
    } else {
      const angle = sway + turn + pointer.x * 0.12;
      const far = chapter === "run" ? 19.5 : 23.5;
      spotTo.set(Math.sin(angle) * far * narrow, (9.4 - pointer.y * 1.2) * narrow, Math.cos(angle) * far * narrow);
      lookTo.set(0, 1.5, 0);
    }
  };

  let settings = { dark: false, shield: true, selected: null as string | null, still: false, shift: 0, drop: 0, paused: false };
  let shieldLevel = 1, night = 0, slowFrames = 0, last = performance.now(), frame = 0, visible = true;

  const draw = (now: number) => {
    frame = requestAnimationFrame(draw);
    if (!visible) { last = now; return; }
    const gap = now - last;
    const dt = Math.min(0.05, gap / 1000);
    last = now;
    const flow = settings.paused ? 0 : dt; // pausing stops everything except the camera
    clock += flow;
    // A struggling machine gets fewer pixels first, then no shadows.
    slowFrames = gap > 34 && gap < 500 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
    if (slowFrames > 45) {
      slowFrames = 0;
      if (density > 1) renderer.setPixelRatio((density = 1));
      else if (renderer.shadowMap.enabled) { renderer.shadowMap.enabled = false; sun.castShadow = false; }
      else if (gap > 70) { tooSlow(); return; }
    }
    const { still } = settings;
    const snap = still ? 60 : 1;
    const arrival = still ? 1 : spring((clock - 0.95) / 0.75);
    const time = clock;

    night = damp(night, settings.dark ? 1 : 0, 3 * snap, dt);
    renderer.toneMappingExposure = 1;
    sun.intensity = 2.1 - night * 1.5;
    sun.color.set("#fff1d8").lerp(tint.set("#7fb0ff"), night);
    scene.environmentIntensity = 0.62 - night * 0.4;
    coreLight.intensity = 8 + night * 70;
    floorPaint.color.set("#f7fbff").lerp(tint.set("#35557f"), night);
    railPaint.color.set("#b5d2e8").lerp(tint.set("#5e8cc4"), night);
    for (const m of [model, twin]) (m.blocks.material as THREE.MeshStandardMaterial).emissiveIntensity = night * 0.65;

    cloudPaint.opacity = 0.95 * (1 - night);
    starPaint.opacity = night * 0.85;
    stars.visible = night > 0.02;
    for (const c of clouds) {
      const angle = c.userData.angle + (still ? 0 : time * 0.006);
      c.visible = night < 0.97;
      c.position.set(Math.sin(angle) * c.userData.far, c.userData.y, Math.cos(angle) * c.userData.far);
      c.rotation.y = Math.atan2(camera.position.x - c.position.x, camera.position.z - c.position.z);
    }

    split = damp(split, splitTo, 3 * snap, dt);
    model.group.position.x = -2.15 * split;
    twin.group.position.x = 2.75 * split;
    twin.group.scale.setScalar(Math.max(0.001, split * 0.86));
    twin.group.position.y = CORE.y - 0.14 * CORE.y * split;
    twin.group.visible = split > 0.02;
    twin.group.rotation.z = -0.07 * split;
    model.group.scale.setScalar(Math.max(0.001, (1 - 0.14 * split) * arrival));
    model.group.position.y = CORE.y - 0.14 * CORE.y * split;
    shield.position.copy(model.group.position);
    shield.scale.setScalar(Math.max(0.001, (1 - 0.18 * split) * (still ? 1 : spring((clock - 1.35) / 0.8))));
    halo.position.copy(model.group.position).addScaledVector(camera.position, -0.12);
    halo.scale.setScalar(9 + model.pulse * 1.6);
    halo.material.opacity = night * (0.4 + model.pulse * 0.2) * clamp(arrival);
    const spread = time - waveAt;
    wave.visible = !still && spread < 1.1;
    wave.scale.setScalar(1 + spread * 6.9);
    wave.material.opacity = 0.75 * (1 - spread / 1.1);
    coreLight.position.x = model.group.position.x;
    const facing = Math.atan2(camera.position.x, camera.position.z);
    for (const m of [model, twin]) m.group.rotation.y = facing * 0.75;
    drawModel(model, good, goodInk, still ? 1 : time, still ? 1 : dt);
    if (twin.group.visible) drawModel(twin, bad, badInk, still ? 1 : time, still ? 1 : dt);

    shieldLevel = damp(shieldLevel, settings.shield ? 1 : 0, 4 * snap, dt);
    armour.uniforms.time.value = time;
    armour.uniforms.strength.value = shieldLevel;
    armour.uniforms.base.value = 0.03 + night * 0.04;
    shield.visible = shieldLevel > 0.02;

    for (const r of robots) {
      r.hop = Math.max(0, r.hop - flow * 2.4);
      r.shake = Math.max(0, r.shake - flow * 1.1);
      r.happy = Math.max(0, r.happy - flow);
      r.spin = Math.max(0, r.spin - flow * 1.5);
      const look: Look = r.mood === "out" ? "plain" : r.shake > 0.15 ? "dizzy" : r.happy > 0 || r.spin > 0 ? "happy" : !still && (time + r.phase * 3) % 3.7 < 0.13 ? "blink" : "plain";
      if (look !== r.look) { r.look = look; r.screen.map = face(r.mood, look); }
      if (Number.isNaN(r.at.x)) r.at.copy(r.home);
      r.at.x = damp(r.at.x, r.home.x, 5 * snap, dt);
      r.at.z = damp(r.at.z, r.home.z, 5 * snap, dt);
      const age = time - r.born;
      const fall = still ? 0 : falling(age);
      const thud = still || age > 1.3 ? 0 : Math.max(0, 1 - Math.abs(age - 0.52) / 0.09) * 0.32;
      const crest = wave.visible ? Math.max(0, 1 - Math.abs(1 + spread * 6.9 - 6.75) / 1.1) * 0.16 : 0;
      const breathe = still || r.mood === "out" ? 0 : Math.sin(time * (r.mood === "sleepy" ? 1.3 : 3) + r.phase) * 0.018;
      const jump = still ? 0 : Math.sin(Math.PI * clamp(1 - r.hop)) * (r.hop > 0 ? 1 : 0);
      r.group.position.copy(r.at).setY(jump * 0.42 + fall + crest + Math.sin(Math.PI * r.spin) * 0.9);
      const squash = thud + (still ? 0 : r.hop > 0.86 ? (r.hop - 0.86) * 1.6 : 0);
      // Arms hang, swing over the shoulder to throw, go up when an update is accepted, and flail when it is not.
      r.arms.forEach((arm, k) => {
        const s = k ? 1 : -1;
        const up = r.happy > 0 || r.spin > 0 ? 2.5 + (still ? 0 : Math.sin(time * 16 + k) * 0.22) : fall > 0.4 ? 2.3 : 0.42;
        arm.rotation.z = damp(arm.rotation.z, s * up, 14 * snap, dt);
        arm.rotation.x = still ? 0 : k && r.hop > 0 ? -Math.sin(Math.PI * r.hop) * 2.6 : Math.sin(time * 30 + k * 3) * r.shake * 0.9;
      });
      r.body.scale.set(1 + squash - breathe, 1 - squash + breathe, 1 + squash);
      // They turn to look at whoever is watching.
      const toCamera = Math.atan2(camera.position.x - r.at.x, camera.position.z - r.at.z);
      r.group.rotation.y = toCamera * 0.9 + (still ? 0 : Math.sin(r.shake * 34) * 0.16 * r.shake + (r.spin > 0 ? (1 - r.spin) ** 2 * Math.PI * 2 : 0));
      r.group.rotation.x = r.mood === "out" ? -0.5 : still ? 0 : -r.shake * 0.24;
      r.group.scale.setScalar(r.size);
      (r.bulb.material as THREE.MeshStandardMaterial).emissiveIntensity = r.mood === "out" ? 0 : 0.5 + night * 1.4 + r.hop * 2;
    }
    const chosen = settings.selected ? byId.get(settings.selected) : null;
    ring.visible = Boolean(chosen);
    if (chosen) { ring.position.copy(chosen.at).setY(0.03); ring.scale.setScalar(chosen.size * (1 + (still ? 0 : Math.sin(time * 4) * 0.03))); }

    const where = new THREE.Vector3();
    for (let i = flying.length - 1; i >= 0; i--) {
      const p = flying[i];
      p.t += flow / FLIGHT;
      const t = clamp(p.t);
      arc(p, t, where);
      const bounced = !p.event!.accepted && settings.shield && where.distanceTo(model.group.position) < SHIELD * shield.scale.x + 0.12;
      if (t >= 1 || bounced) { flying.splice(i, 1); land(p, where, time); continue; }
      p.mesh.position.copy(where);
      p.mesh.rotation.set(time * 5 + i, time * 4, 0);
      p.mesh.scale.setScalar(t > 0.85 ? (1 - t) / 0.15 : Math.min(1, 0.5 + t * 5));
      p.glow.position.copy(where);
      p.glow.scale.setScalar(1 + night * 0.7);
      p.glow.material.opacity = 0.35 + night * 0.5;
      p.trail.forEach((s, k) => {
        const back = t - (k + 1) * 0.035;
        s.visible = back > 0;
        if (back > 0) arc(p, back, s.position);
        s.scale.setScalar(0.46 - k * 0.06);
        s.material.opacity = 0.5 - k * 0.075;
      });
    }
    for (let i = 0; i < SHARDS; i++) {
      const piece = pieces[i];
      if (piece.life > 0) {
        piece.life -= flow * 0.75;
        piece.v.y -= 9 * flow;
        piece.p.addScaledVector(piece.v, flow);
        if (piece.p.y < 0.08) { piece.p.y = 0.08; piece.v.multiplyScalar(0.45).setY(Math.abs(piece.v.y) * 0.4); }
      }
      dummy.position.copy(piece.p);
      dummy.rotation.set(i + time * 7 * Math.max(0, piece.life), i * 2, 0);
      dummy.scale.setScalar(clamp(piece.life * 1.6));
      dummy.updateMatrix();
      shards.setMatrixAt(i, dummy.matrix);
    }
    dummy.rotation.set(0, 0, 0);
    shards.instanceMatrix.needsUpdate = true;

    party.visible = bits.some((b) => b.life > 0);
    if (party.visible) {
      bits.forEach((b, i) => {
        if (b.life > 0) {
          b.life -= flow * 0.24;
          b.v.y -= 5.5 * flow;
          b.v.multiplyScalar(Math.exp(-1.5 * flow)); // paper falls slowly
          b.p.addScaledVector(b.v, flow);
          b.p.x += Math.sin(time * 3 + i) * flow * 0.5;
          if (b.p.y < 0.05 && Math.hypot(b.p.x, b.p.z) < 8.8) b.p.y = 0.05;
        }
        const flat = b.p.y <= 0.05;
        dummy.position.copy(b.p);
        dummy.rotation.set(flat ? Math.PI / 2 : time * 5 + i, flat ? 0 : i * 1.3 + time * 2, i);
        dummy.scale.setScalar(clamp(b.life * 5));
        dummy.updateMatrix();
        party.setMatrixAt(i, dummy.matrix);
      });
      dummy.rotation.set(0, 0, 0);
      party.instanceMatrix.needsUpdate = true;
    }

    const teller = star("calm");
    for (const card of cards) {
      const slot = card.userData.slot as number;
      const m = card.material as THREE.MeshBasicMaterial;
      m.opacity = damp(m.opacity, chapter === "data" ? 1 : 0, 5 * snap, dt);
      card.visible = m.opacity > 0.02 && Boolean(teller);
      if (!card.visible) continue;
      const a = (slot - 2) * 0.62;
      const out = Math.atan2(teller.home.x, teller.home.z);
      card.position.set(Math.sin(a) * 1.65, 1.35 + Math.cos(a) * 1.3 + (still ? 0 : Math.sin(time * 1.6 + slot) * 0.06), 0.1).applyAxisAngle(THREE.Object3D.DEFAULT_UP, out).add(teller.home);
      card.quaternion.copy(camera.quaternion);
      card.scale.setScalar(0.62 * (0.9 + 0.1 * m.opacity));
    }

    if (!pointer.down) turnTo = damp(turnTo, 0, 0.35, dt);
    turn = damp(turn, turnTo, 8, dt);
    if (robots.length) aim(time, still);
    else { spotTo.set(0, 9.4, 21); lookTo.set(0, 1.5, 0); }
    focus = still ? 1 : 1 - Math.exp(-2.6 * dt);
    spot.lerp(spotTo, focus);
    look.lerp(lookTo, focus);
    camera.position.copy(spot);
    jolt = Math.max(0, jolt - dt * 4);
    if (jolt && !still) camera.position.y += Math.sin(jolt * 26) * jolt * 0.045;
    camera.lookAt(look);
    shiftNow = damp(shiftNow, shift, 3 * snap, dt);
    dropNow = damp(dropNow, drop, 3 * snap, dt);
    camera.setViewOffset(width, height, -shiftNow * width, -dropNow * height, width, height);
    renderer.render(scene, camera);
  };
  frame = requestAnimationFrame(draw);

  const move = (e: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    if (pointer.down) turnTo -= (e.clientX - pointer.lastX) * 0.007;
    pointer.lastX = e.clientX;
    if (e.pointerType === "mouse") {
      // The pointer can be far outside the scene; the camera only leans so far.
      pointer.x = THREE.MathUtils.clamp(((e.clientX - box.left) / box.width) * 2 - 1, -1, 1);
      pointer.y = THREE.MathUtils.clamp(((e.clientY - box.top) / box.height) * 2 - 1, -1, 1);
    }
  };
  const press = (e: PointerEvent) => { pointer.down = true; pointer.lastX = e.clientX; };
  const release = () => { pointer.down = false; };
  canvas.addEventListener("pointerdown", press);
  addEventListener("pointermove", move);
  addEventListener("pointerup", release);
  addEventListener("pointercancel", release);
  const watcher = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
  watcher.observe(canvas);

  const caster = new THREE.Raycaster();
  return {
    nodes(nodes) {
      for (const r of robots.filter((old) => !nodes.some((n) => n.id === old.id))) { removeRobot(r); byId.delete(r.id); }
      robots = nodes.map((n, i) => byId.get(n.id) ?? makeRobot(n, i));
      const size = Math.min(1.1, (2 * Math.PI * 6.75) / (nodes.length * 1.75));
      robots.forEach((r, i) => {
        byId.set(r.id, r);
        const angle = ((i + 0.5) / nodes.length) * Math.PI * 2;
        r.home.set(Math.sin(angle) * 6.75, 0, Math.cos(angle) * 6.75);
        r.size = size;
        const out = nodes[i].blocked;
        const own: Mood = nodes[i].kind === "byzantine" ? "evil" : nodes[i].kind === "slow" ? "sleepy" : nodes[i].kind === "live" ? "live" : "calm";
        if (out !== (r.mood === "out")) {
          r.mood = out ? "out" : own;
          r.look = "plain";
          r.screen.map = face(r.mood, r.look);
          r.shell.color.copy(out ? GREY : own === "evil" ? CORAL : own === "live" ? WHITE : SHELLS[i % SHELLS.length]);
        }
      });
    },
    play(event) {
      if (event.type === "round" && clock > 1.6) waveAt = clock;
      const robot = event.type === "update" ? byId.get(event.node) : undefined;
      if (robot && event.type === "update" && !settings.still && clock - robot.born > 1.2 && flying.length < 24) throwParcel(robot, event);
    },
    accuracy(a, b) {
      model.target = a;
      twin.target = b ?? 0.1;
      paired = b !== null;
      splitTo = paired && (chapter === "result" || chapter === "run") ? 1 : 0;
    },
    symbol(pixels) { symbol = pixels; },
    chapter(next) { chapter = next; splitTo = paired && (next === "result" || next === "run") ? 1 : 0; },
    options(o) { settings = o; shift = o.shift; drop = o.drop; },
    cheer() {
      if (settings.still) return;
      for (const r of robots) if (r.mood !== "evil" && r.mood !== "out") { r.happy = 4; r.spin = 0.7 + Math.random() * 0.3; }
      for (const b of bits) {
        const angle = Math.random() * Math.PI * 2, out = Math.random() * 4.5;
        b.p.copy(model.group.position);
        b.v.set(Math.cos(angle) * out, 6 + Math.random() * 6, Math.sin(angle) * out);
        b.life = 0.8 + Math.random() * 0.4;
      }
    },
    poke(id) {
      const r = byId.get(id);
      if (r && r.mood !== "out") r.spin = 1;
    },
    at(x, y) {
      const box = canvas.getBoundingClientRect();
      caster.setFromCamera(new THREE.Vector2(((x - box.left) / box.width) * 2 - 1, 1 - ((y - box.top) / box.height) * 2), camera);
      return (caster.intersectObjects(robots.map((r) => r.group), true)[0]?.object.userData.id as string) ?? null;
    },
    place(what) {
      const p = new THREE.Vector3();
      if (what === "model") p.copy(model.group.position).setY(model.group.position.y + 2.3);
      else if (what === "twin") { if (split < 0.5) return null; p.copy(twin.group.position).setY(twin.group.position.y + 2.3); }
      else { const r = byId.get(what); if (!r || Number.isNaN(r.at.x)) return null; p.copy(r.at).setY(1.95 * r.size); }
      p.project(camera);
      return p.z > 1 ? null : { x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height };
    },
    resize(w, h) {
      width = w;
      height = h;
      camera.aspect = w / h;
      renderer.setSize(w, h, false);
      camera.updateProjectionMatrix();
    },
    dispose() {
      cancelAnimationFrame(frame);
      watcher.disconnect();
      canvas.removeEventListener("pointerdown", press);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", release);
      removeEventListener("pointercancel", release);
      scene.traverse((o) => {
        if (!(o instanceof THREE.Mesh || o instanceof THREE.Sprite || o instanceof THREE.Points)) return;
        o.geometry.dispose();
        for (const m of [o.material].flat() as (THREE.Material & { map?: THREE.Texture | null })[]) { m.map?.dispose(); m.dispose(); }
      });
      Object.values(parts).forEach((g) => g.dispose());
      faces.forEach((t) => t.dispose());
      room.dispose();
      renderer.dispose();
    },
  };
}
