#!/usr/bin/env bash
# Builds cpp/*.cpp -> public/wasm/geo.wasm (Emscripten, freestanding module, no JS glue).
# Usage: scripts/build-wasm.sh   (sources ~/emsdk/emsdk_env.sh if emcc is not on PATH)
# The game runs fine without the .wasm (JS kernels in src/wasm/kernels.js are the fallback).
set -euo pipefail
cd "$(dirname "$0")/.."
command -v emcc >/dev/null 2>&1 || source "${EMSDK_ENV:-$HOME/emsdk/emsdk_env.sh}" >/dev/null 2>&1
mkdir -p public/wasm
emcc cpp/geo.cpp -o public/wasm/geo.wasm -O3 -ffp-contract=off -fno-math-errno ${WASM_SIMD:+-msimd128} \
  --no-entry -sSTANDALONE_WASM=1 -sFILESYSTEM=0 -sINITIAL_MEMORY=33554432 -sALLOW_MEMORY_GROWTH=1 \
  -sMAXIMUM_MEMORY=1073741824 -sSTACK_SIZE=65536 -sEXPORTED_FUNCTIONS=_geo_alloc,_geo_mark,_geo_reset,_geo_table,_geo_count,_geo_expand \
  -sERROR_ON_UNDEFINED_SYMBOLS=1 -Wl,--strip-all
ls -l public/wasm/geo.wasm
