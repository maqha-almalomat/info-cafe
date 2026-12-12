// الكافيه ثلاثي الأبعاد: قاعة واحدة، نادل واحد، لوحة مهام على الجدار، طاولات.
// المجسمات الحقيقية (GLB) وخرائط الإضاءة من Poly Haven وMint بترخيص CC0 — التفاصيل في ASSETS.md.
// لو فشل تحميل أي مجسم يفضل الشكل القديم مكانه، فالصفحة لا تتعطل.
import THREE from './three.js';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';
import { mergeGeometries, deinterleaveGeometry } from '../vendor/addons/utils/BufferGeometryUtils.js';
import { RGBELoader } from '../vendor/addons/loaders/RGBELoader.js';
import { staffName, staffTitle } from './voices.js';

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
  // كل واحد من الطقم له وقفة قريبة منه، ولما تقرب منه يطلع زر كلام باسمه
  waiter: { x: -3.5, z: -2.0, near: 2.3, label: 'تكلّم مع ' + staffName('waiter') },
  waitress: { x: 3.5, z: -2.0, near: 2.3, label: 'تكلّم مع ' + staffName('waitress') },
  manager: { x: 0.35, z: -2.55, near: 1.9, label: 'تكلّم مع ' + staffName('manager') },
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
  box(counter, 9.6, 1.05, 1.1, woodDark, 0, 0.525, -3.6); box(counter, 9.9, 0.1, 1.35, top, 0, 1.1, -3.6);
  box(counter, 9.6, 0.08, 0.2, mat(0x2c1a10), 0, 0.12, -3.0);
  cyl(counter, 0.022, 0.022, 9.2, brass, 0, 0.18, -3.0, 8).rotation.z = Math.PI / 2;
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
  for (const y of [1.6, 2.3, 3.0]) box(ph.shelves, 10.4, 0.07, 0.35, woodDark, 0, y, -d / 2 + 0.2);
  // نباتات مؤقتة
  for (const [x, z] of [[-7, -6], [7, -6], [-7, 6], [7, 6]]) { cyl(ph.plants, 0.28, 0.2, 0.5, mat(0x7a4b33, 0.8), x, 0.25, z, 16); for (let i = 0; i < 7; i++) add(ph.plants, new THREE.SphereGeometry(0.32 - (i % 3) * 0.05, 10, 8), mat(0x2f6b3a + i * 0x010100, 0.8), x + Math.cos(i) * 0.2, 0.85 + (i % 4) * 0.2, z + Math.sin(i * 1.7) * 0.2); }

  // ----- النادل: أشكال مؤقتة (تُستبدل) + اللافتة -----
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
  // النادل القديم ورا البار (شكله زي ما هو، مكانه بس اتغيّر عشان النادل الجديد يقف قدام البار)
  ph.waiter.position.set(0.55, 0, -4.4);
  ph.waiter.rotation.y = 0;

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
  const key = new THREE.SpotLight(0xffc98a, 13, 14, 1.0, 0.8, 1.4); key.position.set(0, 4.1, -1.2); key.target.position.set(0, 0, -2.4); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0012; key.shadow.normalBias = 0.02; scene.add(key); scene.add(key.target);
  const spotTarget = new THREE.Object3D(); spotTarget.position.set(0, 0, -2.4); scene.add(spotTarget);
  const spot = new THREE.SpotLight(0xffe3b8, 10, 9, 0.7, 0.75, 1.5); spot.position.set(0, 3.9, -2.5); spot.target = spotTarget; scene.add(spot);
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

  // ===== النوادل: مجسمات بهيكل عظمي وحركات (وقوف/مشي) =====
  const WAITER_SPEED = 1.15;
  const WAITER_POST = { x: SPOTS.waiter.x, z: SPOTS.waiter.z };

  // أسماء الحركات بتختلف بين الموديلات (Man_Idle / Female_Idle / CharacterArmature|Idle …)
  function actByName(acts, name) {
    if (acts[name]) return acts[name];
    const k = Object.keys(acts).find(n => new RegExp('(^|[|_])' + name + '$', 'i').test(n));
    return k ? acts[k] : null;
  }

  // نادل واحد متحرك: كل واحد له مجموعته ونموذجه وmixer وحركاته ومساره
  function makeWaiter(modelName, x, z, yaw, tint = 0xa78a63) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.rotation.y = yaw;
    group.userData.faceYaw = yaw;
    scene.add(group);
    const w = { group, model: null, mixer: null, act: {}, path: null, home: { x, z }, ready: false };

    w.play = function (name, fade = 0.25) {
      const next = actByName(w.act, name);
      if (!w.mixer || !next || w.mixer.__cur === next) return;
      next.reset().setEffectiveWeight(1).fadeIn(fade).play();
      if (w.mixer.__cur) w.mixer.__cur.fadeOut(fade);
      w.mixer.__cur = next;
    };
    w.walkTo = (tx, tz) => new Promise(res => { w.path = { x: tx, z: tz, res }; w.play('Walk', 0.2); });
    w.goHome = () => w.walkTo(w.home.x, w.home.z);
    w.faceTo = (tx, tz) => { group.userData.faceYaw = Math.atan2(tx - group.position.x, tz - group.position.z); };

    if (!modelName) return w;
    // في الوضع الخفيف ما بنطلبش المجسم أصلًا — الشكل المؤقت بيفضل مكانه
    (LITE ? new Promise(() => {}) : loadGltf(modelName)).then(g => {
      if (!g) return;
      const root = g.scene;
      root.updateMatrixWorld(true);
      let bb = new THREE.Box3().setFromObject(root);
      const h = Math.max(0.001, bb.max.y - bb.min.y);
      root.scale.setScalar(1.84 / h);
      root.updateMatrixWorld(true);
      bb = new THREE.Box3().setFromObject(root);
      root.position.y -= bb.min.y;
      // ألوان الموديل جاية vertex colors على مادة بيضاء، فبتطلع فاتحة وباردة عن المكان.
      // بنضربها في لون دافي غامق عشان تندمج مع نفس إضاءة المقهى وتون مابينج.
      // بنضرب لون المادة في اللون الدافي بدل ما نستبدله: الموديلات اللي بتيجي
      // بمواد منفصلة للهدوم (قميص/بنطلون/جزمة) بتفضل ألوانها متمايزة، واللي بتيجي
      // بـvertex colors (مادة بيضا) بتتلوّن دافي زي ما هي.
      const WARM = new THREE.Color(tint);
      root.traverse(n => {
        if (!n.isMesh) return;
        n.castShadow = false; n.receiveShadow = true;
        const mats = Array.isArray(n.material) ? n.material : [n.material];
        for (const m of mats) {
          if (!m) continue;
          if (m.color) m.color.multiply(WARM);
          m.roughness = 0.95; m.metalness = 0;
          if ('envMapIntensity' in m) m.envMapIntensity = 0.35;
          m.needsUpdate = true;
        }
      });
      w.model = root;
      root.userData.rigged = true;
      group.add(root);
      w.mixer = new THREE.AnimationMixer(root);
      for (const clip of g.animations || []) w.act[clip.name] = w.mixer.clipAction(clip);
      w.play('Idle', 0);
      // تثبيت على الأرض: بنقيس أوطى نقطة في المجسم بعد ما حركة الوقوف تشتغل،
      // لأن صندوق الحدود العادي مش دقيق في المجسمات المتحركة وبيسيب رجلين طايرة.
      w.mixer.update(0.001);
      group.updateMatrixWorld(true);
      const v = new THREE.Vector3();
      let minY = Infinity;
      root.traverse(n => {
        if (!n.isSkinnedMesh || !n.getVertexPosition) return;
        const pos = n.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) { n.getVertexPosition(i, v); v.applyMatrix4(n.matrixWorld); if (v.y < minY) minY = v.y; }
      });
      if (isFinite(minY)) root.position.y -= minY;
      w.ready = true;
    }).catch(e => console.warn('نادل ' + modelName + ': فشل التركيب', e));

    return w;
  }

  // النادلة تخدم الترابيزات، ونادل الاستقبال واقف عند البار
  const serve = makeWaiter(opts.waiterModel === undefined ? null : opts.waiterModel, SPOTS.waiter.x, SPOTS.waiter.z,
    opts.waiterYaw !== undefined ? opts.waiterYaw : 0,
    opts.waiterTint !== undefined ? opts.waiterTint : 0xf2e4d2);

  // بديل خفيف لمجسمات الطقم في الوضع الخفيف: تلات مجسمات صغيرة بأشكال ومادة مشتركة
  // (٩ نداءات رسم للطقم كله) بدل ما الشخصيات تبقى غير موجودة واللافتة والكلام يبقوا معلّقين في الهوا.
  const standGeo = {
    leg: new THREE.CylinderGeometry(0.075, 0.07, 0.82, 8),
    torso: new THREE.CylinderGeometry(0.2, 0.17, 0.62, 10),
    apron: new THREE.BoxGeometry(0.34, 0.5, 0.04),
    neck: new THREE.CylinderGeometry(0.055, 0.06, 0.1, 8),
    head: new THREE.SphereGeometry(0.145, 14, 12),
    hair: new THREE.SphereGeometry(0.15, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
  };
  const hairM = mat(0x1c120d, 0.9);
  function standIn() {
    const g = new THREE.Group();
    for (const x of [-0.1, 0.1]) { const l = new THREE.Mesh(standGeo.leg, pants); l.position.set(x, 0.41, 0); g.add(l); }
    const torso = new THREE.Mesh(standGeo.torso, shirt); torso.position.y = 1.13; g.add(torso);
    const ap = new THREE.Mesh(standGeo.apron, apron); ap.position.set(0, 0.98, 0.16); g.add(ap);
    const neck = new THREE.Mesh(standGeo.neck, skin); neck.position.y = 1.48; g.add(neck);
    const head = new THREE.Mesh(standGeo.head, skin); head.position.y = 1.65; g.add(head);
    const hair = new THREE.Mesh(standGeo.hair, hairM); hair.position.y = 1.66; g.add(hair);
    g.traverse(n => { if (n.isMesh) { n.castShadow = false; n.receiveShadow = true; } });
    return g;
  }

  // مجسم ثابت (بدون هيكل عظمي) — زي نادل Mint: بيقف مكانه وحركته بالكود
  const statics = [];
  const staff = { waiter: null, waitress: null, manager: null };   // مراجع الطقم الثابت (للأنشور والكاميرا)
  function makeStatic(modelName, x, z, yaw, tint) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    scene.add(g);
    const st = { group: g, model: null, ready: false, baseY: 0 };
    if (LITE) {
      // الوضع الخفيف: مجسم الطقم مش بيتحمّل أصلًا، فبنحط الشكل البسيط مكانه
      g.add(standIn()); st.ready = true; statics.push(st); return st;
    }
    loadGltf(modelName).then(root => {
      if (!root) return;
      const r = root.scene;
      r.updateMatrixWorld(true);
      let bb = new THREE.Box3().setFromObject(r);
      const h = Math.max(0.001, bb.max.y - bb.min.y);
      r.scale.setScalar(1.84 / h);
      r.updateMatrixWorld(true);
      bb = new THREE.Box3().setFromObject(r);
      r.position.y -= bb.min.y;
      const WARM = new THREE.Color(tint);
      r.traverse(n => {
        if (!n.isMesh) return;
        n.castShadow = false; n.receiveShadow = true;
        const ms = Array.isArray(n.material) ? n.material : [n.material];
        for (const m of ms) { if (!m) continue; if (m.color) m.color.multiply(WARM); m.roughness = 0.95; if ('envMapIntensity' in m) m.envMapIntensity = 0.35; m.needsUpdate = true; }
      });
      g.add(r); st.model = r; st.ready = true;
      // أول ما نادل Mint الحقيقي يتحمّل، نخفي الشكل المؤقت (بيفضل ظاهر في الوضع الخفيف)
      if (modelName === 'waiter') ph.waiter.visible = false;
    }).catch(e => console.warn('ثابت ' + modelName + ': فشل', e));
    statics.push(st);
    return st;
  }
  if (opts.staticWaiter) makeStatic(opts.staticWaiter.model, opts.staticWaiter.x, opts.staticWaiter.z, opts.staticWaiter.yaw || 0, opts.staticWaiter.tint === undefined ? 0xf2e4d2 : opts.staticWaiter.tint);
  // ورا البار: نادل Mint ونادلة Mint — مجسمين ثابتين، حركتهم بالكود (تنفّس وميل)
  // قدام البار: نادل Mint على الشمال ونادلة Mint على اليمين، على الطرفين
  const frontStaff = opts.frontStaff || [
    { model: 'waiter', x: -3.5, z: -2.25, yaw: 0 },
    { model: 'mint-waitress-a', x: 3.5, z: -2.25, yaw: 0 },
  ];
  if (!opts.noFrontStaff) frontStaff.forEach((f, i) => {
    const st = makeStatic(f.model, f.x, f.z, f.yaw || 0, f.tint === undefined ? 0xf2e4d2 : f.tint);
    if (i === 0) staff.waiter = st; else if (i === 1) staff.waitress = st;
  });
  // ورا البار: واحد من نفس العيلة بدون صينية
  const barStaff = opts.barStaff || [{ model: 'manager', x: 0.35, z: -4.25, yaw: 0 }];
  if (!opts.noBarStaff) barStaff.forEach((b, i) => {
    const st = makeStatic(b.model, b.x, b.z, b.yaw || 0, b.tint === undefined ? 0xf2e4d2 : b.tint);
    if (i === 0) staff.manager = st;
  });

  // لافتات نصية (للمقارنات والصور التوضيحية)
  for (const L of opts.extraLabels || []) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: label(L.text, 640, 128, 'rgba(20,12,8,.85)', '#ffd9a0', 46), transparent: true, depthWrite: false }));
    sp.scale.set(L.w || 1.7, L.h || 0.34, 1);
    sp.position.set(L.x, L.y === undefined ? 0.3 : L.y, L.z);
    scene.add(sp);
  }
  // لافتة الاسم فوق راس كل واحد من الطقم — الاسم من ملف الأصوات، مش الدور
  // اللافتة في المشهد نفسه (مش جوّه مجموعة الشخص) عشان نقدر نزحلقها على الشاشة
  // ناحية النص لما صاحبها يبقى قريب من حرف الكادر، بدل ما تتقطع.
  const nameTags = [];
  for (const who of ['waiter', 'waitress', 'manager']) {
    const st = staff[who];
    const g = st && st.group ? st.group : null;
    if (!g) continue;
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: label(staffTitle(who), 512, 110, 'rgba(20,12,8,.75)', '#ffd9a0', 52), transparent: true, depthWrite: false }));
    tag.scale.set(0.95, 0.204, 1);
    scene.add(tag);
    nameTags.push({ tag, g, y: 2.06 });
  }

  // واجهة النادل الأساسي (النادلة) — هي اللي ui.js وmain.js بيتكلموا معاها
  const waiterWalkTo = (x, z) => serve.walkTo(x, z);
  const waiterGoHome = () => serve.goHome();
  const waiterFaceTo = (x, z) => serve.faceTo(x, z);
  const waiterPos = () => ({ x: serve.group.position.x, z: serve.group.position.z });
  const playAct = (name, fade) => serve.play(name, fade);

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
    for (const x of [-4.8, -3.6, -2.4, -1.2, 0, 1.2, 2.4, 3.6, 4.8]) instance(m, { fit: 'y', size: 2.05, x, z: -d / 2 + 0.24 });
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
  // حدود القاعة بس (من غير عوائق) — للانزلاق وقت ما الكاميرا رايحة للكرسي
  const clampRoom = () => { player.x = Math.max(-7.0, Math.min(7.0, player.x)); player.z = Math.max(-2.4, Math.min(6.4, player.z)); };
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

  // موضع راس أي حد من الطقم على الشاشة (عشان فقاعة الكلام تقف جنبه) + حالة الكلام
  let talking = false, talkT = 0;
  const anchorV = new THREE.Vector3();
  function headOf(which) {
    const st = staff[which];
    const g = st && st.group ? st.group : serve.group;
    return { x: g.position.x, y: which === 'manager' ? 2.0 : 1.95, z: g.position.z };
  }
  function staffAnchor(which = 'waiter') {
    const p = headOf(which);
    anchorV.set(p.x, p.y, p.z).project(camera);
    const W = container.clientWidth || innerWidth, H = container.clientHeight || innerHeight;
    return { x: (anchorV.x * 0.5 + 0.5) * W, y: (-anchorV.y * 0.5 + 0.5) * H, visible: anchorV.z < 1 && Math.abs(anchorV.x) < 1.4 };
  }
  const waiterAnchor = () => staffAnchor('waiter');
  function setWaiterTalking(on) { talking = !!on; talkT = 0; }

  let t = 0;
  // وقفة كاميرا: نقف على مسافة من الهدف ونبص له، جوّه حدود المشي
  function faceSpot(tx, tz, dist = 1.7, pitch = -0.04) {
    const dx = player.x - tx, dz = player.z - tz, d = Math.hypot(dx, dz) || 1;
    const px = Math.max(-6.9, Math.min(6.9, tx + (dx / d) * dist));
    const pz = Math.max(-2.35, Math.min(6.3, tz + (dz / d) * dist));
    return { x: px, z: pz, yaw: Math.atan2(-(tx - px), -(tz - pz)), pitch };
  }
  // لما حد من الطقم يبدأ يتكلم، الكاميرا تقرب منه بهدوء بدل ما يفضل بعيد في نص القاعة
  // snap: الكاميرا تروح على طول (من غير انزلاق) — للمراسم عشان أول فريم يبقى وش لوش مع النادل
  function focusStaff(which = 'waiter', snap = false) {
    const p = headOf(which);
    const spot = faceSpot(p.x, p.z, which === 'manager' ? 2.2 : 1.9, -0.02);
    if (snap) { player.x = spot.x; player.z = spot.z; player.yaw = spot.yaw; player.pitch = spot.pitch; camGlide = null; clampRoom(); return; }
    camGlide = spot;
  }
  // نفس فكرة focusStaff، بس بنحدد منين نبص: نقطة ثابتة في أرض القاعة،
  // عشان الكاميرا ما تروحش جوه البار لو اللاعب واقف جنب حد تاني.
  function focusStaffAt(which = 'waiter', from) {
    // النادل اللي بيمشي ويتكلم هو المقصود، مش المجسم الساكن
    const p = which === 'waiter'
      ? { x: serve.group.position.x, y: 1.95, z: serve.group.position.z }
      : headOf(which);
    const dist = which === 'manager' ? 2.2 : 1.9;
    const ox = from && Number.isFinite(from.x) ? from.x : player.x;
    const oz = from && Number.isFinite(from.z) ? from.z : player.z;
    const dx = ox - p.x, dz = oz - p.z, d = Math.hypot(dx, dz) || 1;
    const px = Math.max(-6.9, Math.min(6.9, p.x + (dx / d) * dist));
    const pz = Math.max(-2.35, Math.min(6.3, p.z + (dz / d) * dist));
    camGlide = { x: px, z: pz, yaw: Math.atan2(-(p.x - px), -(p.z - pz)), pitch: -0.02 };
  }
  const focusWaiter = () => focusStaff('waiter');
  const focusManager = () => focusStaff('manager');
  function glide(dt) {
    if (!camGlide) return;
    const k = Math.min(1, dt * 2.6);
    player.x += (camGlide.x - player.x) * k;
    player.z += (camGlide.z - player.z) * k;
    let dy = camGlide.yaw - player.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    player.yaw += dy * k;
    player.pitch += (camGlide.pitch - player.pitch) * k;
    if (Math.hypot(camGlide.x - player.x, camGlide.z - player.z) < 0.05 && Math.abs(dy) < 0.02) {
      player.x = camGlide.x; player.z = camGlide.z; player.pitch = camGlide.pitch;
      const done = camGlide;
      if (done.seatOnArrive) seated = true;
      camGlide = null;
      if (done.res) done.res();   // المراسم بتستنى الإشعار ده عشان تكمّل
    }
    clampRoom();   // أثناء الانزلاق بنمنع الحدود بس، مش العوائق — وإلا الكرسي نفسه يطرد الكاميرا
  }

  // ===== القعدة على التربيزة =====
  let seated = false;
  let eyeH = 1.62;
  const tableBadges = new Map();   // رقم التربيزة -> sprite
  function nearestTable(x = player.x, z = player.z) {
    let best = 0, bd = Infinity;
    TABLES.forEach(([tx, tz], i) => { const d = Math.hypot(x - tx, z - tz); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  function seatAt(i) {
    const [tx, tz] = TABLES[i];
    // أقرب كرسي للاعب هو اللي بيقعد عليه
    let a = SEATS[0], bd = Infinity;
    for (const ang of SEATS) {
      const cx = tx + Math.cos(ang) * SEAT_R, cz = tz + Math.sin(ang) * SEAT_R;
      const d = Math.hypot(cx - player.x, cz - player.z);
      if (d < bd) { bd = d; a = ang; }
    }
    // نقعد على الكرسي ونسيب مسافة زيادة عن التربيزة، عشان التربيزة تبان قدامك مش شرحة
    const back = 0.42;
    const sx = tx + Math.cos(a) * (SEAT_R + back), sz = tz + Math.sin(a) * (SEAT_R + back);
    // بيبص على التربيزة، وبيلف شوية ناحية البار عشان النادل يبان في الكادر
    let syaw = Math.atan2(tx - sx, tz - sz) + Math.PI;
    const yawBar = Math.atan2(-(0 - sx), -(-3.6 - sz));
    let dy = yawBar - syaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    // لفّة صغيرة ناحية البار بس — كفاية إن اللي في القاعة يبان، ومش كفاية
    // تطلّع التربيزة بره الكادر (الكادر في البورتريه ضيق)
    syaw += dy * 0.40;
    // انزلاق الكاميرا للكرسي بدل النقل الفوري، والقعدة بتتحسب لما توصل.
    // بترجّع Promise بيتحل لما الكاميرا توصل الكرسي فعلًا.
    // القعدة: نبص على التربيزة وعلى اللي قدامنا في مستوى العين — مش على السقف
    return new Promise(res => { camGlide = { x: sx, z: sz, yaw: syaw, pitch: -0.36, seatOnArrive: true, res }; });
  }
  const standUp = () => { seated = false; };
  const isSeated = () => seated;
  // يوقف النادل جنب التربيزة (الناحية المقابلة للاعب)
  function waiterSpotAtTable(i) {
    const [tx, tz] = TABLES[i];
    const dx = tx - player.x, dz = tz - player.z;
    const d = Math.hypot(dx, dz) || 1;
    return { x: tx + (dx / d) * 0.95, z: tz + (dz / d) * 0.95 };
  }
  // لافتة فوق التربيزة: مهمة اليوم أو الطلب المفتوح
  function setTableBadge(i, text) {
    let sp = tableBadges.get(i);
    if (!text) { if (sp) { sp.parent && sp.parent.remove(sp); tableBadges.delete(i); } return; }
    const [tx, tz] = TABLES[i];
    if (!sp) {
      sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: label(text, 512, 128, 'rgba(20,12,8,.82)', '#ffd9a0', 52), transparent: true, depthWrite: false }));
      sp.scale.set(1.5, 0.38, 1); sp.position.set(tx, 1.5, tz);
      scene.add(sp); tableBadges.set(i, sp);
    } else {
      sp.material.map = label(text, 512, 128, 'rgba(20,12,8,.82)', '#ffd9a0', 52);
      sp.material.needsUpdate = true;
    }
  }

  // كل فريم: اللافتة فوق راس صاحبها، ولو طلعت بره الكادر بنسحبها جوّه بمسافة
  // تساوي نص عرضها على الشاشة، فتبقى كاملة وواضحة عند أي مسافة أو زاوية.
  const _tv = new THREE.Vector3(), _tp = new THREE.Vector3(), _te = new THREE.Vector3(), _tr = new THREE.Vector3();
  function updateNameTags() {
    if (!nameTags.length) return;
    camera.updateMatrixWorld();
    _tr.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    for (const it of nameTags) {
      const { tag, g } = it;
      _tv.set(g.position.x, it.y, g.position.z);
      _tp.copy(_tv).project(camera);
      if (_tp.z > 1 || _tp.z < -1) { tag.visible = false; continue; }
      tag.visible = true;
      // صاحب اللافتة بره الكادر؟ تبقى اللافتة تتشال — لافتة على حيطة فاضية أسوأ من مفيش لافتة
      if (Math.abs(_tp.x) > 1 || Math.abs(_tp.y) > 1) { tag.visible = false; continue; }
      _te.copy(_tv).addScaledVector(_tr, tag.scale.x * 0.5).project(camera);
      const half = Math.abs(_te.x - _tp.x) + 0.03;
      const lim = Math.max(0, 0.97 - half);
      const x = Math.max(-lim, Math.min(lim, _tp.x));
      tag.position.copy(_tv);
      if (x !== _tp.x) { _te.set(x, _tp.y, _tp.z).unproject(camera); tag.position.x += _te.x - _tv.x; }
    }
  }

  function frame(dt) {
    t += dt;
    glide(dt);
    updateNameTags();
    camera.position.set(player.x, eyeH + (seated ? -0.40 : 0) + Math.sin(t * 1.2) * 0.003, player.z); camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');
    // النوادل: اللي بيمشي بيمشي، واللي واقف بيلف ناحية اللاعب
    function updateWaiter(w, dt, facePlayer) {
      const g = w.group;
      if (w.path) {
        const dx = w.path.x - g.position.x, dz = w.path.z - g.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.06) {
          const done = w.path.res; w.path = null;
          w.play('Idle', 0.2);
          if (done) done();
        } else {
          const step = Math.min(dist, WAITER_SPEED * dt);
          g.position.x += (dx / dist) * step;
          g.position.z += (dz / dist) * step;
          g.rotation.y = Math.atan2(dx, dz);
          g.userData.faceYaw = g.rotation.y;
        }
      } else if (facePlayer) {
        const toPlayer = Math.atan2(player.x - g.position.x, player.z - g.position.z);
        const wantYaw = Math.max(-0.65, Math.min(0.65, toPlayer));
        g.rotation.y += (wantYaw - g.rotation.y) * Math.min(1, dt * 2.2);
      } else if (g.userData.faceYaw != null) {
        let d = g.userData.faceYaw - g.rotation.y;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        g.rotation.y += d * Math.min(1, dt * 3);
      }
      if (w.mixer) w.mixer.update(dt);
    }
    updateWaiter(serve, dt, true);
    // النادل القديم ورا البار: شكله زي ما هو، بس تنفّس وإيماءة راس وميل بسيط
    if (ph.waiter.visible) {
      torso.scale.y = 1 + Math.sin(t * 1.8) * 0.012;
      head.rotation.x = Math.sin(t * 1.05) * 0.045 + Math.sin(t * 0.41) * 0.02;
      head.rotation.z = Math.sin(t * 0.63) * 0.02;
      arms[0].rotation.x = Math.sin(t * 0.9) * 0.05;
      arms[1].rotation.x = -0.3 + Math.sin(t * 0.8 + 1) * 0.04;
      ph.waiter.rotation.z = Math.sin(t * 0.52) * 0.008;
    }
    // المجسمات الثابتة (بدون هيكل): تنفّس وميل بسيط بالكود
    for (const st of statics) {
      if (!st.ready) continue;
      st.group.position.y = Math.sin(t * 1.6 + 0.7) * 0.006;
      st.group.rotation.z = Math.sin(t * 0.55) * 0.005;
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
    waiterAnchor, staffAnchor, setWaiterTalking, focusWaiter, focusManager, focusStaff, focusStaffAt, staff,
    waiterWalkTo, waiterGoHome, waiterFaceTo, waiterPos, waiterPost: WAITER_POST,
    isRigged: () => !!(serve.model && serve.model.userData.rigged),
    waitersReady: () => !!(serve.ready || !serve.model) && statics.every(x => x.ready),
    staticsReady: () => statics.every(x => x.ready),
    nearestTable, seatAt, standUp, isSeated, waiterSpotAtTable, setTableBadge, tablePos: i => ({ x: TABLES[i][0], z: TABLES[i][1] }) };
}
