;; The only arithmetic the network needs, eight numbers at a time. $n is the number of neurons of one side (a multiple of 16).
;; This is the source of the short text of letters and digits in scripts/judge.js. After a change: translate it with wat2wasm
;; (free, part of WABT), write the result as base64 into judge.js, and run tools/check.mjs.
(module
  (import "m" "m" (memory 1))
  ;; to = from + rows a and c - rows s and t. A row holds one small number (8 bits) for each neuron.
  (func (export "move") (param $to i32) (param $from i32) (param $a i32) (param $s i32) (param $c i32) (param $t i32) (param $n i32)
    (local $end i32)
    (local.set $end (i32.add (local.get $a) (local.get $n)))
    (loop $next
      (v128.store (local.get $to)
        (i16x8.sub (i16x8.add (i16x8.sub (i16x8.add (v128.load (local.get $from)) (v128.load8x8_s (local.get $a))) (v128.load8x8_s (local.get $s))) (v128.load8x8_s (local.get $c))) (v128.load8x8_s (local.get $t))))
      (local.set $to (i32.add (local.get $to) (i32.const 16))) (local.set $from (i32.add (local.get $from) (i32.const 16)))
      (local.set $s (i32.add (local.get $s) (i32.const 8))) (local.set $c (i32.add (local.get $c) (i32.const 8))) (local.set $t (i32.add (local.get $t) (i32.const 8)))
      (br_if $next (i32.lt_u (local.tee $a (i32.add (local.get $a) (i32.const 8))) (local.get $end)))))
  ;; to = from + row a - row s
  (func (export "step") (param $to i32) (param $from i32) (param $a i32) (param $s i32) (param $n i32)
    (local $end i32)
    (local.set $end (i32.add (local.get $a) (local.get $n)))
    (loop $next
      (v128.store (local.get $to) (i16x8.sub (i16x8.add (v128.load (local.get $from)) (v128.load8x8_s (local.get $a))) (v128.load8x8_s (local.get $s))))
      (local.set $to (i32.add (local.get $to) (i32.const 16))) (local.set $from (i32.add (local.get $from) (i32.const 16)))
      (local.set $s (i32.add (local.get $s) (i32.const 8)))
      (br_if $next (i32.lt_u (local.tee $a (i32.add (local.get $a) (i32.const 8))) (local.get $end)))))
  ;; Every neuron is cut to 0..top, squared and weighed. Gives the sum over both sides.
  (func (export "sum") (param $own i32) (param $foe i32) (param $w i32) (param $v i32) (param $n i32) (param $top i32) (result i32)
    (local $end i32) (local $x v128) (local $y v128) (local $all v128) (local $t v128)
    (local.set $t (i16x8.splat (local.get $top)))
    (local.set $end (i32.add (local.get $own) (i32.shl (local.get $n) (i32.const 1))))
    (loop $next
      (local.set $x (i16x8.max_s (i16x8.min_s (v128.load (local.get $own)) (local.get $t)) (v128.const i32x4 0 0 0 0)))
      (local.set $y (i16x8.max_s (i16x8.min_s (v128.load (local.get $foe)) (local.get $t)) (v128.const i32x4 0 0 0 0)))
      (local.set $all (i32x4.add (local.get $all) (i32x4.add
        (i32x4.dot_i16x8_s (i16x8.mul (local.get $x) (v128.load (local.get $w))) (local.get $x))
        (i32x4.dot_i16x8_s (i16x8.mul (local.get $y) (v128.load (local.get $v))) (local.get $y)))))
      (local.set $foe (i32.add (local.get $foe) (i32.const 16))) (local.set $w (i32.add (local.get $w) (i32.const 16))) (local.set $v (i32.add (local.get $v) (i32.const 16)))
      (br_if $next (i32.lt_u (local.tee $own (i32.add (local.get $own) (i32.const 16))) (local.get $end))))
    (i32.add (i32.add (i32x4.extract_lane 0 (local.get $all)) (i32x4.extract_lane 1 (local.get $all))) (i32.add (i32x4.extract_lane 2 (local.get $all)) (i32x4.extract_lane 3 (local.get $all))))))
