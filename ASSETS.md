# الأصول ثلاثية الأبعاد والتراخيص

كل ما في هذا الملف مجاني للاستخدام التجاري، ولا يحتاج إلا الإشارة لصاحبه (وبعضه لا يحتاج إشارة أصلًا).
المصدر الرسمي لكل ملف مذكور تحته، والملفات كلها محفوظة داخل المستودع (`vendor/`) فالموقع لا يعتمد على أي خادم خارجي.

## مجسمات (GLB)

| الملف | الأصل | المصدر | الترخيص |
|---|---|---|---|
| `vendor/models/waiter.glb` | Restaurant Waiter Character | https://mint.gg/free-3d-models/restaurant-waiter-character | CC0 1.0 |
| `vendor/models/waiter-rig.glb` | Waiter (low-poly, هيكل عظمي 31 عظمة + حركات Idle/Walk/Run) | https://polyfork.dev/asset/waiter-73dab1 | CC BY 4.0 (ميش) + ترخيص Polyfork للاستخدام التجاري بدون إشارة |
| `vendor/models/chair.glb` | Dining Chair 02 (مُبسَّط الهندسة) | https://polyhaven.com/a/dining_chair_02 | CC0 1.0 |
| `vendor/models/shelf.glb` | Shelf 01 | https://polyhaven.com/a/Shelf_01 | CC0 1.0 |
| `vendor/models/chandelier.glb` | Chandelier 01 (مُبسَّط الهندسة) | https://polyhaven.com/a/Chandelier_01 | CC0 1.0 |
| `vendor/models/sofa.glb` | Sofa 01 | https://polyhaven.com/a/Sofa_01 | CC0 1.0 |
| `vendor/models/table.glb` | Wooden Table 01 | https://polyhaven.com/a/WoodenTable_01 | CC0 1.0 |
| `vendor/models/plant.glb` | Potted Plant 02 (مُبسَّط الهندسة) | https://polyhaven.com/a/potted_plant_02 | CC0 1.0 |
| `vendor/models/espresso.glb` | Coffee Machine (ماكينة إسبريسو ريترو، 16,552 مثلث) | https://grab3d.com/models/food/coffee-machine/ | CC0 1.0 |

Grab3D: كل النماذج تحت CC0 1.0، بدون تسجيل دخول وبدون إشارة (https://grab3d.com/).

Poly Haven: كل الأصول تحت CC0 1.0 (https://polyhaven.com/license).
Mint: كل النماذج في مكتبته المجانية تحت CC0 1.0 (https://mint.gg/free-3d-models).

`waiter-rig.glb` هو النادل الجديد: ٣,١٦٧ مثلث، ٣١ عظمة، ٣ حركات (وقوف/مشي/جري)، مادة واحدة، وبعد ضغط gltf-transform صار ٢٠٤ ك.ب بدل ٧١٤ ك.ب.
الملف الأصلي `waiter.glb` (مجسم ثابت من Mint، CC0) باقي في المستودع كنسخة احتياطية.

التعديلات التي أُجريت على الملفات: تحويل إلى GLB، وتصغير الخرائط إلى 512 بكسل، وتبسيط هندسة الكرسي والنجفة والنبات
(بأداة gltf-transform) لتخفيف الحجم على الموبايل. الشكل لم يتغيّر.

## خرائط الإضاءة والمواد

| الملف | الأصل | المصدر | الترخيص |
|---|---|---|---|
| `vendor/env/warm_restaurant_night_1k.hdr` | Warm Restaurant Night (HDRI) | https://polyhaven.com/a/warm_restaurant_night | CC0 1.0 |
| `vendor/tex/floor_diff.jpg` `floor_nor.jpg` `floor_rough.jpg` | Dark Wooden Planks | https://polyhaven.com/a/dark_wooden_planks | CC0 1.0 |

## مكتبات

| الملف | الأصل | الترخيص |
|---|---|---|
| `vendor/three.module.min.js` | three.js r160 | MIT — `vendor/THREE-LICENSE.txt` |
| `vendor/addons/loaders/GLTFLoader.js` | three.js r160 addons | MIT |
| `vendor/addons/loaders/RGBELoader.js` | three.js r160 addons | MIT |
| `vendor/addons/utils/BufferGeometryUtils.js` | three.js r160 addons | MIT |

ملاحظة: ملفات addons مأخوذة من `three@0.160.0/examples/jsm` ومعدَّلة في سطر واحد فقط: مسار الاستيراد من `'three'`
إلى `'../../three.module.min.js'`، لأن الموقع لا يستخدم import map.
