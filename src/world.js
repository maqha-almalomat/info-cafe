// الكافيه ثلاثي الأبعاد: قاعة واحدة، نادل واحد، لوحة مهام على الجدار، طاولات.
// النادل هنا مجسّم مؤقت من أشكال بسيطة؛ النموذج البشري الواقعي يُستبدل لاحقًا (ملف GLB).
import THREE from './three.js';

const Q = { low: { pr: 0.8, shadow: false }, medium: { pr: 1.2, shadow: true }, high: { pr: 2, shadow: true } };
export const ROOM = { w: 16, d: 14, h: 4.4 };
export const SPOTS = {
  waiter: { x: 0, z: -4.9, near: 6.4, label: 'تكلّم مع النادل' },
  board: { x: -7.6, z: 0, near: 4.2, label: 'افتح لوحة المهام' },
};
const TABLES = [[-4.5, 1.2], [0, 2.4], [4.5, 1.2], [-4.5, 5], [4.5, 5], [0, 5.6]];

function tex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); } return t;
}
const woodTex = r => tex(512, 512, (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = `hsl(${24 + (i * 7) % 9},${38 + (i * 5) % 10}%,${22 + (i * 11) % 9}%)`; g.fillRect(0, i * h / 8, w, h / 8 - 2); g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, i * h / 8 + h / 8 - 2, w, 2); for (let k = 0; k < 14; k++) { g.fillStyle = 'rgba(0,0,0,.06)'; g.fillRect((k * 83 + i * 37) % w, i * h / 8, 40 + (k * 17) % 60, 1.5); } } }, r);
const brickTex = r => tex(512, 256, (g, w, h) => { g.fillStyle = '#2b1d17'; g.fillRect(0, 0, w, h); for (let y = 0; y < 8; y++) for (let x = -1; x < 8; x++) { g.fillStyle = `hsl(${12 + (x * 5 + y * 3) % 8},${38 + (x * 3) % 10}%,${26 + (x * 7 + y * 5) % 9}%)`; g.fillRect(x * 64 + (y % 2) * 32 + 2, y * 32 + 2, 60, 28); } }, r);
function label(text, w = 512, h = 128, bg = 'rgba(20,12,8,.0)', fg = '#f3d9a6', size = 64) {
  return tex(w, h, (g) => { g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.font = `bold ${size}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl'; g.fillText(text, w / 2, h / 2); });
}

export function createWorld(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05; renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x120b08); scene.fog = new THREE.Fog(0x120b08, 14, 30);
  const camera = new THREE.PerspectiveCamera(72, 1, 0.05, 60);
  const player = { x: 0, z: 6, yaw: 0, pitch: 0 };

  const mat = (c, r = 0.7, m = 0, extra = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m, ...extra });
  const add = (parent, geo, m, x = 0, y = 0, z = 0, cast = true) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = cast; o.receiveShadow = true; parent.add(o); return o; };
  const box = (p, w, h, d, m, x, y, z) => add(p, new THREE.BoxGeometry(w, h, d), m, x, y, z);
  const cyl = (p, rt, rb, h, m, x, y, z, seg = 24) => add(p, new THREE.CylinderGeometry(rt, rb, h, seg), m, x, y, z);

  // ----- القاعة -----
  const { w, d, h } = ROOM;
  add(scene, new THREE.PlaneGeometry(w, d), mat(0xffffff, 0.55, 0, { map: woodTex([4, 4]) }), 0, 0, 0).rotation.x = -Math.PI / 2;
  const ceil = add(scene, new THREE.PlaneGeometry(w, d), mat(0x2a1b14, 0.9), 0, h, 0, false); ceil.rotation.x = Math.PI / 2;
  const wallM = mat(0xffffff, 0.85, 0, { map: brickTex([4, 1.5]) });
  const wall = (ww, x, z, ry) => { const m = add(scene, new THREE.PlaneGeometry(ww, h), wallM, x, h / 2, z, false); m.rotation.y = ry; };
  wall(w, 0, -d / 2, 0); wall(w, 0, d / 2, Math.PI); wall(d, -w / 2, 0, Math.PI / 2); wall(d, w / 2, 0, -Math.PI / 2);
  // ألواح خشبية سفلية
  for (const [ww, x, z, ry] of [[w, 0, -d / 2 + 0.03, 0], [w, 0, d / 2 - 0.03, Math.PI], [d, -w / 2 + 0.03, 0, Math.PI / 2], [d, w / 2 - 0.03, 0, -Math.PI / 2]]) { const p = box(scene, ww, 1.0, 0.06, mat(0x3a2418, 0.6), x, 0.5, z); p.rotation.y = ry; }
  // نافذة بنور ليلي على الجدار الأيمن
  const winM = new THREE.MeshBasicMaterial({ map: tex(256, 256, (g, a, b) => { const gr = g.createLinearGradient(0, 0, 0, b); gr.addColorStop(0, '#1b2a4a'); gr.addColorStop(1, '#4b3a52'); g.fillStyle = gr; g.fillRect(0, 0, a, b); for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(255,230,170,${Math.random() * .8})`; g.fillRect(Math.random() * a, Math.random() * b * .7, 2, 2); } }) });
  for (const z of [-3.5, 3.5]) { const win = add(scene, new THREE.PlaneGeometry(3, 2), winM, w / 2 - 0.02, 2.2, z, false); win.rotation.y = -Math.PI / 2; box(scene, 0.08, 2.1, 0.08, mat(0x1a110c), w / 2 - 0.05, 2.2, z); box(scene, 0.08, 0.08, 3.1, mat(0x1a110c), w / 2 - 0.05, 2.2, z); }

  // ----- الكاونتر والرفوف -----
  const woodDark = mat(0x4a2c1a, 0.45), top = mat(0x1d1511, 0.25, 0.1), metal = mat(0xb9b2a8, 0.28, 0.85);
  const counter = new THREE.Group(); scene.add(counter);
  box(counter, 7, 1.05, 1.1, woodDark, 0, 0.525, -3.6); box(counter, 7.3, 0.1, 1.35, top, 0, 1.1, -3.6);
  box(counter, 7, 0.08, 0.2, mat(0x2c1a10), 0, 0.12, -3.0);
  // ماكينة قهوة
  box(counter, 1.1, 0.55, 0.6, metal, 2.3, 1.42, -3.8); box(counter, 1.2, 0.08, 0.7, mat(0x111111, 0.4, 0.4), 2.3, 1.74, -3.8);
  for (const x of [2.0, 2.6]) cyl(counter, 0.04, 0.04, 0.18, mat(0x111111), x, 1.05 + 0.25, -3.5, 10);
  // أكواب وكعك
  for (let i = 0; i < 5; i++) cyl(counter, 0.08, 0.06, 0.1, mat(0xf0e6d6, 0.5), -2.6 + i * 0.22, 1.2, -3.35, 14);
  const cake = cyl(counter, 0.28, 0.28, 0.12, mat(0xf3e0c0, 0.6), -1.4, 1.2, -3.7, 28); cyl(counter, 0.3, 0.3, 0.03, mat(0xdfe6ea, 0.2, 0.4), -1.4, 1.14, -3.7, 28); cake.scale.set(1, 1, 1);
  // رفوف خلف النادل
  for (const y of [1.6, 2.3, 3.0]) { box(scene, 6.4, 0.07, 0.35, woodDark, 0, y, -d / 2 + 0.2); for (let i = 0; i < 9; i++) { const c = [0xc7a27a, 0x7a9e8c, 0xd98c5f, 0xe9dcc3][(i + Math.floor(y * 3)) % 4]; cyl(scene, 0.09, 0.07, 0.16, mat(c, 0.55), -2.8 + i * 0.7, y + 0.115, -d / 2 + 0.2, 14); } }
  const sign = add(scene, new THREE.PlaneGeometry(3.4, 0.85), new THREE.MeshBasicMaterial({ map: label('☕  مقهى المعلومات', 1024, 256, 'rgba(0,0,0,0)', '#ffcf8a', 120), transparent: true }), 0, 3.7, -d / 2 + 0.05, false);

  // ----- النادل (مجسّم مؤقت) -----
  const waiter = new THREE.Group(); waiter.position.set(SPOTS.waiter.x, 0, SPOTS.waiter.z); scene.add(waiter);
  const skin = mat(0xc99a78, 0.65), shirt = mat(0xf2ede4, 0.7), apron = mat(0x2d1f18, 0.8), pants = mat(0x1b1b22, 0.8);
  for (const x of [-0.11, 0.11]) cyl(waiter, 0.08, 0.075, 0.82, pants, x, 0.41, 0, 12);
  const torso = cyl(waiter, 0.2, 0.17, 0.62, shirt, 0, 1.13, 0, 18);
  box(waiter, 0.34, 0.5, 0.04, apron, 0, 0.98, 0.16);
  const arms = [-1, 1].map(s => { const a = new THREE.Group(); a.position.set(s * 0.25, 1.38, 0); waiter.add(a); cyl(a, 0.055, 0.05, 0.55, shirt, 0, -0.26, 0, 10); add(a, new THREE.SphereGeometry(0.058, 12, 10), skin, 0, -0.56, 0); return a; });
  const head = new THREE.Group(); head.position.set(0, 1.62, 0); waiter.add(head);
  add(head, new THREE.SphereGeometry(0.135, 24, 18), skin, 0, 0.13, 0);
  add(head, new THREE.SphereGeometry(0.14, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), mat(0x1c120d, 0.9), 0, 0.16, -0.01);
  for (const x of [-0.05, 0.05]) add(head, new THREE.SphereGeometry(0.014, 8, 6), mat(0x120d0a), x, 0.15, 0.125, false);
  box(waiter, 0.12, 0.05, 0.02, mat(0x7c1d1d), 0, 1.45, 0.19);
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: label('النادل', 256, 96, 'rgba(20,12,8,.75)', '#ffd9a0', 56), transparent: true })); tag.scale.set(0.9, 0.34, 1); tag.position.set(0, 2.05, 0); waiter.add(tag);
  arms[1].rotation.x = -0.3;

  // ----- لوحة المهام على الجدار الأيسر -----
  const board = new THREE.Group(); board.position.set(-w / 2 + 0.06, 2.0, 0); board.rotation.y = Math.PI / 2; scene.add(board);
  box(board, 4.2, 2.4, 0.08, mat(0x5a3820, 0.5), 0, 0, 0);
  add(board, new THREE.PlaneGeometry(3.9, 2.1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, map: tex(512, 256, (g, a, b) => { g.fillStyle = '#7e5a3a'; g.fillRect(0, 0, a, b); for (let i = 0; i < 3000; i++) { g.fillStyle = `rgba(${40 + Math.random() * 60},25,10,.12)`; g.fillRect(Math.random() * a, Math.random() * b, 2, 2); } for (let i = 0; i < 9; i++) { g.save(); g.translate(50 + (i % 5) * 100, 40 + Math.floor(i / 5) * 110); g.rotate((Math.random() - .5) * .25); g.fillStyle = ['#f3e6b0', '#e9c9a1', '#cfe3c1'][i % 3]; g.fillRect(0, 0, 80, 80); g.fillStyle = 'rgba(0,0,0,.35)'; for (let k = 0; k < 4; k++) g.fillRect(10, 14 + k * 16, 60, 3); g.restore(); } }) }), 0, 0, 0.05, false);
  const bt = add(board, new THREE.PlaneGeometry(2.6, 0.5), new THREE.MeshBasicMaterial({ map: label('لوحة المهام', 512, 128, 'rgba(20,12,8,.9)', '#ffd9a0', 70), transparent: true }), 0, 1.5, 0.05, false);

  // ----- طاولات وكراسي -----
  const tableTop = mat(0x6b4429, 0.4), chairM = mat(0x2d3b36, 0.7);
  for (const [x, z] of TABLES) {
    cyl(scene, 0.04, 0.04, 0.72, metal, x, 0.36, z, 10); cyl(scene, 0.35, 0.38, 0.04, metal, x, 0.02, z, 20); cyl(scene, 0.62, 0.62, 0.05, tableTop, x, 0.745, z, 32);
    cyl(scene, 0.05, 0.06, 0.1, mat(0xf0e6d6, 0.5), x + 0.2, 0.82, z, 12);
    const cm = cyl(scene, 0.08, 0.08, 0.05, mat(0xffd27a, 0.3, 0, { emissive: 0xffa94d, emissiveIntensity: 0.9 }), x - 0.15, 0.8, z + 0.1, 12); cm.castShadow = false;
    for (const a of [0.6, 2.9]) { const cx = x + Math.cos(a) * 0.95, cz = z + Math.sin(a) * 0.95; const g = new THREE.Group(); g.position.set(cx, 0, cz); g.rotation.y = -a + Math.PI / 2; scene.add(g); box(g, 0.42, 0.05, 0.42, chairM, 0, 0.46, 0); box(g, 0.42, 0.5, 0.05, chairM, 0, 0.72, -0.2); for (const [lx, lz] of [[-.17, -.17], [.17, -.17], [-.17, .17], [.17, .17]]) cyl(g, 0.02, 0.02, 0.46, metal, lx, 0.23, lz, 8); }
  }
  // نباتات
  for (const [x, z] of [[-7, -6], [7, -6], [-7, 6], [7, 6]]) { cyl(scene, 0.28, 0.2, 0.5, mat(0x7a4b33, 0.8), x, 0.25, z, 16); for (let i = 0; i < 7; i++) add(scene, new THREE.SphereGeometry(0.32 - (i % 3) * 0.05, 10, 8), mat(0x2f6b3a + i * 0x010100, 0.8), x + Math.cos(i) * 0.2, 0.85 + (i % 4) * 0.2, z + Math.sin(i * 1.7) * 0.2); }

  // ----- الإضاءة -----
  scene.add(new THREE.HemisphereLight(0xffe2c0, 0x3a2418, 1.1));
  const lamps = [];
  for (const [x, z] of [[-4.5, 1.2], [0, 2.4], [4.5, 1.2], [-4.5, 5], [4.5, 5], [0, 5.6]]) {
    cyl(scene, 0.01, 0.01, h - 3.2, mat(0x111111), x, (h + 3.2) / 2, z, 4);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.24, 20, 1, true), mat(0x1c1c1c, 0.4, 0.6, { side: THREE.DoubleSide })); shade.position.set(x, 3.15, z); scene.add(shade);
    add(scene, new THREE.SphereGeometry(0.08, 12, 10), new THREE.MeshBasicMaterial({ color: 0xffd9a0 }), x, 3.05, z, false);
    lamps.push(new THREE.PointLight(0xffb866, 7, 7.5, 2)); lamps.at(-1).position.set(x, 2.95, z); scene.add(lamps.at(-1));
  }
  const key = new THREE.PointLight(0xffc98a, 12, 12, 2); key.position.set(0, 3.4, -3.6); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); scene.add(key);
  const spot = new THREE.SpotLight(0xffe3b8, 18, 9, 0.7, 0.6, 1.5); spot.position.set(0, 3.9, -2.5); spot.target = waiter; scene.add(spot);
  const boardLight = new THREE.SpotLight(0xfff0d0, 12, 7, 0.7, 0.5, 1.5); boardLight.position.set(-5.8, 3.9, 0); boardLight.target = board; scene.add(boardLight);

  // ----- التصادم والحركة -----
  const clamp = () => {
    player.x = Math.max(-7.0, Math.min(7.0, player.x)); player.z = Math.max(-2.4, Math.min(6.4, player.z));
    for (const [tx, tz] of TABLES) { let dx = player.x - tx, dz = player.z - tz, dist = Math.hypot(dx, dz); const min = 1.25; if (dist < min) { if (!dist) { dx = 1; dz = 0; dist = 1; } player.x = tx + dx / dist * min; player.z = tz + dz / dist * min; } }
  };
  function move(forward, strafe, dt, speed = 3.2) {
    const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
    player.x += (-s * forward + c * strafe) * speed * dt; player.z += (-c * forward - s * strafe) * speed * dt; clamp();
  }
  function look(dyaw, dpitch) { player.yaw -= dyaw; player.pitch = Math.max(-1.1, Math.min(1.1, player.pitch - dpitch)); }
  function nearest() {
    let best = null, bd = 1e9;
    for (const [id, p] of Object.entries(SPOTS)) { const dist = Math.hypot(player.x - p.x, player.z - p.z); if (dist < p.near && dist < bd) { best = id; bd = dist; } }
    return best;
  }
  function teleport(id) { if (id === 'board') { player.x = -4.6; player.z = 0.2; player.yaw = Math.PI / 2; } else { player.x = 0; player.z = 0.2; player.yaw = 0; } player.pitch = 0; clamp(); }

  function setQuality(q) {
    const c = Q[q] || Q.medium; renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, c.pr)); renderer.shadowMap.enabled = c.shadow; key.castShadow = c.shadow;
    scene.traverse(o => { if (o.material) o.material.needsUpdate = true; }); resize();
  }
  function resize() { const W = container.clientWidth || innerWidth, H = container.clientHeight || innerHeight; renderer.setSize(W, H); camera.aspect = W / H; camera.fov = W / H < 1 ? 94 : 72; camera.updateProjectionMatrix(); }
  addEventListener('resize', resize);

  let t = 0;
  function frame(dt) {
    t += dt;
    camera.position.set(player.x, 1.62 + Math.sin(t * 1.2) * 0.003, player.z); camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');
    const toP = Math.atan2(player.x - waiter.position.x, player.z - waiter.position.z); head.rotation.y += (Math.max(-0.9, Math.min(0.9, toP)) - head.rotation.y) * Math.min(1, dt * 3);
    torso.scale.y = 1 + Math.sin(t * 1.8) * 0.006; arms[0].rotation.x = Math.sin(t * 0.9) * 0.05;
    lamps.forEach((l, i) => { l.intensity = 7 + Math.sin(t * 2 + i) * 0.15; });
    renderer.render(scene, camera);
  }
  setQuality('medium');
  return { move, look, nearest, teleport, frame, setQuality, resize, player, renderer };
}
