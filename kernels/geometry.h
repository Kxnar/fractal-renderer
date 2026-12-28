// ---------- Geometry / IFS Helpers (fillBg, applyHits, IFS Chaos Sampling) ----------

// Precomputed powers M^(2^k) of the 32x32 GF(2) matrix for xorshift32.
// Allows O(1) jumping of xorshift32 by any distance < 2^25 steps.
static uint32_t xs_pow[25][32];
static int xs_pow_ready = 0;

static inline uint32_t gf2_apply32(const uint32_t M[32], uint32_t s) {
  uint32_t r = 0u;
  while (s) {
    int b = __builtin_ctz(s);
    r ^= M[b];
    s &= s - 1u;
  }
  return r;
}

static void ensure_xs_pow(void) {
  if (xs_pow_ready) return;
  for (int b = 0; b < 32; b++) {
    xs_pow[0][b] = xorshift32(1u << b);
  }
  for (int k = 1; k < 25; k++) {
    for (int b = 0; b < 32; b++) {
      xs_pow[k][b] = gf2_apply32(xs_pow[k - 1], xs_pow[k - 1][b]);
    }
  }
  xs_pow_ready = 1;
}

static inline uint32_t xorshift32_jump(uint32_t s, uint32_t steps) {
  for (int k = 0; steps; k++, steps >>= 1) {
    if (steps & 1u) s = gf2_apply32(xs_pow[k], s);
  }
  return s;
}

static inline v128_t xorshift32_4(v128_t s) {
  s = wasm_v128_xor(s, wasm_i32x4_shl(s, 13));
  s = wasm_v128_xor(s, wasm_u32x4_shr(s, 17));
  s = wasm_v128_xor(s, wasm_i32x4_shl(s, 5));
  return s;
}

static uint32_t bg_preview_lut[1024];
static int bg_preview_lut_ready = 0;

static void ensure_bg_preview_lut(void) {
  if (bg_preview_lut_ready) return;
  for (int i = 0; i < 1024; i++) {
    double base = 7.0 + ((double)i * 0.009765625 - 5.0);
    uint32_t r = clamp_u8(base);
    uint32_t g = clamp_u8(base + 3.0);
    uint32_t b = clamp_u8(base + 10.0);
    bg_preview_lut[i] = r | (g << 8) | (b << 16) | 0xff000000u;
  }
  bg_preview_lut_ready = 1;
}

// Pack two background pixels whose `base` values are in [-1.0, 15.0] into two
// RGBA uint32s with bit-exact IEEE-754 round-to-nearest-even matching clamp_u8.
static inline v128_t pack_bg_2(v128_t b01) {
  const v128_t v3 = wasm_f64x2_const(3.0, 3.0);
  const v128_t v10 = wasm_f64x2_const(10.0, 10.0);
  const v128_t vzero = wasm_i32x4_const(0, 0, 0, 0);
  const v128_t valpha = wasm_i32x4_const((int)0xff000000u, (int)0xff000000u, 0, 0);
  v128_t r = wasm_i32x4_max(wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_nearest(b01)), vzero);
  v128_t g = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_nearest(wasm_f64x2_add(b01, v3)));
  v128_t b = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_nearest(wasm_f64x2_add(b01, v10)));
  return wasm_v128_or(
    wasm_v128_or(r, wasm_i32x4_shl(g, 8)),
    wasm_v128_or(wasm_i32x4_shl(b, 16), valpha)
  );
}

// Fast 4-lane f32 Cody-Waite sin for fill_bg fast path (checked against half-integer guard).
static inline v128_t k_sin_4f(v128_t x) {
  v128_t kf = wasm_f32x4_nearest(wasm_f32x4_mul(x, wasm_f32x4_splat(0.63661977236758134308f)));
  v128_t r = wasm_f32x4_sub(
    wasm_f32x4_sub(x, wasm_f32x4_mul(kf, wasm_f32x4_splat(1.5707962512969970703125f))),
    wasm_f32x4_mul(kf, wasm_f32x4_splat(7.54978941586159635335e-8f))
  );
  v128_t r2 = wasm_f32x4_mul(r, r);
  v128_t sp = wasm_f32x4_add(wasm_f32x4_splat(-1.9841269841e-4f), wasm_f32x4_mul(r2, wasm_f32x4_splat(2.7557319224e-6f)));
  sp = wasm_f32x4_add(wasm_f32x4_splat(8.3333333333e-3f), wasm_f32x4_mul(r2, sp));
  sp = wasm_f32x4_add(wasm_f32x4_splat(-0.16666666667f), wasm_f32x4_mul(r2, sp));
  sp = wasm_f32x4_mul(r, wasm_f32x4_add(wasm_f32x4_splat(1.0f), wasm_f32x4_mul(r2, sp)));

  v128_t cp = wasm_f32x4_add(wasm_f32x4_splat(-1.3888888889e-3f), wasm_f32x4_mul(r2, wasm_f32x4_splat(2.4801587302e-5f)));
  cp = wasm_f32x4_add(wasm_f32x4_splat(4.1666666667e-2f), wasm_f32x4_mul(r2, cp));
  cp = wasm_f32x4_add(wasm_f32x4_splat(-0.5f), wasm_f32x4_mul(r2, cp));
  cp = wasm_f32x4_add(wasm_f32x4_splat(1.0f), wasm_f32x4_mul(r2, cp));

  v128_t k32 = wasm_i32x4_trunc_sat_f32x4(kf);
  v128_t use_cos = wasm_i32x4_ne(wasm_v128_and(k32, wasm_i32x4_splat(1)), wasm_i32x4_splat(0));
  v128_t sign = wasm_i32x4_shl(wasm_v128_and(k32, wasm_i32x4_splat(2)), 30);
  return wasm_v128_xor(wasm_v128_bitselect(cp, sp, use_cos), sign);
}

