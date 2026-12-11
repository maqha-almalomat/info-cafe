#!/bin/sh
# ينزّل three.js r160 (MIT) إلى vendor/ ليعمل الموقع بدون CDN.
set -e
cd "$(dirname "$0")/.."
npm pack three@0.160.0 --silent
tar -xzf three-0.160.0.tgz package/build/three.module.min.js package/LICENSE
cp package/build/three.module.min.js vendor/three.module.min.js
cp package/LICENSE vendor/THREE-LICENSE.txt
rm -rf package three-0.160.0.tgz
echo "تم: vendor/three.module.min.js"
