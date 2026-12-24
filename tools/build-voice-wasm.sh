#!/bin/sh
# Builds the airway voice's WebAssembly from native/voice.c. Needs clang with the wasm32 target and wasm-ld (LLVM 18).
# The results are committed, so the game itself builds without clang.
set -e
cd "$(dirname "$0")/../src/audio/voices/physical/airway/native"
FLAGS="--target=wasm32 -O3 -ffast-math -fno-finite-math-only -mbulk-memory -fno-builtin-memset -fno-builtin-memcpy -nostdlib -Wl,--no-entry -Wl,-z,stack-size=65536 -Wl,--strip-all"
${CLANG:-clang} $FLAGS -msimd128 -o voice-simd.wasm voice.c
${CLANG:-clang} $FLAGS -o voice-plain.wasm voice.c
ls -l voice-*.wasm
