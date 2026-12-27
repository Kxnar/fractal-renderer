// ---------- Deep Newton (4-wide SIMD128 + Fused Shade) ----------

static inline int newton_result(double u, double v, int n) {
  double re = u*(u*u - 3*v*v) - 1, im = v*(3*u*u - v*v);
  if (!(re*re + im*im < 1e-14)) return 120;
  return (u > 0 ? 0 : (v > 0 ? 40 : 80)) + (n % 40);
}

// Scalar finisher for Deep Newton direct phase (from iteration n with state u, v).
static inline int deep_newton_scalar_direct(double u, double v, int n, int limit) {
  const double third = 0.33333333333333333333;
  const double inv_ln15 = 2.4663034623764317; // 1 / ln(1.5)
  for (; n < limit; n++) {
    double au = k_fabs(u), av = k_fabs(v);
    double mag = au > av ? au : av;
    if (!(mag > 0 && mag < 1e300)) return 120;
    if (mag > 1e10) {
      int skip = (int)k_ceil(k_log(mag * 1e-9) * inv_ln15);
      double sc = k_pow_int(0.66666666666666666667, skip);
      u *= sc; v *= sc;
      n += skip - 1;
      continue;
    }
    double inv_r = 1.0 / (u * u + v * v);
    double a = u * inv_r, b = v * inv_r;
    double du = (a * a - b * b - u) * third;
    double dv = (-2.0 * a * b - v) * third;
    u += du; v += dv;
    if (du * du + dv * dv < 1e-9) return newton_result(u, v, n);
  }
  return 120;
}

static inline int deep_newton_scalar(
  double dx, double dy, const double* orb, int orb_len, int limit
) {
  const double third = 0.33333333333333333333;
  int n = 0;
  for (; n < orb_len - 1; n++) {
    const double* o = orb + n * 6;
    double a = o[0], b = o[1], r = o[2];
    if (dx * dx + dy * dy > 1e-10 * r) break;
    double inv_r = o[3], ar = o[4], br = o[5];
    double u = a + dx, v = b + dy;
    double inv_t = 1.0 / (u * u + v * v);
    double inv_rt = inv_r * inv_t;
    double p = (a * u - b * v) * inv_rt;
    double q = -(a * v + b * u) * inv_rt;
    double f = ar + u * inv_t;
    double g = -(br + v * inv_t);
    double re = (2.0 - p * f + q * g) * third;
    double im = -(p * g + q * f) * third;
    double next = re * dx - im * dy;
    dy = re * dy + im * dx;
    dx = next;
  }
  const double* o = orb + n * 6;
  return deep_newton_scalar_direct(o[0] + dx, o[1] + dy, n, limit);
}

static inline void eval_deep_newton_4(
  double dx0, double dx1, double dx2, double dx3, double dy,
  const double* orb, int orb_len, int limit, int out[4]
) {
  v128_t dxA = wasm_f64x2_make(dx0, dx1), dxB = wasm_f64x2_make(dx2, dx3);
  v128_t dyA = wasm_f64x2_splat(dy),      dyB = wasm_f64x2_splat(dy);
  const v128_t vthird = wasm_f64x2_splat(0.33333333333333333333);
  const v128_t vtwo = wasm_f64x2_splat(2.0);
  const v128_t vone = wasm_f64x2_splat(1.0);
  const v128_t v1e10 = wasm_f64x2_splat(1e10);
  const v128_t v1e9m = wasm_f64x2_splat(1e-9);
  const v128_t vzero = wasm_f64x2_const(0.0, 0.0);

  // Phase 1: 4-wide lockstep perturbation along reference orbit
  int n = 0;
  int diverged = 0;
  for (; n < orb_len - 1; n++) {
    const double* o = orb + n * 6;
    v128_t thresh = wasm_f64x2_splat(1e-10 * o[2]);
    v128_t dA = wasm_f64x2_add(wasm_f64x2_mul(dxA, dxA), wasm_f64x2_mul(dyA, dyA));
    v128_t dB = wasm_f64x2_add(wasm_f64x2_mul(dxB, dxB), wasm_f64x2_mul(dyB, dyB));
    v128_t brA = wasm_f64x2_gt(dA, thresh);
    v128_t brB = wasm_f64x2_gt(dB, thresh);
    if (__builtin_expect(wasm_v128_any_true(wasm_v128_or(brA, brB)), 0)) {
      int bmA = wasm_i64x2_bitmask(brA), bmB = wasm_i64x2_bitmask(brB);
      if (bmA == 3 && bmB == 3) break; // All 4 exit perturbation together -> stay 4-wide!
      diverged = 1;
      break;
    }
    v128_t va = wasm_f64x2_splat(o[0]), vb = wasm_f64x2_splat(o[1]);
    v128_t vir = wasm_f64x2_splat(o[3]), var = wasm_f64x2_splat(o[4]), vbr = wasm_f64x2_splat(o[5]);

    v128_t uA = wasm_f64x2_add(va, dxA), vA = wasm_f64x2_add(vb, dyA);
    v128_t uB = wasm_f64x2_add(va, dxB), vB = wasm_f64x2_add(vb, dyB);
    v128_t itA = wasm_f64x2_div(vone, wasm_f64x2_add(wasm_f64x2_mul(uA, uA), wasm_f64x2_mul(vA, vA)));
    v128_t itB = wasm_f64x2_div(vone, wasm_f64x2_add(wasm_f64x2_mul(uB, uB), wasm_f64x2_mul(vB, vB)));
    v128_t irtA = wasm_f64x2_mul(vir, itA), irtB = wasm_f64x2_mul(vir, itB);

    v128_t pA = wasm_f64x2_mul(wasm_f64x2_sub(wasm_f64x2_mul(va, uA), wasm_f64x2_mul(vb, vA)), irtA);
    v128_t qA = wasm_f64x2_neg(wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_mul(va, vA), wasm_f64x2_mul(vb, uA)), irtA));
    v128_t pB = wasm_f64x2_mul(wasm_f64x2_sub(wasm_f64x2_mul(va, uB), wasm_f64x2_mul(vb, vB)), irtB);
    v128_t qB = wasm_f64x2_neg(wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_mul(va, vB), wasm_f64x2_mul(vb, uB)), irtB));

    v128_t fA = wasm_f64x2_add(var, wasm_f64x2_mul(uA, itA));
    v128_t gA = wasm_f64x2_neg(wasm_f64x2_add(vbr, wasm_f64x2_mul(vA, itA)));
    v128_t fB = wasm_f64x2_add(var, wasm_f64x2_mul(uB, itB));
    v128_t gB = wasm_f64x2_neg(wasm_f64x2_add(vbr, wasm_f64x2_mul(vB, itB)));

    v128_t reA = wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_sub(vtwo, wasm_f64x2_mul(pA, fA)), wasm_f64x2_mul(qA, gA)), vthird);
    v128_t imA = wasm_f64x2_neg(wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_mul(pA, gA), wasm_f64x2_mul(qA, fA)), vthird));
    v128_t reB = wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_sub(vtwo, wasm_f64x2_mul(pB, fB)), wasm_f64x2_mul(qB, gB)), vthird);
    v128_t imB = wasm_f64x2_neg(wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_mul(pB, gB), wasm_f64x2_mul(qB, fB)), vthird));

    v128_t nxA = wasm_f64x2_sub(wasm_f64x2_mul(reA, dxA), wasm_f64x2_mul(imA, dyA));
    v128_t nyA = wasm_f64x2_add(wasm_f64x2_mul(reA, dyA), wasm_f64x2_mul(imA, dxA));
    v128_t nxB = wasm_f64x2_sub(wasm_f64x2_mul(reB, dxB), wasm_f64x2_mul(imB, dyB));
    v128_t nyB = wasm_f64x2_add(wasm_f64x2_mul(reB, dyB), wasm_f64x2_mul(imB, dxB));
    dxA = nxA; dyA = nyA; dxB = nxB; dyB = nyB;
  }

  if (diverged) {
    // Finish each pixel from step n
    double ldx[4] = { wasm_f64x2_extract_lane(dxA, 0), wasm_f64x2_extract_lane(dxA, 1), wasm_f64x2_extract_lane(dxB, 0), wasm_f64x2_extract_lane(dxB, 1) };
    double ldy[4] = { wasm_f64x2_extract_lane(dyA, 0), wasm_f64x2_extract_lane(dyA, 1), wasm_f64x2_extract_lane(dyB, 0), wasm_f64x2_extract_lane(dyB, 1) };
    const double third = 0.33333333333333333333;
    for (int i = 0; i < 4; i++) {
      double cx = ldx[i], cy = ldy[i];
      int m = n;
      for (; m < orb_len - 1; m++) {
        const double* o = orb + m * 6;
        double a = o[0], b = o[1], r = o[2];
        if (cx * cx + cy * cy > 1e-10 * r) break;
        double inv_r = o[3], ar = o[4], br = o[5];
        double u = a + cx, v = b + cy;
        double inv_t = 1.0 / (u * u + v * v);
        double inv_rt = inv_r * inv_t;
        double p = (a * u - b * v) * inv_rt;
        double q = -(a * v + b * u) * inv_rt;
        double f = ar + u * inv_t;
        double g = -(br + v * inv_t);
        double re = (2.0 - p * f + q * g) * third;
        double im = -(p * g + q * f) * third;
        double next = re * cx - im * cy;
        cy = re * cy + im * cx;
        cx = next;
      }
      const double* o = orb + m * 6;
      out[i] = deep_newton_scalar_direct(o[0] + cx, o[1] + cy, m, limit);
    }
    return;
  }

  // Phase 2: All 4 lanes enter direct complex Newton together at iteration n!
  const double* o = orb + n * 6;
  v128_t uA = wasm_f64x2_add(wasm_f64x2_splat(o[0]), dxA);
  v128_t vA = wasm_f64x2_add(wasm_f64x2_splat(o[1]), dyA);
  v128_t uB = wasm_f64x2_add(wasm_f64x2_splat(o[0]), dxB);
  v128_t vB = wasm_f64x2_add(wasm_f64x2_splat(o[1]), dyB);

  for (; n < limit; n++) {
    v128_t magA = wasm_f64x2_pmax(wasm_f64x2_abs(uA), wasm_f64x2_abs(vA));
    v128_t magB = wasm_f64x2_pmax(wasm_f64x2_abs(uB), wasm_f64x2_abs(vB));
    v128_t specA = wasm_v128_or(wasm_f64x2_eq(magA, vzero), wasm_f64x2_gt(magA, v1e10));
    v128_t specB = wasm_v128_or(wasm_f64x2_eq(magB, vzero), wasm_f64x2_gt(magB, v1e10));
    if (__builtin_expect(wasm_v128_any_true(wasm_v128_or(specA, specB)), 0)) {
      out[0] = deep_newton_scalar_direct(wasm_f64x2_extract_lane(uA, 0), wasm_f64x2_extract_lane(vA, 0), n, limit);
      out[1] = deep_newton_scalar_direct(wasm_f64x2_extract_lane(uA, 1), wasm_f64x2_extract_lane(vA, 1), n, limit);
      out[2] = deep_newton_scalar_direct(wasm_f64x2_extract_lane(uB, 0), wasm_f64x2_extract_lane(vB, 0), n, limit);
      out[3] = deep_newton_scalar_direct(wasm_f64x2_extract_lane(uB, 1), wasm_f64x2_extract_lane(vB, 1), n, limit);
      return;
    }

    v128_t irA = wasm_f64x2_div(vone, wasm_f64x2_add(wasm_f64x2_mul(uA, uA), wasm_f64x2_mul(vA, vA)));
    v128_t irB = wasm_f64x2_div(vone, wasm_f64x2_add(wasm_f64x2_mul(uB, uB), wasm_f64x2_mul(vB, vB)));
    v128_t aA = wasm_f64x2_mul(uA, irA), bA = wasm_f64x2_mul(vA, irA);
    v128_t aB = wasm_f64x2_mul(uB, irB), bB = wasm_f64x2_mul(vB, irB);

    v128_t duA = wasm_f64x2_mul(wasm_f64x2_sub(wasm_f64x2_sub(wasm_f64x2_mul(aA, aA), wasm_f64x2_mul(bA, bA)), uA), vthird);
    v128_t dvA = wasm_f64x2_mul(wasm_f64x2_sub(wasm_f64x2_neg(wasm_f64x2_mul(vtwo, wasm_f64x2_mul(aA, bA))), vA), vthird);
    v128_t duB = wasm_f64x2_mul(wasm_f64x2_sub(wasm_f64x2_sub(wasm_f64x2_mul(aB, aB), wasm_f64x2_mul(bB, bB)), uB), vthird);
    v128_t dvB = wasm_f64x2_mul(wasm_f64x2_sub(wasm_f64x2_neg(wasm_f64x2_mul(vtwo, wasm_f64x2_mul(aB, bB))), vB), vthird);

    uA = wasm_f64x2_add(uA, duA); vA = wasm_f64x2_add(vA, dvA);
    uB = wasm_f64x2_add(uB, duB); vB = wasm_f64x2_add(vB, dvB);

    v128_t convA = wasm_f64x2_lt(wasm_f64x2_add(wasm_f64x2_mul(duA, duA), wasm_f64x2_mul(dvA, dvA)), v1e9m);
    v128_t convB = wasm_f64x2_lt(wasm_f64x2_add(wasm_f64x2_mul(duB, duB), wasm_f64x2_mul(dvB, dvB)), v1e9m);
    if (__builtin_expect(wasm_v128_any_true(wasm_v128_or(convA, convB)), 0)) {
      int cmA = wasm_i64x2_bitmask(convA), cmB = wasm_i64x2_bitmask(convB);
      double lu[4] = { wasm_f64x2_extract_lane(uA, 0), wasm_f64x2_extract_lane(uA, 1), wasm_f64x2_extract_lane(uB, 0), wasm_f64x2_extract_lane(uB, 1) };
      double lv[4] = { wasm_f64x2_extract_lane(vA, 0), wasm_f64x2_extract_lane(vA, 1), wasm_f64x2_extract_lane(vB, 0), wasm_f64x2_extract_lane(vB, 1) };
      int cm = cmA | (cmB << 2);
      for (int i = 0; i < 4; i++) {
        if (cm & (1 << i)) {
          out[i] = newton_result(lu[i], lv[i], n);
        } else {
          out[i] = deep_newton_scalar_direct(lu[i], lv[i], n + 1, limit);
        }
      }
      return;
    }
  }
  for (int i = 0; i < 4; i++) out[i] = 120;
}