EXPORT void fill_bg(uint8_t* pxs, int w, int h, double cx, double cy, double unit, int preview) {
  uint32_t s = 14739u ^ 0x9e3779b9u;
  if (preview) {
    ensure_bg_preview_lut();
    uint32_t* dst32 = (uint32_t*)pxs;
    int n = w * h;
    if (n >= 1024) {
      ensure_xs_pow();
      int q = n >> 2;
      uint32_t s0 = s;
      uint32_t s1 = xorshift32_jump(s0, (uint32_t)q);
      uint32_t s2 = xorshift32_jump(s1, (uint32_t)q);
      uint32_t s3 = xorshift32_jump(s2, (uint32_t)q);
      v128_t vs = wasm_i32x4_make((int)s0, (int)s1, (int)s2, (int)s3);
      v128_t vmask = wasm_i32x4_splat(1023);
      uint32_t* p0 = dst32;
      uint32_t* p1 = dst32 + q;
      uint32_t* p2 = dst32 + 2 * q;
      uint32_t* p3 = dst32 + 3 * q;
      for (int i = 0; i < q; i++) {
        vs = xorshift32_4(vs);
        v128_t m = wasm_v128_and(vs, vmask);
        p0[i] = bg_preview_lut[(uint32_t)wasm_i32x4_extract_lane(m, 0)];
        p1[i] = bg_preview_lut[(uint32_t)wasm_i32x4_extract_lane(m, 1)];
        p2[i] = bg_preview_lut[(uint32_t)wasm_i32x4_extract_lane(m, 2)];
        p3[i] = bg_preview_lut[(uint32_t)wasm_i32x4_extract_lane(m, 3)];
      }
      s = (uint32_t)wasm_i32x4_extract_lane(vs, 3);
      for (int i = q << 2; i < n; i++) {
        s = xorshift32(s);
        dst32[i] = bg_preview_lut[s & 1023u];
      }
      return;
    }
    for (int i = 0; i < n; i++) {
      s = xorshift32(s);
      dst32[i] = bg_preview_lut[s & 1023u];
    }
    return;
  }

  double hw = (double)w * 0.5, hh = (double)h * 0.5;
  int sinStep = unit < 0.015 ? 4 : 1;
  double invStep = 1.0 / (double)sinStep;

  // Check if all sin arguments stay safely within range for fast f32x4 / f64x2 paths.
  double maxPx = k_fabs(cx) + hw * unit;
  double maxPy = k_fabs(cy) + hh * unit;
  int simd_sin_ok = (maxPx * 7.0 + 2.0 < 1e9) && (maxPy * 8.0 + maxPx < 1e9);
  int f32_sin_ok = (maxPx * 7.0 + 2.0 < 64.0) && (maxPy * 8.0 + maxPx < 64.0);

  if (sinStep == 4 && f32_sin_ok && w >= 4 && h >= 4) {
    ensure_xs_pow();
    const v128_t v2_f32 = wasm_f32x4_splat(2.0f);
    const v128_t v3_f32 = wasm_f32x4_splat(3.0f);
    const v128_t v7_f32 = wasm_f32x4_splat(7.0f);
    const v128_t vscale_f32 = wasm_f32x4_splat(0.009765625f);
    const v128_t vinv4_f32 = wasm_f32x4_splat(0.25f);
    const v128_t vmask = wasm_i32x4_splat(1023);
    const v128_t v_half_lim = wasm_f32x4_splat(0.4998f);
    const v128_t v_zero = wasm_i32x4_const(0, 0, 0, 0);
    const v128_t v_010100 = wasm_i32x4_splat(0x00010100);
    const v128_t v_ff0a0300 = wasm_i32x4_splat((int)0xff0a0300u);

    int w4 = w & ~3;
    int y = 0;
    for (; y + 3 < h; y += 4) {
      uint32_t sr0 = s;
      uint32_t sr1 = xorshift32_jump(sr0, (uint32_t)w);
      uint32_t sr2 = xorshift32_jump(sr1, (uint32_t)w);
      uint32_t sr3 = xorshift32_jump(sr2, (uint32_t)w);
      v128_t vs = wasm_i32x4_make((int)sr0, (int)sr1, (int)sr2, (int)sr3);

      double py8_d0 = (cy + ((double)(y + 0) - hh) * unit) * 8.0;
      double py8_d1 = (cy + ((double)(y + 1) - hh) * unit) * 8.0;
      double py8_d2 = (cy + ((double)(y + 2) - hh) * unit) * 8.0;
      double py8_d3 = (cy + ((double)(y + 3) - hh) * unit) * 8.0;
      v128_t vpy8 = wasm_f32x4_make((float)py8_d0, (float)py8_d1, (float)py8_d2, (float)py8_d3);

      double px0_d = cx - hw * unit;
      v128_t vpx0 = wasm_f32x4_splat((float)px0_d);
      v128_t w0_f = wasm_f32x4_mul(v3_f32, k_sin_4f(wasm_f32x4_add(wasm_f32x4_mul(vpx0, v7_f32), k_sin_4f(wasm_f32x4_add(vpy8, vpx0)))));

      uint8_t* r0 = pxs + (((y + 0) * w) << 2);
      uint8_t* r1 = pxs + (((y + 1) * w) << 2);
      uint8_t* r2 = pxs + (((y + 2) * w) << 2);
      uint8_t* r3 = pxs + (((y + 3) * w) << 2);

      for (int x = 0; x < w4; x += 4) {
        double px1_d = cx + ((double)(x + 4) - hw) * unit;
        v128_t vpx1 = wasm_f32x4_splat((float)px1_d);
        v128_t w1_f = wasm_f32x4_mul(v3_f32, k_sin_4f(wasm_f32x4_add(wasm_f32x4_mul(vpx1, v7_f32), k_sin_4f(wasm_f32x4_add(vpy8, vpx1)))));
        v128_t dw_f = wasm_f32x4_mul(wasm_f32x4_sub(w1_f, w0_f), vinv4_f32);
        v128_t vs_save = vs;

        // Unrolled 4 columns -> 4x4 transpose -> 4x 128-bit stores, single near-half check!
        v128_t s0 = xorshift32_4(vs);
        v128_t s1 = xorshift32_4(s0);
        v128_t s2 = xorshift32_4(s1);
        v128_t s3 = xorshift32_4(s2);
        vs = s3;

        v128_t wa0 = w0_f;
        v128_t wa1 = wasm_f32x4_add(wa0, dw_f);
        v128_t wa2 = wasm_f32x4_add(wa1, dw_f);
        v128_t wa3 = wasm_f32x4_add(wa2, dw_f);

        v128_t bf0 = wasm_f32x4_add(wasm_f32x4_add(v2_f32, wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_v128_and(s0, vmask)), vscale_f32)), wa0);
        v128_t bf1 = wasm_f32x4_add(wasm_f32x4_add(v2_f32, wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_v128_and(s1, vmask)), vscale_f32)), wa1);
        v128_t bf2 = wasm_f32x4_add(wasm_f32x4_add(v2_f32, wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_v128_and(s2, vmask)), vscale_f32)), wa2);
        v128_t bf3 = wasm_f32x4_add(wasm_f32x4_add(v2_f32, wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_v128_and(s3, vmask)), vscale_f32)), wa3);

        v128_t rbf0 = wasm_f32x4_nearest(bf0);
        v128_t rbf1 = wasm_f32x4_nearest(bf1);
        v128_t rbf2 = wasm_f32x4_nearest(bf2);
        v128_t rbf3 = wasm_f32x4_nearest(bf3);

        v128_t dmax01 = wasm_f32x4_pmax(wasm_f32x4_abs(wasm_f32x4_sub(bf0, rbf0)), wasm_f32x4_abs(wasm_f32x4_sub(bf1, rbf1)));
        v128_t dmax23 = wasm_f32x4_pmax(wasm_f32x4_abs(wasm_f32x4_sub(bf2, rbf2)), wasm_f32x4_abs(wasm_f32x4_sub(bf3, rbf3)));
        v128_t dmax = wasm_f32x4_pmax(dmax01, dmax23);

        if (__builtin_expect(!wasm_v128_any_true(wasm_f32x4_ge(dmax, v_half_lim)), 1)) {
          v128_t rr0 = wasm_i32x4_trunc_sat_f32x4(rbf0);
          v128_t rr1 = wasm_i32x4_trunc_sat_f32x4(rbf1);
          v128_t rr2 = wasm_i32x4_trunc_sat_f32x4(rbf2);
          v128_t rr3 = wasm_i32x4_trunc_sat_f32x4(rbf3);

          v128_t c0 = wasm_v128_or(wasm_i32x4_max(rr0, v_zero), wasm_i32x4_add(wasm_i32x4_mul(rr0, v_010100), v_ff0a0300));
          v128_t c1 = wasm_v128_or(wasm_i32x4_max(rr1, v_zero), wasm_i32x4_add(wasm_i32x4_mul(rr1, v_010100), v_ff0a0300));
          v128_t c2 = wasm_v128_or(wasm_i32x4_max(rr2, v_zero), wasm_i32x4_add(wasm_i32x4_mul(rr2, v_010100), v_ff0a0300));
          v128_t c3 = wasm_v128_or(wasm_i32x4_max(rr3, v_zero), wasm_i32x4_add(wasm_i32x4_mul(rr3, v_010100), v_ff0a0300));

          // 4x4 32-bit transpose: columns (c0..c3) -> rows (t0..t3), 128-bit stores!
          v128_t u0 = wasm_i32x4_shuffle(c0, c1, 0, 4, 1, 5);
          v128_t u1 = wasm_i32x4_shuffle(c2, c3, 0, 4, 1, 5);
          v128_t u2 = wasm_i32x4_shuffle(c0, c1, 2, 6, 3, 7);
          v128_t u3 = wasm_i32x4_shuffle(c2, c3, 2, 6, 3, 7);

          int off = x << 2;
          wasm_v128_store(r0 + off, wasm_i64x2_shuffle(u0, u1, 0, 2));
          wasm_v128_store(r1 + off, wasm_i64x2_shuffle(u0, u1, 1, 3));
          wasm_v128_store(r2 + off, wasm_i64x2_shuffle(u2, u3, 0, 2));
          wasm_v128_store(r3 + off, wasm_i64x2_shuffle(u2, u3, 1, 3));
        } else {
          // Exact f64 recomputation for this 4x4 block (~0.6% of blocks).
          vs = vs_save;
          double pxa = cx + ((double)x - hw) * unit;
          double pys[4] = { py8_d0, py8_d1, py8_d2, py8_d3 };
          uint8_t* rows[4] = { r0, r1, r2, r3 };
          uint32_t st[4] = {
            (uint32_t)wasm_i32x4_extract_lane(vs, 0),
            (uint32_t)wasm_i32x4_extract_lane(vs, 1),
            (uint32_t)wasm_i32x4_extract_lane(vs, 2),
            (uint32_t)wasm_i32x4_extract_lane(vs, 3)
          };
          for (int r = 0; r < 4; r++) {
            double wa = 3.0 * k_sin(pxa * 7.0 + k_sin(pys[r] + pxa));
            double wb = 3.0 * k_sin(px1_d * 7.0 + k_sin(pys[r] + px1_d));
            double dw = (wb - wa) * 0.25;
            double wave = wa;
            uint32_t sk = st[r];
            for (int k = 0; k < 4; k++, wave += dw) {
              sk = xorshift32(sk);
              double base = 7.0 + ((double)(sk & 1023u) * 0.009765625 - 5.0) + wave;
              uint8_t* dst = rows[r] + ((x + k) << 2);
              dst[0] = clamp_u8(base);
              dst[1] = clamp_u8(base + 3.0);
              dst[2] = clamp_u8(base + 10.0);
              dst[3] = 255;
            }
            st[r] = sk;
          }
          vs = wasm_i32x4_make((int)st[0], (int)st[1], (int)st[2], (int)st[3]);
        }

        w0_f = w1_f;
      }

      if (w4 < w) {
        int rem = w - w4;
        double invRem = 1.0 / (double)rem;
        double pxa = cx + ((double)w4 - hw) * unit;
        double pxb = cx + ((double)w - hw) * unit;
        uint32_t st[4] = {
          (uint32_t)wasm_i32x4_extract_lane(vs, 0),
          (uint32_t)wasm_i32x4_extract_lane(vs, 1),
          (uint32_t)wasm_i32x4_extract_lane(vs, 2),
          (uint32_t)wasm_i32x4_extract_lane(vs, 3)
        };
        double pys[4] = { py8_d0, py8_d1, py8_d2, py8_d3 };
        uint8_t* rows[4] = { r0, r1, r2, r3 };
        for (int r = 0; r < 4; r++) {
          double w0 = 3.0 * k_sin(pxa * 7.0 + k_sin(pys[r] + pxa));
          double w1 = 3.0 * k_sin(pxb * 7.0 + k_sin(pys[r] + pxb));
          double dw = (w1 - w0) * invRem;
          double wave = w0;
          uint32_t sk = st[r];
          for (int x = w4; x < w; x++, wave += dw) {
            sk = xorshift32(sk);
            double base = 7.0 + ((double)(sk & 1023u) * 0.009765625 - 5.0) + wave;
            uint8_t* dst = rows[r] + (x << 2);
            dst[0] = clamp_u8(base);
            dst[1] = clamp_u8(base + 3.0);
            dst[2] = clamp_u8(base + 10.0);
            dst[3] = 255;
          }
          if (r == 3) s = sk;
        }
      } else {
        s = (uint32_t)wasm_i32x4_extract_lane(vs, 3);
      }
    }
    for (; y < h; y++) {
      double py = cy + ((double)y - hh) * unit, py8 = py * 8.0;
      uint8_t* row = pxs + ((y * w) << 2);
      double px0 = cx - hw * unit;
      double w0 = 3.0 * k_sin(px0 * 7.0 + k_sin(py8 + px0));
      for (int x = 0; x < w; ) {
        int nx = x + 4 < w ? x + 4 : w;
        double px1 = cx + ((double)nx - hw) * unit;
        double w1 = 3.0 * k_sin(px1 * 7.0 + k_sin(py8 + px1));
        double dw = (w1 - w0) * (nx - x == 4 ? 0.25 : 1.0 / (double)(nx - x));
        double wave = w0;
        for (; x < nx; x++, wave += dw) {
          s = xorshift32(s);
          double base = 7.0 + ((double)(s & 1023u) * 0.009765625 - 5.0) + wave;
          uint8_t* dst = row + (x << 2);
          dst[0] = clamp_u8(base);
          dst[1] = clamp_u8(base + 3.0);
          dst[2] = clamp_u8(base + 10.0);
          dst[3] = 255;
        }
        w0 = w1;
      }
    }
    return;
  }

  if (sinStep == 4 && simd_sin_ok && w >= 4 && h >= 4) {
    ensure_xs_pow();
    const v128_t v2 = wasm_f64x2_const(2.0, 2.0);
    const v128_t v3 = wasm_f64x2_const(3.0, 3.0);
    const v128_t v7 = wasm_f64x2_const(7.0, 7.0);
    const v128_t vscale = wasm_f64x2_const(0.009765625, 0.009765625);
    const v128_t vinv4 = wasm_f64x2_const(0.25, 0.25);
    const v128_t vmask = wasm_i32x4_splat(1023);
    int w4 = w & ~3;
    int y = 0;
    for (; y + 3 < h; y += 4) {
      uint32_t sr0 = s;
      uint32_t sr1 = xorshift32_jump(sr0, (uint32_t)w);
      uint32_t sr2 = xorshift32_jump(sr1, (uint32_t)w);
      uint32_t sr3 = xorshift32_jump(sr2, (uint32_t)w);
      v128_t vs = wasm_i32x4_make((int)sr0, (int)sr1, (int)sr2, (int)sr3);

      double py0 = cy + ((double)(y + 0) - hh) * unit;
      double py1 = cy + ((double)(y + 1) - hh) * unit;
      double py2 = cy + ((double)(y + 2) - hh) * unit;
      double py3 = cy + ((double)(y + 3) - hh) * unit;
      v128_t py8_01 = wasm_f64x2_make(py0 * 8.0, py1 * 8.0);
      v128_t py8_23 = wasm_f64x2_make(py2 * 8.0, py3 * 8.0);

      double px0 = cx - hw * unit;
      v128_t vpx0 = wasm_f64x2_splat(px0);
      v128_t vpx0_7 = wasm_f64x2_mul(vpx0, v7);
      v128_t w0_01 = wasm_f64x2_mul(v3, k_sin_2(wasm_f64x2_add(vpx0_7, k_sin_2(wasm_f64x2_add(py8_01, vpx0)))));
      v128_t w0_23 = wasm_f64x2_mul(v3, k_sin_2(wasm_f64x2_add(vpx0_7, k_sin_2(wasm_f64x2_add(py8_23, vpx0)))));

      uint8_t* r0 = pxs + (((y + 0) * w) << 2);
      uint8_t* r1 = pxs + (((y + 1) * w) << 2);
      uint8_t* r2 = pxs + (((y + 2) * w) << 2);
      uint8_t* r3 = pxs + (((y + 3) * w) << 2);

      for (int x = 0; x < w4; x += 4) {
        double px1 = cx + ((double)(x + 4) - hw) * unit;
        v128_t vpx1 = wasm_f64x2_splat(px1);
        v128_t vpx1_7 = wasm_f64x2_mul(vpx1, v7);
        v128_t w1_01 = wasm_f64x2_mul(v3, k_sin_2(wasm_f64x2_add(vpx1_7, k_sin_2(wasm_f64x2_add(py8_01, vpx1)))));
        v128_t w1_23 = wasm_f64x2_mul(v3, k_sin_2(wasm_f64x2_add(vpx1_7, k_sin_2(wasm_f64x2_add(py8_23, vpx1)))));

        v128_t dw_01 = wasm_f64x2_mul(wasm_f64x2_sub(w1_01, w0_01), vinv4);
        v128_t dw_23 = wasm_f64x2_mul(wasm_f64x2_sub(w1_23, w0_23), vinv4);

        // Advance 4 xorshift steps for all 4 rows in SIMD and pack 4 rows at a time without transpose.
        const v128_t v_half_lim = wasm_f64x2_const(0.4999, 0.4999);
        const v128_t v_zero = wasm_i32x4_const(0, 0, 0, 0);
        const v128_t v_010100 = wasm_i32x4_splat(0x00010100);
        const v128_t v_ff0a0300 = wasm_i32x4_splat((int)0xff0a0300u);

        v128_t wa_01 = w0_01, wa_23 = w0_23;
        for (int k = 0; k < 4; k++) {
          vs = xorshift32_4(vs);
          v128_t m = wasm_v128_and(vs, vmask);
          v128_t n01 = wasm_f64x2_add(v2, wasm_f64x2_mul(wasm_f64x2_convert_low_i32x4(m), vscale));
          v128_t n23 = wasm_f64x2_add(v2, wasm_f64x2_mul(wasm_f64x2_convert_low_i32x4(wasm_i32x4_shuffle(m, m, 2, 3, 2, 3)), vscale));
          v128_t b01 = wasm_f64x2_add(n01, wa_01);
          v128_t b23 = wasm_f64x2_add(n23, wa_23);

          v128_t rb01 = wasm_f64x2_nearest(b01);
          v128_t rb23 = wasm_f64x2_nearest(b23);
          v128_t near_half = wasm_v128_or(
            wasm_f64x2_ge(wasm_f64x2_abs(wasm_f64x2_sub(b01, rb01)), v_half_lim),
            wasm_f64x2_ge(wasm_f64x2_abs(wasm_f64x2_sub(b23, rb23)), v_half_lim)
          );
          v128_t rgba;
          if (__builtin_expect(!wasm_v128_any_true(near_half), 1)) {
            v128_t r_raw = wasm_i32x4_shuffle(
              wasm_i32x4_trunc_sat_f64x2_zero(rb01),
              wasm_i32x4_trunc_sat_f64x2_zero(rb23),
              0, 1, 4, 5
            );
            v128_t r = wasm_i32x4_max(r_raw, v_zero);
            rgba = wasm_v128_or(r, wasm_i32x4_add(wasm_i32x4_mul(r_raw, v_010100), v_ff0a0300));
          } else {
            rgba = wasm_i64x2_shuffle(pack_bg_2(b01), pack_bg_2(b23), 0, 2);
          }

          int off = (x + k) << 2;
          wasm_v128_store32_lane(r0 + off, rgba, 0);
          wasm_v128_store32_lane(r1 + off, rgba, 1);
          wasm_v128_store32_lane(r2 + off, rgba, 2);
          wasm_v128_store32_lane(r3 + off, rgba, 3);

          wa_01 = wasm_f64x2_add(wa_01, dw_01);
          wa_23 = wasm_f64x2_add(wa_23, dw_23);
        }

        w0_01 = w1_01;
        w0_23 = w1_23;
      }

      // Tail pixels (w & 3) for the 4 rows
      if (w4 < w) {
        int rem = w - w4;
        double invRem = 1.0 / (double)rem;
        double px1 = cx + ((double)w - hw) * unit;
        uint32_t st[4] = {
          (uint32_t)wasm_i32x4_extract_lane(vs, 0),
          (uint32_t)wasm_i32x4_extract_lane(vs, 1),
          (uint32_t)wasm_i32x4_extract_lane(vs, 2),
          (uint32_t)wasm_i32x4_extract_lane(vs, 3)
        };
        double w0s[4] = {
          wasm_f64x2_extract_lane(w0_01, 0), wasm_f64x2_extract_lane(w0_01, 1),
          wasm_f64x2_extract_lane(w0_23, 0), wasm_f64x2_extract_lane(w0_23, 1)
        };
        double pys[4] = { py0 * 8.0, py1 * 8.0, py2 * 8.0, py3 * 8.0 };
        uint8_t* rows[4] = { r0, r1, r2, r3 };
        for (int k = 0; k < 4; k++) {
          double w1 = 3.0 * k_sin(px1 * 7.0 + k_sin(pys[k] + px1));
          double dw = (w1 - w0s[k]) * invRem;
          double wave = w0s[k];
          uint32_t sk = st[k];
          for (int x = w4; x < w; x++, wave += dw) {
            sk = xorshift32(sk);
            double base = 7.0 + ((double)(sk & 1023u) * 0.009765625 - 5.0) + wave;
            uint8_t* dst = rows[k] + (x << 2);
            dst[0] = clamp_u8(base);
            dst[1] = clamp_u8(base + 3.0);
            dst[2] = clamp_u8(base + 10.0);
            dst[3] = 255;
          }
          if (k == 3) s = sk;
        }
      } else {
        s = (uint32_t)wasm_i32x4_extract_lane(vs, 3);
      }
    }
    // Remaining rows (h & 3)
    for (; y < h; y++) {
      double py = cy + ((double)y - hh) * unit, py8 = py * 8.0;
      uint8_t* row = pxs + ((y * w) << 2);
      double px0 = cx - hw * unit;
      double w0 = 3.0 * k_sin(px0 * 7.0 + k_sin(py8 + px0));
      for (int x = 0; x < w; ) {
        int nx = x + 4 < w ? x + 4 : w;
        double px1 = cx + ((double)nx - hw) * unit;
        double w1 = 3.0 * k_sin(px1 * 7.0 + k_sin(py8 + px1));
        double dw = (w1 - w0) * (nx - x == 4 ? 0.25 : 1.0 / (double)(nx - x));
        double wave = w0;
        for (; x < nx; x++, wave += dw) {
          s = xorshift32(s);
          double base = 7.0 + ((double)(s & 1023u) * 0.009765625 - 5.0) + wave;
          uint8_t* dst = row + (x << 2);
          dst[0] = clamp_u8(base);
          dst[1] = clamp_u8(base + 3.0);
          dst[2] = clamp_u8(base + 10.0);
          dst[3] = 255;
        }
        w0 = w1;
      }
    }
    return;
  }

  for (int y = 0; y < h; y++) {
    double py = cy + ((double)y - hh) * unit, py8 = py * 8.0;
    uint8_t* row = pxs + ((y * w) << 2);
    if (sinStep == 1) {
      int x = 0;
      if (simd_sin_ok) {
        const v128_t v2 = wasm_f64x2_const(2.0, 2.0);
        const v128_t v3 = wasm_f64x2_const(3.0, 3.0);
        const v128_t v7 = wasm_f64x2_const(7.0, 7.0);
        const v128_t vpy8 = wasm_f64x2_splat(py8);
        for (; x + 1 < w; x += 2) {
          double px0 = cx + ((double)x - hw) * unit;
          double px1 = cx + ((double)(x + 1) - hw) * unit;
          v128_t vpx = wasm_f64x2_make(px0, px1);
          v128_t vw = wasm_f64x2_mul(v3, k_sin_2(wasm_f64x2_add(wasm_f64x2_mul(vpx, v7), k_sin_2(wasm_f64x2_add(vpy8, vpx)))));
          uint32_t s0 = xorshift32(s);
          uint32_t s1 = xorshift32(s0);
          s = s1;
          v128_t vn = wasm_f64x2_make((double)(s0 & 1023u) * 0.009765625, (double)(s1 & 1023u) * 0.009765625);
          v128_t b01 = wasm_f64x2_add(wasm_f64x2_add(v2, vn), vw);
          wasm_v128_store64_lane(row + (x << 2), pack_bg_2(b01), 0);
        }
      }
      for (; x < w; x++) {
        double px = cx + ((double)x - hw) * unit;
        s = xorshift32(s);
        double base = 7.0 + ((double)(s & 1023u) * 0.009765625 - 5.0) + 3.0 * k_sin(px * 7.0 + k_sin(py8 + px));
        uint8_t* dst = row + (x << 2);
        dst[0] = clamp_u8(base);
        dst[1] = clamp_u8(base + 3.0);
        dst[2] = clamp_u8(base + 10.0);
        dst[3] = 255;
      }
    } else {
      double px0 = cx - hw * unit;
      double w0 = 3.0 * k_sin(px0 * 7.0 + k_sin(py8 + px0));
      for (int x = 0; x < w; ) {
        int nx = x + sinStep < w ? x + sinStep : w;
        double px1 = cx + ((double)nx - hw) * unit;
        double w1 = 3.0 * k_sin(px1 * 7.0 + k_sin(py8 + px1));
        double dw = (w1 - w0) * (nx - x == sinStep ? invStep : 1.0 / (double)(nx - x));
        double wave = w0;
        for (; x < nx; x++, wave += dw) {
          s = xorshift32(s);
          double base = 7.0 + ((double)(s & 1023u) * 0.009765625 - 5.0) + wave;
          uint8_t* dst = row + (x << 2);
          dst[0] = clamp_u8(base);
          dst[1] = clamp_u8(base + 3.0);
          dst[2] = clamp_u8(base + 10.0);
          dst[3] = 255;
        }
        w0 = w1;
      }
    }
  }
}

