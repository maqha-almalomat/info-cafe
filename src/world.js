// الكافيه ثلاثي الأبعاد: قاعة واحدة، نادل واحد، لوحة مهام على الجدار، طاولات.
// المجسمات الحقيقية (GLB) وخرائط الإضاءة من Poly Haven وMint بترخيص CC0 — التفاصيل في ASSETS.md.
// لو فشل تحميل أي مجسم يفضل الشكل القديم مكانه، فالصفحة لا تتعطل.
import THREE from './three.js';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';
import { mergeGeometries, deinterleaveGeometry } from '../vendor/addons/utils/BufferGeometryUtils.js';
import { RGBELoader } from '../vendor/addons/loaders/RGBELoader.js';

// موبايل: دقة أقل، من غير antialias، ومن غير ظلال افتراضيًا — الظلال والـ AA أغلى حاجة على GPU ضعيف
const IS_MOBILE = /Android|iPhone|iPad|iPod|Mobile|IEMobile/i.test(navigator.userAgent)
  || (matchMedia('(pointer:coarse)').matches && innerWidth < 900);
const Q = {
  low: { pr: 0.8, shadow: false },
  medium: { pr: IS_MOBILE ? 1 : 1.2, shadow: !IS_MOBILE },
  high: { pr: IS_MOBILE ? 1.5 : 2, shadow: true },
};
export const ROOM = { w: 16, d: 14, h: 4.4 };
export const SPOTS = {
  waiter: { x: 0, z: -2.05, near: 6.4, label: 'تكلّم مع النادل' },
  board: { x: -7.6, z: 0, near: 4.2, label: 'افتح لوحة المهام' },
};
const TABLES = [[-4.5, 1.2], [0, 2.4], [4.5, 1.2], [-4.5, 5], [4.5, 5], [0, 5.6]];
const SEATS = [0.6, 2.9];      // زوايا الكراسي حول الطاولة
const SEAT_R = 0.95;           // بُعد الكرسي عن مركز الطاولة
const TABLE_H = 0.745;         // ارتفاع سطح الطاولة
const ASSETS = new URL('../vendor/', import.meta.url).href;