EXPORT void render_deep_newton(
  uint8_t* pxs, int w, int h, double unit,
  const double* orb, int orb_len, int limit,
  const float* nTbl, double wave
) {
  double hw = (double)w * 0.5, hh = (double)h * 0.5;
  uint32_t s = 14739u ^ 0x9e3779b9u;
  for (int y = 0; y < h; y++) {
    double dy = ((double)y - hh) * unit;
    uint8_t* row = pxs + ((y * w) << 2);
    int x = 0;
    for (; x + 3 < w; x += 4) {
      int cs[4];
      eval_deep_newton_4(
        ((double)x - hw) * unit,
        ((double)(x + 1) - hw) * unit,
        ((double)(x + 2) - hw) * unit,
        ((double)(x + 3) - hw) * unit,
        dy, orb, orb_len, limit, cs
      );
      for (int j = 0; j < 4; j++) {
        s = xorshift32(s);
        double base = 7.0 + ((double)(s & 1023u) * 0.009765625 - 5.0) + wave;
        const float* nc = nTbl + (cs[j] << 2);
        uint8_t* dst = row + ((x + j) << 2);
        dst[0] = clamp_u8(base + (double)nc[0]);
        dst[1] = clamp_u8(base + 3.0 + (double)nc[1]);
        dst[2] = clamp_u8(base + 10.0 + (double)nc[2]);
        dst[3] = 255;
      }
    }
    for (; x < w; x++) {
      int c = deep_newton_scalar(((double)x - hw) * unit, dy, orb, orb_len, limit);
      s = xorshift32(s);
      double base = 7.0 + ((double)(s & 1023u) * 0.009765625 - 5.0) + wave;
      const float* nc = nTbl + (c << 2);
      uint8_t* dst = row + (x << 2);
      dst[0] = clamp_u8(base + (double)nc[0]);
      dst[1] = clamp_u8(base + 3.0 + (double)nc[1]);
      dst[2] = clamp_u8(base + 10.0 + (double)nc[2]);
      dst[3] = 255;
    }
  }
}

// ---------- Shallow Escape-Time (Specialized SIMD128 Full & Adaptive Preview) ----------

static inline __attribute__((always_inline)) double eval_shallow_scalar_from_t(
  int kind, double px, double py, double u, double v, double u2, double v2,
  int n, int limMax, double ou, double ov, int period, int step
) {
  double jx = (kind == 1) ? -0.8 : -0.4;
  double jy = (kind == 1) ? 0.156 : 0.6;
  int lim = limMax < 32 ? limMax : 32;

  if (kind == 0) {
    for (; n < lim; n++) {
      v = 2.0 * u * v + py; u = u2 - v2 + px; u2 = u * u; v2 = v * v;
      if (u2 + v2 >= 256.0) return k_smooth(n + 1, u2 + v2);
    }
    if (n == lim && period == 0) { ou = u; ov = v; period = 16; step = 0; }
    for (; n < limMax; n++) {
      v = 2.0 * u * v + py; u = u2 - v2 + px; u2 = u * u; v2 = v * v;
      if (u2 + v2 >= 256.0) return k_smooth(n + 1, u2 + v2);
      if (k_fabs(u - ou) < 1e-12 && k_fabs(v - ov) < 1e-12) return -1.0;
      if (++step == period) { ou = u; ov = v; step = 0; period <<= 1; }
    }
    return -2.0;
  } else if (kind == 1) {
    for (; n < limMax; n++) {
      v = 2.0 * u * v + 0.156; u = u2 - v2 - 0.8; u2 = u * u; v2 = v * v;
      if (u2 + v2 >= 256.0) return k_smooth(n + 1, u2 + v2);
    }
    return -2.0;
  } else if (kind == 2) {
    for (; n < lim; n++) {
      v = 2.0 * u * v + jy; u = u2 - v2 + jx; u2 = u * u; v2 = v * v;
      if (u2 + v2 >= 256.0) return k_smooth(n + 1, u2 + v2);
    }
    if (n == lim && period == 0) { ou = u; ov = v; period = 16; step = 0; }
    for (; n < limMax; n++) {
      v = 2.0 * u * v + jy; u = u2 - v2 + jx; u2 = u * u; v2 = v * v;
      if (u2 + v2 >= 256.0) return k_smooth(n + 1, u2 + v2);
      if (k_fabs(u - ou) < 1e-12 && k_fabs(v - ov) < 1e-12) return -1.0;
      if (++step == period) { ou = u; ov = v; step = 0; period <<= 1; }
    }
    return -2.0;
  } else if (kind == 3) {
    for (; n < lim; n++) {
      double next = 2.0 * u * v; if (next < 0.0) next = -next;
      u = u2 - v2 + px; v = next + py; u2 = u * u; v2 = v * v;
      if (u2 + v2 >= 256.0) return k_smooth(n + 1, u2 + v2);
    }
    if (n == lim && period == 0) { ou = u; ov = v; period = 16; step = 0; }
    for (; n < limMax; n++) {
      double next = 2.0 * u * v; if (next < 0.0) next = -next;
      u = u2 - v2 + px; v = next + py; u2 = u * u; v2 = v * v;
      if (u2 + v2 >= 256.0) return k_smooth(n + 1, u2 + v2);
      if (k_fabs(u - ou) < 1e-12 && k_fabs(v - ov) < 1e-12) return -1.0;
      if (++step == period) { ou = u; ov = v; step = 0; period <<= 1; }
    }
    return -2.0;
  } else {
    for (; n < lim; n++) {
      v = -2.0 * u * v + py; u = u2 - v2 + px; u2 = u * u; v2 = v * v;
      if (u2 + v2 >= 256.0) return k_smooth(n + 1, u2 + v2);
    }
    if (n == lim && period == 0) { ou = u; ov = v; period = 16; step = 0; }
    for (; n < limMax; n++) {
      v = -2.0 * u * v + py; u = u2 - v2 + px; u2 = u * u; v2 = v * v;
      if (u2 + v2 >= 256.0) return k_smooth(n + 1, u2 + v2);
      if (k_fabs(u - ou) < 1e-12 && k_fabs(v - ov) < 1e-12) return -1.0;
      if (++step == period) { ou = u; ov = v; step = 0; period <<= 1; }
    }
    return -2.0;
  }
}

static __attribute__((noinline)) double eval_shallow_scalar_from(
  int kind, double px, double py, double u, double v, double u2, double v2,
  int n, int limMax, double ou, double ov, int period, int step
) {
  switch (kind) {
    case 0: return eval_shallow_scalar_from_t(0, px, py, u, v, u2, v2, n, limMax, ou, ov, period, step);
    case 1: return eval_shallow_scalar_from_t(1, px, py, u, v, u2, v2, n, limMax, ou, ov, period, step);
    case 2: return eval_shallow_scalar_from_t(2, px, py, u, v, u2, v2, n, limMax, ou, ov, period, step);
    case 3: return eval_shallow_scalar_from_t(3, px, py, u, v, u2, v2, n, limMax, ou, ov, period, step);
    default: return eval_shallow_scalar_from_t(4, px, py, u, v, u2, v2, n, limMax, ou, ov, period, step);
  }
}

static inline double eval_shallow_scalar(int kind, double px, double py, int max_iter) {
  int limMax = max_iter - 1;
  if (kind == 0) {
    double xm = px - 0.25, py2 = py * py, q = xm * xm + py2;
    if (q * (q + xm) <= 0.25 * py2 || (px + 1.0) * (px + 1.0) + py2 <= 0.0625) return -1.0;
    return eval_shallow_scalar_from_t(0, px, py, 0.0, 0.0, 0.0, 0.0, 0, limMax, 0.0, 0.0, 0, 0);
  } else if (kind == 1 || kind == 2) {
    double u2 = px * px, v2 = py * py;
    if (u2 + v2 >= 256.0) return k_smooth(0, u2 + v2);
    return eval_shallow_scalar_from(kind, px, py, px, py, u2, v2, 0, limMax, 0.0, 0.0, 0, 0);
  } else {
    if (px * px + py * py <= 0.0625) return -1.0;
    return eval_shallow_scalar_from(kind, px, py, 0.0, 0.0, 0.0, 0.0, 0, limMax, 0.0, 0.0, 0, 0);
  }
}