typedef struct {
  uint32_t key;
  uint32_t packed; // non-zero bit 31 = exact u8 saturating add (R,G,B,0)
  double r, g, b;
} HitCacheEntry;

static inline uint32_t try_pack_rgb_add(double ar, double ag, double ab) {
  if (!(ar >= 0.0 && ar <= 255.0 && ag >= 0.0 && ag <= 255.0 && ab >= 0.0 && ab <= 255.0)) return 0u;
  double rr = k_rint(ar), rg = k_rint(ag), rb = k_rint(ab);
  if (k_fabs(ar - rr) < 0.4999 && k_fabs(ag - rg) < 0.4999 && k_fabs(ab - rb) < 0.4999) {
    uint32_t ur = (uint32_t)(int)rr;
    uint32_t ug = (uint32_t)(int)rg;
    uint32_t ub = (uint32_t)(int)rb;
    return ur | (ug << 8) | (ub << 16) | 0x80000000u;
  }
  return 0u;
}

static inline void apply_hit_cached(
  uint8_t* dst, float hi,
  const float* lutR, const float* lutG, const float* lutB,
  double satR, double satG, double satB, uint32_t satPacked,
  HitCacheEntry cache[128]
) {
  if (hi >= 17.9382f) {
    if (satPacked) {
      v128_t px = wasm_v128_load32_zero(dst);
      v128_t ad = wasm_i32x4_make((int)(satPacked & 0x00ffffffu), 0, 0, 0);
      wasm_v128_store32_lane(dst, wasm_u8x16_add_sat(px, ad), 0);
    } else {
      dst[0] = clamp_u8((double)dst[0] + satR);
      dst[1] = clamp_u8((double)dst[1] + satG);
      dst[2] = clamp_u8((double)dst[2] + satB);
    }
    return;
  }
  union { float f; uint32_t u; } bits = { hi };
  uint32_t slot = ((bits.u >> 15) ^ (bits.u >> 21)) & 127u;
  HitCacheEntry* e = &cache[slot];
  if (__builtin_expect(e->key != bits.u, 0)) {
    double glow = k_log1p((double)hi) * 0.34;
    if (glow > 1.0) glow = 1.0;
    int ci = (int)(450.0 + 570.0 * glow);
    double ar = (double)lutR[ci] * glow;
    double ag = (double)lutG[ci] * glow;
    double ab = (double)lutB[ci] * glow;
    e->key = bits.u;
    e->r = ar; e->g = ag; e->b = ab;
    e->packed = try_pack_rgb_add(ar, ag, ab);
  }
  if (__builtin_expect(e->packed != 0u, 1)) {
    v128_t px = wasm_v128_load32_zero(dst);
    v128_t ad = wasm_i32x4_make((int)(e->packed & 0x00ffffffu), 0, 0, 0);
    wasm_v128_store32_lane(dst, wasm_u8x16_add_sat(px, ad), 0);
  } else {
    dst[0] = clamp_u8((double)dst[0] + e->r);
    dst[1] = clamp_u8((double)dst[1] + e->g);
    dst[2] = clamp_u8((double)dst[2] + e->b);
  }
}

