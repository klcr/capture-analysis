// node tools/match_wasm.js  照合の内側をWebAssembly（SIMD）にする。出力した文字列をdocs/js/core.jsのSIMDへ貼る。要 npm i wabt
// 特徴点は128個の整数（各16ビット）。距離の2乗 = |a|²+|b|²-2a・b。b[j]に近い順の1位と2位、a[i]側の1位を求める
const dot=Array.from({length:16},(_,k)=>`(i32x4.dot_i16x8_s (v128.load offset=${k*16} (local.get $p)) (v128.load offset=${k*16} (local.get $q)))`).reduce((s,d)=>`(i32x4.add ${s} ${d})`);
// 引数: a,na,b,nb は特徴点の先頭と数、A2,B2 は長さの2乗、out は[1位の番号,1位,2位]×na、cb,ci は b側の[最小],[その番号]
const wat=`(module (import "e" "m" (memory 1)) (func (export "f") (param $a i32) (param $na i32) (param $b i32) (param $nb i32) (param $A2 i32) (param $B2 i32) (param $out i32) (param $cb i32) (param $ci i32)
 (local $i i32) (local $j i32) (local $p i32) (local $q i32) (local $m1 i32) (local $m2 i32) (local $mi i32) (local $s i32) (local $v v128) (local $n i32)
 (loop $I
  (local.set $p (i32.add (local.get $a) (i32.shl (local.get $i) (i32.const 8)))) (local.set $n (i32.load (i32.add (local.get $A2) (i32.shl (local.get $i) (i32.const 2)))))
  (local.set $m1 (i32.const 1000000000)) (local.set $m2 (i32.const 1000000000)) (local.set $mi (i32.const -1)) (local.set $j (i32.const 0)) (local.set $q (local.get $b))
  (loop $J
   (local.set $v ${dot}) (local.set $v (i32x4.add (local.get $v) (i8x16.shuffle 8 9 10 11 12 13 14 15 0 1 2 3 4 5 6 7 (local.get $v) (local.get $v))))
   (local.set $s (i32.sub (i32.add (local.get $n) (i32.load (i32.add (local.get $B2) (i32.shl (local.get $j) (i32.const 2))))) (i32.shl (i32.add (i32x4.extract_lane 0 (local.get $v)) (i32x4.extract_lane 1 (local.get $v))) (i32.const 1))))
   (if (i32.lt_s (local.get $s) (i32.load (i32.add (local.get $cb) (i32.shl (local.get $j) (i32.const 2))))) (then (i32.store (i32.add (local.get $cb) (i32.shl (local.get $j) (i32.const 2))) (local.get $s)) (i32.store (i32.add (local.get $ci) (i32.shl (local.get $j) (i32.const 2))) (local.get $i))))
   (if (i32.lt_s (local.get $s) (local.get $m2)) (then (if (i32.lt_s (local.get $s) (local.get $m1)) (then (local.set $m2 (local.get $m1)) (local.set $m1 (local.get $s)) (local.set $mi (local.get $j))) (else (local.set $m2 (local.get $s))))))
   (local.set $q (i32.add (local.get $q) (i32.const 256))) (br_if $J (i32.lt_s (local.tee $j (i32.add (local.get $j) (i32.const 1))) (local.get $nb))))
  (i32.store (local.get $out) (local.get $mi)) (i32.store offset=4 (local.get $out) (local.get $m1)) (i32.store offset=8 (local.get $out) (local.get $m2)) (local.set $out (i32.add (local.get $out) (i32.const 12)))
  (br_if $I (i32.lt_s (local.tee $i (i32.add (local.get $i) (i32.const 1))) (local.get $na))))))`;
require('wabt')().then(w=>console.log(Buffer.from(w.parseWat('m.wat',wat,{simd:true}).toBinary({}).buffer).toString('base64')));