// 2-wide SIMD128 shallow escape-time finisher (compile-time specialized by kind)
static inline __attribute__((always_inline)) void eval_shallow_pair_from_t(
  int kind, double px0, double px1, double py,
  double u0, double v0, double u1, double v1,
  int n, int limMax, double ou0, double ov0, double ou1, double ov1,
  int period, int step, double* out0, double* out1
) {
  v128_t u = wasm_f64x2_make(u0, u1), v = wasm_f64x2_make(v0, v1);
  v128_t d = wasm_f64x2_sub(wasm_f64x2_mul(u, u), wasm_f64x2_mul(v, v));
  v128_t cx, cy;
  if (kind == 1) { cx = wasm_f64x2_splat(-0.8); cy = wasm_f64x2_splat(0.156); }
  else if (kind == 2) { cx = wasm_f64x2_splat(-0.4); cy = wasm_f64x2_splat(0.6); }
  else { cx = wasm_f64x2_make(px0, px1); cy = wasm_f64x2_splat(py); }

  const v128_t v256 = wasm_f64x2_splat(256.0);
  const v128_t veps = wasm_f64x2_splat(1e-12);
  int lim = (kind == 1) ? limMax : (limMax < 32 ? limMax : 32);
  int bsafe = (kind == 1 || kind == 2) ? 1 : (k_fabs(px0) + k_fabs(py) < 16.0 && k_fabs(px1) + k_fabs(py) < 16.0);

  #define PAIR_STEP() do { \
    v128_t _uv = wasm_f64x2_mul(u, v); \
    v128_t _t = wasm_f64x2_add(_uv, _uv); \
    if (kind == 3) _t = wasm_f64x2_abs(_t); \
    else if (kind == 4) _t = wasm_f64x2_neg(_t); \
    v = wasm_f64x2_add(_t, cy); \
    u = wasm_f64x2_add(d, cx); \
    d = wasm_f64x2_sub(wasm_f64x2_mul(u, u), wasm_f64x2_mul(v, v)); \
  } while (0)

  if (bsafe) {
    while (n + 4 <= lim) {
      v128_t su = u, sv = v;
      PAIR_STEP(); PAIR_STEP(); PAIR_STEP();
      v128_t uv = wasm_f64x2_mul(u, v), two_uv = wasm_f64x2_add(uv, uv);
      if (kind == 3) two_uv = wasm_f64x2_abs(two_uv);
      else if (kind == 4) two_uv = wasm_f64x2_neg(two_uv);
      v = wasm_f64x2_add(two_uv, cy); u = wasm_f64x2_add(d, cx);
      v128_t u2 = wasm_f64x2_mul(u, u), v2 = wasm_f64x2_mul(v, v);
      d = wasm_f64x2_sub(u2, v2);
      v128_t r = wasm_f64x2_add(u2, v2);
      if (__builtin_expect(!wasm_i64x2_all_true(wasm_f64x2_lt(r, v256)), 0)) {
        u = su; v = sv; d = wasm_f64x2_sub(wasm_f64x2_mul(u, u), wasm_f64x2_mul(v, v));
        break;
      }
      n += 4;
    }
  }

  for (; n < lim; n++) {
    v128_t uv = wasm_f64x2_mul(u, v);
    v128_t two_uv = wasm_f64x2_add(uv, uv);
    if (kind == 3) two_uv = wasm_f64x2_abs(two_uv);
    else if (kind == 4) two_uv = wasm_f64x2_neg(two_uv);
    v = wasm_f64x2_add(two_uv, cy);
    u = wasm_f64x2_add(d, cx);
    v128_t u2 = wasm_f64x2_mul(u, u);
    v128_t v2 = wasm_f64x2_mul(v, v);
    d = wasm_f64x2_sub(u2, v2);
    v128_t r = wasm_f64x2_add(u2, v2);
    v128_t esc = wasm_f64x2_ge(r, v256);
    if (__builtin_expect(wasm_v128_any_true(esc), 0)) {
      int em = wasm_i64x2_bitmask(esc);
      if (em == 3) {
        v128_t sm = k_smooth_2(n + 1, r);
        *out0 = wasm_f64x2_extract_lane(sm, 0);
        *out1 = wasm_f64x2_extract_lane(sm, 1);
        return;
      }
      if (em == 1) {
        *out0 = k_smooth(n + 1, wasm_f64x2_extract_lane(r, 0));
        double lu1 = wasm_f64x2_extract_lane(u, 1), lv1 = wasm_f64x2_extract_lane(v, 1);
        *out1 = eval_shallow_scalar_from(kind, px1, py, lu1, lv1, lu1 * lu1, lv1 * lv1, n + 1, limMax, 0.0, 0.0, 0, 0);
        return;
      }
      *out1 = k_smooth(n + 1, wasm_f64x2_extract_lane(r, 1));
      double lu0 = wasm_f64x2_extract_lane(u, 0), lv0 = wasm_f64x2_extract_lane(v, 0);
      *out0 = eval_shallow_scalar_from(kind, px0, py, lu0, lv0, lu0 * lu0, lv0 * lv0, n + 1, limMax, 0.0, 0.0, 0, 0);
      return;
    }
  }
  if (kind == 1) { *out0 = -2.0; *out1 = -2.0; return; }

  v128_t ou, ov;
  if (period == 0) { ou = u; ov = v; period = 16; step = 0; }
  else { ou = wasm_f64x2_make(ou0, ou1); ov = wasm_f64x2_make(ov0, ov1); }

  if (bsafe) {
    // Align to 4-step boundary within current period if needed, then batch K=4
    while (n < limMax && (step & 3) != 0) {
      v128_t uv = wasm_f64x2_mul(u, v), two_uv = wasm_f64x2_add(uv, uv);
      if (kind == 3) two_uv = wasm_f64x2_abs(two_uv);
      else if (kind == 4) two_uv = wasm_f64x2_neg(two_uv);
      v = wasm_f64x2_add(two_uv, cy); u = wasm_f64x2_add(d, cx);
      v128_t u2 = wasm_f64x2_mul(u, u), v2 = wasm_f64x2_mul(v, v);
      d = wasm_f64x2_sub(u2, v2);
      v128_t r = wasm_f64x2_add(u2, v2);
      v128_t esc = wasm_f64x2_ge(r, v256);
      v128_t per = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(u, ou)), wasm_f64x2_abs(wasm_f64x2_sub(v, ov))), veps);
      if (__builtin_expect(wasm_v128_any_true(wasm_v128_or(esc, per)), 0)) {
        int em = wasm_i64x2_bitmask(esc), pm = wasm_i64x2_bitmask(per), done = em | pm;
        if (done == 3) {
          if (em == 3) { v128_t sm = k_smooth_2(n + 1, r); *out0 = wasm_f64x2_extract_lane(sm, 0); *out1 = wasm_f64x2_extract_lane(sm, 1); }
          else { *out0 = (em & 1) ? k_smooth(n + 1, wasm_f64x2_extract_lane(r, 0)) : -1.0; *out1 = (em & 2) ? k_smooth(n + 1, wasm_f64x2_extract_lane(r, 1)) : -1.0; }
          return;
        }
        int nstep = step, nper = period;
        v128_t nou = ou, nov = ov;
        if (++nstep == nper) { nou = u; nov = v; nstep = 0; nper <<= 1; }
        if (done == 1) {
          *out0 = (em & 1) ? k_smooth(n + 1, wasm_f64x2_extract_lane(r, 0)) : -1.0;
          double lu1 = wasm_f64x2_extract_lane(u, 1), lv1 = wasm_f64x2_extract_lane(v, 1);
          *out1 = eval_shallow_scalar_from(kind, px1, py, lu1, lv1, lu1 * lu1, lv1 * lv1, n + 1, limMax, wasm_f64x2_extract_lane(nou, 1), wasm_f64x2_extract_lane(nov, 1), nper, nstep);
          return;
        }
        *out1 = (em & 2) ? k_smooth(n + 1, wasm_f64x2_extract_lane(r, 1)) : -1.0;
        double lu0 = wasm_f64x2_extract_lane(u, 0), lv0 = wasm_f64x2_extract_lane(v, 0);
        *out0 = eval_shallow_scalar_from(kind, px0, py, lu0, lv0, lu0 * lu0, lv0 * lv0, n + 1, limMax, wasm_f64x2_extract_lane(nou, 0), wasm_f64x2_extract_lane(nov, 0), nper, nstep);
        return;
      }
      n++;
      if (++step == period) { ou = u; ov = v; step = 0; period <<= 1; }
    }
    while (n + 4 <= limMax) {
      v128_t su = u, sv = v;
      PAIR_STEP(); PAIR_STEP(); PAIR_STEP();
      v128_t uv = wasm_f64x2_mul(u, v), two_uv = wasm_f64x2_add(uv, uv);
      if (kind == 3) two_uv = wasm_f64x2_abs(two_uv);
      else if (kind == 4) two_uv = wasm_f64x2_neg(two_uv);
      v = wasm_f64x2_add(two_uv, cy); u = wasm_f64x2_add(d, cx);
      v128_t u2 = wasm_f64x2_mul(u, u), v2 = wasm_f64x2_mul(v, v);
      d = wasm_f64x2_sub(u2, v2);
      v128_t r = wasm_f64x2_add(u2, v2);
      v128_t per = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(u, ou)), wasm_f64x2_abs(wasm_f64x2_sub(v, ov))), veps);
      if (__builtin_expect(!wasm_i64x2_all_true(wasm_f64x2_lt(r, v256)) | wasm_v128_any_true(per), 0)) {
        u = su; v = sv; d = wasm_f64x2_sub(wasm_f64x2_mul(u, u), wasm_f64x2_mul(v, v));
        break;
      }
      n += 4;
      step += 4;
      if (step == period) { ou = u; ov = v; step = 0; period <<= 1; }
    }
  }
  #undef PAIR_STEP

  for (; n < limMax; n++) {
    v128_t uv = wasm_f64x2_mul(u, v);
    v128_t two_uv = wasm_f64x2_add(uv, uv);
    if (kind == 3) two_uv = wasm_f64x2_abs(two_uv);
    else if (kind == 4) two_uv = wasm_f64x2_neg(two_uv);
    v = wasm_f64x2_add(two_uv, cy);
    u = wasm_f64x2_add(d, cx);
    v128_t u2 = wasm_f64x2_mul(u, u);
    v128_t v2 = wasm_f64x2_mul(v, v);
    d = wasm_f64x2_sub(u2, v2);
    v128_t r = wasm_f64x2_add(u2, v2);
    v128_t esc = wasm_f64x2_ge(r, v256);
    v128_t per = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(u, ou)), wasm_f64x2_abs(wasm_f64x2_sub(v, ov))), veps);
    if (__builtin_expect(wasm_v128_any_true(wasm_v128_or(esc, per)), 0)) {
      int em = wasm_i64x2_bitmask(esc);
      int pm = wasm_i64x2_bitmask(per);
      int done = em | pm;
      if (done == 3) {
        if (em == 3) {
          v128_t sm = k_smooth_2(n + 1, r);
          *out0 = wasm_f64x2_extract_lane(sm, 0);
          *out1 = wasm_f64x2_extract_lane(sm, 1);
        } else {
          *out0 = (em & 1) ? k_smooth(n + 1, wasm_f64x2_extract_lane(r, 0)) : -1.0;
          *out1 = (em & 2) ? k_smooth(n + 1, wasm_f64x2_extract_lane(r, 1)) : -1.0;
        }
        return;
      }
      int nstep = step, nper = period;
      v128_t nou = ou, nov = ov;
      if (++nstep == nper) { nou = u; nov = v; nstep = 0; nper <<= 1; }
      if (done == 1) {
        *out0 = (em & 1) ? k_smooth(n + 1, wasm_f64x2_extract_lane(r, 0)) : -1.0;
        double lu1 = wasm_f64x2_extract_lane(u, 1), lv1 = wasm_f64x2_extract_lane(v, 1);
        *out1 = eval_shallow_scalar_from(kind, px1, py, lu1, lv1, lu1 * lu1, lv1 * lv1, n + 1, limMax,
          wasm_f64x2_extract_lane(nou, 1), wasm_f64x2_extract_lane(nov, 1), nper, nstep);
        return;
      }
      *out1 = (em & 2) ? k_smooth(n + 1, wasm_f64x2_extract_lane(r, 1)) : -1.0;
      double lu0 = wasm_f64x2_extract_lane(u, 0), lv0 = wasm_f64x2_extract_lane(v, 0);
      *out0 = eval_shallow_scalar_from(kind, px0, py, lu0, lv0, lu0 * lu0, lv0 * lv0, n + 1, limMax,
        wasm_f64x2_extract_lane(nou, 0), wasm_f64x2_extract_lane(nov, 0), nper, nstep);
      return;
    }
    if (++step == period) { ou = u; ov = v; step = 0; period <<= 1; }
  }
  *out0 = -2.0; *out1 = -2.0;
}

static __attribute__((noinline)) void eval_shallow_pair_from(
  int kind, double px0, double px1, double py,
  double u0, double v0, double u1, double v1,
  int n, int limMax, double ou0, double ov0, double ou1, double ov1,
  int period, int step, double* out0, double* out1
) {
  switch (kind) {
    case 0: eval_shallow_pair_from_t(0, px0, px1, py, u0, v0, u1, v1, n, limMax, ou0, ov0, ou1, ov1, period, step, out0, out1); break;
    case 1: eval_shallow_pair_from_t(1, px0, px1, py, u0, v0, u1, v1, n, limMax, ou0, ov0, ou1, ov1, period, step, out0, out1); break;
    case 2: eval_shallow_pair_from_t(2, px0, px1, py, u0, v0, u1, v1, n, limMax, ou0, ov0, ou1, ov1, period, step, out0, out1); break;
    case 3: eval_shallow_pair_from_t(3, px0, px1, py, u0, v0, u1, v1, n, limMax, ou0, ov0, ou1, ov1, period, step, out0, out1); break;
    default: eval_shallow_pair_from_t(4, px0, px1, py, u0, v0, u1, v1, n, limMax, ou0, ov0, ou1, ov1, period, step, out0, out1); break;
  }
}

