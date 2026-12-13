#!/bin/sh
set -eu
cd "$(dirname "$0")"
cargo build --release --locked --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir ../generated --out-name meetly \
  "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/meetly_core.wasm"