function tex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); } return t;
}
const brickTex = r => tex(512, 256, (g, w, h) => { g.fillStyle = '#2b1d17'; g.fillRect(0, 0, w, h); for (let y = 0; y < 8; y++) for (let x = -1; x < 8; x++) { g.fillStyle = `hsl(${12 + (x * 5 + y * 3) % 8},${38 + (x * 3) % 10}%,${26 + (x * 7 + y * 5) % 9}%)`; g.fillRect(x * 64 + (y % 2) * 32 + 2, y * 32 + 2, 60, 28); } }, r);
function label(text, w = 512, h = 128, bg = 'rgba(20,12,8,.0)', fg = '#f3d9a6', size = 64) {
  return tex(w, h, (g) => { g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.font = `bold ${size}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl'; g.fillText(text, w / 2, h / 2); });
}

export function createWorld(container, opts = {}) {
  // الوضع الخفيف (قرار المرحلة 5): من غير مجسمات GLB ولا خريطة HDRI ولا ظلال،
  // وبدقة أقل — للنت الضعيف والموبايلات القديمة. الأشكال البدائية بتفضل زي ما هي.
  const LITE = !!opts.lite;
  const renderer = new THREE.WebGLRenderer({ antialias: !IS_MOBILE, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = !IS_MOBILE;
  renderer.shadowMap.type = IS_MOBILE ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95; renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x120b08); scene.fog = new THREE.Fog(0x120b08, 16, 34);
  const camera = new THREE.PerspectiveCamera(72, 1, 0.05, 60);
  const player = { x: 0, z: 6, yaw: 0, pitch: 0 };
  let camGlide = null;   // انزلاق ناعم للكاميرا ناحية النادل وقت الشرح

  const mat = (c, r = 0.7, m = 0, extra = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m, envMapIntensity: 0.75, ...extra });
  const add = (parent, geo, m, x = 0, y = 0, z = 0, cast = true) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = cast; o.receiveShadow = true; parent.add(o); return o; };
  const box = (p, w, h, d, m, x, y, z) => add(p, new THREE.BoxGeometry(w, h, d), m, x, y, z);
  const cyl = (p, rt, rb, h, m, x, y, z, seg = 24) => add(p, new THREE.CylinderGeometry(rt, rb, h, seg), m, x, y, z);

  // ----- الإضاءة المحيطة من خريطة HDRI (Poly Haven، CC0) -----
  // أهم خطوة في الواقعية: الانعكاسات والضوء المحيط بقت من صورة مكان حقيقي بدل لون مسطح.
  const pmrem = new THREE.PMREMGenerator(renderer);
  if (!LITE && !IS_MOBILE) new RGBELoader().load(ASSETS + 'env/warm_restaurant_night_1k.hdr', (t) => {
    t.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = pmrem.fromEquirectangular(t).texture;
    t.dispose();
  }, undefined, (e) => console.warn('env map: تعذّر تحميل خريطة الإضاءة', e));
  // الموبايل: بيئة صغيرة مرسومة بالكود بدل ملف HDR بحجم 1.4 ميجا — نفس الإحساس الدافي من غير تحميل
  if (!LITE && IS_MOBILE) {
    const c = document.createElement('canvas'); c.width = 64; c.height = 32;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 32);
    grad.addColorStop(0, '#241608'); grad.addColorStop(0.45, '#5a3a22'); grad.addColorStop(1, '#120b08');
    g.fillStyle = grad; g.fillRect(0, 0, 64, 32);
    g.fillStyle = '#ffd9a0'; g.beginPath(); g.arc(32, 9, 5, 0, Math.PI * 2); g.fill();
    const t = new THREE.CanvasTexture(c);
    t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace;
    scene.environment = pmrem.fromEquirectangular(t).texture; t.dispose();
  }

  // الأرضية: خشب حقيقي بخرائط لون + نتوء + خشونة، وعليها طبقة ورنيش
  // (clearcoat) عشان تلمع وتعكس ضوء المقهى بدل ما تبقى مطفية.
  const tl = new THREE.TextureLoader();
  const floorMap = tl.load(ASSETS + 'tex/floor_diff.webp'); floorMap.colorSpace = THREE.SRGBColorSpace;
  const floorNor = tl.load(ASSETS + 'tex/floor_nor.webp');
  const floorRough = tl.load(ASSETS + 'tex/floor_rough.webp');
  for (const t of [floorMap, floorNor, floorRough]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(7, 6); t.anisotropy = 8; }
  const floorM = new THREE.MeshPhysicalMaterial({
    map: floorMap, normalMap: floorNor, roughnessMap: floorRough,
    roughness: 0.62, metalness: 0.02, envMapIntensity: 1.05,
    clearcoat: 0.8, clearcoatRoughness: 0.18,
  });
  floorM.normalScale.set(0.32, 0.32);
  const { w, d, h } = ROOM;
  const floor = add(scene, new THREE.PlaneGeometry(w, d), floorM, 0, 0, 0, false); floor.rotation.x = -Math.PI / 2;

  for (const bz of [-5.6, -2.8, 0, 2.8, 5.6]) box(scene, w, 0.22, 0.2, mat(0x241610, 0.85, 0, { envMapIntensity: 0.25 }), 0, h - 0.11, bz);
  const ceil = add(scene, new THREE.PlaneGeometry(w, d), mat(0x2a1b14, 0.9, 0, { envMapIntensity: 0.2, emissive: 0x3a2413, emissiveIntensity: 1.35 }), 0, h, 0, false); ceil.rotation.x = Math.PI / 2;
  const wallM = mat(0xa8938a, 0.9, 0, { map: brickTex([4, 1.5]), envMapIntensity: 0.4 });
  const wall = (ww, x, z, ry) => { const m = add(scene, new THREE.PlaneGeometry(ww, h), wallM, x, h / 2, z, false); m.rotation.y = ry; };
  wall(w, 0, -d / 2, 0); wall(w, 0, d / 2, Math.PI); wall(d, -w / 2, 0, Math.PI / 2); wall(d, w / 2, 0, -Math.PI / 2);
  // ألواح خشبية سفلية
  for (const [ww, x, z, ry] of [[w, 0, -d / 2 + 0.03, 0], [w, 0, d / 2 - 0.03, Math.PI], [d, -w / 2 + 0.03, 0, Math.PI / 2], [d, w / 2 - 0.03, 0, -Math.PI / 2]]) { const p = box(scene, ww, 1.0, 0.06, mat(0x3a2418, 0.6), x, 0.5, z); p.rotation.y = ry; }
  // نافذة بنور ليلي على الجدار الأيمن
  const winM = new THREE.MeshBasicMaterial({ map: tex(256, 256, (g, a, b) => { const gr = g.createLinearGradient(0, 0, 0, b); gr.addColorStop(0, '#1b2a4a'); gr.addColorStop(1, '#4b3a52'); g.fillStyle = gr; g.fillRect(0, 0, a, b); for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(255,230,170,${Math.random() * .8})`; g.fillRect(Math.random() * a, Math.random() * b * .7, 2, 2); } }) });
  for (const z of [-3.5, 3.5]) { const win = add(scene, new THREE.PlaneGeometry(3, 2), winM, w / 2 - 0.02, 2.2, z, false); win.rotation.y = -Math.PI / 2; box(scene, 0.08, 2.1, 0.08, mat(0x1a110c), w / 2 - 0.05, 2.2, z); box(scene, 0.08, 0.08, 3.1, mat(0x1a110c), w / 2 - 0.05, 2.2, z); }

  // ----- الكاونتر والرفوف -----
  const woodDark = mat(0x4a2c1a, 0.5, 0.02), top = mat(0x1a1512, 0.38, 0.12), metal = mat(0xb9b2a8, 0.34, 0.85), brass = mat(0xb08d24, 0.38, 0.9);
  const counter = new THREE.Group(); scene.add(counter);
  box(counter, 7, 1.05, 1.1, woodDark, 0, 0.525, -3.6); box(counter, 7.3, 0.1, 1.35, top, 0, 1.1, -3.6);
  box(counter, 7, 0.08, 0.2, mat(0x2c1a10), 0, 0.12, -3.0);
  cyl(counter, 0.022, 0.022, 6.6, brass, 0, 0.18, -3.0, 8).rotation.z = Math.PI / 2;
  // ماكينة قهوة: شكل مؤقت بسيط، بيتشال لما المجسم الحقيقي يوصل
  const phMachine = new THREE.Group(); counter.add(phMachine);
  box(phMachine, 1.1, 0.55, 0.6, metal, 2.3, 1.42, -3.8);
  // أكواب وكعك
  for (let i = 0; i < 5; i++) cyl(counter, 0.08, 0.06, 0.1, mat(0xf0e6d6, 0.5), -2.6 + i * 0.22, 1.2, -3.35, 14);
  cyl(counter, 0.28, 0.28, 0.12, mat(0xf3e0c0, 0.6), -1.4, 1.2, -3.7, 28); cyl(counter, 0.3, 0.3, 0.03, mat(0xdfe6ea, 0.2, 0.4), -1.4, 1.14, -3.7, 28);
  const sign = add(scene, new THREE.PlaneGeometry(3.4, 0.85), new THREE.MeshBasicMaterial({ map: label('☕  مقهى المعلومات', 1024, 256, 'rgba(0,0,0,0)', '#ffcf8a', 120), transparent: true }), 0, 3.7, -d / 2 + 0.05, false);

  const blockers = [{ x: SPOTS.waiter.x, z: SPOTS.waiter.z, r: 0.62 }];   // النادل والكنبة وطاولتها

  // ===== مجسمات مؤقتة من أشكال بسيطة، تُستبدل بالمجسمات الحقيقية لما توصل =====
  const ph = { waiter: new THREE.Group(), tables: new THREE.Group(), chairs: new THREE.Group(), shelves: new THREE.Group(), lamps: new THREE.Group(), plants: new THREE.Group(), sofa: new THREE.Group() };
  for (const g of Object.values(ph)) scene.add(g);

  // رفوف خلف النادل (مؤقتة)
  for (const y of [1.6, 2.3, 3.0]) box(ph.shelves, 6.4, 0.07, 0.35, woodDark, 0, y, -d / 2 + 0.2);
  // نباتات مؤقتة
  for (const [x, z] of [[-7, -6], [7, -6], [-7, 6], [7, 6]]) { cyl(ph.plants, 0.28, 0.2, 0.5, mat(0x7a4b33, 0.8), x, 0.25, z, 16); for (let i = 0; i < 7; i++) add(ph.plants, new THREE.SphereGeometry(0.32 - (i % 3) * 0.05, 10, 8), mat(0x2f6b3a + i * 0x010100, 0.8), x + Math.cos(i) * 0.2, 0.85 + (i % 4) * 0.2, z + Math.sin(i * 1.7) * 0.2); }

  // ----- النادل: أشكال مؤقتة (تُستبدل) + اللافتة -----
  const waiter = new THREE.Group(); waiter.position.set(SPOTS.waiter.x, 0, SPOTS.waiter.z); scene.add(waiter);
  const skin = mat(0xc99a78, 0.65), shirt = mat(0xf2ede4, 0.7), apron = mat(0x2d1f18, 0.8), pants = mat(0x1b1b22, 0.8);
  for (const x of [-0.11, 0.11]) cyl(ph.waiter, 0.08, 0.075, 0.82, pants, x, 0.41, 0, 12);
  const torso = cyl(ph.waiter, 0.2, 0.17, 0.62, shirt, 0, 1.13, 0, 18);
  box(ph.waiter, 0.34, 0.5, 0.04, apron, 0, 0.98, 0.16);
  const arms = [-1, 1].map(s => { const a = new THREE.Group(); a.position.set(s * 0.25, 1.38, 0); ph.waiter.add(a); cyl(a, 0.055, 0.05, 0.55, shirt, 0, -0.26, 0, 10); add(a, new THREE.SphereGeometry(0.058, 12, 10), skin, 0, -0.56, 0); return a; });
  const head = new THREE.Group(); head.position.set(0, 1.62, 0); ph.waiter.add(head);
  add(head, new THREE.SphereGeometry(0.135, 24, 18), skin, 0, 0.13, 0);
  add(head, new THREE.SphereGeometry(0.14, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), mat(0x1c120d, 0.9), 0, 0.16, -0.01);
  box(ph.waiter, 0.12, 0.05, 0.02, mat(0x7c1d1d), 0, 1.45, 0.19);
  arms[1].rotation.x = -0.3;
  ph.waiter.position.set(SPOTS.waiter.x, 0, SPOTS.waiter.z);
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: label('النادل', 256, 96, 'rgba(20,12,8,.75)', '#ffd9a0', 56), transparent: true })); tag.scale.set(0.9, 0.34, 1); tag.position.set(0, 2.05, 0); waiter.add(tag);

  // ----- لوحة المهام على الجدار الأيسر -----
  const board = new THREE.Group(); board.position.set(-w / 2 + 0.06, 2.0, 0); board.rotation.y = Math.PI / 2; scene.add(board);
  box(board, 4.2, 2.4, 0.08, mat(0x5a3820, 0.5), 0, 0, 0);
  add(board, new THREE.PlaneGeometry(3.9, 2.1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, map: tex(512, 256, (g, a, b) => { g.fillStyle = '#7e5a3a'; g.fillRect(0, 0, a, b); for (let i = 0; i < 3000; i++) { g.fillStyle = `rgba(${40 + Math.random() * 60},25,10,.12)`; g.fillRect(Math.random() * a, Math.random() * b, 2, 2); } for (let i = 0; i < 9; i++) { g.save(); g.translate(50 + (i % 5) * 100, 40 + Math.floor(i / 5) * 110); g.rotate((Math.random() - .5) * .25); g.fillStyle = ['#f3e6b0', '#e9c9a1', '#cfe3c1'][i % 3]; g.fillRect(0, 0, 80, 80); g.fillStyle = 'rgba(0,0,0,.35)'; for (let k = 0; k < 4; k++) g.fillRect(10, 14 + k * 16, 60, 3); g.restore(); } }) }), 0, 0, 0.05, false);
  const bt = add(board, new THREE.PlaneGeometry(2.6, 0.5), new THREE.MeshBasicMaterial({ map: label('لوحة المهام', 512, 128, 'rgba(20,12,8,.9)', '#ffd9a0', 70), transparent: true }), 0, 1.5, 0.05, false);

  // ----- طاولات وكراسي مؤقتة -----
  const tableWood = floorMap.clone(); tableWood.needsUpdate = true; tableWood.repeat.set(0.7, 0.7); tableWood.wrapS = tableWood.wrapT = THREE.RepeatWrapping;
  const tableTop = mat(0x6d4a30, 0.72, 0.02, { map: tableWood }), chairM = mat(0x2d3b36, 0.7);
  for (const [x, z] of TABLES) {
    cyl(ph.tables, 0.04, 0.04, 0.72, metal, x, 0.36, z, 10); cyl(ph.tables, 0.35, 0.38, 0.04, mat(0x6d6a66, 0.45, 0.6), x, 0.02, z, 20); cyl(ph.tables, 0.62, 0.62, 0.05, tableTop, x, TABLE_H - 0.025, z, 32);
    for (const a of SEATS) { const cx = x + Math.cos(a) * SEAT_R, cz = z + Math.sin(a) * SEAT_R; const g = new THREE.Group(); g.position.set(cx, 0, cz); g.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a)); ph.chairs.add(g); box(g, 0.42, 0.05, 0.42, chairM, 0, 0.46, 0); box(g, 0.42, 0.5, 0.05, chairM, 0, 0.72, -0.2); for (const [lx, lz] of [[-.17, -.17], [.17, -.17], [-.17, .17], [.17, .17]]) cyl(g, 0.02, 0.02, 0.46, metal, lx, 0.23, lz, 8); }
  }
  // كوب وشمعة على كل طاولة
  const props = new THREE.Group(); scene.add(props);
  for (const [x, z] of TABLES) {
    cyl(props, 0.05, 0.06, 0.1, mat(0xf0e6d6, 0.5), x + 0.2, TABLE_H + 0.05, z, 12);
    const cm = cyl(props, 0.08, 0.08, 0.05, mat(0xffd27a, 0.3, 0, { emissive: 0xffa94d, emissiveIntensity: 0.9 }), x - 0.15, TABLE_H + 0.03, z + 0.1, 12); cm.castShadow = false;
  }

  // ----- مصابيح معلقة مؤقتة -----
  const lamps = [];
  for (const [x, z] of TABLES) {
    cyl(ph.lamps, 0.01, 0.01, h - 3.2, mat(0x111111), x, (h + 3.2) / 2, z, 4);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.24, 20, 1, true), mat(0x1c1c1c, 0.4, 0.6, { side: THREE.DoubleSide })); shade.position.set(x, 3.15, z); ph.lamps.add(shade);
    add(ph.lamps, new THREE.SphereGeometry(0.08, 12, 10), new THREE.MeshBasicMaterial({ color: 0xffd9a0 }), x, 3.05, z, false);
  }
  // أضواء الطاولات (بدون ظلال، للدفء فقط)
  // على الموبايل: 3 لمبات بس بدل 6 — كل ضوء إضافي بيتحسب لكل بكسل في كل مادة
  const LAMP_BASE = IS_MOBILE ? 7.2 : 5.5;
  TABLES.forEach(([x, z], i) => {
    if (IS_MOBILE && i % 2) return;
    const l = new THREE.PointLight(0xffb866, LAMP_BASE, 7, 2); l.position.set(x, 2.95, z); scene.add(l); lamps.push(l);
  });
  // الضوء الرئيسي: وحده اللي بيرمي ظل، عشان الأداء على الموبايل
  const key = new THREE.SpotLight(0xffc98a, 26, 14, 1.0, 0.55, 1.4); key.position.set(0, 4.1, -1.2); key.target.position.set(0, 0, -2.4); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0012; key.shadow.normalBias = 0.02; scene.add(key); scene.add(key.target);
  const spot = new THREE.SpotLight(0xffe3b8, 16, 9, 0.7, 0.6, 1.5); spot.position.set(0, 3.9, -2.5); spot.target = waiter; scene.add(spot);
  const boardLight = new THREE.SpotLight(0xfff0d0, 12, 7, 0.7, 0.5, 1.5); boardLight.position.set(-5.8, 3.9, 0); boardLight.target = board; scene.add(boardLight);
  // الموبايل مش بيحمّل الـ HDR، فبنعوّض الإضاءة المحيطة بضوء سماوي + ambient + تعريض أعلى
  const HEMI = LITE ? 1.1 : (IS_MOBILE ? 0.72 : 0.5);
  scene.add(new THREE.HemisphereLight(0xffd9b0, 0x2a1a12, HEMI));
  if (IS_MOBILE && !LITE) {
    scene.add(new THREE.AmbientLight(0xffd9ae, 0.26));
    renderer.toneMappingExposure = 1.02;
  }
  // الوضع الخفيف مفيش فيه HDRI، فبنعوّض الإضاءة المحيطة بضوء ثابت رخيص عشان المكان ما يبقاش أسود
  if (LITE) { scene.add(new THREE.AmbientLight(0xffe0bb, 1.0)); scene.background = new THREE.Color(0x1b1109); }

  // ===== تحميل المجسمات الحقيقية =====
  const gl = new GLTFLoader();
  const loadGltf = name => new Promise(res => gl.load(ASSETS + 'models/' + name + '.glb', g => res(g), undefined, e => { console.warn('مجسم ' + name + ': تعذّر التحميل', e); res(null); }));
  const load = name => LITE ? new Promise(() => { /* الوضع الخفيف: مفيش تحميل مجسمات */ }) : loadGltf(name).then(g => g && g.scene);

  // وضع نسخة من مجسم: fit يحدد البُعد اللي بنظبط عليه الحجم
  function instance(src, o = {}) {
    const obj = src.clone(true);
    obj.rotation.y = o.rotY || 0;
    obj.updateMatrixWorld(true);
    let bb = new THREE.Box3().setFromObject(obj), size = bb.getSize(new THREE.Vector3());
    const base = o.fit === 'x' ? size.x : o.fit === 'z' ? size.z : o.fit === 'max' ? Math.max(size.x, size.y, size.z) : size.y;
    const s = (o.size || 1) / base;
    obj.scale.setScalar(s);
    obj.updateMatrixWorld(true);
    bb = new THREE.Box3().setFromObject(obj);
    const c = bb.getCenter(new THREE.Vector3());
    obj.position.set((o.x || 0) - c.x, (o.anchor === 'top' ? (o.y || 0) - bb.max.y : (o.y || 0) - bb.min.y), (o.z || 0) - c.z);
    obj.traverse(n => {
      if (!n.isMesh) return;
      n.castShadow = o.shadow !== false; n.receiveShadow = true;
      const ms = Array.isArray(n.material) ? n.material : [n.material];
      for (const m of ms) if (m) { m.envMapIntensity = o.env === undefined ? 0.85 : o.env; if (m.map) m.map.anisotropy = 4; }
    });
    (o.parent || scene).add(obj);
    return obj;
  }

  // ===== النادل: مجسم بهيكل عظمي وحركات (وقوف/مشي) =====
  let waiterModel = null, waiterMixer = null;
  const waiterAct = {};
  let waiterPath = null;
  const WAITER_POST = { x: SPOTS.waiter.x, z: SPOTS.waiter.z };
  const WAITER_SPEED = 1.15;

  function playAct(name, fade = 0.25) {
    const next = waiterAct[name];
    if (!waiterMixer || !next || waiterMixer.__cur === next) return;
    next.reset().setEffectiveWeight(1).fadeIn(fade).play();
    if (waiterMixer.__cur) waiterMixer.__cur.fadeOut(fade);
    waiterMixer.__cur = next;
  }

  function waiterWalkTo(x, z) {
    return new Promise(res => { waiterPath = { x, z, res }; playAct('Walk', 0.2); });
  }
  const waiterGoHome = () => waiterWalkTo(WAITER_POST.x, WAITER_POST.z);
  function waiterFaceTo(x, z) { waiter.userData.faceYaw = Math.atan2(x - waiter.position.x, z - waiter.position.z); }
  const waiterPos = () => ({ x: waiter.position.x, z: waiter.position.z });

  loadGltf('waiter-rig').then(g => {
    if (!g) return;
    const root = g.scene;
    root.updateMatrixWorld(true);
    ph.waiter.visible = false;
    const parts = [];
    root.traverse(n => { if (n.isSkinnedMesh) parts.push(n); });
    // ملاحظة: المجسم بييجي ٧ أجزاء على نفس الهيكل. الدمج في mesh واحد بيكسر التشكيل
    // (كل جزء له صف عظام منفصل في الملف)، فبنسيبه ٦ draw call وده أرخص من مجسم مشوّه.
    if (false && parts.length > 1) {
      try {
        // الملف مضغوط بـquantize فالصفات متشابكة (interleaved) — لازم نفكها الأول عشان الدمج
        const geos = parts.map(x => { const g2 = x.geometry.clone(); deinterleaveGeometry(g2); return g2; });
        const merged = mergeGeometries(geos, false);
        if (merged) {
          const src = parts[0];
          const sk = new THREE.SkinnedMesh(merged, src.material);
          // لازم نفس bindMatrix بتاع الجزء الأصلي، وإلا التشكيل بيتلخبط
          sk.bind(src.skeleton, src.bindMatrix.clone());
          sk.bindMode = src.bindMode;
          sk.position.copy(src.position); sk.quaternion.copy(src.quaternion); sk.scale.copy(src.scale);
          sk.frustumCulled = false; sk.castShadow = false; sk.receiveShadow = true;
          const parent = src.parent || root;
          for (const x of parts) x.parent && x.parent.remove(x);
          parent.add(sk);
        }
      } catch (e) { console.warn('دمج أجزاء النادل: فشل', e); }
    }
    root.updateMatrixWorld(true);
    let bb = new THREE.Box3().setFromObject(root);
    const h = Math.max(0.001, bb.max.y - bb.min.y);
    root.scale.setScalar(1.84 / h);
    root.updateMatrixWorld(true);
    bb = new THREE.Box3().setFromObject(root);
    root.position.y -= bb.min.y;
    // ألوان النادل جاية vertex colors على مادة بيضاء، فبتطلع فاتحة وباردة عن المكان.
    // بنضربها في لون دافي غامق عشان تندمج مع نفس إضاءة المقهى وتون مابينج.
    const WARM = new THREE.Color(0xa78a63);
    root.traverse(n => {
      if (!n.isMesh) return;
      n.castShadow = false; n.receiveShadow = true;
      const mats = Array.isArray(n.material) ? n.material : [n.material];
      for (const m of mats) {
        if (!m) continue;
        if (m.color) m.color.copy(WARM);
        m.roughness = 0.95; m.metalness = 0;
        if ('envMapIntensity' in m) m.envMapIntensity = 0.35;
        m.needsUpdate = true;
      }
    });
    waiterModel = root;
    waiterModel.userData.rigged = true;
    waiter.add(root);
    waiterMixer = new THREE.AnimationMixer(root);
    for (const clip of g.animations || []) waiterAct[clip.name] = waiterMixer.clipAction(clip);
    playAct('Idle', 0);
    waiter.rotation.y = Math.PI;
    waiter.userData.faceYaw = Math.PI;
  });

  load('chair').then(m => {
    if (!m) return;
    ph.chairs.visible = false;
    for (const [x, z] of TABLES) for (const a of SEATS) {
      const cx = x + Math.cos(a) * SEAT_R, cz = z + Math.sin(a) * SEAT_R;
      instance(m, { fit: 'y', size: 0.95, x: cx, z: cz, rotY: Math.atan2(-Math.cos(a), -Math.sin(a)) });
    }
  });

  load('shelf').then(m => {
    if (!m) return;
    ph.shelves.visible = false;
    for (const x of [-2.4, -1.2, 0, 1.2, 2.4]) instance(m, { fit: 'y', size: 2.05, x, z: -d / 2 + 0.24 });
  });

  load('chandelier').then(m => {
    if (!m) return;
    ph.lamps.visible = false;
    for (const [x, z] of TABLES) {
      const cordH = h - 3.86;
      cyl(scene, 0.008, 0.008, cordH, mat(0x1a120c), x, 3.86 + cordH / 2, z, 4).castShadow = false;
      instance(m, { fit: 'y', size: 0.82, x, z, y: 3.86, anchor: 'top', env: 1.1 });
    }
  });

  load('sofa').then(m => {
    if (!m) return;
    ph.sofa.visible = false;
    instance(m, { fit: 'y', size: 0.86, x: 6.15, z: 3.2, rotY: -Math.PI / 2 });
    blockers.push({ x: 6.15, z: 3.2, r: 1.15 });
  });
  load('table').then(m => {
    if (!m) return;
    instance(m, { fit: 'x', size: 1.25, x: 5.35, z: 3.2, rotY: Math.PI / 2 });
    blockers.push({ x: 5.35, z: 3.2, r: 0.75 });
  });

  load('plant').then(m => {
    if (!m) return;
    ph.plants.visible = false;
    for (const [x, z] of [[-7.1, -6.2], [7.1, -6.2], [-7.1, 6.2], [7.1, 6.2]]) instance(m, { fit: 'y', size: 1.35, x, z, rotY: Math.random() * 6.28 });
  });

  // ماكينة القهوة الحقيقية على البار (مجسم CC0 — التفاصيل في ASSETS.md)
  load('espresso').then(m => {
    if (!m) return;
    phMachine.visible = false;
    instance(m, { fit: 'y', size: 0.52, x: 2.35, y: 1.15, z: -3.72, rotY: 0, env: 1.15 });
  });

  // ----- التصادم والحركة -----
  const clamp = () => {
    player.x = Math.max(-7.0, Math.min(7.0, player.x)); player.z = Math.max(-2.4, Math.min(6.4, player.z));
    for (const [tx, tz] of TABLES) { let dx = player.x - tx, dz = player.z - tz, dist = Math.hypot(dx, dz); const min = 1.25; if (dist < min) { if (!dist) { dx = 1; dz = 0; dist = 1; } player.x = tx + dx / dist * min; player.z = tz + dz / dist * min; } }
    for (const b of blockers) { let dx = player.x - b.x, dz = player.z - b.z, dist = Math.hypot(dx, dz); if (dist < b.r) { if (!dist) { dx = 1; dz = 0; dist = 1; } player.x = b.x + dx / dist * b.r; player.z = b.z + dz / dist * b.r; } }
  };
  function move(forward, strafe, dt, speed = 3.2) {
    if (forward || strafe) camGlide = null;
    const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
    player.x += (-s * forward + c * strafe) * speed * dt; player.z += (-c * forward - s * strafe) * speed * dt; clamp();
  }
  function look(dyaw, dpitch) { camGlide = null; player.yaw -= dyaw; player.pitch = Math.max(-1.1, Math.min(1.1, player.pitch - dpitch)); }
  function nearest() {
    let best = null, bd = 1e9;
    for (const [id, p] of Object.entries(SPOTS)) { const dist = Math.hypot(player.x - p.x, player.z - p.z); if (dist < p.near && dist < bd) { best = id; bd = dist; } }
    return best;
  }
  function teleport(id) { if (id === 'board') { player.x = -4.6; player.z = 0.2; player.yaw = Math.PI / 2; } else { player.x = 0; player.z = 0.2; player.yaw = 0; } player.pitch = 0; clamp(); }

  function setQuality(q) {
    const c = LITE ? Q.low : (Q[q] || Q.medium); renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, c.pr)); renderer.shadowMap.enabled = c.shadow; key.castShadow = c.shadow;
    scene.traverse(o => { if (o.material) o.material.needsUpdate = true; }); resize();
  }
  function resize() { const W = container.clientWidth || innerWidth, H = container.clientHeight || innerHeight; renderer.setSize(W, H); camera.aspect = W / H; camera.fov = W / H < 1 ? 94 : 72; camera.updateProjectionMatrix(); }
  addEventListener('resize', resize);

  // موضع راس النادل على الشاشة (عشان فقاعة الكلام تقف جنبه) + حالة الكلام
  let talking = false, talkT = 0;
  const anchorV = new THREE.Vector3();
  function waiterAnchor() {
    anchorV.set(waiter.position.x, 2.02, waiter.position.z).project(camera);
    const W = container.clientWidth || innerWidth, H = container.clientHeight || innerHeight;
    return { x: (anchorV.x * 0.5 + 0.5) * W, y: (-anchorV.y * 0.5 + 0.5) * H, visible: anchorV.z < 1 && Math.abs(anchorV.x) < 1.4 };
  }
  function setWaiterTalking(on) { talking = !!on; talkT = 0; }

  let t = 0;
  // لما النادل يبدأ يشرح، الكاميرا تقرب منه بهدوء بدل ما يفضل بعيد في نص القاعة
  function focusWaiter() { camGlide = { x: 0, z: 1.25, yaw: 0, pitch: -0.03 }; }
  function glide(dt) {
    if (!camGlide) return;
    const k = Math.min(1, dt * 2.6);
    player.x += (camGlide.x - player.x) * k;
    player.z += (camGlide.z - player.z) * k;
    let dy = camGlide.yaw - player.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    player.yaw += dy * k;
    player.pitch += (camGlide.pitch - player.pitch) * k;
    if (Math.hypot(camGlide.x - player.x, camGlide.z - player.z) < 0.05 && Math.abs(dy) < 0.02) {
      player.x = camGlide.x; player.z = camGlide.z; player.pitch = camGlide.pitch; camGlide = null;
    }
    clamp();
  }

  function frame(dt) {
    t += dt;
    glide(dt);
    camera.position.set(player.x, 1.62 + Math.sin(t * 1.2) * 0.003, player.z); camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');
    // النادل: يلف ناحية اللاعب، يتنفس، ويهزّ راسه بلطف وهو بيتكلم
    const toPlayer = Math.atan2(player.x - waiter.position.x, player.z - waiter.position.z);
    const wantYaw = Math.max(-0.65, Math.min(0.65, toPlayer));
    waiter.rotation.y += (wantYaw - waiter.rotation.y) * Math.min(1, dt * 2.2);
    if (talking) talkT += dt;
    const nod = talking ? Math.sin(talkT * 3.1) * 0.035 : Math.sin(t * 0.9) * 0.008;
    if (waiterModel && waiterModel.userData.rigged) {
      if (waiterPath) {
        const dx = waiterPath.x - waiter.position.x, dz = waiterPath.z - waiter.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.06) {
          const done = waiterPath.res; waiterPath = null;
          playAct('Idle', 0.2);
          if (done) done();
        } else {
          const step = Math.min(dist, WAITER_SPEED * dt);
          waiter.position.x += (dx / dist) * step;
          waiter.position.z += (dz / dist) * step;
          waiter.rotation.y = Math.atan2(dx, dz);
          waiter.userData.faceYaw = waiter.rotation.y;
        }
      } else if (waiter.userData.faceYaw != null) {
        let d = waiter.userData.faceYaw - waiter.rotation.y;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        waiter.rotation.y += d * Math.min(1, dt * 3);
      }
      if (waiterMixer) waiterMixer.update(dt);
    } else if (waiterModel) {
      const ud = waiterModel.userData;
      const breathe = 1 + Math.sin(t * 1.7) * 0.007;
      waiterModel.scale.setScalar(ud.baseScale * breathe);
      waiterModel.position.set(ud.basePos.x, ud.basePos.y + Math.sin(t * 1.7) * 0.006, ud.basePos.z);
      waiterModel.rotation.y = ud.baseY + Math.sin(t * 0.7) * 0.012;
      waiterModel.rotation.x = nod;                      // إيماءة راس خفيفة
      waiterModel.rotation.z = Math.sin(t * 0.6) * 0.006; // ميل جانبي بسيط
    } else if (head) {
      head.rotation.y += (0 - head.rotation.y) * Math.min(1, dt * 3);   // المجموعة نفسها بتلف ناحية اللاعب
      torso.scale.y = 1 + Math.sin(t * 1.8) * 0.006; arms[0].rotation.x = Math.sin(t * 0.9) * 0.05;
    }
    lamps.forEach((l, i) => { l.intensity = LAMP_BASE + Math.sin(t * 2 + i) * 0.12; });
    autoPerf(dt);
    renderer.render(scene, camera);
  }

  // تعديل تلقائي: لو الجهاز مش مطلع الفريم في وقته، ننزّل الدقة الأول وبعدين نقفل الظلال
  let perfT = 0, perfN = 0, perfStep = 0;
  function applyPerfStep() {
    if (perfStep === 1) { renderer.setPixelRatio(Math.max(0.65, renderer.getPixelRatio() * 0.75)); resize(); }
    else if (perfStep === 2) { renderer.shadowMap.enabled = false; key.castShadow = false; scene.traverse(o => { if (o.material) o.material.needsUpdate = true; }); }
  }
  function autoPerf(dt) {
    if (perfStep >= 2) return;
    perfT += dt; perfN++;
    if (perfT < 2.5) return;
    const fps = perfN / perfT; perfT = 0; perfN = 0;
    if (fps < 34) { perfStep++; applyPerfStep(); }
  }
  setQuality(LITE ? 'low' : 'medium');
  return { move, look, nearest, teleport, frame, setQuality, resize, player, renderer, lite: LITE, isMobile: IS_MOBILE,
    waiterAnchor, setWaiterTalking, focusWaiter,
    waiterWalkTo, waiterGoHome, waiterFaceTo, waiterPos, waiterPost: WAITER_POST,
    isRigged: () => !!(waiterModel && waiterModel.userData.rigged) };
}