// 4-wide (2x f64x2) shallow escape-time evaluator, compile-time specialized by kind
static inline __attribute__((always_inline)) void eval_shallow_4_t(
  int kind, double px0, double px1, double px2, double px3, double py,
  int max_iter, int safe_lim, int batch_safe, double counts[4]
) {
  int limMax = max_iter - 1;
  double pxs[4] = { px0, px1, px2, px3 };

  // Quick bulk interior/initial-escape checks
  int skip_mask = 0;
  if (kind == 0) {
    double py2 = py * py;
    for (int i = 0; i < 4; i++) {
      double xm = pxs[i] - 0.25, q = xm * xm + py2;
      if (q * (q + xm) <= 0.25 * py2 || (pxs[i] + 1.0) * (pxs[i] + 1.0) + py2 <= 0.0625) {
        counts[i] = -1.0;
        skip_mask |= (1 << i);
      }
    }
  } else if (kind >= 3) {
    double py2 = py * py;
    for (int i = 0; i < 4; i++) {
      if (pxs[i] * pxs[i] + py2 <= 0.0625) {
        counts[i] = -1.0;
        skip_mask |= (1 << i);
      }
    }
  } else {
    double py2 = py * py;
    for (int i = 0; i < 4; i++) {
      double r = pxs[i] * pxs[i] + py2;
      if (r >= 256.0) {
        counts[i] = k_smooth(0, r);
        skip_mask |= (1 << i);
      }
    }
  }
  if (skip_mask == 15) return;
  if (skip_mask != 0) {
    int act[4], na = 0;
    for (int i = 0; i < 4; i++) if (!(skip_mask & (1 << i))) act[na++] = i;
    int julia_like = (kind == 1 || kind == 2);
    if (na == 1) {
      int i0 = act[0];
      double u0 = julia_like ? pxs[i0] : 0.0, v0 = julia_like ? py : 0.0;
      counts[i0] = eval_shallow_scalar_from(kind, pxs[i0], py, u0, v0, u0 * u0, v0 * v0, 0, limMax, 0.0, 0.0, 0, 0);
    } else if (na == 2) {
      int i0 = act[0], i1 = act[1];
      double u0 = julia_like ? pxs[i0] : 0.0, v0 = julia_like ? py : 0.0;
      double u1 = julia_like ? pxs[i1] : 0.0, v1 = julia_like ? py : 0.0;
      eval_shallow_pair_from(kind, pxs[i0], pxs[i1], py, u0, v0, u1, v1, 0, limMax, 0.0, 0.0, 0.0, 0.0, 0, 0, &counts[i0], &counts[i1]);
    } else {
      int i0 = act[0], i1 = act[1], i2 = act[2];
      double u0 = julia_like ? pxs[i0] : 0.0, v0 = julia_like ? py : 0.0;
      double u1 = julia_like ? pxs[i1] : 0.0, v1 = julia_like ? py : 0.0;
      double u2 = julia_like ? pxs[i2] : 0.0, v2 = julia_like ? py : 0.0;
      eval_shallow_pair_from(kind, pxs[i0], pxs[i1], py, u0, v0, u1, v1, 0, limMax, 0.0, 0.0, 0.0, 0.0, 0, 0, &counts[i0], &counts[i1]);
      counts[i2] = eval_shallow_scalar_from(kind, pxs[i2], py, u2, v2, u2 * u2, v2 * v2, 0, limMax, 0.0, 0.0, 0, 0);
    }
    return;
  }

  v128_t uA, vA, uB, vB, cxA, cxB, cy;
  if (kind == 1 || kind == 2) {
    uA = wasm_f64x2_make(px0, px1); uB = wasm_f64x2_make(px2, px3);
    vA = wasm_f64x2_splat(py);      vB = wasm_f64x2_splat(py);
    cxA = cxB = wasm_f64x2_splat(kind == 1 ? -0.8 : -0.4);
    cy = wasm_f64x2_splat(kind == 1 ? 0.156 : 0.6);
  } else {
    uA = vA = uB = vB = wasm_f64x2_const(0.0, 0.0);
    cxA = wasm_f64x2_make(px0, px1); cxB = wasm_f64x2_make(px2, px3);
    cy = wasm_f64x2_splat(py);
  }
  v128_t dA = wasm_f64x2_sub(wasm_f64x2_mul(uA, uA), wasm_f64x2_mul(vA, vA));
  v128_t dB = wasm_f64x2_sub(wasm_f64x2_mul(uB, uB), wasm_f64x2_mul(vB, vB));

  const v128_t v256 = wasm_f64x2_splat(256.0);
  const v128_t veps = wasm_f64x2_splat(1e-12);
  int lim = (kind == 1) ? limMax : (limMax < 32 ? limMax : 32);
  int n = 0;

  #define SHALLOW_STEP_PAIR(U, V, D, CX) do { \
    v128_t _uv = wasm_f64x2_mul(U, V); \
    v128_t _t = wasm_f64x2_add(_uv, _uv); \
    if (kind == 3) _t = wasm_f64x2_abs(_t); \
    else if (kind == 4) _t = wasm_f64x2_neg(_t); \
    V = wasm_f64x2_add(_t, cy); \
    U = wasm_f64x2_add(D, CX); \
    D = wasm_f64x2_sub(wasm_f64x2_mul(U, U), wasm_f64x2_mul(V, V)); \
  } while (0)

  // Rigorously branchless safe prefix (no pixel in viewport can escape before safe_lim)
  for (; n < safe_lim; n++) {
    SHALLOW_STEP_PAIR(uA, vA, dA, cxA);
    SHALLOW_STEP_PAIR(uB, vB, dB, cxB);
  }

  if (batch_safe && kind == 1) {
    while (n + 4 <= lim) {
      v128_t suA = uA, svA = vA, suB = uB, svB = vB;
      SHALLOW_STEP_PAIR(uA, vA, dA, cxA); SHALLOW_STEP_PAIR(uB, vB, dB, cxB);
      SHALLOW_STEP_PAIR(uA, vA, dA, cxA); SHALLOW_STEP_PAIR(uB, vB, dB, cxB);
      SHALLOW_STEP_PAIR(uA, vA, dA, cxA); SHALLOW_STEP_PAIR(uB, vB, dB, cxB);
      v128_t rA, rB;
      {
        v128_t uvA = wasm_f64x2_mul(uA, vA), tA = wasm_f64x2_add(uvA, uvA);
        if (kind == 3) tA = wasm_f64x2_abs(tA); else if (kind == 4) tA = wasm_f64x2_neg(tA);
        vA = wasm_f64x2_add(tA, cy); uA = wasm_f64x2_add(dA, cxA);
        v128_t u2 = wasm_f64x2_mul(uA, uA), v2 = wasm_f64x2_mul(vA, vA);
        dA = wasm_f64x2_sub(u2, v2); rA = wasm_f64x2_add(u2, v2);
      }
      {
        v128_t uvB = wasm_f64x2_mul(uB, vB), tB = wasm_f64x2_add(uvB, uvB);
        if (kind == 3) tB = wasm_f64x2_abs(tB); else if (kind == 4) tB = wasm_f64x2_neg(tB);
        vB = wasm_f64x2_add(tB, cy); uB = wasm_f64x2_add(dB, cxB);
        v128_t u2 = wasm_f64x2_mul(uB, uB), v2 = wasm_f64x2_mul(vB, vB);
        dB = wasm_f64x2_sub(u2, v2); rB = wasm_f64x2_add(u2, v2);
      }
      if (__builtin_expect(!wasm_i64x2_all_true(wasm_v128_and(wasm_f64x2_lt(rA, v256), wasm_f64x2_lt(rB, v256))), 0)) {
        uA = suA; vA = svA; dA = wasm_f64x2_sub(wasm_f64x2_mul(uA, uA), wasm_f64x2_mul(vA, vA));
        uB = suB; vB = svB; dB = wasm_f64x2_sub(wasm_f64x2_mul(uB, uB), wasm_f64x2_mul(vB, vB));
        break;
      }
      n += 4;
    }
  }

  for (; n < lim; n++) {
    v128_t rA, rB;
    {
      v128_t uvA = wasm_f64x2_mul(uA, vA);
      v128_t tA = wasm_f64x2_add(uvA, uvA);
      if (kind == 3) tA = wasm_f64x2_abs(tA);
      else if (kind == 4) tA = wasm_f64x2_neg(tA);
      vA = wasm_f64x2_add(tA, cy); uA = wasm_f64x2_add(dA, cxA);
      v128_t u2 = wasm_f64x2_mul(uA, uA), v2 = wasm_f64x2_mul(vA, vA);
      dA = wasm_f64x2_sub(u2, v2); rA = wasm_f64x2_add(u2, v2);
    }
    {
      v128_t uvB = wasm_f64x2_mul(uB, vB);
      v128_t tB = wasm_f64x2_add(uvB, uvB);
      if (kind == 3) tB = wasm_f64x2_abs(tB);
      else if (kind == 4) tB = wasm_f64x2_neg(tB);
      vB = wasm_f64x2_add(tB, cy); uB = wasm_f64x2_add(dB, cxB);
      v128_t u2 = wasm_f64x2_mul(uB, uB), v2 = wasm_f64x2_mul(vB, vB);
      dB = wasm_f64x2_sub(u2, v2); rB = wasm_f64x2_add(u2, v2);
    }
    v128_t escA = wasm_f64x2_ge(rA, v256), escB = wasm_f64x2_ge(rB, v256);
    if (__builtin_expect(wasm_v128_any_true(wasm_v128_or(escA, escB)), 0)) {
      int emA = wasm_i64x2_bitmask(escA), emB = wasm_i64x2_bitmask(escB);
      if (emA == 3 && emB == 3) {
        k_smooth_4(n + 1, rA, rB, counts);
        return;
      }
      int em = emA | (emB << 2);
      double lu[4] = { wasm_f64x2_extract_lane(uA, 0), wasm_f64x2_extract_lane(uA, 1), wasm_f64x2_extract_lane(uB, 0), wasm_f64x2_extract_lane(uB, 1) };
      double lv[4] = { wasm_f64x2_extract_lane(vA, 0), wasm_f64x2_extract_lane(vA, 1), wasm_f64x2_extract_lane(vB, 0), wasm_f64x2_extract_lane(vB, 1) };
      double lr[4] = { wasm_f64x2_extract_lane(rA, 0), wasm_f64x2_extract_lane(rA, 1), wasm_f64x2_extract_lane(rB, 0), wasm_f64x2_extract_lane(rB, 1) };
      int act[4], na = 0;
      for (int i = 0; i < 4; i++) {
        if (em & (1 << i)) counts[i] = k_smooth(n + 1, lr[i]);
        else act[na++] = i;
      }
      if (na == 1) {
        int i0 = act[0];
        counts[i0] = eval_shallow_scalar_from(kind, pxs[i0], py, lu[i0], lv[i0], lu[i0]*lu[i0], lv[i0]*lv[i0], n + 1, limMax, 0.0, 0.0, 0, 0);
      } else if (na == 2) {
        int i0 = act[0], i1 = act[1];
        eval_shallow_pair_from(kind, pxs[i0], pxs[i1], py, lu[i0], lv[i0], lu[i1], lv[i1], n + 1, limMax, 0.0, 0.0, 0.0, 0.0, 0, 0, &counts[i0], &counts[i1]);
      } else if (na == 3) {
        int i0 = act[0], i1 = act[1], i2 = act[2];
        eval_shallow_pair_from(kind, pxs[i0], pxs[i1], py, lu[i0], lv[i0], lu[i1], lv[i1], n + 1, limMax, 0.0, 0.0, 0.0, 0.0, 0, 0, &counts[i0], &counts[i1]);
        counts[i2] = eval_shallow_scalar_from(kind, pxs[i2], py, lu[i2], lv[i2], lu[i2]*lu[i2], lv[i2]*lv[i2], n + 1, limMax, 0.0, 0.0, 0, 0);
      }
      return;
    }
  }
  if (kind == 1) { counts[0] = -2.0; counts[1] = -2.0; counts[2] = -2.0; counts[3] = -2.0; return; }

  v128_t ouA = uA, ovA = vA, ouB = uB, ovB = vB;
  int period = 16, step = 0;

  // K=4 batched escape + periodicity check for n >= 32 (every period 16, 32, 64... is a multiple of 4)
  if (batch_safe) {
    while (n + 4 <= limMax) {
      v128_t suA = uA, svA = vA, suB = uB, svB = vB;
      SHALLOW_STEP_PAIR(uA, vA, dA, cxA); SHALLOW_STEP_PAIR(uB, vB, dB, cxB);
      SHALLOW_STEP_PAIR(uA, vA, dA, cxA); SHALLOW_STEP_PAIR(uB, vB, dB, cxB);
      SHALLOW_STEP_PAIR(uA, vA, dA, cxA); SHALLOW_STEP_PAIR(uB, vB, dB, cxB);
      v128_t rA, rB;
      {
        v128_t uvA = wasm_f64x2_mul(uA, vA), tA = wasm_f64x2_add(uvA, uvA);
        if (kind == 3) tA = wasm_f64x2_abs(tA); else if (kind == 4) tA = wasm_f64x2_neg(tA);
        vA = wasm_f64x2_add(tA, cy); uA = wasm_f64x2_add(dA, cxA);
        v128_t u2 = wasm_f64x2_mul(uA, uA), v2 = wasm_f64x2_mul(vA, vA);
        dA = wasm_f64x2_sub(u2, v2); rA = wasm_f64x2_add(u2, v2);
      }
      {
        v128_t uvB = wasm_f64x2_mul(uB, vB), tB = wasm_f64x2_add(uvB, uvB);
        if (kind == 3) tB = wasm_f64x2_abs(tB); else if (kind == 4) tB = wasm_f64x2_neg(tB);
        vB = wasm_f64x2_add(tB, cy); uB = wasm_f64x2_add(dB, cxB);
        v128_t u2 = wasm_f64x2_mul(uB, uB), v2 = wasm_f64x2_mul(vB, vB);
        dB = wasm_f64x2_sub(u2, v2); rB = wasm_f64x2_add(u2, v2);
      }
      v128_t perA = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(uA, ouA)), wasm_f64x2_abs(wasm_f64x2_sub(vA, ovA))), veps);
      v128_t perB = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(uB, ouB)), wasm_f64x2_abs(wasm_f64x2_sub(vB, ovB))), veps);
      if (__builtin_expect(!wasm_i64x2_all_true(wasm_v128_and(wasm_f64x2_lt(rA, v256), wasm_f64x2_lt(rB, v256))) | wasm_v128_any_true(wasm_v128_or(perA, perB)), 0)) {
        uA = suA; vA = svA; dA = wasm_f64x2_sub(wasm_f64x2_mul(uA, uA), wasm_f64x2_mul(vA, vA));
        uB = suB; vB = svB; dB = wasm_f64x2_sub(wasm_f64x2_mul(uB, uB), wasm_f64x2_mul(vB, vB));
        break;
      }
      n += 4;
      step += 4;
      if (step == period) { ouA = uA; ovA = vA; ouB = uB; ovB = vB; step = 0; period <<= 1; }
    }
  }
  #undef SHALLOW_STEP_PAIR

  for (; n < limMax; n++) {
    v128_t trig;
    {
      v128_t uvA = wasm_f64x2_mul(uA, vA);
      v128_t tA = wasm_f64x2_add(uvA, uvA);
      if (kind == 3) tA = wasm_f64x2_abs(tA);
      else if (kind == 4) tA = wasm_f64x2_neg(tA);
      vA = wasm_f64x2_add(tA, cy); uA = wasm_f64x2_add(dA, cxA);
      v128_t u2 = wasm_f64x2_mul(uA, uA), v2 = wasm_f64x2_mul(vA, vA);
      dA = wasm_f64x2_sub(u2, v2);
      v128_t rA = wasm_f64x2_add(u2, v2);
      v128_t perA = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(uA, ouA)), wasm_f64x2_abs(wasm_f64x2_sub(vA, ovA))), veps);
      trig = wasm_v128_or(wasm_f64x2_ge(rA, v256), perA);
    }
    {
      v128_t uvB = wasm_f64x2_mul(uB, vB);
      v128_t tB = wasm_f64x2_add(uvB, uvB);
      if (kind == 3) tB = wasm_f64x2_abs(tB);
      else if (kind == 4) tB = wasm_f64x2_neg(tB);
      vB = wasm_f64x2_add(tB, cy); uB = wasm_f64x2_add(dB, cxB);
      v128_t u2 = wasm_f64x2_mul(uB, uB), v2 = wasm_f64x2_mul(vB, vB);
      dB = wasm_f64x2_sub(u2, v2);
      v128_t rB = wasm_f64x2_add(u2, v2);
      v128_t perB = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(uB, ouB)), wasm_f64x2_abs(wasm_f64x2_sub(vB, ovB))), veps);
      trig = wasm_v128_or(trig, wasm_v128_or(wasm_f64x2_ge(rB, v256), perB));
    }
    if (__builtin_expect(wasm_v128_any_true(trig), 0)) {
      v128_t rA = wasm_f64x2_add(wasm_f64x2_mul(uA, uA), wasm_f64x2_mul(vA, vA));
      v128_t rB = wasm_f64x2_add(wasm_f64x2_mul(uB, uB), wasm_f64x2_mul(vB, vB));
      v128_t escA = wasm_f64x2_ge(rA, v256), escB = wasm_f64x2_ge(rB, v256);
      v128_t perA = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(uA, ouA)), wasm_f64x2_abs(wasm_f64x2_sub(vA, ovA))), veps);
      v128_t perB = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(uB, ouB)), wasm_f64x2_abs(wasm_f64x2_sub(vB, ovB))), veps);
      int emA = wasm_i64x2_bitmask(escA), emB = wasm_i64x2_bitmask(escB);
      int pmA = wasm_i64x2_bitmask(perA), pmB = wasm_i64x2_bitmask(perB);
      int em = emA | (emB << 2), pm = pmA | (pmB << 2);
      int done = em | pm;
      if (done == 15) {
        if (em == 15) {
          k_smooth_4(n + 1, rA, rB, counts);
        } else {
          double lr[4] = { wasm_f64x2_extract_lane(rA, 0), wasm_f64x2_extract_lane(rA, 1), wasm_f64x2_extract_lane(rB, 0), wasm_f64x2_extract_lane(rB, 1) };
          for (int i = 0; i < 4; i++) counts[i] = (em & (1 << i)) ? k_smooth(n + 1, lr[i]) : -1.0;
        }
        return;
      }
      double lr[4] = { wasm_f64x2_extract_lane(rA, 0), wasm_f64x2_extract_lane(rA, 1), wasm_f64x2_extract_lane(rB, 0), wasm_f64x2_extract_lane(rB, 1) };
      if (++step == period) { ouA = uA; ovA = vA; ouB = uB; ovB = vB; step = 0; period <<= 1; }
      double lu[4] = { wasm_f64x2_extract_lane(uA, 0), wasm_f64x2_extract_lane(uA, 1), wasm_f64x2_extract_lane(uB, 0), wasm_f64x2_extract_lane(uB, 1) };
      double lv[4] = { wasm_f64x2_extract_lane(vA, 0), wasm_f64x2_extract_lane(vA, 1), wasm_f64x2_extract_lane(vB, 0), wasm_f64x2_extract_lane(vB, 1) };
      double lou[4] = { wasm_f64x2_extract_lane(ouA, 0), wasm_f64x2_extract_lane(ouA, 1), wasm_f64x2_extract_lane(ouB, 0), wasm_f64x2_extract_lane(ouB, 1) };
      double lov[4] = { wasm_f64x2_extract_lane(ovA, 0), wasm_f64x2_extract_lane(ovA, 1), wasm_f64x2_extract_lane(ovB, 0), wasm_f64x2_extract_lane(ovB, 1) };
      int act[4], na = 0;
      for (int i = 0; i < 4; i++) {
        if (done & (1 << i)) counts[i] = (em & (1 << i)) ? k_smooth(n + 1, lr[i]) : -1.0;
        else act[na++] = i;
      }
      if (na == 1) {
        int i0 = act[0];
        counts[i0] = eval_shallow_scalar_from(kind, pxs[i0], py, lu[i0], lv[i0], lu[i0]*lu[i0], lv[i0]*lv[i0], n + 1, limMax, lou[i0], lov[i0], period, step);
      } else if (na == 2) {
        int i0 = act[0], i1 = act[1];
        eval_shallow_pair_from(kind, pxs[i0], pxs[i1], py, lu[i0], lv[i0], lu[i1], lv[i1], n + 1, limMax, lou[i0], lov[i0], lou[i1], lov[i1], period, step, &counts[i0], &counts[i1]);
      } else if (na == 3) {
        int i0 = act[0], i1 = act[1], i2 = act[2];
        eval_shallow_pair_from(kind, pxs[i0], pxs[i1], py, lu[i0], lv[i0], lu[i1], lv[i1], n + 1, limMax, lou[i0], lov[i0], lou[i1], lov[i1], period, step, &counts[i0], &counts[i1]);
        counts[i2] = eval_shallow_scalar_from(kind, pxs[i2], py, lu[i2], lv[i2], lu[i2]*lu[i2], lv[i2]*lv[i2], n + 1, limMax, lou[i2], lov[i2], period, step);
      }
      return;
    }
    if (++step == period) { ouA = uA; ovA = vA; ouB = uB; ovB = vB; step = 0; period <<= 1; }
  }
  counts[0] = -2.0; counts[1] = -2.0; counts[2] = -2.0; counts[3] = -2.0;
}