EXPORT void apply_hits(
  uint8_t* pxs, const float* hits, int n,
  const float* lutR, const float* lutG, const float* lutB
) {
  const double satR = (double)lutR[1020];
  const double satG = (double)lutG[1020];
  const double satB = (double)lutB[1020];
  const uint32_t satPacked = try_pack_rgb_add(satR, satG, satB);
  HitCacheEntry cache[128];
  __builtin_memset(cache, 0, sizeof(cache));
  int i = 0;
  int n16 = n & ~15;
  for (; i < n16; i += 16) {
    v128_t a = wasm_v128_load(hits + i);
    v128_t b = wasm_v128_load(hits + i + 4);
    v128_t c = wasm_v128_load(hits + i + 8);
    v128_t d = wasm_v128_load(hits + i + 12);
    if (!wasm_v128_any_true(wasm_v128_or(wasm_v128_or(a, b), wasm_v128_or(c, d)))) continue;
    for (int k = 0; k < 16; k++) {
      float hi = hits[i + k];
      if (hi != 0.0f) {
        apply_hit_cached(pxs + ((i + k) << 2), hi, lutR, lutG, lutB, satR, satG, satB, satPacked, cache);
      }
    }
  }
  for (; i < n; i++) {
    float hi = hits[i];
    if (hi != 0.0f) {
      apply_hit_cached(pxs + (i << 2), hi, lutR, lutG, lutB, satR, satG, satB, satPacked, cache);
    }
  }
}

// Sample deepGeometry leaves (fern or sierpinski) into float hits[w*h].
// leaves layout: 7 doubles per leaf: [a, b, e, c, d, f, count].
EXPORT void sample_deep_ifs(
  float* hits, int w, int h, int is_fern,
  const double* leaves, int num_leaves
) {
  uint32_t seed = 29173u;
  double x = 0.0, y = 0.0;
  float str = is_fern ? 0.7f : 0.3f;
  double dw = (double)w, dh = (double)h;
  for (int li = 0; li < num_leaves; li++) {
    const double* lf = leaves + li * 7;
    double a = lf[0], b = lf[1], e = lf[2], c = lf[3], d = lf[4], f = lf[5];
    int count = (int)lf[6];
    if (is_fern) {
      for (int i = 0; i < count; i++) {
        seed = xorshift32(seed);
        double t = (double)seed * (1.0 / 4294967296.0);
        double nx, ny;
        if (t < 0.01)      { nx = 0.0; ny = 0.16 * y; }
        else if (t < 0.86) { nx = 0.85 * x + 0.04 * y; ny = -0.04 * x + 0.85 * y + 1.6; }
        else if (t < 0.93) { nx = 0.20 * x - 0.26 * y; ny = 0.23 * x + 0.22 * y + 1.6; }
        else               { nx = -0.15 * x + 0.28 * y; ny = 0.26 * x + 0.24 * y + 0.44; }
        x = nx; y = ny;
        double fx = a * x + b * y + e;
        double fy = c * x + d * y + f;
        if (fx >= 0.0 && fx < dw && fy >= 0.0 && fy < dh) {
          hits[(int)fy * w + (int)fx] += str;
        }
      }
    } else {
      for (int i = 0; i < count; i++) {
        seed = xorshift32(seed);
        double t = (double)seed * (1.0 / 4294967296.0);
        int idx = (int)(t * 3.0);
        if (idx == 0)      { x = 0.5 * x - 0.68; y = 0.5 * y + 0.56; }
        else if (idx == 1) { x = 0.5 * x + 0.68; y = 0.5 * y + 0.56; }
        else               { x = 0.5 * x;        y = 0.5 * y - 0.62; }
        double fx = a * x + b * y + e;
        double fy = c * x + d * y + f;
        if (fx >= 0.0 && fx < dw && fy >= 0.0 && fy < dh) {
          hits[(int)fy * w + (int)fx] += str;
        }
      }
    }
  }
}

static inline void scatter_u8_to_hits(
  float* hits, const uint8_t* cnt, int w, int bx0, int by0, int bw, int bh,
  const float hit_lut[256]
) {
  int bw16 = bw & ~15;
  for (int by = 0; by < bh; by++) {
    const uint8_t* src = cnt + by * bw;
    float* dst = hits + (by0 + by) * w + bx0;
    int bx = 0;
    for (; bx < bw16; bx += 16) {
      v128_t v = wasm_v128_load(src + bx);
      if (!wasm_v128_any_true(v)) continue;
      for (int k = 0; k < 16; k++) {
        uint8_t c = src[bx + k];
        if (c) dst[bx + k] = hit_lut[c];
      }
    }
    for (; bx < bw; bx++) {
      uint8_t c = src[bx];
      if (c) dst[bx] = hit_lut[c];
    }
  }
}

static inline int build_hit_lut(float str, float hit_lut[256]) {
  float acc = 0.0f;
  int sat = 255;
  for (int i = 0; i < 256; i++) {
    hit_lut[i] = acc;
    if (sat == 255 && acc >= 18.0f) sat = i;
    acc += str;
  }
  return sat;
}

