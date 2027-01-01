#!/bin/sh
# tools/fast.c を docs/js/fast.js にする。要 clang と wasm-ld（Ubuntuなら clang lld）。出力の後に node tools/stamp.js
cd "$(dirname "$0")/.." || exit 1; T=$(mktemp)
clang --target=wasm32 -O3 -msimd128 -ffp-contract=off -fno-builtin -nostdlib -Wl,--no-entry,--import-memory,--export-dynamic,--export=__heap_base,--strip-all,-z,stack-size=16384 -o "$T" tools/fast.c || exit 1
{ echo '// tools/fast.sh が tools/fast.c から作る。直接は書き換えない'; printf "const FAST='%s';\nif(typeof module!=='undefined')module.exports=FAST;\n" "$(base64 -w0 "$T")"; } > docs/js/fast.js; wc -c docs/js/fast.js; rm "$T"