static __attribute__((noinline)) void eval_shallow_4_k0(double p0, double p1, double p2, double p3, double py, int max_iter, int safe_lim, int bs, double c[4]) { eval_shallow_4_t(0, p0, p1, p2, p3, py, max_iter, safe_lim, bs, c); }
static __attribute__((noinline)) void eval_shallow_4_k1(double p0, double p1, double p2, double p3, double py, int max_iter, int safe_lim, int bs, double c[4]) { eval_shallow_4_t(1, p0, p1, p2, p3, py, max_iter, safe_lim, bs, c); }
static __attribute__((noinline)) void eval_shallow_4_k2(double p0, double p1, double p2, double p3, double py, int max_iter, int safe_lim, int bs, double c[4]) { eval_shallow_4_t(2, p0, p1, p2, p3, py, max_iter, safe_lim, bs, c); }
static __attribute__((noinline)) void eval_shallow_4_k3(double p0, double p1, double p2, double p3, double py, int max_iter, int safe_lim, int bs, double c[4]) { eval_shallow_4_t(3, p0, p1, p2, p3, py, max_iter, safe_lim, bs, c); }
static __attribute__((noinline)) void eval_shallow_4_k4(double p0, double p1, double p2, double p3, double py, int max_iter, int safe_lim, int bs, double c[4]) { eval_shallow_4_t(4, p0, p1, p2, p3, py, max_iter, safe_lim, bs, c); }

// 4-wide finisher starting from (uA, vA, uB, vB) at iteration n = safe_lim (no redundant checks!).
static inline __attribute__((always_inline)) void eval_shallow_4_from_safe_t(
  int kind, const double pxs[4], double py,
  v128_t uA, v128_t vA, v128_t uB, v128_t vB,
  int n, int limMax, int batch_safe, double counts[4]
) {
  v128_t cxA, cxB, cy;
  if (kind == 1 || kind == 2) {
    cxA = cxB = wasm_f64x2_splat(kind == 1 ? -0.8 : -0.4);
    cy = wasm_f64x2_splat(kind == 1 ? 0.156 : 0.6);
  } else {
    cxA = wasm_v128_load(pxs); cxB = wasm_v128_load(pxs + 2);
    cy = wasm_f64x2_splat(py);
  }
  v128_t dA = wasm_f64x2_sub(wasm_f64x2_mul(uA, uA), wasm_f64x2_mul(vA, vA));
  v128_t dB = wasm_f64x2_sub(wasm_f64x2_mul(uB, uB), wasm_f64x2_mul(vB, vB));
  const v128_t v256 = wasm_f64x2_splat(256.0);
  const v128_t veps = wasm_f64x2_splat(1e-12);
  int lim = (kind == 1) ? limMax : (limMax < 32 ? limMax : 32);

  #define SH4S_STEP(U, V, D, CX) do { \
    v128_t _uv = wasm_f64x2_mul(U, V); \
    v128_t _t = wasm_f64x2_add(_uv, _uv); \
    if (kind == 3) _t = wasm_f64x2_abs(_t); \
    else if (kind == 4) _t = wasm_f64x2_neg(_t); \
    V = wasm_f64x2_add(_t, cy); \
    U = wasm_f64x2_add(D, CX); \
    D = wasm_f64x2_sub(wasm_f64x2_mul(U, U), wasm_f64x2_mul(V, V)); \
  } while (0)

  for (; n < lim; n++) {
    v128_t rA, rB;
    {
      v128_t uvA = wasm_f64x2_mul(uA, vA), tA = wasm_f64x2_add(uvA, uvA);
      if (kind == 3) tA = wasm_f64x2_abs(tA); else if (kind == 4) tA = wasm_f64x2_neg(tA);
      vA = wasm_f64x2_add(tA, cy); uA = wasm_f64x2_add(dA, cxA);
      v128_t u2 = wasm_f64x2_mul(uA, uA), v2 = wasm_f64x2_mul(vA, vA);
      dA = wasm_f64x2_sub(u2, v2); rA = wasm_f64x2_add(u2, v2);
    }
    {
      v128_t uvB = wasm_f64x2_mul(uB, vB), tB = wasm_f64x2_add(uvB, uvB);
      if (kind == 3) tB = wasm_f64x2_abs(tB); else if (kind == 4) tB = wasm_f64x2_neg(tB);
      vB = wasm_f64x2_add(tB, cy); uB = wasm_f64x2_add(dB, cxB);
      v128_t u2 = wasm_f64x2_mul(uB, uB), v2 = wasm_f64x2_mul(vB, vB);
      dB = wasm_f64x2_sub(u2, v2); rB = wasm_f64x2_add(u2, v2);
    }
    v128_t escA = wasm_f64x2_ge(rA, v256), escB = wasm_f64x2_ge(rB, v256);
    if (__builtin_expect(wasm_v128_any_true(wasm_v128_or(escA, escB)), 0)) {
      int emA = wasm_i64x2_bitmask(escA), emB = wasm_i64x2_bitmask(escB);
      if (emA == 3 && emB == 3) {
        k_smooth_4(n + 1, rA, rB, counts);
        return;
      }
      int em = emA | (emB << 2);
      double lu[4] = { wasm_f64x2_extract_lane(uA, 0), wasm_f64x2_extract_lane(uA, 1), wasm_f64x2_extract_lane(uB, 0), wasm_f64x2_extract_lane(uB, 1) };
      double lv[4] = { wasm_f64x2_extract_lane(vA, 0), wasm_f64x2_extract_lane(vA, 1), wasm_f64x2_extract_lane(vB, 0), wasm_f64x2_extract_lane(vB, 1) };
      double lr[4] = { wasm_f64x2_extract_lane(rA, 0), wasm_f64x2_extract_lane(rA, 1), wasm_f64x2_extract_lane(rB, 0), wasm_f64x2_extract_lane(rB, 1) };
      int act[4], na = 0;
      for (int i = 0; i < 4; i++) {
        if (em & (1 << i)) counts[i] = k_smooth(n + 1, lr[i]);
        else act[na++] = i;
      }
      if (na == 1) {
        int i0 = act[0];
        counts[i0] = eval_shallow_scalar_from(kind, pxs[i0], py, lu[i0], lv[i0], lu[i0]*lu[i0], lv[i0]*lv[i0], n + 1, limMax, 0.0, 0.0, 0, 0);
      } else if (na == 2) {
        int i0 = act[0], i1 = act[1];
        eval_shallow_pair_from(kind, pxs[i0], pxs[i1], py, lu[i0], lv[i0], lu[i1], lv[i1], n + 1, limMax, 0.0, 0.0, 0.0, 0.0, 0, 0, &counts[i0], &counts[i1]);
      } else if (na == 3) {
        int i0 = act[0], i1 = act[1], i2 = act[2];
        eval_shallow_pair_from(kind, pxs[i0], pxs[i1], py, lu[i0], lv[i0], lu[i1], lv[i1], n + 1, limMax, 0.0, 0.0, 0.0, 0.0, 0, 0, &counts[i0], &counts[i1]);
        counts[i2] = eval_shallow_scalar_from(kind, pxs[i2], py, lu[i2], lv[i2], lu[i2]*lu[i2], lv[i2]*lv[i2], n + 1, limMax, 0.0, 0.0, 0, 0);
      }
      return;
    }
  }
  if (kind == 1) { counts[0] = -2.0; counts[1] = -2.0; counts[2] = -2.0; counts[3] = -2.0; return; }

  v128_t ouA = uA, ovA = vA, ouB = uB, ovB = vB;
  int period = 16, step = 0;
  if (batch_safe) {
    while (n + 4 <= limMax) {
      v128_t suA = uA, svA = vA, suB = uB, svB = vB;
      SH4S_STEP(uA, vA, dA, cxA); SH4S_STEP(uB, vB, dB, cxB);
      SH4S_STEP(uA, vA, dA, cxA); SH4S_STEP(uB, vB, dB, cxB);
      SH4S_STEP(uA, vA, dA, cxA); SH4S_STEP(uB, vB, dB, cxB);
      v128_t rA, rB;
      {
        v128_t uvA = wasm_f64x2_mul(uA, vA), tA = wasm_f64x2_add(uvA, uvA);
        if (kind == 3) tA = wasm_f64x2_abs(tA); else if (kind == 4) tA = wasm_f64x2_neg(tA);
        vA = wasm_f64x2_add(tA, cy); uA = wasm_f64x2_add(dA, cxA);
        v128_t u2 = wasm_f64x2_mul(uA, uA), v2 = wasm_f64x2_mul(vA, vA);
        dA = wasm_f64x2_sub(u2, v2); rA = wasm_f64x2_add(u2, v2);
      }
      {
        v128_t uvB = wasm_f64x2_mul(uB, vB), tB = wasm_f64x2_add(uvB, uvB);
        if (kind == 3) tB = wasm_f64x2_abs(tB); else if (kind == 4) tB = wasm_f64x2_neg(tB);
        vB = wasm_f64x2_add(tB, cy); uB = wasm_f64x2_add(dB, cxB);
        v128_t u2 = wasm_f64x2_mul(uB, uB), v2 = wasm_f64x2_mul(vB, vB);
        dB = wasm_f64x2_sub(u2, v2); rB = wasm_f64x2_add(u2, v2);
      }
      v128_t perA = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(uA, ouA)), wasm_f64x2_abs(wasm_f64x2_sub(vA, ovA))), veps);
      v128_t perB = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(uB, ouB)), wasm_f64x2_abs(wasm_f64x2_sub(vB, ovB))), veps);
      if (__builtin_expect(!wasm_i64x2_all_true(wasm_v128_and(wasm_f64x2_lt(rA, v256), wasm_f64x2_lt(rB, v256))) | wasm_v128_any_true(wasm_v128_or(perA, perB)), 0)) {
        uA = suA; vA = svA; dA = wasm_f64x2_sub(wasm_f64x2_mul(uA, uA), wasm_f64x2_mul(vA, vA));
        uB = suB; vB = svB; dB = wasm_f64x2_sub(wasm_f64x2_mul(uB, uB), wasm_f64x2_mul(vB, vB));
        break;
      }
      n += 4; step += 4;
      if (step == period) { ouA = uA; ovA = vA; ouB = uB; ovB = vB; step = 0; period <<= 1; }
    }
  }
  #undef SH4S_STEP

  for (; n < limMax; n++) {
    v128_t trig;
    {
      v128_t uvA = wasm_f64x2_mul(uA, vA), tA = wasm_f64x2_add(uvA, uvA);
      if (kind == 3) tA = wasm_f64x2_abs(tA); else if (kind == 4) tA = wasm_f64x2_neg(tA);
      vA = wasm_f64x2_add(tA, cy); uA = wasm_f64x2_add(dA, cxA);
      v128_t u2 = wasm_f64x2_mul(uA, uA), v2 = wasm_f64x2_mul(vA, vA);
      dA = wasm_f64x2_sub(u2, v2);
      v128_t rA = wasm_f64x2_add(u2, v2);
      v128_t perA = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(uA, ouA)), wasm_f64x2_abs(wasm_f64x2_sub(vA, ovA))), veps);
      trig = wasm_v128_or(wasm_f64x2_ge(rA, v256), perA);
    }
    {
      v128_t uvB = wasm_f64x2_mul(uB, vB), tB = wasm_f64x2_add(uvB, uvB);
      if (kind == 3) tB = wasm_f64x2_abs(tB); else if (kind == 4) tB = wasm_f64x2_neg(tB);
      vB = wasm_f64x2_add(tB, cy); uB = wasm_f64x2_add(dB, cxB);
      v128_t u2 = wasm_f64x2_mul(uB, uB), v2 = wasm_f64x2_mul(vB, vB);
      dB = wasm_f64x2_sub(u2, v2);
      v128_t rB = wasm_f64x2_add(u2, v2);
      v128_t perB = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(uB, ouB)), wasm_f64x2_abs(wasm_f64x2_sub(vB, ovB))), veps);
      trig = wasm_v128_or(trig, wasm_v128_or(wasm_f64x2_ge(rB, v256), perB));
    }
    if (__builtin_expect(wasm_v128_any_true(trig), 0)) {
      v128_t rA = wasm_f64x2_add(wasm_f64x2_mul(uA, uA), wasm_f64x2_mul(vA, vA));
      v128_t rB = wasm_f64x2_add(wasm_f64x2_mul(uB, uB), wasm_f64x2_mul(vB, vB));
      v128_t escA = wasm_f64x2_ge(rA, v256), escB = wasm_f64x2_ge(rB, v256);
      v128_t perA = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(uA, ouA)), wasm_f64x2_abs(wasm_f64x2_sub(vA, ovA))), veps);
      v128_t perB = wasm_f64x2_lt(wasm_f64x2_pmax(wasm_f64x2_abs(wasm_f64x2_sub(uB, ouB)), wasm_f64x2_abs(wasm_f64x2_sub(vB, ovB))), veps);
      int em = wasm_i64x2_bitmask(escA) | (wasm_i64x2_bitmask(escB) << 2);
      int pm = wasm_i64x2_bitmask(perA) | (wasm_i64x2_bitmask(perB) << 2);
      int done = em | pm;
      if (done == 15) {
        if (em == 15) {
          k_smooth_4(n + 1, rA, rB, counts);
        } else {
          double lr[4] = { wasm_f64x2_extract_lane(rA, 0), wasm_f64x2_extract_lane(rA, 1), wasm_f64x2_extract_lane(rB, 0), wasm_f64x2_extract_lane(rB, 1) };
          for (int i = 0; i < 4; i++) counts[i] = (em & (1 << i)) ? k_smooth(n + 1, lr[i]) : -1.0;
        }
        return;
      }
      double lr[4] = { wasm_f64x2_extract_lane(rA, 0), wasm_f64x2_extract_lane(rA, 1), wasm_f64x2_extract_lane(rB, 0), wasm_f64x2_extract_lane(rB, 1) };
      if (++step == period) { ouA = uA; ovA = vA; ouB = uB; ovB = vB; step = 0; period <<= 1; }
      double lu[4] = { wasm_f64x2_extract_lane(uA, 0), wasm_f64x2_extract_lane(uA, 1), wasm_f64x2_extract_lane(uB, 0), wasm_f64x2_extract_lane(uB, 1) };
      double lv[4] = { wasm_f64x2_extract_lane(vA, 0), wasm_f64x2_extract_lane(vA, 1), wasm_f64x2_extract_lane(vB, 0), wasm_f64x2_extract_lane(vB, 1) };
      double lou[4] = { wasm_f64x2_extract_lane(ouA, 0), wasm_f64x2_extract_lane(ouA, 1), wasm_f64x2_extract_lane(ouB, 0), wasm_f64x2_extract_lane(ouB, 1) };
      double lov[4] = { wasm_f64x2_extract_lane(ovA, 0), wasm_f64x2_extract_lane(ovA, 1), wasm_f64x2_extract_lane(ovB, 0), wasm_f64x2_extract_lane(ovB, 1) };
      int act[4], na = 0;
      for (int i = 0; i < 4; i++) {
        if (done & (1 << i)) counts[i] = (em & (1 << i)) ? k_smooth(n + 1, lr[i]) : -1.0;
        else act[na++] = i;
      }
      if (na == 1) {
        int i0 = act[0];
        counts[i0] = eval_shallow_scalar_from(kind, pxs[i0], py, lu[i0], lv[i0], lu[i0]*lu[i0], lv[i0]*lv[i0], n + 1, limMax, lou[i0], lov[i0], period, step);
      } else if (na == 2) {
        int i0 = act[0], i1 = act[1];
        eval_shallow_pair_from(kind, pxs[i0], pxs[i1], py, lu[i0], lv[i0], lu[i1], lv[i1], n + 1, limMax, lou[i0], lov[i0], lou[i1], lov[i1], period, step, &counts[i0], &counts[i1]);
      } else if (na == 3) {
        int i0 = act[0], i1 = act[1], i2 = act[2];
        eval_shallow_pair_from(kind, pxs[i0], pxs[i1], py, lu[i0], lv[i0], lu[i1], lv[i1], n + 1, limMax, lou[i0], lov[i0], lou[i1], lov[i1], period, step, &counts[i0], &counts[i1]);
        counts[i2] = eval_shallow_scalar_from(kind, pxs[i2], py, lu[i2], lv[i2], lu[i2]*lu[i2], lv[i2]*lv[i2], n + 1, limMax, lou[i2], lov[i2], period, step);
      }
      return;
    }
    if (++step == period) { ouA = uA; ovA = vA; ouB = uB; ovB = vB; step = 0; period <<= 1; }
  }
  counts[0] = -2.0; counts[1] = -2.0; counts[2] = -2.0; counts[3] = -2.0;
}