// Prove exact bit-for-bit Sierpinski state at step `target_offset` from `s_base`
// using monotone IEEE-754 interval squeezing over `warmup` steps.
static int sierp_coalesce(uint32_t s_base, uint32_t target_offset, int warmup, uint32_t* out_s, double* out_x, double* out_y) {
  if (target_offset < (uint32_t)warmup) return 0;
  uint32_t s = xorshift32_jump(s_base, target_offset - (uint32_t)warmup);
  double xlo = -1.36, xhi = 1.36, ylo = -1.24, yhi = 1.12;
  for (int i = 0; i < warmup; i++) {
    s = xorshift32(s);
    double dx = s < 1431655765u ? -0.68 : (s < 2863311531u ? 0.68 : 0.0);
    double dy = s < 2863311531u ? 0.56 : -0.62;
    xlo = xlo * 0.5 + dx;
    xhi = xhi * 0.5 + dx;
    ylo = ylo * 0.5 + dy;
    yhi = yhi * 0.5 + dy;
  }
  if (xlo == xhi && ylo == yhi) {
    *out_s = s;
    *out_x = xlo;
    *out_y = ylo;
    return 1;
  }
  return 0;
}

// Shallow Sierpinski leaf sampling: 4 doubles per leaf [sx, lx, ly, steps]
EXPORT void sample_sierpinski_shallow(
  float* hits, int w, int h, float str, const double* leaves, int num_leaves
) {
  static const double SVX[3] = { -0.68, 0.68, 0.0 };
  static const double SVY[3] = {  0.56, 0.56, -0.62 };

  uint32_t s = 29173u ^ 0x9e3779b9u;
  double x = 0.0, y = 0.0;
  for (int i = 0; i < 24; i++) {
    s = xorshift32(s);
    x = x * 0.5 + (s < 1431655765u ? -0.68 : (s < 2863311531u ? 0.68 : 0.0));
    y = y * 0.5 + (s < 2863311531u ? 0.56 : -0.62);
  }
  double dw = (double)w, dh = (double)h;

  // Compute cropped bounding box of all leaves in pixel coordinates.
  int bx0 = w, by0 = h, bx1 = 0, by1 = 0;
  for (int li = 0; li < num_leaves; li++) {
    const double* lf = leaves + (li << 2);
    double sx = lf[0], lx = lf[1], ly = lf[2];
    double x0 = lx - 1.37 * sx, x1 = lx + 1.37 * sx;
    double y0 = ly - 1.25 * sx, y1 = ly + 1.13 * sx;
    if (x1 < 0.0 || x0 >= dw || y1 < 0.0 || y0 >= dh) continue;
    int ix0 = x0 <= 0.0 ? 0 : (int)x0;
    int ix1 = x1 >= dw ? w : ((int)x1 + 1);
    int iy0 = y0 <= 0.0 ? 0 : (int)y0;
    int iy1 = y1 >= dh ? h : ((int)y1 + 1);
    if (ix1 > w) ix1 = w;
    if (iy1 > h) iy1 = h;
    if (ix0 < bx0) bx0 = ix0;
    if (ix1 > bx1) bx1 = ix1;
    if (iy0 < by0) by0 = iy0;
    if (iy1 > by1) by1 = iy1;
  }
  if (bx0 >= bx1 || by0 >= by1) return;

  int bw = bx1 - bx0, bh = by1 - by0;
  float hit_lut[256];
  int sat = build_hit_lut(str, hit_lut);
  uintptr_t scratch_addr = ((uintptr_t)(leaves + (uintptr_t)num_leaves * 4u) + 15u) & ~(uintptr_t)15u;
  uint64_t mem_bytes = (uint64_t)__builtin_wasm_memory_size(0) << 16;
  uint64_t cnt_bytes = (uint64_t)(uint32_t)bw * (uint64_t)(uint32_t)bh;
  int use_u8 = (sat < 255) && ((uint64_t)scratch_addr + cnt_bytes + 4u <= mem_bytes);

  if (!use_u8) {
    for (int li = 0; li < num_leaves; li++) {
      const double* lf = leaves + (li << 2);
      double sx = lf[0], lx = lf[1], ly = lf[2];
      int steps = (int)lf[3];
      for (int step = 0; step < steps; step++) {
        s = xorshift32(s);
        int idx = (s >= 1431655765u) + (s >= 2863311531u);
        x = x * 0.5 + SVX[idx];
        y = y * 0.5 + SVY[idx];
        double fx = x * sx + lx, fy = y * sx + ly;
        if (fx >= 0.0 && fx < dw && fy >= 0.0 && fy < dh) {
          hits[(int)fy * w + (int)fx] += str;
        }
      }
    }
    return;
  }

  uint8_t* cnt = (uint8_t*)scratch_addr;
  __builtin_memset(cnt, 0, (uintptr_t)cnt_bytes);
  uint8_t u8_sat = (uint8_t)sat;
  int base_off = by0 * bw + bx0;
  uint32_t ubw = (uint32_t)bw, ubh = (uint32_t)bh;

  const v128_t v_t1 = wasm_i32x4_splat((int)1431655765u);
  const v128_t v_t2 = wasm_i32x4_splat((int)2863311531u);
  const v128_t v_half = wasm_f64x2_const(0.5, 0.5);
  const v128_t v_m68 = wasm_f64x2_const(-0.68, -0.68);
  const v128_t v_p68 = wasm_f64x2_const(0.68, 0.68);
  const v128_t v_p56 = wasm_f64x2_const(0.56, 0.56);
  const v128_t v_m62 = wasm_f64x2_const(-0.62, -0.62);
  const v128_t v_bw = wasm_i32x4_splat(bw);
  const v128_t v_base_off = wasm_i32x4_splat(base_off);

  for (int li = 0; li < num_leaves; li++) {
    const double* lf = leaves + (li << 2);
    double sx = lf[0], lx = lf[1], ly = lf[2];
    int steps = (int)lf[3];
    int interior = (lx - 1.37 * sx >= (double)bx0) && (lx + 1.37 * sx < (double)bx1) &&
                   (ly - 1.25 * sx >= (double)by0) && (ly + 1.13 * sx < (double)by1);

    int done_steps = 0;
    if (steps >= 1024) {
      ensure_xs_pow();
      int q = steps >> 2;
      uint32_t s1, s2, s3;
      double x1, y1, x2, y2, x3, y3;
      if (sierp_coalesce(s, (uint32_t)q, 128, &s1, &x1, &y1) &&
          sierp_coalesce(s, (uint32_t)(q * 2), 128, &s2, &x2, &y2) &&
          sierp_coalesce(s, (uint32_t)(q * 3), 128, &s3, &x3, &y3)) {
        v128_t vs = wasm_i32x4_make((int)s, (int)s1, (int)s2, (int)s3);
        v128_t vx01 = wasm_f64x2_make(x, x1), vx23 = wasm_f64x2_make(x2, x3);
        v128_t vy01 = wasm_f64x2_make(y, y1), vy23 = wasm_f64x2_make(y2, y3);
        v128_t v_sx = wasm_f64x2_splat(sx);
        v128_t v_lx = wasm_f64x2_splat(lx);
        v128_t v_ly = wasm_f64x2_splat(ly);

        if (interior) {
          for (int k = 0; k < q; k++) {
            vs = xorshift32_4(vs);
            v128_t m1 = wasm_u32x4_lt(vs, v_t1);
            v128_t m2 = wasm_u32x4_lt(vs, v_t2);

            // Compute X and ix first to minimize live SIMD register pressure.
            v128_t m2_01 = wasm_i64x2_extend_low_i32x4(m2);
            v128_t dx01 = wasm_v128_bitselect(v_m68, wasm_v128_and(m2_01, v_p68), wasm_i64x2_extend_low_i32x4(m1));
            vx01 = wasm_f64x2_add(wasm_f64x2_mul(vx01, v_half), dx01);
            v128_t ix01 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_add(wasm_f64x2_mul(vx01, v_sx), v_lx));

            v128_t m2_23 = wasm_i64x2_extend_high_i32x4(m2);
            v128_t dx23 = wasm_v128_bitselect(v_m68, wasm_v128_and(m2_23, v_p68), wasm_i64x2_extend_high_i32x4(m1));
            vx23 = wasm_f64x2_add(wasm_f64x2_mul(vx23, v_half), dx23);
            v128_t ix23 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_add(wasm_f64x2_mul(vx23, v_sx), v_lx));
            v128_t ix = wasm_i32x4_shuffle(ix01, ix23, 0, 1, 4, 5);

            // Now compute Y and iy.
            vy01 = wasm_f64x2_add(wasm_f64x2_mul(vy01, v_half), wasm_v128_bitselect(v_p56, v_m62, m2_01));
            v128_t iy01 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_add(wasm_f64x2_mul(vy01, v_sx), v_ly));

            vy23 = wasm_f64x2_add(wasm_f64x2_mul(vy23, v_half), wasm_v128_bitselect(v_p56, v_m62, m2_23));
            v128_t iy23 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_add(wasm_f64x2_mul(vy23, v_sx), v_ly));
            v128_t iy = wasm_i32x4_shuffle(iy01, iy23, 0, 1, 4, 5);

            v128_t idx = wasm_i32x4_add(wasm_i32x4_mul(iy, v_bw), wasm_i32x4_sub(ix, v_base_off));

            uint32_t i0 = (uint32_t)wasm_i32x4_extract_lane(idx, 0);
            uint32_t i1 = (uint32_t)wasm_i32x4_extract_lane(idx, 1);
            uint32_t i2 = (uint32_t)wasm_i32x4_extract_lane(idx, 2);
            uint32_t i3 = (uint32_t)wasm_i32x4_extract_lane(idx, 3);
            uint8_t c0 = cnt[i0]; cnt[i0] = c0 + (c0 < u8_sat);
            uint8_t c1 = cnt[i1]; cnt[i1] = c1 + (c1 < u8_sat);
            uint8_t c2 = cnt[i2]; cnt[i2] = c2 + (c2 < u8_sat);
            uint8_t c3 = cnt[i3]; cnt[i3] = c3 + (c3 < u8_sat);
          }
        } else {
          const v128_t v_bx0 = wasm_i32x4_splat(bx0);
          const v128_t v_by0 = wasm_i32x4_splat(by0);
          const v128_t v_ubw = wasm_i32x4_splat(bw);
          const v128_t v_ubh = wasm_i32x4_splat(bh);
          const uint32_t dummy_idx = (uint32_t)cnt_bytes;
          const v128_t v_dummy = wasm_i32x4_make((int)dummy_idx, (int)(dummy_idx + 1u), (int)(dummy_idx + 2u), (int)(dummy_idx + 3u));
          cnt[dummy_idx] = u8_sat; cnt[dummy_idx + 1u] = u8_sat; cnt[dummy_idx + 2u] = u8_sat; cnt[dummy_idx + 3u] = u8_sat;
          for (int k = 0; k < q; k++) {
            vs = xorshift32_4(vs);
            v128_t m1 = wasm_u32x4_lt(vs, v_t1);
            v128_t m2 = wasm_u32x4_lt(vs, v_t2);
            v128_t m2_01 = wasm_i64x2_extend_low_i32x4(m2);
            v128_t m2_23 = wasm_i64x2_extend_high_i32x4(m2);

            vx01 = wasm_f64x2_add(wasm_f64x2_mul(vx01, v_half), wasm_v128_bitselect(v_m68, wasm_v128_and(m2_01, v_p68), wasm_i64x2_extend_low_i32x4(m1)));
            v128_t ix01 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_mul(vx01, v_sx), v_lx)));
            vx23 = wasm_f64x2_add(wasm_f64x2_mul(vx23, v_half), wasm_v128_bitselect(v_m68, wasm_v128_and(m2_23, v_p68), wasm_i64x2_extend_high_i32x4(m1)));
            v128_t ix23 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_mul(vx23, v_sx), v_lx)));
            v128_t rx = wasm_i32x4_sub(wasm_i32x4_shuffle(ix01, ix23, 0, 1, 4, 5), v_bx0);

            vy01 = wasm_f64x2_add(wasm_f64x2_mul(vy01, v_half), wasm_v128_bitselect(v_p56, v_m62, m2_01));
            v128_t iy01 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_mul(vy01, v_sx), v_ly)));
            vy23 = wasm_f64x2_add(wasm_f64x2_mul(vy23, v_half), wasm_v128_bitselect(v_p56, v_m62, m2_23));
            v128_t iy23 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_mul(vy23, v_sx), v_ly)));
            v128_t ry = wasm_i32x4_sub(wasm_i32x4_shuffle(iy01, iy23, 0, 1, 4, 5), v_by0);

            v128_t ok4 = wasm_v128_and(wasm_u32x4_lt(rx, v_ubw), wasm_u32x4_lt(ry, v_ubh));
            v128_t idx = wasm_v128_bitselect(wasm_i32x4_add(wasm_i32x4_mul(ry, v_bw), rx), v_dummy, ok4);

            uint32_t i0 = (uint32_t)wasm_i32x4_extract_lane(idx, 0);
            uint32_t i1 = (uint32_t)wasm_i32x4_extract_lane(idx, 1);
            uint32_t i2 = (uint32_t)wasm_i32x4_extract_lane(idx, 2);
            uint32_t i3 = (uint32_t)wasm_i32x4_extract_lane(idx, 3);
            uint8_t c0 = cnt[i0]; cnt[i0] = c0 + (c0 < u8_sat);
            uint8_t c1 = cnt[i1]; cnt[i1] = c1 + (c1 < u8_sat);
            uint8_t c2 = cnt[i2]; cnt[i2] = c2 + (c2 < u8_sat);
            uint8_t c3 = cnt[i3]; cnt[i3] = c3 + (c3 < u8_sat);
          }
        }
        s = (uint32_t)wasm_i32x4_extract_lane(vs, 3);
        x = wasm_f64x2_extract_lane(vx23, 1);
        y = wasm_f64x2_extract_lane(vy23, 1);
        done_steps = q << 2;
      }
    }

    for (int step = done_steps; step < steps; step++) {
      s = xorshift32(s);
      int idx = (s >= 1431655765u) + (s >= 2863311531u);
      x = x * 0.5 + SVX[idx];
      y = y * 0.5 + SVY[idx];
      double fx = x * sx + lx, fy = y * sx + ly;
      if (fx >= 0.0 && fx < dw && fy >= 0.0 && fy < dh) {
        int rx = (int)fx - bx0, ry = (int)fy - by0;
        if ((uint32_t)rx < ubw && (uint32_t)ry < ubh) {
          uint32_t off = (uint32_t)(ry * bw + rx);
          uint8_t c = cnt[off];
          cnt[off] = c + (c < u8_sat);
        }
      }
    }
  }

  scatter_u8_to_hits(hits, cnt, w, bx0, by0, bw, bh, hit_lut);
}