static __attribute__((noinline)) void eval_shallow_4_from_safe_k0(const double p[4], double py, v128_t uA, v128_t vA, v128_t uB, v128_t vB, int n, int lm, int bs, double c[4]) { eval_shallow_4_from_safe_t(0, p, py, uA, vA, uB, vB, n, lm, bs, c); }
static __attribute__((noinline)) void eval_shallow_4_from_safe_k1(const double p[4], double py, v128_t uA, v128_t vA, v128_t uB, v128_t vB, int n, int lm, int bs, double c[4]) { eval_shallow_4_from_safe_t(1, p, py, uA, vA, uB, vB, n, lm, bs, c); }
static __attribute__((noinline)) void eval_shallow_4_from_safe_k2(const double p[4], double py, v128_t uA, v128_t vA, v128_t uB, v128_t vB, int n, int lm, int bs, double c[4]) { eval_shallow_4_from_safe_t(2, p, py, uA, vA, uB, vB, n, lm, bs, c); }
static __attribute__((noinline)) void eval_shallow_4_from_safe_k3(const double p[4], double py, v128_t uA, v128_t vA, v128_t uB, v128_t vB, int n, int lm, int bs, double c[4]) { eval_shallow_4_from_safe_t(3, p, py, uA, vA, uB, vB, n, lm, bs, c); }
static __attribute__((noinline)) void eval_shallow_4_from_safe_k4(const double p[4], double py, v128_t uA, v128_t vA, v128_t uB, v128_t vB, int n, int lm, int bs, double c[4]) { eval_shallow_4_from_safe_t(4, p, py, uA, vA, uB, vB, n, lm, bs, c); }

// 8-wide branchless safe prefix (0..safe_lim) + two 4-wide finishers.
// Zero rollback overhead! Used whenever tile safe_lim >= 4.
static inline __attribute__((always_inline)) void eval_shallow_8_safe_t(
  int kind, const double pxs[8], double py,
  int max_iter, int safe_lim, int batch_safe, double counts[8]
) {
  int limMax = max_iter - 1;
  v128_t uA, vA, uB, vB, uC, vC, uD, vD;
  const v128_t cy = wasm_f64x2_splat(kind == 1 ? 0.156 : (kind == 2 ? 0.6 : py));
  const v128_t cxConst = wasm_f64x2_splat(kind == 1 ? -0.8 : -0.4);
  if (kind == 1 || kind == 2) {
    uA = wasm_v128_load(pxs + 0); uB = wasm_v128_load(pxs + 2);
    uC = wasm_v128_load(pxs + 4); uD = wasm_v128_load(pxs + 6);
    vA = vB = vC = vD = wasm_f64x2_splat(py);
  } else {
    uA = vA = uB = vB = uC = vC = uD = vD = wasm_f64x2_const(0.0, 0.0);
  }

  #define SH8S_STEP(U, V, OFF) do { \
    v128_t _u2 = wasm_f64x2_mul(U, U), _v2 = wasm_f64x2_mul(V, V); \
    v128_t _uv = wasm_f64x2_mul(U, V); \
    v128_t _t = wasm_f64x2_add(_uv, _uv); \
    if (kind == 3) _t = wasm_f64x2_abs(_t); \
    else if (kind == 4) _t = wasm_f64x2_neg(_t); \
    V = wasm_f64x2_add(_t, cy); \
    U = wasm_f64x2_add(wasm_f64x2_sub(_u2, _v2), (kind == 1 || kind == 2) ? cxConst : wasm_v128_load(pxs + (OFF))); \
  } while (0)

  for (int n = 0; n < safe_lim; n++) {
    SH8S_STEP(uA, vA, 0);
    SH8S_STEP(uB, vB, 2);
    SH8S_STEP(uC, vC, 4);
    SH8S_STEP(uD, vD, 6);
  }
  #undef SH8S_STEP

  if (kind == 0) {
    eval_shallow_4_from_safe_k0(pxs, py, uA, vA, uB, vB, safe_lim, limMax, batch_safe, counts);
    eval_shallow_4_from_safe_k0(pxs + 4, py, uC, vC, uD, vD, safe_lim, limMax, batch_safe, counts + 4);
  } else if (kind == 1) {
    eval_shallow_4_from_safe_k1(pxs, py, uA, vA, uB, vB, safe_lim, limMax, batch_safe, counts);
    eval_shallow_4_from_safe_k1(pxs + 4, py, uC, vC, uD, vD, safe_lim, limMax, batch_safe, counts + 4);
  } else if (kind == 2) {
    eval_shallow_4_from_safe_k2(pxs, py, uA, vA, uB, vB, safe_lim, limMax, batch_safe, counts);
    eval_shallow_4_from_safe_k2(pxs + 4, py, uC, vC, uD, vD, safe_lim, limMax, batch_safe, counts + 4);
  } else if (kind == 3) {
    eval_shallow_4_from_safe_k3(pxs, py, uA, vA, uB, vB, safe_lim, limMax, batch_safe, counts);
    eval_shallow_4_from_safe_k3(pxs + 4, py, uC, vC, uD, vD, safe_lim, limMax, batch_safe, counts + 4);
  } else {
    eval_shallow_4_from_safe_k4(pxs, py, uA, vA, uB, vB, safe_lim, limMax, batch_safe, counts);
    eval_shallow_4_from_safe_k4(pxs + 4, py, uC, vC, uD, vD, safe_lim, limMax, batch_safe, counts + 4);
  }
}

static __attribute__((noinline)) void eval_shallow_8_safe_k0(const double p[8], double py, int mi, int sl, int bs, double c[8]) { eval_shallow_8_safe_t(0, p, py, mi, sl, bs, c); }
static __attribute__((noinline)) void eval_shallow_8_safe_k1(const double p[8], double py, int mi, int sl, int bs, double c[8]) { eval_shallow_8_safe_t(1, p, py, mi, sl, bs, c); }
static __attribute__((noinline)) void eval_shallow_8_safe_k2(const double p[8], double py, int mi, int sl, int bs, double c[8]) { eval_shallow_8_safe_t(2, p, py, mi, sl, bs, c); }
static __attribute__((noinline)) void eval_shallow_8_safe_k3(const double p[8], double py, int mi, int sl, int bs, double c[8]) { eval_shallow_8_safe_t(3, p, py, mi, sl, bs, c); }
static __attribute__((noinline)) void eval_shallow_8_safe_k4(const double p[8], double py, int mi, int sl, int bs, double c[8]) { eval_shallow_8_safe_t(4, p, py, mi, sl, bs, c); }

static int compute_shallow_safe_lim(int kind, double cx, double cy, double radius, int max_iter) {
  int limMax = max_iter - 1;
  double u, v, D, dcMax, cr, ci, z;
  if (kind == 1 || kind == 2) {
    u = cx; v = cy; D = radius; dcMax = 0.0;
    cr = (kind == 1) ? -0.8 : -0.4;
    ci = (kind == 1) ? 0.156 : 0.6;
    z = k_sqrt(u * u + v * v);
    if (!(z + D < 15.999)) return 0;
  } else {
    u = 0.0; v = 0.0; D = 0.0; dcMax = radius; z = 0.0;
    cr = cx; ci = cy;
  }
  int safe = 0;
  for (int n = 0; n < limMax; n++) {
    double nD = (2.0 * z + D) * D + dcMax;
    double uv2 = 2.0 * u * v;
    if (kind == 3) uv2 = k_fabs(uv2);
    else if (kind == 4) uv2 = -uv2;
    double nu = u * u - v * v + cr;
    double nv = uv2 + ci;
    double nz = k_sqrt(nu * nu + nv * nv);
    if (!(nz + nD < 15.999)) break;
    u = nu; v = nv; D = nD; z = nz;
    safe++;
  }
  return safe;
}

static void render_escape_full_impl(
  uint8_t* pxs, double* ring, int w, double full_hh, double cx, double cy, double unit, double radius,
  int limit, int max_iter, int kind, const float* pal, int preview,
  const uint32_t* band_desc, int num_bands
) {
  ensure_shade_tables();
  double hw = (double)w * 0.5;
  double dlim = (double)limit;
  int use_tiles = unit < 0.015;
  int safe_lim = compute_shallow_safe_lim(kind, cx, cy, radius, max_iter);
  int batch_safe = (kind == 1 || kind == 2) ? 1 : (k_fabs(cx) + k_fabs(cy) + radius < 16.0);

  int tile_safe_row[128];
  int limMax = max_iter - 1;
  uint8_t* out = pxs;
  for (int bi = 0; bi < num_bands; bi++) {
    int y0 = (int)band_desc[bi * 2 + 0];
    int rows = (int)band_desc[bi * 2 + 1];
    int n_tiles = ((w & ~7) + 31) >> 5;
    if (n_tiles > 128) n_tiles = 128;
    // Count one extra row at each internal edge so slopes are independent of strip scheduling.
    int first = y0 > 0 ? -1 : 0, bottom = y0 + rows == (int)(2 * full_hh);
    for (int ry = first; ry < rows + !bottom; ry++) {
      if (use_tiles && ((ry - first) & 15) == 0) {
        int block_h = rows + !bottom - ry;
        if (block_h > 16) block_h = 16;
        double hy = (double)(block_h - 1) * 0.5;
        double py_mid = cy + ((double)(y0 + ry) + hy - full_hh) * unit;
        for (int ti = 0; ti < n_tiles; ti++) {
          int tx = ti << 5;
          int rem8 = (w - tx) & ~7;
          int tw = rem8 < 32 ? rem8 : 32;
          double hx = (double)(tw - 1) * 0.5;
          double x_mid = cx + ((double)tx + hx - hw) * unit;
          double t_rad = k_hypot2(hx, hy) * unit * 1.000001;
          tile_safe_row[ti] = compute_shallow_safe_lim(kind, x_mid, py_mid, t_rad, max_iter);
        }
      }
      double py = cy + ((double)(y0 + ry) - full_hh) * unit;
      double* dst_row = ring + ((ry + 3) % 3) * w;
      int x = 0;
      if (use_tiles) {
        for (; x + 7 < w; x += 8) {
          int ti = x >> 5;
          int tile_safe = (ti < 128) ? tile_safe_row[ti] : safe_lim;
          double c8[8];
          if (tile_safe >= limMax) {
            c8[0] = c8[1] = c8[2] = c8[3] = c8[4] = c8[5] = c8[6] = c8[7] = -1.0;
          } else if (tile_safe >= 4) {
            double p8[8] = {
              cx + ((double)x - hw) * unit, cx + ((double)(x + 1) - hw) * unit,
              cx + ((double)(x + 2) - hw) * unit, cx + ((double)(x + 3) - hw) * unit,
              cx + ((double)(x + 4) - hw) * unit, cx + ((double)(x + 5) - hw) * unit,
              cx + ((double)(x + 6) - hw) * unit, cx + ((double)(x + 7) - hw) * unit
            };
            switch (kind) {
              case 0: eval_shallow_8_safe_k0(p8, py, max_iter, tile_safe, batch_safe, c8); break;
              case 1: eval_shallow_8_safe_k1(p8, py, max_iter, tile_safe, batch_safe, c8); break;
              case 2: eval_shallow_8_safe_k2(p8, py, max_iter, tile_safe, batch_safe, c8); break;
              case 3: eval_shallow_8_safe_k3(p8, py, max_iter, tile_safe, batch_safe, c8); break;
              default: eval_shallow_8_safe_k4(p8, py, max_iter, tile_safe, batch_safe, c8); break;
            }
          } else {
            double p0 = cx + ((double)x - hw) * unit, p1 = cx + ((double)(x + 1) - hw) * unit;
            double p2 = cx + ((double)(x + 2) - hw) * unit, p3 = cx + ((double)(x + 3) - hw) * unit;
            double p4 = cx + ((double)(x + 4) - hw) * unit, p5 = cx + ((double)(x + 5) - hw) * unit;
            double p6 = cx + ((double)(x + 6) - hw) * unit, p7 = cx + ((double)(x + 7) - hw) * unit;
            switch (kind) {
              case 0: eval_shallow_4_k0(p0, p1, p2, p3, py, max_iter, tile_safe, batch_safe, c8); eval_shallow_4_k0(p4, p5, p6, p7, py, max_iter, tile_safe, batch_safe, c8 + 4); break;
              case 1: eval_shallow_4_k1(p0, p1, p2, p3, py, max_iter, tile_safe, batch_safe, c8); eval_shallow_4_k1(p4, p5, p6, p7, py, max_iter, tile_safe, batch_safe, c8 + 4); break;
              case 2: eval_shallow_4_k2(p0, p1, p2, p3, py, max_iter, tile_safe, batch_safe, c8); eval_shallow_4_k2(p4, p5, p6, p7, py, max_iter, tile_safe, batch_safe, c8 + 4); break;
              case 3: eval_shallow_4_k3(p0, p1, p2, p3, py, max_iter, tile_safe, batch_safe, c8); eval_shallow_4_k3(p4, p5, p6, p7, py, max_iter, tile_safe, batch_safe, c8 + 4); break;
              default: eval_shallow_4_k4(p0, p1, p2, p3, py, max_iter, tile_safe, batch_safe, c8); eval_shallow_4_k4(p4, p5, p6, p7, py, max_iter, tile_safe, batch_safe, c8 + 4); break;
            }
          }
          for (int j = 0; j < 8; j++) dst_row[x + j] = clamp_limit_count(c8[j], dlim);
        }
      }
      for (; x + 3 < w; x += 4) {
        double p0 = cx + ((double)x - hw) * unit, p1 = cx + ((double)(x + 1) - hw) * unit;
        double p2 = cx + ((double)(x + 2) - hw) * unit, p3 = cx + ((double)(x + 3) - hw) * unit;
        double c0[4];
        switch (kind) {
          case 0: eval_shallow_4_k0(p0, p1, p2, p3, py, max_iter, safe_lim, batch_safe, c0); break;
          case 1: eval_shallow_4_k1(p0, p1, p2, p3, py, max_iter, safe_lim, batch_safe, c0); break;
          case 2: eval_shallow_4_k2(p0, p1, p2, p3, py, max_iter, safe_lim, batch_safe, c0); break;
          case 3: eval_shallow_4_k3(p0, p1, p2, p3, py, max_iter, safe_lim, batch_safe, c0); break;
          default: eval_shallow_4_k4(p0, p1, p2, p3, py, max_iter, safe_lim, batch_safe, c0); break;
        }
        for (int j = 0; j < 4; j++) dst_row[x + j] = clamp_limit_count(c0[j], dlim);
      }
      for (; x < w; x++) {
        double cnt = eval_shallow_scalar(kind, cx + ((double)x - hw) * unit, py, max_iter);
        dst_row[x] = clamp_limit_count(cnt, dlim);
      }
      if (ry > 0) {
        int sy = y0 + ry - 1;
        const double* prev = ry > first + 1 ? (ring + ((ry + 1) % 3) * w) : (const double*)0;
        const double* cur = ring + ((ry - 1) % 3) * w;
        uint8_t* row = out + (((ry - 1) * w) << 2);
        if (preview) shade_row_const_wave(row, cur, prev, dst_row, w, sy, pal, 0.0);
        else {
          double spy = cy + ((double)sy - full_hh) * unit;
          shade_row_shallow_wave(row, cur, prev, dst_row, w, sy, pal, cx, hw, spy * 8.0, unit);
        }
      }
    }
    if (bottom && rows > 0) {
      int last = rows - 1, sy = y0 + last;
      const double* prev = last > first ? (ring + ((last + 2) % 3) * w) : (const double*)0;
      const double* cur = ring + (last % 3) * w;
      uint8_t* row = out + ((last * w) << 2);
      if (preview) shade_row_const_wave(row, cur, prev, (const double*)0, w, sy, pal, 0.0);
      else {
        double spy = cy + ((double)sy - full_hh) * unit;
        shade_row_shallow_wave(row, cur, prev, (const double*)0, w, sy, pal, cx, hw, spy * 8.0, unit);
      }
    }
    out += (rows * w) << 2;
  }
}

EXPORT void eval_shallow_escape_points(
  const double* pts, int n_pts, double cx, double cy, double radius,
  int max_iter, int kind, double* out_counts
) {
  int safe_lim = compute_shallow_safe_lim(kind, cx, cy, radius, max_iter);
  int batch_safe = (kind == 1 || kind == 2) ? 1 : (k_fabs(cx) + k_fabs(cy) + radius < 16.0);
  int limMax = max_iter - 1;
  if (safe_lim >= limMax) {
    for (int i = 0; i < n_pts; i++) out_counts[i] = -2.0;
    return;
  }
  int i = 0;
  while (i < n_pts) {
    double py = pts[(i << 1) + 1];
    int run = 1;
    while (i + run < n_pts && run < 8 && pts[((i + run) << 1) + 1] == py) run++;
    if (run == 8 && safe_lim >= 4) {
      double p8[8];
      for (int j = 0; j < 8; j++) p8[j] = pts[(i + j) << 1];
      double c8[8];
      switch (kind) {
        case 0: eval_shallow_8_safe_k0(p8, py, max_iter, safe_lim, batch_safe, c8); break;
        case 1: eval_shallow_8_safe_k1(p8, py, max_iter, safe_lim, batch_safe, c8); break;
        case 2: eval_shallow_8_safe_k2(p8, py, max_iter, safe_lim, batch_safe, c8); break;
        case 3: eval_shallow_8_safe_k3(p8, py, max_iter, safe_lim, batch_safe, c8); break;
        default: eval_shallow_8_safe_k4(p8, py, max_iter, safe_lim, batch_safe, c8); break;
      }
      for (int j = 0; j < 8; j++) out_counts[i + j] = c8[j];
      i += 8;
    } else if (run >= 4) {
      double c4[4];
      double p0 = pts[(i + 0) << 1], p1 = pts[(i + 1) << 1], p2 = pts[(i + 2) << 1], p3 = pts[(i + 3) << 1];
      switch (kind) {
        case 0: eval_shallow_4_k0(p0, p1, p2, p3, py, max_iter, safe_lim, batch_safe, c4); break;
        case 1: eval_shallow_4_k1(p0, p1, p2, p3, py, max_iter, safe_lim, batch_safe, c4); break;
        case 2: eval_shallow_4_k2(p0, p1, p2, p3, py, max_iter, safe_lim, batch_safe, c4); break;
        case 3: eval_shallow_4_k3(p0, p1, p2, p3, py, max_iter, safe_lim, batch_safe, c4); break;
        default: eval_shallow_4_k4(p0, p1, p2, p3, py, max_iter, safe_lim, batch_safe, c4); break;
      }
      for (int j = 0; j < 4; j++) out_counts[i + j] = c4[j];
      i += 4;
    } else {
      for (int j = 0; j < run; j++) {
        out_counts[i + j] = eval_shallow_scalar(kind, pts[(i + j) << 1], py, max_iter);
      }
      i += run;
    }
  }
}

EXPORT void render_escape_full_bands(
  uint8_t* pxs, double* ring, int w, int full_h, double cx, double cy, double unit,
  int limit, int max_iter, int kind, const float* pal, int preview,
  const uint32_t* band_desc, int num_bands
) {
  double radius = k_hypot2((double)w, (double)full_h) * unit * 0.5;
  render_escape_full_impl(pxs, ring, w, (double)full_h * 0.5, cx, cy, unit, radius, limit, max_iter, kind, pal, preview, band_desc, num_bands);
}

EXPORT void render_escape_full(
  uint8_t* pxs, double* ring, int w, int h, double cx, double cy, double unit,
  int limit, int max_iter, int kind, const float* pal, int preview, double origin_y
) {
  uint32_t desc[2] = { 0u, (uint32_t)h };
  double max_dy = k_fabs(origin_y) > k_fabs((double)h - origin_y) ? k_fabs(origin_y) : k_fabs((double)h - origin_y);
  double radius = k_hypot2((double)w * 0.5, max_dy) * unit;
  render_escape_full_impl(pxs, ring, w, origin_y, cx, cy, unit, radius, limit, max_iter, kind, pal, preview, desc, 1);
}