// Prove exact bit-for-bit Barnsley Fern state at step `target_offset` from `s_base`
// using monotone IEEE-754 interval propagation over `warmup` steps.
static int fern_coalesce(uint32_t s_base, uint32_t target_offset, int warmup, uint32_t* out_s, double* out_x, double* out_y) {
  if (target_offset < (uint32_t)warmup) return 0;
  uint32_t s = xorshift32_jump(s_base, target_offset - (uint32_t)warmup);
  double xlo = -2.2, xhi = 2.7, ylo = 0.0, yhi = 10.0;
  for (int i = 0; i < warmup; i++) {
    s = xorshift32(s);
    double nxlo, nxhi, nylo, nyhi;
    if (s < 3693671875u) {
      if (s >= 42949673u) {
        // x' = 0.85*x + 0.04*y, y' = -0.04*x + 0.85*y + 1.6
        nxlo = 0.85 * xlo + 0.04 * ylo;
        nxhi = 0.85 * xhi + 0.04 * yhi;
        nylo = -0.04 * xhi + 0.85 * ylo + 1.6;
        nyhi = -0.04 * xlo + 0.85 * yhi + 1.6;
      } else {
        nxlo = 0.0; nxhi = 0.0;
        nylo = ylo * 0.16; nyhi = yhi * 0.16;
      }
    } else if (s < 3994319585u) {
      // x' = 0.2*x - 0.26*y, y' = 0.23*x + 0.22*y + 1.6
      nxlo = 0.2 * xlo - 0.26 * yhi;
      nxhi = 0.2 * xhi - 0.26 * ylo;
      nylo = 0.23 * xlo + 0.22 * ylo + 1.6;
      nyhi = 0.23 * xhi + 0.22 * yhi + 1.6;
    } else {
      // x' = -0.15*x + 0.28*y, y' = 0.26*x + 0.24*y + 0.44
      nxlo = -0.15 * xhi + 0.28 * ylo;
      nxhi = -0.15 * xlo + 0.28 * yhi;
      nylo = 0.26 * xlo + 0.24 * ylo + 0.44;
      nyhi = 0.26 * xhi + 0.24 * yhi + 0.44;
    }
    xlo = nxlo; xhi = nxhi; ylo = nylo; yhi = nyhi;
  }
  if (xlo == xhi && ylo == yhi) {
    *out_s = s;
    *out_x = xlo;
    *out_y = ylo;
    return 1;
  }
  return 0;
}

// Shallow Fern leaf sampling: 7 doubles per leaf [a, b, e, c, d, f, steps]
typedef struct __attribute__((aligned(64))) {
  double ac[2];
  double bd[2];
  double ef[2];
  double pad[2];
} FernMap;

static inline v128_t fern_step_lane(v128_t xy, int m, const FernMap maps[4]) {
  const FernMap* fm = &maps[m];
  return wasm_f64x2_add(
    wasm_f64x2_add(
      wasm_f64x2_mul(wasm_i64x2_shuffle(xy, xy, 0, 0), wasm_v128_load(fm->ac)),
      wasm_f64x2_mul(wasm_i64x2_shuffle(xy, xy, 1, 1), wasm_v128_load(fm->bd))
    ),
    wasm_v128_load(fm->ef)
  );
}