EXPORT void render_escape_preview(
  uint8_t* pxs, double* counts, int w, int h, double cx, double cy, double unit,
  int limit, int max_iter, int kind, const float* pal
) {
  double hw = (double)w * 0.5, hh = (double)h * 0.5;
  double dlim = (double)limit;
  int total = w * h;
  const double sentinel = -3.0;
  for (int i = 0; i < total; i++) counts[i] = sentinel;

  #define EVAL_P(X, Y) clamp_limit_count(eval_shallow_scalar(kind, cx + ((double)(X) - hw) * unit, cy + ((double)(Y) - hh) * unit, max_iter), dlim)

  for (int y0 = 0; y0 < h; y0 += 4) {
    int y1 = y0 + 4 < h ? y0 + 4 : h - 1;
    int yEnd = y0 + 4 < h ? y0 + 4 : h;
    double invDy4 = y1 > y0 ? 1.0 / (double)(y1 - y0) : 0.0;
    for (int x0 = 0; x0 < w; x0 += 4) {
      int x1 = x0 + 4 < w ? x0 + 4 : w - 1;
      int xEnd = x0 + 4 < w ? x0 + 4 : w;
      int i00 = y0 * w + x0, i10 = y0 * w + x1, i01 = y1 * w + x0, i11 = y1 * w + x1;
      double c00 = counts[i00]; if (c00 == sentinel) { c00 = EVAL_P(x0, y0); counts[i00] = c00; }
      double c10 = counts[i10]; if (c10 == sentinel) { c10 = EVAL_P(x1, y0); counts[i10] = c10; }
      double c01 = counts[i01]; if (c01 == sentinel) { c01 = EVAL_P(x0, y1); counts[i01] = c01; }
      double c11 = counts[i11]; if (c11 == sentinel) { c11 = EVAL_P(x1, y1); counts[i11] = c11; }
      if (c00 < 0.0 && c10 < 0.0 && c01 < 0.0 && c11 < 0.0) {
        int xm = (x0 + x1) >> 1, ym = (y0 + y1) >> 1, im = ym * w + xm;
        double cm = counts[im]; if (cm == sentinel) { cm = EVAL_P(xm, ym); counts[im] = cm; }
        if (cm < 0.0) {
          for (int y = y0; y < yEnd; y++) { int row = y * w; for (int x = x0; x < xEnd; x++) counts[row + x] = -1.0; }
          continue;
        }
      } else if (c00 >= 0.0 && c10 >= 0.0 && c01 >= 0.0 && c11 >= 0.0) {
        double mn = c00; if (c10 < mn) mn = c10; if (c01 < mn) mn = c01; if (c11 < mn) mn = c11;
        double mx = c00; if (c10 > mx) mx = c10; if (c01 > mx) mx = c01; if (c11 > mx) mx = c11;
        double tol4 = mn * 0.025 > 2.0 ? mn * 0.025 : 2.0;
        if (mx - mn < tol4) {
          int xm = (x0 + x1) >> 1, ym = (y0 + y1) >> 1, im = ym * w + xm;
          double cm = counts[im]; if (cm == sentinel) { cm = EVAL_P(xm, ym); counts[im] = cm; }
          if (cm >= 0.0 && k_fabs(cm - 0.25 * (c00 + c10 + c01 + c11)) < 0.1) {
            double invDx4 = x1 > x0 ? 1.0 / (double)(x1 - x0) : 0.0;
            for (int y = y0; y < yEnd; y++) {
              double ty = (double)(y - y0) * invDy4;
              double top = c00 + (c01 - c00) * ty;
              double bot = c10 + (c11 - c10) * ty;
              int row = y * w;
              for (int x = x0; x < xEnd; x++) {
                int idx = row + x;
                if (counts[idx] == sentinel) counts[idx] = top + (bot - top) * ((double)(x - x0) * invDx4);
              }
            }
            continue;
          }
        }
      }
      for (int sy = y0; sy < yEnd; sy += 2) {
        int sy1 = sy + 2 < h ? sy + 2 : h - 1;
        int syEnd = sy + 2 < yEnd ? sy + 2 : yEnd;
        double invDy2 = sy1 > sy ? 1.0 / (double)(sy1 - sy) : 0.0;
        for (int sx = x0; sx < xEnd; sx += 2) {
          int sx1 = sx + 2 < w ? sx + 2 : w - 1;
          int sxEnd = sx + 2 < xEnd ? sx + 2 : xEnd;
          int j0 = sy * w + sx, j1 = sy * w + sx1, j2 = sy1 * w + sx, j3 = sy1 * w + sx1;
          double a0 = counts[j0]; if (a0 == sentinel) { a0 = EVAL_P(sx, sy); counts[j0] = a0; }
          double a1 = counts[j1]; if (a1 == sentinel) { a1 = EVAL_P(sx1, sy); counts[j1] = a1; }
          double a2 = counts[j2]; if (a2 == sentinel) { a2 = EVAL_P(sx, sy1); counts[j2] = a2; }
          double a3 = counts[j3]; if (a3 == sentinel) { a3 = EVAL_P(sx1, sy1); counts[j3] = a3; }
          if (a0 < 0.0 && a1 < 0.0 && a2 < 0.0 && a3 < 0.0) {
            for (int y = sy; y < syEnd; y++) { int row = y * w; for (int x = sx; x < sxEnd; x++) counts[row + x] = -1.0; }
          } else if (a0 >= 0.0 && a1 >= 0.0 && a2 >= 0.0 && a3 >= 0.0) {
            double mn = a0; if (a1 < mn) mn = a1; if (a2 < mn) mn = a2; if (a3 < mn) mn = a3;
            double mx = a0; if (a1 > mx) mx = a1; if (a2 > mx) mx = a2; if (a3 > mx) mx = a3;
            double tol2 = mn * 0.03 > 1.1 ? mn * 0.03 : 1.1;
            if (mx - mn < tol2) {
              double invDx2 = sx1 > sx ? 1.0 / (double)(sx1 - sx) : 0.0;
              for (int y = sy; y < syEnd; y++) {
                double ty = (double)(y - sy) * invDy2;
                double top = a0 + (a2 - a0) * ty;
                double bot = a1 + (a3 - a1) * ty;
                int row = y * w;
                for (int x = sx; x < sxEnd; x++) {
                  int idx = row + x;
                  if (counts[idx] == sentinel) counts[idx] = top + (bot - top) * ((double)(x - sx) * invDx2);
                }
              }
            } else {
              for (int y = sy; y < syEnd; y++) {
                int row = y * w;
                for (int x = sx; x < sxEnd; x++) {
                  int idx = row + x;
                  if (counts[idx] == sentinel) counts[idx] = EVAL_P(x, y);
                }
              }
            }
          } else {
            for (int y = sy; y < syEnd; y++) {
              int row = y * w;
              for (int x = sx; x < sxEnd; x++) {
                int idx = row + x;
                if (counts[idx] == sentinel) counts[idx] = EVAL_P(x, y);
              }
            }
          }
        }
      }
    }
  }
  #undef EVAL_P
  shade_counts_bl(pxs, counts, w, h, 0, pal, cx, cy, unit, hh, 1, 0, 0.0);
}

// ---------- Shallow Newton (4-wide SIMD128 Full & Adaptive Preview) ----------

static inline int eval_newton_scalar_from(double u, double v, int n) {
  return deep_newton_scalar_direct(u, v, n, 256);
}

static inline void eval_newton_4(double px0, double px1, double px2, double px3, double py, int out[4]) {
  // A single zero reference starts directly in the scaled Newton phase.
  static const double origin[6] = {0};
  eval_deep_newton_4(px0, px1, px2, px3, py, origin, 1, 256, out);
}

EXPORT void render_newton_full(
  uint8_t* pxs, int w, int h, double cx, double cy, double unit, const float* nTbl
) {
  double hw = (double)w * 0.5, hh = (double)h * 0.5;
  uint32_t s = 14739u ^ 0x9e3779b9u;
  int sinStep = unit < 0.015 ? 4 : 1;

  for (int y = 0; y < h; y++) {
    double py = cy + ((double)y - hh) * unit;
    double py8 = py * 8.0;
    uint8_t* row = pxs + ((y * w) << 2);
    if (sinStep == 4) {
      double px0 = cx - hw * unit;
      double w0 = 3.0 * k_sin(px0 * 7.0 + k_sin(py8 + px0));
      int x = 0;
      for (; x + 3 < w; x += 4) {
        double px1 = cx + ((double)(x + 4) - hw) * unit;
        double w1 = 3.0 * k_sin(px1 * 7.0 + k_sin(py8 + px1));
        double dw = (w1 - w0) * 0.25;
        int cs[4];
        eval_newton_4(
          cx + ((double)x - hw) * unit,
          cx + ((double)(x + 1) - hw) * unit,
          cx + ((double)(x + 2) - hw) * unit,
          cx + ((double)(x + 3) - hw) * unit,
          py, cs
        );
        double wave = w0;
        for (int j = 0; j < 4; j++, wave += dw) {
          s = xorshift32(s);
          double base = 7.0 + ((double)(s & 1023u) * 0.009765625 - 5.0) + wave;
          const float* nc = nTbl + (cs[j] << 2);
          uint8_t* dst = row + ((x + j) << 2);
          dst[0] = clamp_u8(base + (double)nc[0]);
          dst[1] = clamp_u8(base + 3.0 + (double)nc[1]);
          dst[2] = clamp_u8(base + 10.0 + (double)nc[2]);
          dst[3] = 255;
        }
        w0 = w1;
      }
      if (x < w) {
        int rem = w - x;
        double px1 = cx + ((double)w - hw) * unit;
        double w1 = 3.0 * k_sin(px1 * 7.0 + k_sin(py8 + px1));
        double dw = (w1 - w0) / (double)rem;
        double wave = w0;
        for (; x < w; x++, wave += dw) {
          int c = eval_newton_scalar_from(cx + ((double)x - hw) * unit, py, 0);
          s = xorshift32(s);
          double base = 7.0 + ((double)(s & 1023u) * 0.009765625 - 5.0) + wave;
          const float* nc = nTbl + (c << 2);
          uint8_t* dst = row + (x << 2);
          dst[0] = clamp_u8(base + (double)nc[0]);
          dst[1] = clamp_u8(base + 3.0 + (double)nc[1]);
          dst[2] = clamp_u8(base + 10.0 + (double)nc[2]);
          dst[3] = 255;
        }
      }
    } else {
      int x = 0;
      for (; x + 3 < w; x += 4) {
        double p0 = cx + ((double)x - hw) * unit;
        double p1 = cx + ((double)(x + 1) - hw) * unit;
        double p2 = cx + ((double)(x + 2) - hw) * unit;
        double p3 = cx + ((double)(x + 3) - hw) * unit;
        int cs[4];
        eval_newton_4(p0, p1, p2, p3, py, cs);
        double ps[4] = { p0, p1, p2, p3 };
        for (int j = 0; j < 4; j++) {
          double wave = 3.0 * k_sin(ps[j] * 7.0 + k_sin(py8 + ps[j]));
          s = xorshift32(s);
          double base = 7.0 + ((double)(s & 1023u) * 0.009765625 - 5.0) + wave;
          const float* nc = nTbl + (cs[j] << 2);
          uint8_t* dst = row + ((x + j) << 2);
          dst[0] = clamp_u8(base + (double)nc[0]);
          dst[1] = clamp_u8(base + 3.0 + (double)nc[1]);
          dst[2] = clamp_u8(base + 10.0 + (double)nc[2]);
          dst[3] = 255;
        }
      }
      for (; x < w; x++) {
        double pxc = cx + ((double)x - hw) * unit;
        int c = eval_newton_scalar_from(pxc, py, 0);
        double wave = 3.0 * k_sin(pxc * 7.0 + k_sin(py8 + pxc));
        s = xorshift32(s);
        double base = 7.0 + ((double)(s & 1023u) * 0.009765625 - 5.0) + wave;
        const float* nc = nTbl + (c << 2);
        uint8_t* dst = row + (x << 2);
        dst[0] = clamp_u8(base + (double)nc[0]);
        dst[1] = clamp_u8(base + 3.0 + (double)nc[1]);
        dst[2] = clamp_u8(base + 10.0 + (double)nc[2]);
        dst[3] = 255;
      }
    }
  }
}

EXPORT void render_newton_preview(
  uint8_t* pxs, int16_t* buf, int w, int h, double cx, double cy, double unit, const float* nTbl
) {
  double hw = (double)w * 0.5, hh = (double)h * 0.5;
  int total = w * h;
  for (int i = 0; i < total; i++) buf[i] = -1;

  for (int y0 = 0; y0 < h; y0 += 4) {
    int y1 = y0 + 4 < h ? y0 + 4 : h - 1;
    int yEnd = y0 + 4 < h ? y0 + 4 : h;
    for (int x0 = 0; x0 < w; x0 += 4) {
      int x1 = x0 + 4 < w ? x0 + 4 : w - 1;
      int xEnd = x0 + 4 < w ? x0 + 4 : w;
      int i00 = y0 * w + x0, i10 = y0 * w + x1, i01 = y1 * w + x0, i11 = y1 * w + x1;
      int16_t c00 = buf[i00]; if (c00 < 0) { c00 = (int16_t)eval_newton_scalar_from(cx + (x0 - hw) * unit, cy + (y0 - hh) * unit, 0); buf[i00] = c00; }
      int16_t c10 = buf[i10]; if (c10 < 0) { c10 = (int16_t)eval_newton_scalar_from(cx + (x1 - hw) * unit, cy + (y0 - hh) * unit, 0); buf[i10] = c10; }
      int16_t c01 = buf[i01]; if (c01 < 0) { c01 = (int16_t)eval_newton_scalar_from(cx + (x0 - hw) * unit, cy + (y1 - hh) * unit, 0); buf[i01] = c01; }
      int16_t c11 = buf[i11]; if (c11 < 0) { c11 = (int16_t)eval_newton_scalar_from(cx + (x1 - hw) * unit, cy + (y1 - hh) * unit, 0); buf[i11] = c11; }
      if (c00 == c10 && c00 == c01 && c00 == c11) {
        int xm = (x0 + x1) >> 1, ym = (y0 + y1) >> 1, im = ym * w + xm;
        int16_t cm = buf[im]; if (cm < 0) { cm = (int16_t)eval_newton_scalar_from(cx + (xm - hw) * unit, cy + (ym - hh) * unit, 0); buf[im] = cm; }
        if (cm == c00) {
          for (int y = y0; y < yEnd; y++) { int row = y * w; for (int x = x0; x < xEnd; x++) buf[row + x] = c00; }
          continue;
        }
      }
      for (int sy = y0; sy < yEnd; sy += 2) {
        int sy1 = sy + 2 < h ? sy + 2 : h - 1;
        int syEnd = sy + 2 < yEnd ? sy + 2 : yEnd;
        for (int sx = x0; sx < xEnd; sx += 2) {
          int sx1 = sx + 2 < w ? sx + 2 : w - 1;
          int sxEnd = sx + 2 < xEnd ? sx + 2 : xEnd;
          int j0 = sy * w + sx, j1 = sy * w + sx1, j2 = sy1 * w + sx, j3 = sy1 * w + sx1;
          int16_t a0 = buf[j0]; if (a0 < 0) { a0 = (int16_t)eval_newton_scalar_from(cx + (sx - hw) * unit, cy + (sy - hh) * unit, 0); buf[j0] = a0; }
          int16_t a1 = buf[j1]; if (a1 < 0) { a1 = (int16_t)eval_newton_scalar_from(cx + (sx1 - hw) * unit, cy + (sy - hh) * unit, 0); buf[j1] = a1; }
          int16_t a2 = buf[j2]; if (a2 < 0) { a2 = (int16_t)eval_newton_scalar_from(cx + (sx - hw) * unit, cy + (sy1 - hh) * unit, 0); buf[j2] = a2; }
          int16_t a3 = buf[j3]; if (a3 < 0) { a3 = (int16_t)eval_newton_scalar_from(cx + (sx1 - hw) * unit, cy + (sy1 - hh) * unit, 0); buf[j3] = a3; }
          if (a0 == a1 && a0 == a2 && a0 == a3) {
            for (int y = sy; y < syEnd; y++) { int row = y * w; for (int x = sx; x < sxEnd; x++) buf[row + x] = a0; }
          } else {
            for (int y = sy; y < syEnd; y++) {
              double py = cy + (y - hh) * unit;
              int row = y * w;
              for (int x = sx; x < sxEnd; x++) {
                if (buf[row + x] < 0) buf[row + x] = (int16_t)eval_newton_scalar_from(cx + (x - hw) * unit, py, 0);
              }
            }
          }
        }
      }
    }
  }

  uint32_t s = 14739u ^ 0x9e3779b9u;
  for (int i = 0; i < total; i++) {
    s = xorshift32(s);
    double base = 7.0 + ((double)(s & 1023u) * 0.009765625 - 5.0);
    const float* nc = nTbl + (buf[i] << 2);
    uint8_t* dst = pxs + (i << 2);
    dst[0] = clamp_u8(base + (double)nc[0]);
    dst[1] = clamp_u8(base + 3.0 + (double)nc[1]);
    dst[2] = clamp_u8(base + 10.0 + (double)nc[2]);
    dst[3] = 255;
  }
}