EXPORT void sample_fern_shallow(
  float* hits, int w, int h, float str, const double* leaves, int num_leaves
) {
  static const FernMap F_MAP[4] = {
    { {  0.0,   0.0  }, {  0.0,  0.16 }, { 0.0, 0.0  }, { 0.0, 0.0 } },
    { {  0.85, -0.04 }, {  0.04, 0.85 }, { 0.0, 1.6  }, { 0.0, 0.0 } },
    { {  0.2,   0.23 }, { -0.26, 0.22 }, { 0.0, 1.6  }, { 0.0, 0.0 } },
    { { -0.15,  0.26 }, {  0.28, 0.24 }, { 0.0, 0.44 }, { 0.0, 0.0 } }
  };

  uint32_t s = 29173u ^ 0x9e3779b9u;
  double x = 0.0, y = 0.0;
  for (int i = 0; i < 24; i++) {
    s = xorshift32(s);
    double old = x;
    if (s < 3693671875u) {
      if (s >= 42949673u) { x = 0.85 * x + 0.04 * y; y = -0.04 * old + 0.85 * y + 1.6; }
      else                { x = 0.0; y *= 0.16; }
    } else if (s < 3994319585u) { x = 0.2 * x - 0.26 * y; y = 0.23 * old + 0.22 * y + 1.6; }
    else                        { x = -0.15 * x + 0.28 * y; y = 0.26 * old + 0.24 * y + 0.44; }
  }
  double dw = (double)w, dh = (double)h;

  // Compute cropped bounding box of all leaves in pixel coordinates.
  int bx0 = w, by0 = h, bx1 = 0, by1 = 0;
  for (int li = 0; li < num_leaves; li++) {
    const double* lf = leaves + li * 7;
    double a = lf[0], b = lf[1], e = lf[2], c = lf[3], d = lf[4], f = lf[5];
    double x0 = (a < 0.0 ? a * 2.7 : a * -2.2) + (b < 0.0 ? b * 10.0 : 0.0) + e - 1.0;
    double x1 = (a < 0.0 ? a * -2.2 : a * 2.7) + (b < 0.0 ? 0.0 : b * 10.0) + e + 1.0;
    double y0 = (c < 0.0 ? c * 2.7 : c * -2.2) + (d < 0.0 ? d * 10.0 : 0.0) + f - 1.0;
    double y1 = (c < 0.0 ? c * -2.2 : c * 2.7) + (d < 0.0 ? 0.0 : d * 10.0) + f + 1.0;
    if (x1 < 0.0 || x0 >= dw || y1 < 0.0 || y0 >= dh) continue;
    int ix0 = x0 <= 0.0 ? 0 : (int)x0;
    int ix1 = x1 >= dw ? w : ((int)x1 + 1);
    int iy0 = y0 <= 0.0 ? 0 : (int)y0;
    int iy1 = y1 >= dh ? h : ((int)y1 + 1);
    if (ix1 > w) ix1 = w;
    if (iy1 > h) iy1 = h;
    if (ix0 < bx0) bx0 = ix0;
    if (ix1 > bx1) bx1 = ix1;
    if (iy0 < by0) by0 = iy0;
    if (iy1 > by1) by1 = iy1;
  }
  if (bx0 >= bx1 || by0 >= by1) return;

  int bw = bx1 - bx0, bh = by1 - by0;
  float hit_lut[256];
  int sat = build_hit_lut(str, hit_lut);
  uintptr_t scratch_addr = ((uintptr_t)(leaves + (uintptr_t)num_leaves * 7u) + 15u) & ~(uintptr_t)15u;
  uint64_t mem_bytes = (uint64_t)__builtin_wasm_memory_size(0) << 16;
  uint64_t cnt_bytes = (uint64_t)(uint32_t)bw * (uint64_t)(uint32_t)bh;
  int use_u8 = (sat < 255) && ((uint64_t)scratch_addr + cnt_bytes + 4u <= mem_bytes);

  if (!use_u8) {
    for (int li = 0; li < num_leaves; li++) {
      const double* lf = leaves + li * 7;
      double a = lf[0], b = lf[1], e = lf[2], c = lf[3], d = lf[4], f = lf[5];
      int steps = (int)lf[6];
      for (int step = 0; step < steps; step++) {
        s = xorshift32(s);
        double old = x;
        if (s < 3693671875u) {
          if (s >= 42949673u) { x = 0.85 * x + 0.04 * y; y = -0.04 * old + 0.85 * y + 1.6; }
          else                { x = 0.0; y *= 0.16; }
        } else if (s < 3994319585u) { x = 0.2 * x - 0.26 * y; y = 0.23 * old + 0.22 * y + 1.6; }
        else                        { x = -0.15 * x + 0.28 * y; y = 0.26 * old + 0.24 * y + 0.44; }
        double fx = a * x + b * y + e, fy = c * x + d * y + f;
        if (fx >= 0.0 && fx < dw && fy >= 0.0 && fy < dh) {
          hits[(int)fy * w + (int)fx] += str;
        }
      }
    }
    return;
  }

  uint8_t* cnt = (uint8_t*)scratch_addr;
  __builtin_memset(cnt, 0, (uintptr_t)cnt_bytes);
  uint8_t u8_sat = (uint8_t)sat;
  int base_off = by0 * bw + bx0;
  uint32_t ubw = (uint32_t)bw, ubh = (uint32_t)bh;

  const v128_t v_t0 = wasm_i32x4_splat((int)42949673u);
  const v128_t v_t1 = wasm_i32x4_splat((int)3693671875u);
  const v128_t v_t2 = wasm_i32x4_splat((int)3994319585u);
  const v128_t v_bw = wasm_i32x4_splat(bw);
  const v128_t v_base_off = wasm_i32x4_splat(base_off);

  for (int li = 0; li < num_leaves; li++) {
    const double* lf = leaves + li * 7;
    double a = lf[0], b = lf[1], e = lf[2], c = lf[3], d = lf[4], f = lf[5];
    int steps = (int)lf[6];
    double x0 = (a < 0.0 ? a * 2.7 : a * -2.2) + (b < 0.0 ? b * 10.0 : 0.0) + e;
    double x1 = (a < 0.0 ? a * -2.2 : a * 2.7) + (b < 0.0 ? 0.0 : b * 10.0) + e;
    double y0 = (c < 0.0 ? c * 2.7 : c * -2.2) + (d < 0.0 ? d * 10.0 : 0.0) + f;
    double y1 = (c < 0.0 ? c * -2.2 : c * 2.7) + (d < 0.0 ? 0.0 : d * 10.0) + f;
    int interior = (x0 >= (double)bx0) && (x1 < (double)bx1 - 1.0) &&
                   (y0 >= (double)by0) && (y1 < (double)by1 - 1.0);

    int done_steps = 0;
    if (steps >= 2048) {
      ensure_xs_pow();
      int q = steps >> 2;
      uint32_t s1, s2, s3;
      double x1s, y1s, x2s, y2s, x3s, y3s;
      if (fern_coalesce(s, (uint32_t)q, 320, &s1, &x1s, &y1s) &&
          fern_coalesce(s, (uint32_t)(q * 2), 320, &s2, &x2s, &y2s) &&
          fern_coalesce(s, (uint32_t)(q * 3), 320, &s3, &x3s, &y3s)) {
        v128_t vs = wasm_i32x4_make((int)s, (int)s1, (int)s2, (int)s3);
        v128_t xy0 = wasm_f64x2_make(x, y);
        v128_t xy1 = wasm_f64x2_make(x1s, y1s);
        v128_t xy2 = wasm_f64x2_make(x2s, y2s);
        v128_t xy3 = wasm_f64x2_make(x3s, y3s);
        v128_t vac = wasm_f64x2_make(a, c);
        v128_t vbd = wasm_f64x2_make(b, d);
        v128_t vef = wasm_f64x2_make(e, f);
        int axis_aligned = (b == 0.0 && c == 0.0);
        v128_t vad = wasm_f64x2_make(a, d);

        if (interior && axis_aligned) {
          for (int k = 0; k < q; k++) {
            vs = xorshift32_4(vs);
            v128_t idx4 = wasm_i32x4_sub(
              wasm_i32x4_sub(wasm_i32x4_neg(wasm_u32x4_ge(vs, v_t0)), wasm_u32x4_ge(vs, v_t1)),
              wasm_u32x4_ge(vs, v_t2)
            );
            xy0 = fern_step_lane(xy0, wasm_i32x4_extract_lane(idx4, 0), F_MAP);
            v128_t p0 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_add(wasm_f64x2_mul(xy0, vad), vef));
            xy1 = fern_step_lane(xy1, wasm_i32x4_extract_lane(idx4, 1), F_MAP);
            v128_t p1 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_add(wasm_f64x2_mul(xy1, vad), vef));
            xy2 = fern_step_lane(xy2, wasm_i32x4_extract_lane(idx4, 2), F_MAP);
            v128_t p2 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_add(wasm_f64x2_mul(xy2, vad), vef));
            xy3 = fern_step_lane(xy3, wasm_i32x4_extract_lane(idx4, 3), F_MAP);
            v128_t p3 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_add(wasm_f64x2_mul(xy3, vad), vef));

            v128_t p01 = wasm_i32x4_shuffle(p0, p1, 0, 4, 1, 5);
            v128_t p23 = wasm_i32x4_shuffle(p2, p3, 0, 4, 1, 5);
            v128_t ix = wasm_i32x4_shuffle(p01, p23, 0, 1, 4, 5);
            v128_t iy = wasm_i32x4_shuffle(p01, p23, 2, 3, 6, 7);
            v128_t idx = wasm_i32x4_add(wasm_i32x4_mul(iy, v_bw), wasm_i32x4_sub(ix, v_base_off));

            uint32_t i0 = (uint32_t)wasm_i32x4_extract_lane(idx, 0);
            uint32_t i1 = (uint32_t)wasm_i32x4_extract_lane(idx, 1);
            uint32_t i2 = (uint32_t)wasm_i32x4_extract_lane(idx, 2);
            uint32_t i3 = (uint32_t)wasm_i32x4_extract_lane(idx, 3);
            uint8_t c0 = cnt[i0]; cnt[i0] = c0 + (c0 < u8_sat);
            uint8_t c1 = cnt[i1]; cnt[i1] = c1 + (c1 < u8_sat);
            uint8_t c2 = cnt[i2]; cnt[i2] = c2 + (c2 < u8_sat);
            uint8_t c3 = cnt[i3]; cnt[i3] = c3 + (c3 < u8_sat);
          }
        } else if (interior) {
          for (int k = 0; k < q; k++) {
            vs = xorshift32_4(vs);
            v128_t idx4 = wasm_i32x4_sub(
              wasm_i32x4_sub(wasm_i32x4_neg(wasm_u32x4_ge(vs, v_t0)), wasm_u32x4_ge(vs, v_t1)),
              wasm_u32x4_ge(vs, v_t2)
            );
            xy0 = fern_step_lane(xy0, wasm_i32x4_extract_lane(idx4, 0), F_MAP);
            v128_t p0 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(wasm_i64x2_shuffle(xy0, xy0, 0, 0), vac), wasm_f64x2_mul(wasm_i64x2_shuffle(xy0, xy0, 1, 1), vbd)), vef));
            xy1 = fern_step_lane(xy1, wasm_i32x4_extract_lane(idx4, 1), F_MAP);
            v128_t p1 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(wasm_i64x2_shuffle(xy1, xy1, 0, 0), vac), wasm_f64x2_mul(wasm_i64x2_shuffle(xy1, xy1, 1, 1), vbd)), vef));
            xy2 = fern_step_lane(xy2, wasm_i32x4_extract_lane(idx4, 2), F_MAP);
            v128_t p2 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(wasm_i64x2_shuffle(xy2, xy2, 0, 0), vac), wasm_f64x2_mul(wasm_i64x2_shuffle(xy2, xy2, 1, 1), vbd)), vef));
            xy3 = fern_step_lane(xy3, wasm_i32x4_extract_lane(idx4, 3), F_MAP);
            v128_t p3 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(wasm_i64x2_shuffle(xy3, xy3, 0, 0), vac), wasm_f64x2_mul(wasm_i64x2_shuffle(xy3, xy3, 1, 1), vbd)), vef));

            v128_t p01 = wasm_i32x4_shuffle(p0, p1, 0, 4, 1, 5);
            v128_t p23 = wasm_i32x4_shuffle(p2, p3, 0, 4, 1, 5);
            v128_t ix = wasm_i32x4_shuffle(p01, p23, 0, 1, 4, 5);
            v128_t iy = wasm_i32x4_shuffle(p01, p23, 2, 3, 6, 7);
            v128_t idx = wasm_i32x4_add(wasm_i32x4_mul(iy, v_bw), wasm_i32x4_sub(ix, v_base_off));

            uint32_t i0 = (uint32_t)wasm_i32x4_extract_lane(idx, 0);
            uint32_t i1 = (uint32_t)wasm_i32x4_extract_lane(idx, 1);
            uint32_t i2 = (uint32_t)wasm_i32x4_extract_lane(idx, 2);
            uint32_t i3 = (uint32_t)wasm_i32x4_extract_lane(idx, 3);
            uint8_t c0 = cnt[i0]; cnt[i0] = c0 + (c0 < u8_sat);
            uint8_t c1 = cnt[i1]; cnt[i1] = c1 + (c1 < u8_sat);
            uint8_t c2 = cnt[i2]; cnt[i2] = c2 + (c2 < u8_sat);
            uint8_t c3 = cnt[i3]; cnt[i3] = c3 + (c3 < u8_sat);
          }
        } else if (axis_aligned) {
          const v128_t v_bx0 = wasm_i32x4_splat(bx0);
          const v128_t v_by0 = wasm_i32x4_splat(by0);
          const v128_t v_ubw = wasm_i32x4_splat(bw);
          const v128_t v_ubh = wasm_i32x4_splat(bh);
          const uint32_t dummy_idx = (uint32_t)cnt_bytes;
          const v128_t v_dummy = wasm_i32x4_make((int)dummy_idx, (int)(dummy_idx + 1u), (int)(dummy_idx + 2u), (int)(dummy_idx + 3u));
          cnt[dummy_idx] = u8_sat; cnt[dummy_idx + 1u] = u8_sat; cnt[dummy_idx + 2u] = u8_sat; cnt[dummy_idx + 3u] = u8_sat;
          for (int k = 0; k < q; k++) {
            vs = xorshift32_4(vs);
            v128_t idx4 = wasm_i32x4_sub(
              wasm_i32x4_sub(wasm_i32x4_neg(wasm_u32x4_ge(vs, v_t0)), wasm_u32x4_ge(vs, v_t1)),
              wasm_u32x4_ge(vs, v_t2)
            );
            xy0 = fern_step_lane(xy0, wasm_i32x4_extract_lane(idx4, 0), F_MAP);
            v128_t p0 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_mul(xy0, vad), vef)));
            xy1 = fern_step_lane(xy1, wasm_i32x4_extract_lane(idx4, 1), F_MAP);
            v128_t p1 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_mul(xy1, vad), vef)));
            xy2 = fern_step_lane(xy2, wasm_i32x4_extract_lane(idx4, 2), F_MAP);
            v128_t p2 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_mul(xy2, vad), vef)));
            xy3 = fern_step_lane(xy3, wasm_i32x4_extract_lane(idx4, 3), F_MAP);
            v128_t p3 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_mul(xy3, vad), vef)));

            v128_t p01 = wasm_i32x4_shuffle(p0, p1, 0, 4, 1, 5);
            v128_t p23 = wasm_i32x4_shuffle(p2, p3, 0, 4, 1, 5);
            v128_t rx = wasm_i32x4_sub(wasm_i32x4_shuffle(p01, p23, 0, 1, 4, 5), v_bx0);
            v128_t ry = wasm_i32x4_sub(wasm_i32x4_shuffle(p01, p23, 2, 3, 6, 7), v_by0);
            v128_t ok4 = wasm_v128_and(wasm_u32x4_lt(rx, v_ubw), wasm_u32x4_lt(ry, v_ubh));
            v128_t idx = wasm_v128_bitselect(wasm_i32x4_add(wasm_i32x4_mul(ry, v_bw), rx), v_dummy, ok4);

            uint32_t i0 = (uint32_t)wasm_i32x4_extract_lane(idx, 0);
            uint32_t i1 = (uint32_t)wasm_i32x4_extract_lane(idx, 1);
            uint32_t i2 = (uint32_t)wasm_i32x4_extract_lane(idx, 2);
            uint32_t i3 = (uint32_t)wasm_i32x4_extract_lane(idx, 3);
            uint8_t c0 = cnt[i0]; cnt[i0] = c0 + (c0 < u8_sat);
            uint8_t c1 = cnt[i1]; cnt[i1] = c1 + (c1 < u8_sat);
            uint8_t c2 = cnt[i2]; cnt[i2] = c2 + (c2 < u8_sat);
            uint8_t c3 = cnt[i3]; cnt[i3] = c3 + (c3 < u8_sat);
          }
        } else {
          const v128_t v_bx0 = wasm_i32x4_splat(bx0);
          const v128_t v_by0 = wasm_i32x4_splat(by0);
          const v128_t v_ubw = wasm_i32x4_splat(bw);
          const v128_t v_ubh = wasm_i32x4_splat(bh);
          const uint32_t dummy_idx = (uint32_t)cnt_bytes;
          const v128_t v_dummy = wasm_i32x4_make((int)dummy_idx, (int)(dummy_idx + 1u), (int)(dummy_idx + 2u), (int)(dummy_idx + 3u));
          cnt[dummy_idx] = u8_sat; cnt[dummy_idx + 1u] = u8_sat; cnt[dummy_idx + 2u] = u8_sat; cnt[dummy_idx + 3u] = u8_sat;
          for (int k = 0; k < q; k++) {
            vs = xorshift32_4(vs);
            v128_t idx4 = wasm_i32x4_sub(
              wasm_i32x4_sub(wasm_i32x4_neg(wasm_u32x4_ge(vs, v_t0)), wasm_u32x4_ge(vs, v_t1)),
              wasm_u32x4_ge(vs, v_t2)
            );
            xy0 = fern_step_lane(xy0, wasm_i32x4_extract_lane(idx4, 0), F_MAP);
            v128_t p0 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(wasm_i64x2_shuffle(xy0, xy0, 0, 0), vac), wasm_f64x2_mul(wasm_i64x2_shuffle(xy0, xy0, 1, 1), vbd)), vef)));
            xy1 = fern_step_lane(xy1, wasm_i32x4_extract_lane(idx4, 1), F_MAP);
            v128_t p1 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(wasm_i64x2_shuffle(xy1, xy1, 0, 0), vac), wasm_f64x2_mul(wasm_i64x2_shuffle(xy1, xy1, 1, 1), vbd)), vef)));
            xy2 = fern_step_lane(xy2, wasm_i32x4_extract_lane(idx4, 2), F_MAP);
            v128_t p2 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(wasm_i64x2_shuffle(xy2, xy2, 0, 0), vac), wasm_f64x2_mul(wasm_i64x2_shuffle(xy2, xy2, 1, 1), vbd)), vef)));
            xy3 = fern_step_lane(xy3, wasm_i32x4_extract_lane(idx4, 3), F_MAP);
            v128_t p3 = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(wasm_i64x2_shuffle(xy3, xy3, 0, 0), vac), wasm_f64x2_mul(wasm_i64x2_shuffle(xy3, xy3, 1, 1), vbd)), vef)));

            v128_t p01 = wasm_i32x4_shuffle(p0, p1, 0, 4, 1, 5);
            v128_t p23 = wasm_i32x4_shuffle(p2, p3, 0, 4, 1, 5);
            v128_t rx = wasm_i32x4_sub(wasm_i32x4_shuffle(p01, p23, 0, 1, 4, 5), v_bx0);
            v128_t ry = wasm_i32x4_sub(wasm_i32x4_shuffle(p01, p23, 2, 3, 6, 7), v_by0);
            v128_t ok4 = wasm_v128_and(wasm_u32x4_lt(rx, v_ubw), wasm_u32x4_lt(ry, v_ubh));
            v128_t idx = wasm_v128_bitselect(wasm_i32x4_add(wasm_i32x4_mul(ry, v_bw), rx), v_dummy, ok4);

            uint32_t i0 = (uint32_t)wasm_i32x4_extract_lane(idx, 0);
            uint32_t i1 = (uint32_t)wasm_i32x4_extract_lane(idx, 1);
            uint32_t i2 = (uint32_t)wasm_i32x4_extract_lane(idx, 2);
            uint32_t i3 = (uint32_t)wasm_i32x4_extract_lane(idx, 3);
            uint8_t c0 = cnt[i0]; cnt[i0] = c0 + (c0 < u8_sat);
            uint8_t c1 = cnt[i1]; cnt[i1] = c1 + (c1 < u8_sat);
            uint8_t c2 = cnt[i2]; cnt[i2] = c2 + (c2 < u8_sat);
            uint8_t c3 = cnt[i3]; cnt[i3] = c3 + (c3 < u8_sat);
          }
        }
        s = (uint32_t)wasm_i32x4_extract_lane(vs, 3);
        x = wasm_f64x2_extract_lane(xy3, 0);
        y = wasm_f64x2_extract_lane(xy3, 1);
        done_steps = q << 2;
      }
    }

    for (int step = done_steps; step < steps; step++) {
      s = xorshift32(s);
      double old = x;
      if (s < 3693671875u) {
        if (s >= 42949673u) { x = 0.85 * x + 0.04 * y; y = -0.04 * old + 0.85 * y + 1.6; }
        else                { x = 0.0; y *= 0.16; }
      } else if (s < 3994319585u) { x = 0.2 * x - 0.26 * y; y = 0.23 * old + 0.22 * y + 1.6; }
      else                        { x = -0.15 * x + 0.28 * y; y = 0.26 * old + 0.24 * y + 0.44; }
      double fx = a * x + b * y + e, fy = c * x + d * y + f;
      if (fx >= 0.0 && fx < dw && fy >= 0.0 && fy < dh) {
        int rx = (int)fx - bx0, ry = (int)fy - by0;
        if ((uint32_t)rx < ubw && (uint32_t)ry < ubh) {
          uint32_t off = (uint32_t)(ry * bw + rx);
          uint8_t cv = cnt[off];
          cnt[off] = cv + (cv < u8_sat);
        }
      }
    }
  }

  scatter_u8_to_hits(hits, cnt, w, bx0, by0, bw, bh, hit_lut);
}
