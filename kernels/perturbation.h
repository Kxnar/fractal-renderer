// ---------- Deep Perturbation Escape-Time (kind = 0, 1, 2) ----------

// Scalar finisher for a single pixel from arbitrary state (x, y, m, n, base).
// Returns smooth count >= 0 on escape, -1.0 on detected periodic interior, -2.0 on timeout.
static inline __attribute__((always_inline)) double deep_scalar_finish_t(
  int mandel, double x, double y, double dcx, double dcy,
  int m, int n, int end,
  const double* base, int blast,
  const double* zero, int zlast
) {
  double zr = base[m << 1], zi = base[(m << 1) + 1];
  double ox = 0.0, oy = 0.0, ozr = 1e300, ozi = 1e300;
  int per = 16, step = 0;
  for (; n <= end; n++) {
    double p = zr + zr + x, q = zi + zi + y;
    double nx = p * x - q * y;
    double ny = p * y + q * x;
    if (mandel) { nx += dcx; ny += dcy; }
    x = nx; y = ny;
    m++;
    zr = base[m << 1]; zi = base[(m << 1) + 1];
    double u = zr + x, v = zi + y;
    double r = u * u + v * v;
    if (r >= 256.0) return k_smooth(n, r);
    if (r < x * x + y * y || m == blast) {
      cancelled |= r < 1e-20 * (x*x + y*y);
      x = u; y = v; m = 0;
      base = zero; blast = zlast;
      zr = base[0]; zi = base[1];
    }
    if (__builtin_expect(zr == ozr && zi == ozi, 0)) {
      double tol = (k_fabs(x) + k_fabs(y)) * 1e-10;
      if (k_fabs(x - ox) <= tol && k_fabs(y - oy) <= tol) return -1.0;
    }
    if (++step == per) {
      ox = x; oy = y; ozr = zr; ozi = zi;
      step = 0;
      if (per < 2048) per <<= 1;
    }
  }
  return -2.0;
}

static __attribute__((noinline)) double deep_scalar_m0(
  double x, double y, int m, int n, int end,
  const double* base, int blast, const double* zero, int zlast
) {
  return deep_scalar_finish_t(0, x, y, 0.0, 0.0, m, n, end, base, blast, zero, zlast);
}

static __attribute__((noinline)) double deep_scalar_m1(
  double x, double y, double dcx, double dcy, int m, int n, int end,
  const double* base, int blast, const double* zero, int zlast
) {
  return deep_scalar_finish_t(1, x, y, dcx, dcy, m, n, end, base, blast, zero, zlast);
}

static inline v128_t load_pair_orbit(const double* b0, int m0, const double* b1, int m1, v128_t* out_zi) {
  v128_t z0 = wasm_v128_load(b0 + (m0 << 1));
  v128_t z1 = wasm_v128_load(b1 + (m1 << 1));
  *out_zi = wasm_i64x2_shuffle(z0, z1, 1, 3);
  return wasm_i64x2_shuffle(z0, z1, 0, 2);
}

// 2-wide SIMD128 finisher for two active pixels with independent (m, base).
static inline __attribute__((always_inline)) void deep_pair_finish_t(
  int mandel,
  double x0, double y0, double dcx0, double dcy0, int m0, const double* b0, int bl0,
  double x1, double y1, double dcx1, double dcy1, int m1, const double* b1, int bl1,
  int n, int end, const double* zero, int zlast,
  double* out0, double* out1
) {
  v128_t x = wasm_f64x2_make(x0, x1);
  v128_t y = wasm_f64x2_make(y0, y1);
  v128_t dcx = wasm_f64x2_make(dcx0, dcx1);
  v128_t dcy = wasm_f64x2_make(dcy0, dcy1);
  const v128_t v256 = wasm_f64x2_splat(256.0);

  v128_t vZi, vZr = load_pair_orbit(b0, m0, b1, m1, &vZi);
  v128_t ox = wasm_f64x2_const(0.0, 0.0), oy = wasm_f64x2_const(0.0, 0.0);
  v128_t ozr = wasm_f64x2_splat(1e300), ozi = wasm_f64x2_splat(1e300);
  const v128_t vtol = wasm_f64x2_splat(1e-10);
  int per = 16, step = 0;

  for (; n <= end; n++) {
    v128_t p = wasm_f64x2_add(wasm_f64x2_add(vZr, vZr), x);
    v128_t q = wasm_f64x2_add(wasm_f64x2_add(vZi, vZi), y);
    v128_t nx = wasm_f64x2_sub(wasm_f64x2_mul(p, x), wasm_f64x2_mul(q, y));
    v128_t ny = wasm_f64x2_add(wasm_f64x2_mul(p, y), wasm_f64x2_mul(q, x));
    if (mandel) { nx = wasm_f64x2_add(nx, dcx); ny = wasm_f64x2_add(ny, dcy); }
    x = nx; y = ny;
    m0++; m1++;

    vZr = load_pair_orbit(b0, m0, b1, m1, &vZi);
    v128_t u = wasm_f64x2_add(vZr, x);
    v128_t v = wasm_f64x2_add(vZi, y);
    v128_t r = wasm_f64x2_add(wasm_f64x2_mul(u, u), wasm_f64x2_mul(v, v));
    v128_t dz2 = wasm_f64x2_add(wasm_f64x2_mul(x, x), wasm_f64x2_mul(y, y));

    v128_t esc = wasm_f64x2_ge(r, v256);
    v128_t reb = wasm_f64x2_lt(r, dz2);
    if (__builtin_expect(wasm_v128_any_true(wasm_v128_or(esc, reb)) | (m0 == bl0) | (m1 == bl1), 0)) {
      int em = wasm_i64x2_bitmask(esc);
      int rm = wasm_i64x2_bitmask(reb);
      watch_rebase(r, dz2);
      if (em == 3) {
        v128_t sm = k_smooth_2(n, r);
        *out0 = wasm_f64x2_extract_lane(sm, 0);
        *out1 = wasm_f64x2_extract_lane(sm, 1);
        return;
      }
      if (em == 1) {
        *out0 = k_smooth(n, wasm_f64x2_extract_lane(r, 0));
        double sx1 = wasm_f64x2_extract_lane(x, 1), sy1 = wasm_f64x2_extract_lane(y, 1);
        if ((rm & 2) || m1 == bl1) {
          sx1 = wasm_f64x2_extract_lane(u, 1); sy1 = wasm_f64x2_extract_lane(v, 1);
          m1 = 0; b1 = zero; bl1 = zlast;
        }
        *out1 = mandel
          ? deep_scalar_m1(sx1, sy1, dcx1, dcy1, m1, n + 1, end, b1, bl1, zero, zlast)
          : deep_scalar_m0(sx1, sy1, m1, n + 1, end, b1, bl1, zero, zlast);
        return;
      }
      if (em == 2) {
        *out1 = k_smooth(n, wasm_f64x2_extract_lane(r, 1));
        double sx0 = wasm_f64x2_extract_lane(x, 0), sy0 = wasm_f64x2_extract_lane(y, 0);
        if ((rm & 1) || m0 == bl0) {
          sx0 = wasm_f64x2_extract_lane(u, 0); sy0 = wasm_f64x2_extract_lane(v, 0);
          m0 = 0; b0 = zero; bl0 = zlast;
        }
        *out0 = mandel
          ? deep_scalar_m1(sx0, sy0, dcx0, dcy0, m0, n + 1, end, b0, bl0, zero, zlast)
          : deep_scalar_m0(sx0, sy0, m0, n + 1, end, b0, bl0, zero, zlast);
        return;
      }
      if ((rm & 1) || m0 == bl0) {
        x = wasm_f64x2_replace_lane(x, 0, wasm_f64x2_extract_lane(u, 0));
        y = wasm_f64x2_replace_lane(y, 0, wasm_f64x2_extract_lane(v, 0));
        m0 = 0; b0 = zero; bl0 = zlast;
      }
      if ((rm & 2) || m1 == bl1) {
        x = wasm_f64x2_replace_lane(x, 1, wasm_f64x2_extract_lane(u, 1));
        y = wasm_f64x2_replace_lane(y, 1, wasm_f64x2_extract_lane(v, 1));
        m1 = 0; b1 = zero; bl1 = zlast;
      }
      vZr = wasm_f64x2_make(b0[m0 << 1], b1[m1 << 1]);
      vZi = wasm_f64x2_make(b0[(m0 << 1) + 1], b1[(m1 << 1) + 1]);
    }
    v128_t zeq = wasm_v128_and(wasm_f64x2_eq(vZr, ozr), wasm_f64x2_eq(vZi, ozi));
    if (__builtin_expect(wasm_v128_any_true(zeq), 0)) {
      v128_t tol = wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_abs(x), wasm_f64x2_abs(y)), vtol);
      v128_t hit = wasm_v128_and(zeq, wasm_v128_and(
        wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(x, ox)), tol),
        wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(y, oy)), tol)
      ));
      if (__builtin_expect(wasm_v128_any_true(hit), 0)) {
        int pm = wasm_i64x2_bitmask(hit);
        if (pm == 3) { *out0 = -1.0; *out1 = -1.0; return; }
        if (pm == 1) {
          *out0 = -1.0;
          *out1 = mandel
            ? deep_scalar_m1(wasm_f64x2_extract_lane(x, 1), wasm_f64x2_extract_lane(y, 1), dcx1, dcy1, m1, n + 1, end, b1, bl1, zero, zlast)
            : deep_scalar_m0(wasm_f64x2_extract_lane(x, 1), wasm_f64x2_extract_lane(y, 1), m1, n + 1, end, b1, bl1, zero, zlast);
          return;
        }
        *out1 = -1.0;
        *out0 = mandel
          ? deep_scalar_m1(wasm_f64x2_extract_lane(x, 0), wasm_f64x2_extract_lane(y, 0), dcx0, dcy0, m0, n + 1, end, b0, bl0, zero, zlast)
          : deep_scalar_m0(wasm_f64x2_extract_lane(x, 0), wasm_f64x2_extract_lane(y, 0), m0, n + 1, end, b0, bl0, zero, zlast);
        return;
      }
    }
    if (++step == per) {
      ox = x; oy = y; ozr = vZr; ozi = vZi;
      step = 0;
      if (per < 2048) per <<= 1;
    }
  }
  *out0 = -2.0;
  *out1 = -2.0;
}

static __attribute__((noinline)) void deep_pair_m0(
  double x0, double y0, int m0, const double* b0, int bl0,
  double x1, double y1, int m1, const double* b1, int bl1,
  int n, int end, const double* zero, int zlast, double* out0, double* out1
) {
  deep_pair_finish_t(0, x0, y0, 0.0, 0.0, m0, b0, bl0, x1, y1, 0.0, 0.0, m1, b1, bl1, n, end, zero, zlast, out0, out1);
}

static __attribute__((noinline)) void deep_pair_m1(
  double x0, double y0, double dcx0, double dcy0, int m0, const double* b0, int bl0,
  double x1, double y1, double dcx1, double dcy1, int m1, const double* b1, int bl1,
  int n, int end, const double* zero, int zlast, double* out0, double* out1
) {
  deep_pair_finish_t(1, x0, y0, dcx0, dcy0, m0, b0, bl0, x1, y1, dcx1, dcy1, m1, b1, bl1, n, end, zero, zlast, out0, out1);
}

// 4-wide independent-m (2x f64x2) finisher when all 4 pixels are still active after partial rebase.
static inline __attribute__((always_inline)) void deep_quad_divergent_t(
  int mandel,
  double lx[4], double ly[4], const double ldcx[4], const double ldcy[4],
  int lm[4], const double* lb[4], int lbl[4],
  int n, int end, const double* zero, int zlast, double out[4]
) {
  v128_t xA = wasm_f64x2_make(lx[0], lx[1]);
  v128_t yA = wasm_f64x2_make(ly[0], ly[1]);
  v128_t xB = wasm_f64x2_make(lx[2], lx[3]);
  v128_t yB = wasm_f64x2_make(ly[2], ly[3]);
  v128_t dcxA = wasm_f64x2_make(ldcx[0], ldcx[1]);
  v128_t dcyA = wasm_f64x2_make(ldcy[0], ldcy[1]);
  v128_t dcxB = wasm_f64x2_make(ldcx[2], ldcx[3]);
  v128_t dcyB = wasm_f64x2_make(ldcy[2], ldcy[3]);
  const v128_t v256 = wasm_f64x2_splat(256.0);

  v128_t ziA, zrA = load_pair_orbit(lb[0], lm[0], lb[1], lm[1], &ziA);
  v128_t ziB, zrB = load_pair_orbit(lb[2], lm[2], lb[3], lm[3], &ziB);
  v128_t oxA = wasm_f64x2_const(0.0, 0.0), oyA = wasm_f64x2_const(0.0, 0.0);
  v128_t oxB = wasm_f64x2_const(0.0, 0.0), oyB = wasm_f64x2_const(0.0, 0.0);
  v128_t ozrA = wasm_f64x2_splat(1e300), oziA = wasm_f64x2_splat(1e300);
  v128_t ozrB = wasm_f64x2_splat(1e300), oziB = wasm_f64x2_splat(1e300);
  const v128_t vtol = wasm_f64x2_splat(1e-10);
  int per = 16, step = 0;

  for (; n <= end; n++) {
    {
      v128_t pA = wasm_f64x2_add(wasm_f64x2_add(zrA, zrA), xA);
      v128_t qA = wasm_f64x2_add(wasm_f64x2_add(ziA, ziA), yA);
      v128_t nxA = wasm_f64x2_sub(wasm_f64x2_mul(pA, xA), wasm_f64x2_mul(qA, yA));
      v128_t nyA = wasm_f64x2_add(wasm_f64x2_mul(pA, yA), wasm_f64x2_mul(qA, xA));
      if (mandel) { nxA = wasm_f64x2_add(nxA, dcxA); nyA = wasm_f64x2_add(nyA, dcyA); }
      xA = nxA; yA = nyA;
    }
    {
      v128_t pB = wasm_f64x2_add(wasm_f64x2_add(zrB, zrB), xB);
      v128_t qB = wasm_f64x2_add(wasm_f64x2_add(ziB, ziB), yB);
      v128_t nxB = wasm_f64x2_sub(wasm_f64x2_mul(pB, xB), wasm_f64x2_mul(qB, yB));
      v128_t nyB = wasm_f64x2_add(wasm_f64x2_mul(pB, yB), wasm_f64x2_mul(qB, xB));
      if (mandel) { nxB = wasm_f64x2_add(nxB, dcxB); nyB = wasm_f64x2_add(nyB, dcyB); }
      xB = nxB; yB = nyB;
    }

    lm[0]++; lm[1]++; lm[2]++; lm[3]++;
    if (mandel) {
      zrA = load_pair_orbit(zero, lm[0], zero, lm[1], &ziA);
      zrB = load_pair_orbit(zero, lm[2], zero, lm[3], &ziB);
    } else {
      zrA = load_pair_orbit(lb[0], lm[0], lb[1], lm[1], &ziA);
      zrB = load_pair_orbit(lb[2], lm[2], lb[3], lm[3], &ziB);
    }

    v128_t trig;
    {
      v128_t uA = wasm_f64x2_add(zrA, xA), vA = wasm_f64x2_add(ziA, yA);
      v128_t rA = wasm_f64x2_add(wasm_f64x2_mul(uA, uA), wasm_f64x2_mul(vA, vA));
      v128_t dA = wasm_f64x2_add(wasm_f64x2_mul(xA, xA), wasm_f64x2_mul(yA, yA));
      trig = wasm_v128_or(wasm_f64x2_ge(rA, v256), wasm_f64x2_lt(rA, dA));
    }
    {
      v128_t uB = wasm_f64x2_add(zrB, xB), vB = wasm_f64x2_add(ziB, yB);
      v128_t rB = wasm_f64x2_add(wasm_f64x2_mul(uB, uB), wasm_f64x2_mul(vB, vB));
      v128_t dB = wasm_f64x2_add(wasm_f64x2_mul(xB, xB), wasm_f64x2_mul(yB, yB));
      trig = wasm_v128_or(trig, wasm_v128_or(wasm_f64x2_ge(rB, v256), wasm_f64x2_lt(rB, dB)));
    }
    int hitEnd = (lm[0] == lbl[0]) | (lm[1] == lbl[1]) | (lm[2] == lbl[2]) | (lm[3] == lbl[3]);
    if (__builtin_expect(wasm_v128_any_true(trig) | hitEnd, 0)) {
      v128_t uA = wasm_f64x2_add(zrA, xA), vA = wasm_f64x2_add(ziA, yA);
      v128_t uB = wasm_f64x2_add(zrB, xB), vB = wasm_f64x2_add(ziB, yB);
      v128_t rA = wasm_f64x2_add(wasm_f64x2_mul(uA, uA), wasm_f64x2_mul(vA, vA));
      v128_t rB = wasm_f64x2_add(wasm_f64x2_mul(uB, uB), wasm_f64x2_mul(vB, vB));
      v128_t dA = wasm_f64x2_add(wasm_f64x2_mul(xA, xA), wasm_f64x2_mul(yA, yA));
      v128_t dB = wasm_f64x2_add(wasm_f64x2_mul(xB, xB), wasm_f64x2_mul(yB, yB));
      int emA = wasm_i64x2_bitmask(wasm_f64x2_ge(rA, v256));
      int emB = wasm_i64x2_bitmask(wasm_f64x2_ge(rB, v256));
      int rmA = wasm_i64x2_bitmask(wasm_f64x2_lt(rA, dA));
      watch_rebase(rA, dA); watch_rebase(rB, dB);
      int rmB = wasm_i64x2_bitmask(wasm_f64x2_lt(rB, dB));
      if ((emA | emB) == 0) {
        if ((rmA & 1) || lm[0] == lbl[0]) {
          xA = wasm_f64x2_replace_lane(xA, 0, wasm_f64x2_extract_lane(uA, 0));
          yA = wasm_f64x2_replace_lane(yA, 0, wasm_f64x2_extract_lane(vA, 0));
          lm[0] = 0; lb[0] = zero; lbl[0] = zlast;
        }
        if ((rmA & 2) || lm[1] == lbl[1]) {
          xA = wasm_f64x2_replace_lane(xA, 1, wasm_f64x2_extract_lane(uA, 1));
          yA = wasm_f64x2_replace_lane(yA, 1, wasm_f64x2_extract_lane(vA, 1));
          lm[1] = 0; lb[1] = zero; lbl[1] = zlast;
        }
        if ((rmB & 1) || lm[2] == lbl[2]) {
          xB = wasm_f64x2_replace_lane(xB, 0, wasm_f64x2_extract_lane(uB, 0));
          yB = wasm_f64x2_replace_lane(yB, 0, wasm_f64x2_extract_lane(vB, 0));
          lm[2] = 0; lb[2] = zero; lbl[2] = zlast;
        }
        if ((rmB & 2) || lm[3] == lbl[3]) {
          xB = wasm_f64x2_replace_lane(xB, 1, wasm_f64x2_extract_lane(uB, 1));
          yB = wasm_f64x2_replace_lane(yB, 1, wasm_f64x2_extract_lane(vB, 1));
          lm[3] = 0; lb[3] = zero; lbl[3] = zlast;
        }
        zrA = wasm_f64x2_make(lb[0][lm[0] << 1], lb[1][lm[1] << 1]);
        ziA = wasm_f64x2_make(lb[0][(lm[0] << 1) + 1], lb[1][(lm[1] << 1) + 1]);
        zrB = wasm_f64x2_make(lb[2][lm[2] << 1], lb[3][lm[3] << 1]);
        ziB = wasm_f64x2_make(lb[2][(lm[2] << 1) + 1], lb[3][(lm[3] << 1) + 1]);
        continue;
      }
      if (emA == 3 && emB == 3) {
        k_smooth_4(n, rA, rB, out);
        return;
      }
      double rx[4] = { wasm_f64x2_extract_lane(xA, 0), wasm_f64x2_extract_lane(xA, 1), wasm_f64x2_extract_lane(xB, 0), wasm_f64x2_extract_lane(xB, 1) };
      double ry[4] = { wasm_f64x2_extract_lane(yA, 0), wasm_f64x2_extract_lane(yA, 1), wasm_f64x2_extract_lane(yB, 0), wasm_f64x2_extract_lane(yB, 1) };
      double ru[4] = { wasm_f64x2_extract_lane(uA, 0), wasm_f64x2_extract_lane(uA, 1), wasm_f64x2_extract_lane(uB, 0), wasm_f64x2_extract_lane(uB, 1) };
      double rv[4] = { wasm_f64x2_extract_lane(vA, 0), wasm_f64x2_extract_lane(vA, 1), wasm_f64x2_extract_lane(vB, 0), wasm_f64x2_extract_lane(vB, 1) };
      double rr[4] = { wasm_f64x2_extract_lane(rA, 0), wasm_f64x2_extract_lane(rA, 1), wasm_f64x2_extract_lane(rB, 0), wasm_f64x2_extract_lane(rB, 1) };
      int em = emA | (emB << 2);
      int rm = rmA | (rmB << 2);
      int act[4], na = 0;
      for (int i = 0; i < 4; i++) {
        if (em & (1 << i)) {
          out[i] = k_smooth(n, rr[i]);
        } else {
          if ((rm & (1 << i)) || lm[i] == lbl[i]) {
            rx[i] = ru[i]; ry[i] = rv[i];
            lm[i] = 0; lb[i] = zero; lbl[i] = zlast;
          }
          act[na++] = i;
        }
      }
      if (na == 1) {
        int i0 = act[0];
        out[i0] = mandel
          ? deep_scalar_m1(rx[i0], ry[i0], ldcx[i0], ldcy[i0], lm[i0], n + 1, end, lb[i0], lbl[i0], zero, zlast)
          : deep_scalar_m0(rx[i0], ry[i0], lm[i0], n + 1, end, lb[i0], lbl[i0], zero, zlast);
      } else if (na == 2) {
        int i0 = act[0], i1 = act[1];
        if (mandel) deep_pair_m1(rx[i0], ry[i0], ldcx[i0], ldcy[i0], lm[i0], lb[i0], lbl[i0], rx[i1], ry[i1], ldcx[i1], ldcy[i1], lm[i1], lb[i1], lbl[i1], n + 1, end, zero, zlast, &out[i0], &out[i1]);
        else deep_pair_m0(rx[i0], ry[i0], lm[i0], lb[i0], lbl[i0], rx[i1], ry[i1], lm[i1], lb[i1], lbl[i1], n + 1, end, zero, zlast, &out[i0], &out[i1]);
      } else if (na == 3) {
        int i0 = act[0], i1 = act[1], i2 = act[2];
        if (mandel) {
          deep_pair_m1(rx[i0], ry[i0], ldcx[i0], ldcy[i0], lm[i0], lb[i0], lbl[i0], rx[i1], ry[i1], ldcx[i1], ldcy[i1], lm[i1], lb[i1], lbl[i1], n + 1, end, zero, zlast, &out[i0], &out[i1]);
          out[i2] = deep_scalar_m1(rx[i2], ry[i2], ldcx[i2], ldcy[i2], lm[i2], n + 1, end, lb[i2], lbl[i2], zero, zlast);
        } else {
          deep_pair_m0(rx[i0], ry[i0], lm[i0], lb[i0], lbl[i0], rx[i1], ry[i1], lm[i1], lb[i1], lbl[i1], n + 1, end, zero, zlast, &out[i0], &out[i1]);
          out[i2] = deep_scalar_m0(rx[i2], ry[i2], lm[i2], n + 1, end, lb[i2], lbl[i2], zero, zlast);
        }
      }
      return;
    }
    v128_t zeqA = wasm_v128_and(wasm_f64x2_eq(zrA, ozrA), wasm_f64x2_eq(ziA, oziA));
    v128_t zeqB = wasm_v128_and(wasm_f64x2_eq(zrB, ozrB), wasm_f64x2_eq(ziB, oziB));
    if (__builtin_expect(wasm_v128_any_true(wasm_v128_or(zeqA, zeqB)), 0)) {
      v128_t tA = wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_abs(xA), wasm_f64x2_abs(yA)), vtol);
      v128_t tB = wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_abs(xB), wasm_f64x2_abs(yB)), vtol);
      v128_t hA = wasm_v128_and(zeqA, wasm_v128_and(wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(xA, oxA)), tA), wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(yA, oyA)), tA)));
      v128_t hB = wasm_v128_and(zeqB, wasm_v128_and(wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(xB, oxB)), tB), wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(yB, oyB)), tB)));
      int pm = wasm_i64x2_bitmask(hA) | (wasm_i64x2_bitmask(hB) << 2);
      if (__builtin_expect(pm != 0, 0)) {
        if (pm == 15) { out[0] = out[1] = out[2] = out[3] = -1.0; return; }
        double rx[4] = { wasm_f64x2_extract_lane(xA, 0), wasm_f64x2_extract_lane(xA, 1), wasm_f64x2_extract_lane(xB, 0), wasm_f64x2_extract_lane(xB, 1) };
        double ry[4] = { wasm_f64x2_extract_lane(yA, 0), wasm_f64x2_extract_lane(yA, 1), wasm_f64x2_extract_lane(yB, 0), wasm_f64x2_extract_lane(yB, 1) };
        int act[4], na = 0;
        for (int i = 0; i < 4; i++) {
          if (pm & (1 << i)) out[i] = -1.0;
          else act[na++] = i;
        }
        if (na == 1) {
          int i0 = act[0];
          out[i0] = mandel ? deep_scalar_m1(rx[i0], ry[i0], ldcx[i0], ldcy[i0], lm[i0], n + 1, end, lb[i0], lbl[i0], zero, zlast)
                           : deep_scalar_m0(rx[i0], ry[i0], lm[i0], n + 1, end, lb[i0], lbl[i0], zero, zlast);
        } else if (na == 2) {
          int i0 = act[0], i1 = act[1];
          if (mandel) deep_pair_m1(rx[i0], ry[i0], ldcx[i0], ldcy[i0], lm[i0], lb[i0], lbl[i0], rx[i1], ry[i1], ldcx[i1], ldcy[i1], lm[i1], lb[i1], lbl[i1], n + 1, end, zero, zlast, &out[i0], &out[i1]);
          else deep_pair_m0(rx[i0], ry[i0], lm[i0], lb[i0], lbl[i0], rx[i1], ry[i1], lm[i1], lb[i1], lbl[i1], n + 1, end, zero, zlast, &out[i0], &out[i1]);
        } else if (na == 3) {
          int i0 = act[0], i1 = act[1], i2 = act[2];
          if (mandel) {
            deep_pair_m1(rx[i0], ry[i0], ldcx[i0], ldcy[i0], lm[i0], lb[i0], lbl[i0], rx[i1], ry[i1], ldcx[i1], ldcy[i1], lm[i1], lb[i1], lbl[i1], n + 1, end, zero, zlast, &out[i0], &out[i1]);
            out[i2] = deep_scalar_m1(rx[i2], ry[i2], ldcx[i2], ldcy[i2], lm[i2], n + 1, end, lb[i2], lbl[i2], zero, zlast);
          } else {
            deep_pair_m0(rx[i0], ry[i0], lm[i0], lb[i0], lbl[i0], rx[i1], ry[i1], lm[i1], lb[i1], lbl[i1], n + 1, end, zero, zlast, &out[i0], &out[i1]);
            out[i2] = deep_scalar_m0(rx[i2], ry[i2], lm[i2], n + 1, end, lb[i2], lbl[i2], zero, zlast);
          }
        }
        return;
      }
    }
    if (++step == per) {
      oxA = xA; oyA = yA; oxB = xB; oyB = yB;
      ozrA = zrA; oziA = ziA; ozrB = zrB; oziB = ziB;
      step = 0;
      if (per < 2048) per <<= 1;
    }
  }
  out[0] = -2.0; out[1] = -2.0; out[2] = -2.0; out[3] = -2.0;
}

static __attribute__((noinline)) void deep_quad_div_m0(
  double lx[4], double ly[4], int lm[4], const double* lb[4], int lbl[4],
  int n, int end, const double* zero, int zlast, double out[4]
) {
  static const double zeros[4] = { 0.0, 0.0, 0.0, 0.0 };
  deep_quad_divergent_t(0, lx, ly, zeros, zeros, lm, lb, lbl, n, end, zero, zlast, out);
}

static __attribute__((noinline)) void deep_quad_div_m1(
  double lx[4], double ly[4], const double ldcx[4], const double ldcy[4],
  int lm[4], const double* lb[4], int lbl[4],
  int n, int end, const double* zero, int zlast, double out[4]
) {
  deep_quad_divergent_t(1, lx, ly, ldcx, ldcy, lm, lb, lbl, n, end, zero, zlast, out);
}

// 4-wide lockstep finisher starting from state (xA, yA, xB, yB) at iteration m = safeEnd.
static inline __attribute__((always_inline)) void eval_deep_4_from_t(
  int mandel,
  v128_t xA, v128_t yA, v128_t xB, v128_t yB,
  const double dxs[4], double dy,
  int m, int end,
  const double* ref, int ref_last, const double* zero, int zlast,
  double counts[4]
) {
  const double* base = ref;
  int blast = ref_last;
  const v128_t v256 = wasm_f64x2_splat(256.0);
  const v128_t vdy = wasm_f64x2_splat(dy);
  const v128_t vtol = wasm_f64x2_splat(1e-10);
  double szr = base[m << 1], szi = base[(m << 1) + 1];
  double ozr = 1e300, ozi = 1e300;
  v128_t oxA = wasm_f64x2_const(0.0, 0.0), oyA = wasm_f64x2_const(0.0, 0.0);
  v128_t oxB = wasm_f64x2_const(0.0, 0.0), oyB = wasm_f64x2_const(0.0, 0.0);
  int per = 16, step = 0;

  for (int n = m + 1; n <= end; n++) {
    v128_t twoZr = wasm_f64x2_splat(szr + szr);
    v128_t twoZi = wasm_f64x2_splat(szi + szi);
    {
      v128_t pA = wasm_f64x2_add(twoZr, xA), qA = wasm_f64x2_add(twoZi, yA);
      v128_t nxA = wasm_f64x2_sub(wasm_f64x2_mul(pA, xA), wasm_f64x2_mul(qA, yA));
      v128_t nyA = wasm_f64x2_add(wasm_f64x2_mul(pA, yA), wasm_f64x2_mul(qA, xA));
      if (mandel) { nxA = wasm_f64x2_add(nxA, wasm_v128_load(dxs)); nyA = wasm_f64x2_add(nyA, vdy); }
      xA = nxA; yA = nyA;
    }
    {
      v128_t pB = wasm_f64x2_add(twoZr, xB), qB = wasm_f64x2_add(twoZi, yB);
      v128_t nxB = wasm_f64x2_sub(wasm_f64x2_mul(pB, xB), wasm_f64x2_mul(qB, yB));
      v128_t nyB = wasm_f64x2_add(wasm_f64x2_mul(pB, yB), wasm_f64x2_mul(qB, xB));
      if (mandel) { nxB = wasm_f64x2_add(nxB, wasm_v128_load(dxs + 2)); nyB = wasm_f64x2_add(nyB, vdy); }
      xB = nxB; yB = nyB;
    }

    m++;
    szr = base[m << 1]; szi = base[(m << 1) + 1];
    v128_t vZr = wasm_f64x2_splat(szr);
    v128_t vZi = wasm_f64x2_splat(szi);

    v128_t trig;
    {
      v128_t uA = wasm_f64x2_add(vZr, xA), vA = wasm_f64x2_add(vZi, yA);
      v128_t rA = wasm_f64x2_add(wasm_f64x2_mul(uA, uA), wasm_f64x2_mul(vA, vA));
      v128_t dA = wasm_f64x2_add(wasm_f64x2_mul(xA, xA), wasm_f64x2_mul(yA, yA));
      trig = wasm_v128_or(wasm_f64x2_ge(rA, v256), wasm_f64x2_lt(rA, dA));
    }
    {
      v128_t uB = wasm_f64x2_add(vZr, xB), vB = wasm_f64x2_add(vZi, yB);
      v128_t rB = wasm_f64x2_add(wasm_f64x2_mul(uB, uB), wasm_f64x2_mul(vB, vB));
      v128_t dB = wasm_f64x2_add(wasm_f64x2_mul(xB, xB), wasm_f64x2_mul(yB, yB));
      trig = wasm_v128_or(trig, wasm_v128_or(wasm_f64x2_ge(rB, v256), wasm_f64x2_lt(rB, dB)));
    }

    if (__builtin_expect(wasm_v128_any_true(trig) | (m == blast), 0)) {
      v128_t uA = wasm_f64x2_add(vZr, xA), vA = wasm_f64x2_add(vZi, yA);
      v128_t uB = wasm_f64x2_add(vZr, xB), vB = wasm_f64x2_add(vZi, yB);
      v128_t rA = wasm_f64x2_add(wasm_f64x2_mul(uA, uA), wasm_f64x2_mul(vA, vA));
      v128_t rB = wasm_f64x2_add(wasm_f64x2_mul(uB, uB), wasm_f64x2_mul(vB, vB));
      v128_t dA = wasm_f64x2_add(wasm_f64x2_mul(xA, xA), wasm_f64x2_mul(yA, yA));
      v128_t dB = wasm_f64x2_add(wasm_f64x2_mul(xB, xB), wasm_f64x2_mul(yB, yB));
      int emA = wasm_i64x2_bitmask(wasm_f64x2_ge(rA, v256)), emB = wasm_i64x2_bitmask(wasm_f64x2_ge(rB, v256));
      int rmA = wasm_i64x2_bitmask(wasm_f64x2_lt(rA, dA)),   rmB = wasm_i64x2_bitmask(wasm_f64x2_lt(rB, dB));
      watch_rebase(rA, dA); watch_rebase(rB, dB);
      if ((emA | emB) == 0 && (m == blast || (rmA == 3 && rmB == 3))) {
        xA = uA; yA = vA; xB = uB; yB = vB;
        m = 0; base = zero; blast = zlast;
        szr = base[0]; szi = base[1];
        continue;
      }
      if (emA == 3 && emB == 3) {
        k_smooth_4(n, rA, rB, counts);
        return;
      }
      double lx[4] = { wasm_f64x2_extract_lane(xA, 0), wasm_f64x2_extract_lane(xA, 1), wasm_f64x2_extract_lane(xB, 0), wasm_f64x2_extract_lane(xB, 1) };
      double ly[4] = { wasm_f64x2_extract_lane(yA, 0), wasm_f64x2_extract_lane(yA, 1), wasm_f64x2_extract_lane(yB, 0), wasm_f64x2_extract_lane(yB, 1) };
      double lu[4] = { wasm_f64x2_extract_lane(uA, 0), wasm_f64x2_extract_lane(uA, 1), wasm_f64x2_extract_lane(uB, 0), wasm_f64x2_extract_lane(uB, 1) };
      double lv[4] = { wasm_f64x2_extract_lane(vA, 0), wasm_f64x2_extract_lane(vA, 1), wasm_f64x2_extract_lane(vB, 0), wasm_f64x2_extract_lane(vB, 1) };
      double lr[4] = { wasm_f64x2_extract_lane(rA, 0), wasm_f64x2_extract_lane(rA, 1), wasm_f64x2_extract_lane(rB, 0), wasm_f64x2_extract_lane(rB, 1) };
      double ldcy[4] = { dy, dy, dy, dy };
      int lm[4] = { m, m, m, m };
      const double* lb[4] = { base, base, base, base };
      int lbl[4] = { blast, blast, blast, blast };
      int em = emA | (emB << 2);
      int rm = rmA | (rmB << 2);
      int act[4], na = 0;
      for (int i = 0; i < 4; i++) {
        if (em & (1 << i)) {
          counts[i] = k_smooth(n, lr[i]);
        } else {
          if ((rm & (1 << i)) || lm[i] == lbl[i]) {
            lx[i] = lu[i]; ly[i] = lv[i];
            lm[i] = 0; lb[i] = zero; lbl[i] = zlast;
          }
          act[na++] = i;
        }
      }
      if (na == 4) {
        if (mandel) deep_quad_div_m1(lx, ly, dxs, ldcy, lm, lb, lbl, n + 1, end, zero, zlast, counts);
        else deep_quad_div_m0(lx, ly, lm, lb, lbl, n + 1, end, zero, zlast, counts);
      } else if (na == 3) {
        int i0 = act[0], i1 = act[1], i2 = act[2];
        if (mandel) {
          deep_pair_m1(lx[i0], ly[i0], dxs[i0], dy, lm[i0], lb[i0], lbl[i0], lx[i1], ly[i1], dxs[i1], dy, lm[i1], lb[i1], lbl[i1], n + 1, end, zero, zlast, &counts[i0], &counts[i1]);
          counts[i2] = deep_scalar_m1(lx[i2], ly[i2], dxs[i2], dy, lm[i2], n + 1, end, lb[i2], lbl[i2], zero, zlast);
        } else {
          deep_pair_m0(lx[i0], ly[i0], lm[i0], lb[i0], lbl[i0], lx[i1], ly[i1], lm[i1], lb[i1], lbl[i1], n + 1, end, zero, zlast, &counts[i0], &counts[i1]);
          counts[i2] = deep_scalar_m0(lx[i2], ly[i2], lm[i2], n + 1, end, lb[i2], lbl[i2], zero, zlast);
        }
      } else if (na == 2) {
        int i0 = act[0], i1 = act[1];
        if (mandel) deep_pair_m1(lx[i0], ly[i0], dxs[i0], dy, lm[i0], lb[i0], lbl[i0], lx[i1], ly[i1], dxs[i1], dy, lm[i1], lb[i1], lbl[i1], n + 1, end, zero, zlast, &counts[i0], &counts[i1]);
        else deep_pair_m0(lx[i0], ly[i0], lm[i0], lb[i0], lbl[i0], lx[i1], ly[i1], lm[i1], lb[i1], lbl[i1], n + 1, end, zero, zlast, &counts[i0], &counts[i1]);
      } else if (na == 1) {
        int i0 = act[0];
        counts[i0] = mandel
          ? deep_scalar_m1(lx[i0], ly[i0], dxs[i0], dy, lm[i0], n + 1, end, lb[i0], lbl[i0], zero, zlast)
          : deep_scalar_m0(lx[i0], ly[i0], lm[i0], n + 1, end, lb[i0], lbl[i0], zero, zlast);
      }
      return;
    }
    if (__builtin_expect(szr == ozr && szi == ozi, 0)) {
      v128_t tA = wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_abs(xA), wasm_f64x2_abs(yA)), vtol);
      v128_t tB = wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_abs(xB), wasm_f64x2_abs(yB)), vtol);
      v128_t hA = wasm_v128_and(wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(xA, oxA)), tA), wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(yA, oyA)), tA));
      v128_t hB = wasm_v128_and(wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(xB, oxB)), tB), wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(yB, oyB)), tB));
      int pm = wasm_i64x2_bitmask(hA) | (wasm_i64x2_bitmask(hB) << 2);
      if (__builtin_expect(pm != 0, 0)) {
        if (pm == 15) { counts[0] = counts[1] = counts[2] = counts[3] = -1.0; return; }
        double lx[4] = { wasm_f64x2_extract_lane(xA, 0), wasm_f64x2_extract_lane(xA, 1), wasm_f64x2_extract_lane(xB, 0), wasm_f64x2_extract_lane(xB, 1) };
        double ly[4] = { wasm_f64x2_extract_lane(yA, 0), wasm_f64x2_extract_lane(yA, 1), wasm_f64x2_extract_lane(yB, 0), wasm_f64x2_extract_lane(yB, 1) };
        int act[4], na = 0;
        for (int i = 0; i < 4; i++) {
          if (pm & (1 << i)) counts[i] = -1.0;
          else act[na++] = i;
        }
        if (na == 1) {
          int i0 = act[0];
          counts[i0] = mandel ? deep_scalar_m1(lx[i0], ly[i0], dxs[i0], dy, m, n + 1, end, base, blast, zero, zlast)
                              : deep_scalar_m0(lx[i0], ly[i0], m, n + 1, end, base, blast, zero, zlast);
        } else if (na == 2) {
          int i0 = act[0], i1 = act[1];
          if (mandel) deep_pair_m1(lx[i0], ly[i0], dxs[i0], dy, m, base, blast, lx[i1], ly[i1], dxs[i1], dy, m, base, blast, n + 1, end, zero, zlast, &counts[i0], &counts[i1]);
          else deep_pair_m0(lx[i0], ly[i0], m, base, blast, lx[i1], ly[i1], m, base, blast, n + 1, end, zero, zlast, &counts[i0], &counts[i1]);
        } else if (na == 3) {
          int i0 = act[0], i1 = act[1], i2 = act[2];
          if (mandel) {
            deep_pair_m1(lx[i0], ly[i0], dxs[i0], dy, m, base, blast, lx[i1], ly[i1], dxs[i1], dy, m, base, blast, n + 1, end, zero, zlast, &counts[i0], &counts[i1]);
            counts[i2] = deep_scalar_m1(lx[i2], ly[i2], dxs[i2], dy, m, n + 1, end, base, blast, zero, zlast);
          } else {
            deep_pair_m0(lx[i0], ly[i0], m, base, blast, lx[i1], ly[i1], m, base, blast, n + 1, end, zero, zlast, &counts[i0], &counts[i1]);
            counts[i2] = deep_scalar_m0(lx[i2], ly[i2], m, n + 1, end, base, blast, zero, zlast);
          }
        }
        return;
      }
    }
    if (++step == per) {
      oxA = xA; oyA = yA; oxB = xB; oyB = yB; ozr = szr; ozi = szi;
      step = 0;
      if (per < 2048) per <<= 1;
    }
  }
  counts[0] = -2.0; counts[1] = -2.0; counts[2] = -2.0; counts[3] = -2.0;
}

static __attribute__((noinline)) void eval_deep_4_from_m0(
  v128_t xA, v128_t yA, v128_t xB, v128_t yB,
  int m, int end, const double* ref, int ref_last, const double* zero, int zlast,
  double counts[4]
) {
  static const double zeros[4] = { 0.0, 0.0, 0.0, 0.0 };
  eval_deep_4_from_t(0, xA, yA, xB, yB, zeros, 0.0, m, end, ref, ref_last, zero, zlast, counts);
}

static __attribute__((noinline)) void eval_deep_4_from_m1(
  v128_t xA, v128_t yA, v128_t xB, v128_t yB,
  const double dxs[4], double dy,
  int m, int end, const double* ref, int ref_last, const double* zero, int zlast,
  double counts[4]
) {
  eval_deep_4_from_t(1, xA, yA, xB, yB, dxs, dy, m, end, ref, ref_last, zero, zlast, counts);
}

// A loose prefix error can be magnified long after the prefix ends.
// Leave room for the nonlinear terms before exhausting double precision.
#define LINEAR_DELTA 1e-18
#define LINEAR_ERROR 1e-17

// Beyond the linear prefix the quadratic terms matter well before the
// escape/rebase tests can fire. Expand in t = (dx + i dy) / radius, |t| <= 1.
enum { DEGREE = 8 };
typedef struct {
  double re[DEGREE], im[DEGREE], scale;
} Series;

static int extend_series(Series* s, int start, int safe, const double* ref,
                         double a, double b, double radius, double error, int mandel) {
  s->scale = 0;
  if (safe - start < 24 || !(radius > 0)) return start;
  double re[DEGREE] = {a*radius}, im[DEGREE] = {b*radius};
  for (; start < safe; start++) {
    double u = ref[2*start], v = ref[2*start+1];
    double mag[DEGREE], total = 0, tail = 0;
    for (int i = 0; i < DEGREE; i++) {
      mag[i] = k_sqrt(re[i]*re[i] + im[i]*im[i]);
      total += mag[i];
    }
    // Bound the discarded products of degree > DEGREE, plus amplification
    // of the previous error by squaring Z + P + error.
    for (int i = 0; i < DEGREE; i++)
      for (int j = DEGREE-1-i; j < DEGREE; j++) tail += mag[i]*mag[j];
    double next_error = (2*(k_sqrt(u*u+v*v) + total) + error)*error + tail;
    double nr = 2*(u*re[0]-v*im[0]) + (mandel ? radius : 0);
    double ni = 2*(v*re[0]+u*im[0]);
    if (!(next_error <= 1e-15 * k_sqrt(nr*nr+ni*ni))) break;
    for (int i = DEGREE-1; i > 0; i--) {
      double x = 2*(u*re[i]-v*im[i]), y = 2*(u*im[i]+v*re[i]);
      for (int j = 0; j < i; j++) {
        int k = i-1-j;
        x += re[j]*re[k] - im[j]*im[k];
        y += 2*re[j]*im[k];
      }
      re[i] = x; im[i] = y;
    }
    re[0] = nr; im[0] = ni; error = next_error;
  }
  for (int i = 0; i < DEGREE; i++) {
    s->re[i] = re[i]; s->im[i] = im[i];
  }
  s->scale = 1 / radius;
  return start;
}

static inline void series_point(const Series* s, double dx, double dy, double* x, double* y) {
  double u = dx*s->scale, v = dy*s->scale, a = s->re[DEGREE-1], b = s->im[DEGREE-1];
  for (int i = DEGREE-2; i >= 0; i--) {
    double na = a*u - b*v + s->re[i];
    b = a*v + b*u + s->im[i]; a = na;
  }
  *x = a*u - b*v; *y = a*v + b*u;
}

static inline void series_pair(const Series* s, v128_t dx, v128_t dy, v128_t* x, v128_t* y) {
  v128_t u = wasm_f64x2_mul(dx, wasm_f64x2_splat(s->scale));
  v128_t v = wasm_f64x2_mul(dy, wasm_f64x2_splat(s->scale));
  v128_t a = wasm_f64x2_splat(s->re[DEGREE-1]), b = wasm_f64x2_splat(s->im[DEGREE-1]);
  for (int i = DEGREE-2; i >= 0; i--) {
    v128_t na = wasm_f64x2_sub(wasm_f64x2_mul(a,u), wasm_f64x2_mul(b,v));
    b = wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(a,v), wasm_f64x2_mul(b,u)), wasm_f64x2_splat(s->im[i]));
    a = wasm_f64x2_add(na, wasm_f64x2_splat(s->re[i]));
  }
  *x = wasm_f64x2_sub(wasm_f64x2_mul(a,u), wasm_f64x2_mul(b,v));
  *y = wasm_f64x2_add(wasm_f64x2_mul(a,v), wasm_f64x2_mul(b,u));
}

static __attribute__((noinline)) void eval_deep_8_m1(
  const double dxs[8], double dy,
  int start, int safe_end, int end, double a, double b, const Series* series,
  const double* ref, int ref_last, const double* zero, int zlast,
  double counts[8]
) {
  if (__builtin_expect(start == ref_last, 0)) {
    for (int i = 0; i < 8; i++) {
      double dx = dxs[i];
      double x = a * dx - b * dy, y = a * dy + b * dx;
      double u = ref[start << 1] + x, v = ref[(start << 1) + 1] + y;
      double r = u * u + v * v;
      if (r >= 256.0) counts[i] = k_smooth(start, r);
      else counts[i] = deep_scalar_m1(u, v, dx, dy, 0, start + 1, end, zero, zlast, zero, zlast);
    }
    return;
  }

  v128_t vdy = wasm_f64x2_splat(dy);
  v128_t va = wasm_f64x2_splat(a), vb = wasm_f64x2_splat(b);
  v128_t vbdy = wasm_f64x2_mul(vb, vdy), vady = wasm_f64x2_mul(va, vdy);

  v128_t dx0 = wasm_v128_load(dxs + 0);
  v128_t xA = wasm_f64x2_sub(wasm_f64x2_mul(va, dx0), vbdy);
  v128_t yA = wasm_f64x2_add(vady, wasm_f64x2_mul(vb, dx0));
  v128_t dx2 = wasm_v128_load(dxs + 2);
  v128_t xB = wasm_f64x2_sub(wasm_f64x2_mul(va, dx2), vbdy);
  v128_t yB = wasm_f64x2_add(vady, wasm_f64x2_mul(vb, dx2));
  v128_t dx4 = wasm_v128_load(dxs + 4);
  v128_t xC = wasm_f64x2_sub(wasm_f64x2_mul(va, dx4), vbdy);
  v128_t yC = wasm_f64x2_add(vady, wasm_f64x2_mul(vb, dx4));
  v128_t dx6 = wasm_v128_load(dxs + 6);
  v128_t xD = wasm_f64x2_sub(wasm_f64x2_mul(va, dx6), vbdy);
  v128_t yD = wasm_f64x2_add(vady, wasm_f64x2_mul(vb, dx6));

  if (series->scale) {
    series_pair(series, wasm_v128_load(dxs), vdy, &xA, &yA);
    series_pair(series, wasm_v128_load(dxs+2), vdy, &xB, &yB);
    series_pair(series, wasm_v128_load(dxs+4), vdy, &xC, &yC);
    series_pair(series, wasm_v128_load(dxs+6), vdy, &xD, &yD);
  }
  for (int m = start; m < safe_end; m++) {
    double zr = ref[m << 1], zi = ref[(m << 1) + 1];
    v128_t twoZr = wasm_f64x2_splat(zr + zr);
    v128_t twoZi = wasm_f64x2_splat(zi + zi);
    {
      v128_t p = wasm_f64x2_add(twoZr, xA), q = wasm_f64x2_add(twoZi, yA);
      v128_t nx = wasm_f64x2_add(wasm_f64x2_sub(wasm_f64x2_mul(p, xA), wasm_f64x2_mul(q, yA)), wasm_v128_load(dxs + 0));
      yA = wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(p, yA), wasm_f64x2_mul(q, xA)), vdy); xA = nx;
    }
    {
      v128_t p = wasm_f64x2_add(twoZr, xB), q = wasm_f64x2_add(twoZi, yB);
      v128_t nx = wasm_f64x2_add(wasm_f64x2_sub(wasm_f64x2_mul(p, xB), wasm_f64x2_mul(q, yB)), wasm_v128_load(dxs + 2));
      yB = wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(p, yB), wasm_f64x2_mul(q, xB)), vdy); xB = nx;
    }
    {
      v128_t p = wasm_f64x2_add(twoZr, xC), q = wasm_f64x2_add(twoZi, yC);
      v128_t nx = wasm_f64x2_add(wasm_f64x2_sub(wasm_f64x2_mul(p, xC), wasm_f64x2_mul(q, yC)), wasm_v128_load(dxs + 4));
      yC = wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(p, yC), wasm_f64x2_mul(q, xC)), vdy); xC = nx;
    }
    {
      v128_t p = wasm_f64x2_add(twoZr, xD), q = wasm_f64x2_add(twoZi, yD);
      v128_t nx = wasm_f64x2_add(wasm_f64x2_sub(wasm_f64x2_mul(p, xD), wasm_f64x2_mul(q, yD)), wasm_v128_load(dxs + 6));
      yD = wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(p, yD), wasm_f64x2_mul(q, xD)), vdy); xD = nx;
    }
  }

  eval_deep_4_from_m1(xA, yA, xB, yB, dxs, dy, safe_end, end, ref, ref_last, zero, zlast, counts);
  eval_deep_4_from_m1(xC, yC, xD, yD, dxs + 4, dy, safe_end, end, ref, ref_last, zero, zlast, counts + 4);
}

// 8-wide Julia/Dendrite (mandel=0, no dx/dy regs) branchless safe prefix + two 4-wide finishers.
static __attribute__((noinline)) void eval_deep_8_m0(
  const double dxs[8], double dy,
  int start, int safe_end, int end, double a, double b, const Series* series,
  const double* ref, int ref_last, const double* zero, int zlast,
  double counts[8]
) {
  if (__builtin_expect(start == ref_last, 0)) {
    for (int i = 0; i < 8; i++) {
      double dx = dxs[i];
      double x = a * dx - b * dy, y = a * dy + b * dx;
      double u = ref[start << 1] + x, v = ref[(start << 1) + 1] + y;
      double r = u * u + v * v;
      if (r >= 256.0) counts[i] = k_smooth(start, r);
      else counts[i] = deep_scalar_m0(u, v, 0, start + 1, end, zero, zlast, zero, zlast);
    }
    return;
  }

  v128_t vdy = wasm_f64x2_splat(dy);
  v128_t va = wasm_f64x2_splat(a), vb = wasm_f64x2_splat(b);
  v128_t vbdy = wasm_f64x2_mul(vb, vdy), vady = wasm_f64x2_mul(va, vdy);

  v128_t dxA = wasm_f64x2_make(dxs[0], dxs[1]);
  v128_t xA = wasm_f64x2_sub(wasm_f64x2_mul(va, dxA), vbdy);
  v128_t yA = wasm_f64x2_add(vady, wasm_f64x2_mul(vb, dxA));
  v128_t dxB = wasm_f64x2_make(dxs[2], dxs[3]);
  v128_t xB = wasm_f64x2_sub(wasm_f64x2_mul(va, dxB), vbdy);
  v128_t yB = wasm_f64x2_add(vady, wasm_f64x2_mul(vb, dxB));
  v128_t dxC = wasm_f64x2_make(dxs[4], dxs[5]);
  v128_t xC = wasm_f64x2_sub(wasm_f64x2_mul(va, dxC), vbdy);
  v128_t yC = wasm_f64x2_add(vady, wasm_f64x2_mul(vb, dxC));
  v128_t dxD = wasm_f64x2_make(dxs[6], dxs[7]);
  v128_t xD = wasm_f64x2_sub(wasm_f64x2_mul(va, dxD), vbdy);
  v128_t yD = wasm_f64x2_add(vady, wasm_f64x2_mul(vb, dxD));

  if (series->scale) {
    series_pair(series, wasm_v128_load(dxs), vdy, &xA, &yA);
    series_pair(series, wasm_v128_load(dxs+2), vdy, &xB, &yB);
    series_pair(series, wasm_v128_load(dxs+4), vdy, &xC, &yC);
    series_pair(series, wasm_v128_load(dxs+6), vdy, &xD, &yD);
  }
  for (int m = start; m < safe_end; m++) {
    double zr = ref[m << 1], zi = ref[(m << 1) + 1];
    v128_t twoZr = wasm_f64x2_splat(zr + zr);
    v128_t twoZi = wasm_f64x2_splat(zi + zi);
    {
      v128_t p = wasm_f64x2_add(twoZr, xA), q = wasm_f64x2_add(twoZi, yA);
      v128_t nx = wasm_f64x2_sub(wasm_f64x2_mul(p, xA), wasm_f64x2_mul(q, yA));
      yA = wasm_f64x2_add(wasm_f64x2_mul(p, yA), wasm_f64x2_mul(q, xA)); xA = nx;
    }
    {
      v128_t p = wasm_f64x2_add(twoZr, xB), q = wasm_f64x2_add(twoZi, yB);
      v128_t nx = wasm_f64x2_sub(wasm_f64x2_mul(p, xB), wasm_f64x2_mul(q, yB));
      yB = wasm_f64x2_add(wasm_f64x2_mul(p, yB), wasm_f64x2_mul(q, xB)); xB = nx;
    }
    {
      v128_t p = wasm_f64x2_add(twoZr, xC), q = wasm_f64x2_add(twoZi, yC);
      v128_t nx = wasm_f64x2_sub(wasm_f64x2_mul(p, xC), wasm_f64x2_mul(q, yC));
      yC = wasm_f64x2_add(wasm_f64x2_mul(p, yC), wasm_f64x2_mul(q, xC)); xC = nx;
    }
    {
      v128_t p = wasm_f64x2_add(twoZr, xD), q = wasm_f64x2_add(twoZi, yD);
      v128_t nx = wasm_f64x2_sub(wasm_f64x2_mul(p, xD), wasm_f64x2_mul(q, yD));
      yD = wasm_f64x2_add(wasm_f64x2_mul(p, yD), wasm_f64x2_mul(q, xD)); xD = nx;
    }
  }

  eval_deep_4_from_m0(xA, yA, xB, yB, safe_end, end, ref, ref_last, zero, zlast, counts);
  eval_deep_4_from_m0(xC, yC, xD, yD, safe_end, end, ref, ref_last, zero, zlast, counts + 4);
}

// ---------- Deep Folded Perturbation (kind = 3 Burning Ship, kind = 4 Tricorn) ----------

static inline __attribute__((always_inline)) double deep_folded_scalar_finish_t(
  int is_tricorn, double x, double y, double dx, double dy,
  int m, int n, int end, const double* ref, int ref_last
) {
  double u = ref[m << 1], v = ref[(m << 1) + 1];
  double ox = 0.0, oy = 0.0, ou = 1e300, ov = 1e300;
  int per = 16, step = 0;
  for (; n <= end; n++) {
    double nx = (u + u + x) * x - (v + v + y) * y + dx;
    double d = 2.0 * (u * y + v * x + x * y);
    double diff;
    if (is_tricorn) {
      diff = -d;
    } else {
      double p = 2.0 * u * v;
      if (p == 0.0) diff = k_fabs(d);
      else if (p > 0.0) diff = (p + d >= 0.0) ? d : (-2.0 * p - d);
      else              diff = (p + d <= 0.0) ? -d : (2.0 * p + d);
    }
    x = nx; y = diff + dy; m++;
    u = ref[m << 1]; v = ref[(m << 1) + 1];
    double a = u + x, b = v + y, r = a * a + b * b;
    if (r >= 256.0) return k_smooth(n, r);
    if (r < x * x + y * y || m == ref_last) {
      cancelled |= r < 1e-20 * (x*x + y*y);
      x = a; y = b; m = 0;
      u = ref[0]; v = ref[1];
    }
    if (__builtin_expect(u == ou && v == ov, 0)) {
      double tol = (k_fabs(x) + k_fabs(y)) * 1e-10;
      if (k_fabs(x - ox) <= tol && k_fabs(y - oy) <= tol) return -1.0;
    }
    if (++step == per) {
      ox = x; oy = y; ou = u; ov = v;
      step = 0;
      if (per < 2048) per <<= 1;
    }
  }
  return -2.0;
}

static __attribute__((noinline)) double deep_folded_scalar_ship(
  double x, double y, double dx, double dy, int m, int n, int end, const double* ref, int ref_last
) {
  return deep_folded_scalar_finish_t(0, x, y, dx, dy, m, n, end, ref, ref_last);
}

static __attribute__((noinline)) double deep_folded_scalar_tricorn(
  double x, double y, double dx, double dy, int m, int n, int end, const double* ref, int ref_last
) {
  return deep_folded_scalar_finish_t(1, x, y, dx, dy, m, n, end, ref, ref_last);
}

static inline __attribute__((always_inline)) void deep_folded_pair_finish_t(
  int is_tricorn,
  double x0, double y0, double dx0, double dy0, int m0,
  double x1, double y1, double dx1, double dy1, int m1,
  int n, int end, const double* ref, int ref_last,
  double* out0, double* out1
) {
  v128_t x = wasm_f64x2_make(x0, x1);
  v128_t y = wasm_f64x2_make(y0, y1);
  v128_t vdx = wasm_f64x2_make(dx0, dx1);
  v128_t vdy = wasm_f64x2_make(dy0, dy1);
  const v128_t v256 = wasm_f64x2_splat(256.0);
  const v128_t vzero = wasm_f64x2_const(0.0, 0.0);
  const v128_t vtwo = wasm_f64x2_splat(2.0);

  v128_t vu = wasm_f64x2_make(ref[m0 << 1], ref[m1 << 1]);
  v128_t vv = wasm_f64x2_make(ref[(m0 << 1) + 1], ref[(m1 << 1) + 1]);
  v128_t ox = wasm_f64x2_const(0.0, 0.0), oy = wasm_f64x2_const(0.0, 0.0);
  v128_t ou = wasm_f64x2_splat(1e300), ov = wasm_f64x2_splat(1e300);
  const v128_t vtol = wasm_f64x2_splat(1e-10);
  int per = 16, step = 0;

  for (; n <= end; n++) {
    v128_t nx = wasm_f64x2_add(
      wasm_f64x2_sub(
        wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_add(vu, vu), x), x),
        wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_add(vv, vv), y), y)
      ), vdx);
    v128_t d = wasm_f64x2_mul(vtwo, wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(vu, y), wasm_f64x2_mul(vv, x)), wasm_f64x2_mul(x, y)));
    v128_t ny;
    if (is_tricorn) {
      ny = wasm_f64x2_sub(vdy, d);
    } else {
      v128_t p = wasm_f64x2_mul(vtwo, wasm_f64x2_mul(vu, vv));
      v128_t pd = wasm_f64x2_add(p, d);
      v128_t two_p = wasm_f64x2_add(p, p);
      v128_t p_ge0 = wasm_f64x2_ge(p, vzero);
      v128_t pos_res = wasm_v128_bitselect(d, wasm_f64x2_sub(wasm_f64x2_neg(two_p), d), wasm_f64x2_ge(pd, vzero));
      v128_t neg_res = wasm_v128_bitselect(wasm_f64x2_neg(d), wasm_f64x2_add(two_p, d), wasm_f64x2_le(pd, vzero));
      ny = wasm_f64x2_add(wasm_v128_bitselect(pos_res, neg_res, p_ge0), vdy);
    }
    x = nx; y = ny;
    m0++; m1++;
    vu = wasm_f64x2_make(ref[m0 << 1], ref[m1 << 1]);
    vv = wasm_f64x2_make(ref[(m0 << 1) + 1], ref[(m1 << 1) + 1]);
    v128_t a = wasm_f64x2_add(vu, x), b = wasm_f64x2_add(vv, y);
    v128_t r = wasm_f64x2_add(wasm_f64x2_mul(a, a), wasm_f64x2_mul(b, b));
    v128_t dz2 = wasm_f64x2_add(wasm_f64x2_mul(x, x), wasm_f64x2_mul(y, y));

    v128_t esc = wasm_f64x2_ge(r, v256);
    v128_t reb = wasm_f64x2_lt(r, dz2);
    if (__builtin_expect(wasm_v128_any_true(wasm_v128_or(esc, reb)) | (m0 == ref_last) | (m1 == ref_last), 0)) {
      int em = wasm_i64x2_bitmask(esc);
      int rm = wasm_i64x2_bitmask(reb);
      watch_rebase(r, dz2);
      if (em == 3) {
        v128_t sm = k_smooth_2(n, r);
        *out0 = wasm_f64x2_extract_lane(sm, 0);
        *out1 = wasm_f64x2_extract_lane(sm, 1);
        return;
      }
      if (em == 1) {
        *out0 = k_smooth(n, wasm_f64x2_extract_lane(r, 0));
        double sx1 = wasm_f64x2_extract_lane(x, 1), sy1 = wasm_f64x2_extract_lane(y, 1);
        if ((rm & 2) || m1 == ref_last) {
          sx1 = wasm_f64x2_extract_lane(a, 1); sy1 = wasm_f64x2_extract_lane(b, 1); m1 = 0;
        }
        *out1 = is_tricorn
          ? deep_folded_scalar_tricorn(sx1, sy1, dx1, dy1, m1, n + 1, end, ref, ref_last)
          : deep_folded_scalar_ship(sx1, sy1, dx1, dy1, m1, n + 1, end, ref, ref_last);
        return;
      }
      if (em == 2) {
        *out1 = k_smooth(n, wasm_f64x2_extract_lane(r, 1));
        double sx0 = wasm_f64x2_extract_lane(x, 0), sy0 = wasm_f64x2_extract_lane(y, 0);
        if ((rm & 1) || m0 == ref_last) {
          sx0 = wasm_f64x2_extract_lane(a, 0); sy0 = wasm_f64x2_extract_lane(b, 0); m0 = 0;
        }
        *out0 = is_tricorn
          ? deep_folded_scalar_tricorn(sx0, sy0, dx0, dy0, m0, n + 1, end, ref, ref_last)
          : deep_folded_scalar_ship(sx0, sy0, dx0, dy0, m0, n + 1, end, ref, ref_last);
        return;
      }
      if ((rm & 1) || m0 == ref_last) {
        x = wasm_f64x2_replace_lane(x, 0, wasm_f64x2_extract_lane(a, 0));
        y = wasm_f64x2_replace_lane(y, 0, wasm_f64x2_extract_lane(b, 0));
        m0 = 0;
      }
      if ((rm & 2) || m1 == ref_last) {
        x = wasm_f64x2_replace_lane(x, 1, wasm_f64x2_extract_lane(a, 1));
        y = wasm_f64x2_replace_lane(y, 1, wasm_f64x2_extract_lane(b, 1));
        m1 = 0;
      }
      vu = wasm_f64x2_make(ref[m0 << 1], ref[m1 << 1]);
      vv = wasm_f64x2_make(ref[(m0 << 1) + 1], ref[(m1 << 1) + 1]);
    }
    v128_t zeq = wasm_v128_and(wasm_f64x2_eq(vu, ou), wasm_f64x2_eq(vv, ov));
    if (__builtin_expect(wasm_v128_any_true(zeq), 0)) {
      v128_t tol = wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_abs(x), wasm_f64x2_abs(y)), vtol);
      v128_t hit = wasm_v128_and(zeq, wasm_v128_and(
        wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(x, ox)), tol),
        wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(y, oy)), tol)
      ));
      if (__builtin_expect(wasm_v128_any_true(hit), 0)) {
        int pm = wasm_i64x2_bitmask(hit);
        if (pm == 3) { *out0 = -1.0; *out1 = -1.0; return; }
        if (pm == 1) {
          *out0 = -1.0;
          *out1 = is_tricorn
            ? deep_folded_scalar_tricorn(wasm_f64x2_extract_lane(x, 1), wasm_f64x2_extract_lane(y, 1), dx1, dy1, m1, n + 1, end, ref, ref_last)
            : deep_folded_scalar_ship(wasm_f64x2_extract_lane(x, 1), wasm_f64x2_extract_lane(y, 1), dx1, dy1, m1, n + 1, end, ref, ref_last);
          return;
        }
        *out1 = -1.0;
        *out0 = is_tricorn
          ? deep_folded_scalar_tricorn(wasm_f64x2_extract_lane(x, 0), wasm_f64x2_extract_lane(y, 0), dx0, dy0, m0, n + 1, end, ref, ref_last)
          : deep_folded_scalar_ship(wasm_f64x2_extract_lane(x, 0), wasm_f64x2_extract_lane(y, 0), dx0, dy0, m0, n + 1, end, ref, ref_last);
        return;
      }
    }
    if (++step == per) {
      ox = x; oy = y; ou = vu; ov = vv;
      step = 0;
      if (per < 2048) per <<= 1;
    }
  }
  *out0 = -2.0; *out1 = -2.0;
}

static __attribute__((noinline)) void deep_folded_pair_ship(
  double x0, double y0, double dx0, double dy0, int m0,
  double x1, double y1, double dx1, double dy1, int m1,
  int n, int end, const double* ref, int ref_last, double* out0, double* out1
) {
  deep_folded_pair_finish_t(0, x0, y0, dx0, dy0, m0, x1, y1, dx1, dy1, m1, n, end, ref, ref_last, out0, out1);
}

static __attribute__((noinline)) void deep_folded_pair_tricorn(
  double x0, double y0, double dx0, double dy0, int m0,
  double x1, double y1, double dx1, double dy1, int m1,
  int n, int end, const double* ref, int ref_last, double* out0, double* out1
) {
  deep_folded_pair_finish_t(1, x0, y0, dx0, dy0, m0, x1, y1, dx1, dy1, m1, n, end, ref, ref_last, out0, out1);
}

static inline __attribute__((always_inline)) void eval_deep_folded_4_from_t(
  int is_tricorn,
  v128_t xA, v128_t yA, v128_t xB, v128_t yB,
  const double dxs[4], double dy,
  int m, int end, const double* ref, int ref_last, double counts[4]
) {
  const v128_t v256 = wasm_f64x2_splat(256.0);
  const v128_t vzero = wasm_f64x2_const(0.0, 0.0);
  const v128_t vtwo = wasm_f64x2_splat(2.0);
  const v128_t vdy = wasm_f64x2_splat(dy);
  const v128_t vtol = wasm_f64x2_splat(1e-10);
  double su = ref[m << 1], sv = ref[(m << 1) + 1];
  double ou = 1e300, ov = 1e300;
  v128_t oxA = wasm_f64x2_const(0.0, 0.0), oyA = wasm_f64x2_const(0.0, 0.0);
  v128_t oxB = wasm_f64x2_const(0.0, 0.0), oyB = wasm_f64x2_const(0.0, 0.0);
  int per = 16, step = 0;

  for (int n = m + 1; n <= end; n++) {
    v128_t vu = wasm_f64x2_splat(su), vv = wasm_f64x2_splat(sv);
    v128_t twoU = wasm_f64x2_splat(su + su), twoV = wasm_f64x2_splat(sv + sv);

    v128_t nxA = wasm_f64x2_add(wasm_f64x2_sub(wasm_f64x2_mul(wasm_f64x2_add(twoU, xA), xA), wasm_f64x2_mul(wasm_f64x2_add(twoV, yA), yA)), wasm_v128_load(dxs));
    v128_t dA = wasm_f64x2_mul(vtwo, wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(vu, yA), wasm_f64x2_mul(vv, xA)), wasm_f64x2_mul(xA, yA)));
    v128_t nxB = wasm_f64x2_add(wasm_f64x2_sub(wasm_f64x2_mul(wasm_f64x2_add(twoU, xB), xB), wasm_f64x2_mul(wasm_f64x2_add(twoV, yB), yB)), wasm_v128_load(dxs + 2));
    v128_t dB = wasm_f64x2_mul(vtwo, wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(vu, yB), wasm_f64x2_mul(vv, xB)), wasm_f64x2_mul(xB, yB)));

    if (is_tricorn) {
      yA = wasm_f64x2_sub(vdy, dA);
      yB = wasm_f64x2_sub(vdy, dB);
    } else {
      double p = 2.0 * su * sv;
      if (p == 0.0) {
        yA = wasm_f64x2_add(wasm_f64x2_abs(dA), vdy);
        yB = wasm_f64x2_add(wasm_f64x2_abs(dB), vdy);
      } else if (p > 0.0) {
        v128_t vp = wasm_f64x2_splat(p), neg2p = wasm_f64x2_splat(-2.0 * p);
        yA = wasm_f64x2_add(wasm_v128_bitselect(dA, wasm_f64x2_sub(neg2p, dA), wasm_f64x2_ge(wasm_f64x2_add(vp, dA), vzero)), vdy);
        yB = wasm_f64x2_add(wasm_v128_bitselect(dB, wasm_f64x2_sub(neg2p, dB), wasm_f64x2_ge(wasm_f64x2_add(vp, dB), vzero)), vdy);
      } else {
        v128_t vp = wasm_f64x2_splat(p), pos2p = wasm_f64x2_splat(2.0 * p);
        yA = wasm_f64x2_add(wasm_v128_bitselect(wasm_f64x2_neg(dA), wasm_f64x2_add(pos2p, dA), wasm_f64x2_le(wasm_f64x2_add(vp, dA), vzero)), vdy);
        yB = wasm_f64x2_add(wasm_v128_bitselect(wasm_f64x2_neg(dB), wasm_f64x2_add(pos2p, dB), wasm_f64x2_le(wasm_f64x2_add(vp, dB), vzero)), vdy);
      }
    }
    xA = nxA; xB = nxB;

    m++;
    su = ref[m << 1]; sv = ref[(m << 1) + 1];
    vu = wasm_f64x2_splat(su); vv = wasm_f64x2_splat(sv);

    v128_t trig;
    {
      v128_t aA = wasm_f64x2_add(vu, xA), bA = wasm_f64x2_add(vv, yA);
      v128_t rA = wasm_f64x2_add(wasm_f64x2_mul(aA, aA), wasm_f64x2_mul(bA, bA));
      v128_t dzA = wasm_f64x2_add(wasm_f64x2_mul(xA, xA), wasm_f64x2_mul(yA, yA));
      trig = wasm_v128_or(wasm_f64x2_ge(rA, v256), wasm_f64x2_lt(rA, dzA));
    }
    {
      v128_t aB = wasm_f64x2_add(vu, xB), bB = wasm_f64x2_add(vv, yB);
      v128_t rB = wasm_f64x2_add(wasm_f64x2_mul(aB, aB), wasm_f64x2_mul(bB, bB));
      v128_t dzB = wasm_f64x2_add(wasm_f64x2_mul(xB, xB), wasm_f64x2_mul(yB, yB));
      trig = wasm_v128_or(trig, wasm_v128_or(wasm_f64x2_ge(rB, v256), wasm_f64x2_lt(rB, dzB)));
    }
    if (__builtin_expect(wasm_v128_any_true(trig) | (m == ref_last), 0)) {
      v128_t aA = wasm_f64x2_add(vu, xA), bA = wasm_f64x2_add(vv, yA);
      v128_t aB = wasm_f64x2_add(vu, xB), bB = wasm_f64x2_add(vv, yB);
      v128_t rA = wasm_f64x2_add(wasm_f64x2_mul(aA, aA), wasm_f64x2_mul(bA, bA));
      v128_t rB = wasm_f64x2_add(wasm_f64x2_mul(aB, aB), wasm_f64x2_mul(bB, bB));
      v128_t dzA = wasm_f64x2_add(wasm_f64x2_mul(xA, xA), wasm_f64x2_mul(yA, yA));
      v128_t dzB = wasm_f64x2_add(wasm_f64x2_mul(xB, xB), wasm_f64x2_mul(yB, yB));
      int emA = wasm_i64x2_bitmask(wasm_f64x2_ge(rA, v256)), emB = wasm_i64x2_bitmask(wasm_f64x2_ge(rB, v256));
      int rmA = wasm_i64x2_bitmask(wasm_f64x2_lt(rA, dzA)),  rmB = wasm_i64x2_bitmask(wasm_f64x2_lt(rB, dzB));
      watch_rebase(rA, dzA); watch_rebase(rB, dzB);
      if ((emA | emB) == 0 && (m == ref_last || (rmA == 3 && rmB == 3))) {
        xA = aA; yA = bA; xB = aB; yB = bB;
        m = 0; su = ref[0]; sv = ref[1];
        continue;
      }
      if (emA == 3 && emB == 3) {
        k_smooth_4(n, rA, rB, counts);
        return;
      }
      double lx[4] = { wasm_f64x2_extract_lane(xA, 0), wasm_f64x2_extract_lane(xA, 1), wasm_f64x2_extract_lane(xB, 0), wasm_f64x2_extract_lane(xB, 1) };
      double ly[4] = { wasm_f64x2_extract_lane(yA, 0), wasm_f64x2_extract_lane(yA, 1), wasm_f64x2_extract_lane(yB, 0), wasm_f64x2_extract_lane(yB, 1) };
      double la[4] = { wasm_f64x2_extract_lane(aA, 0), wasm_f64x2_extract_lane(aA, 1), wasm_f64x2_extract_lane(aB, 0), wasm_f64x2_extract_lane(aB, 1) };
      double lb[4] = { wasm_f64x2_extract_lane(bA, 0), wasm_f64x2_extract_lane(bA, 1), wasm_f64x2_extract_lane(bB, 0), wasm_f64x2_extract_lane(bB, 1) };
      double lr[4] = { wasm_f64x2_extract_lane(rA, 0), wasm_f64x2_extract_lane(rA, 1), wasm_f64x2_extract_lane(rB, 0), wasm_f64x2_extract_lane(rB, 1) };
      int lm[4] = { m, m, m, m };
      int em = emA | (emB << 2);
      int rm = rmA | (rmB << 2);
      int act[4], na = 0;
      for (int i = 0; i < 4; i++) {
        if (em & (1 << i)) {
          counts[i] = k_smooth(n, lr[i]);
        } else {
          if ((rm & (1 << i)) || lm[i] == ref_last) {
            lx[i] = la[i]; ly[i] = lb[i]; lm[i] = 0;
          }
          act[na++] = i;
        }
      }
      if (na == 4) {
        if (is_tricorn) {
          deep_folded_pair_tricorn(lx[0], ly[0], dxs[0], dy, lm[0], lx[1], ly[1], dxs[1], dy, lm[1], n + 1, end, ref, ref_last, &counts[0], &counts[1]);
          deep_folded_pair_tricorn(lx[2], ly[2], dxs[2], dy, lm[2], lx[3], ly[3], dxs[3], dy, lm[3], n + 1, end, ref, ref_last, &counts[2], &counts[3]);
        } else {
          deep_folded_pair_ship(lx[0], ly[0], dxs[0], dy, lm[0], lx[1], ly[1], dxs[1], dy, lm[1], n + 1, end, ref, ref_last, &counts[0], &counts[1]);
          deep_folded_pair_ship(lx[2], ly[2], dxs[2], dy, lm[2], lx[3], ly[3], dxs[3], dy, lm[3], n + 1, end, ref, ref_last, &counts[2], &counts[3]);
        }
      } else if (na == 3) {
        int i0 = act[0], i1 = act[1], i2 = act[2];
        if (is_tricorn) {
          deep_folded_pair_tricorn(lx[i0], ly[i0], dxs[i0], dy, lm[i0], lx[i1], ly[i1], dxs[i1], dy, lm[i1], n + 1, end, ref, ref_last, &counts[i0], &counts[i1]);
          counts[i2] = deep_folded_scalar_tricorn(lx[i2], ly[i2], dxs[i2], dy, lm[i2], n + 1, end, ref, ref_last);
        } else {
          deep_folded_pair_ship(lx[i0], ly[i0], dxs[i0], dy, lm[i0], lx[i1], ly[i1], dxs[i1], dy, lm[i1], n + 1, end, ref, ref_last, &counts[i0], &counts[i1]);
          counts[i2] = deep_folded_scalar_ship(lx[i2], ly[i2], dxs[i2], dy, lm[i2], n + 1, end, ref, ref_last);
        }
      } else if (na == 2) {
        int i0 = act[0], i1 = act[1];
        if (is_tricorn) deep_folded_pair_tricorn(lx[i0], ly[i0], dxs[i0], dy, lm[i0], lx[i1], ly[i1], dxs[i1], dy, lm[i1], n + 1, end, ref, ref_last, &counts[i0], &counts[i1]);
        else deep_folded_pair_ship(lx[i0], ly[i0], dxs[i0], dy, lm[i0], lx[i1], ly[i1], dxs[i1], dy, lm[i1], n + 1, end, ref, ref_last, &counts[i0], &counts[i1]);
      } else if (na == 1) {
        int i0 = act[0];
        counts[i0] = is_tricorn
          ? deep_folded_scalar_tricorn(lx[i0], ly[i0], dxs[i0], dy, lm[i0], n + 1, end, ref, ref_last)
          : deep_folded_scalar_ship(lx[i0], ly[i0], dxs[i0], dy, lm[i0], n + 1, end, ref, ref_last);
      }
      return;
    }
    if (__builtin_expect(su == ou && sv == ov, 0)) {
      v128_t tA = wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_abs(xA), wasm_f64x2_abs(yA)), vtol);
      v128_t tB = wasm_f64x2_mul(wasm_f64x2_add(wasm_f64x2_abs(xB), wasm_f64x2_abs(yB)), vtol);
      v128_t hA = wasm_v128_and(wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(xA, oxA)), tA), wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(yA, oyA)), tA));
      v128_t hB = wasm_v128_and(wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(xB, oxB)), tB), wasm_f64x2_le(wasm_f64x2_abs(wasm_f64x2_sub(yB, oyB)), tB));
      int pm = wasm_i64x2_bitmask(hA) | (wasm_i64x2_bitmask(hB) << 2);
      if (__builtin_expect(pm != 0, 0)) {
        if (pm == 15) { counts[0] = counts[1] = counts[2] = counts[3] = -1.0; return; }
        double lx[4] = { wasm_f64x2_extract_lane(xA, 0), wasm_f64x2_extract_lane(xA, 1), wasm_f64x2_extract_lane(xB, 0), wasm_f64x2_extract_lane(xB, 1) };
        double ly[4] = { wasm_f64x2_extract_lane(yA, 0), wasm_f64x2_extract_lane(yA, 1), wasm_f64x2_extract_lane(yB, 0), wasm_f64x2_extract_lane(yB, 1) };
        int act[4], na = 0;
        for (int i = 0; i < 4; i++) {
          if (pm & (1 << i)) counts[i] = -1.0;
          else act[na++] = i;
        }
        if (na == 1) {
          int i0 = act[0];
          counts[i0] = is_tricorn ? deep_folded_scalar_tricorn(lx[i0], ly[i0], dxs[i0], dy, m, n + 1, end, ref, ref_last)
                                  : deep_folded_scalar_ship(lx[i0], ly[i0], dxs[i0], dy, m, n + 1, end, ref, ref_last);
        } else if (na == 2) {
          int i0 = act[0], i1 = act[1];
          if (is_tricorn) deep_folded_pair_tricorn(lx[i0], ly[i0], dxs[i0], dy, m, lx[i1], ly[i1], dxs[i1], dy, m, n + 1, end, ref, ref_last, &counts[i0], &counts[i1]);
          else deep_folded_pair_ship(lx[i0], ly[i0], dxs[i0], dy, m, lx[i1], ly[i1], dxs[i1], dy, m, n + 1, end, ref, ref_last, &counts[i0], &counts[i1]);
        } else if (na == 3) {
          int i0 = act[0], i1 = act[1], i2 = act[2];
          if (is_tricorn) {
            deep_folded_pair_tricorn(lx[i0], ly[i0], dxs[i0], dy, m, lx[i1], ly[i1], dxs[i1], dy, m, n + 1, end, ref, ref_last, &counts[i0], &counts[i1]);
            counts[i2] = deep_folded_scalar_tricorn(lx[i2], ly[i2], dxs[i2], dy, m, n + 1, end, ref, ref_last);
          } else {
            deep_folded_pair_ship(lx[i0], ly[i0], dxs[i0], dy, m, lx[i1], ly[i1], dxs[i1], dy, m, n + 1, end, ref, ref_last, &counts[i0], &counts[i1]);
            counts[i2] = deep_folded_scalar_ship(lx[i2], ly[i2], dxs[i2], dy, m, n + 1, end, ref, ref_last);
          }
        }
        return;
      }
    }
    if (++step == per) {
      oxA = xA; oyA = yA; oxB = xB; oyB = yB; ou = su; ov = sv;
      step = 0;
      if (per < 2048) per <<= 1;
    }
  }
  counts[0] = -2.0; counts[1] = -2.0; counts[2] = -2.0; counts[3] = -2.0;
}

static __attribute__((noinline)) void eval_deep_folded_4_from_ship(
  v128_t xA, v128_t yA, v128_t xB, v128_t yB, const double dxs[4], double dy,
  int m, int end, const double* ref, int ref_last, double counts[4]
) {
  eval_deep_folded_4_from_t(0, xA, yA, xB, yB, dxs, dy, m, end, ref, ref_last, counts);
}

static __attribute__((noinline)) void eval_deep_folded_4_from_tricorn(
  v128_t xA, v128_t yA, v128_t xB, v128_t yB, const double dxs[4], double dy,
  int m, int end, const double* ref, int ref_last, double counts[4]
) {
  eval_deep_folded_4_from_t(1, xA, yA, xB, yB, dxs, dy, m, end, ref, ref_last, counts);
}

// 8-wide stack-loaded branchless safe prefix + two 4-wide finishers for folded maps.
static inline __attribute__((always_inline)) void eval_deep_folded_8_t(
  int is_tricorn,
  const double dxs[8], double dy,
  int start, int safe_end, int end,
  const FoldRow* row,
  const double* ref, int ref_last, double counts[8]
) {
  if (__builtin_expect(ref_last == 1, 0)) {
    for (int i = 0; i < 8; i++) {
      double dx = dxs[i];
      Complex p = folded_point(row, dx);
      double u = ref[2] + p.x, v = ref[3] + p.y, r = u * u + v * v;
      if (r >= 256.0) counts[i] = k_smooth(1, r);
      else counts[i] = is_tricorn
        ? deep_folded_scalar_tricorn(u, v, dx, dy, 0, start + 1, end, ref, ref_last)
        : deep_folded_scalar_ship(u, v, dx, dy, 0, start + 1, end, ref, ref_last);
    }
    return;
  }

  v128_t vdy = wasm_f64x2_splat(dy);
  v128_t xA, yA, xB, yB, xC, yC, xD, yD;
  folded_pair(row, wasm_v128_load(dxs),   &xA, &yA);
  folded_pair(row, wasm_v128_load(dxs+2), &xB, &yB);
  folded_pair(row, wasm_v128_load(dxs+4), &xC, &yC);
  folded_pair(row, wasm_v128_load(dxs+6), &xD, &yD);

  const v128_t vtwo = wasm_f64x2_splat(2.0);
  const v128_t vzero = wasm_f64x2_const(0.0, 0.0);

  for (int m = start; m < safe_end; m++) {
    double su = ref[m << 1], sv = ref[(m << 1) + 1];
    v128_t vu = wasm_f64x2_splat(su), vv = wasm_f64x2_splat(sv);
    v128_t twoU = wasm_f64x2_splat(su + su), twoV = wasm_f64x2_splat(sv + sv);
    double p = is_tricorn ? 0.0 : (2.0 * su * sv);

    #define FOLD_SAFE_PAIR(X, Y, DX_OFF) do { \
      v128_t nx = wasm_f64x2_add(wasm_f64x2_sub(wasm_f64x2_mul(wasm_f64x2_add(twoU, X), X), wasm_f64x2_mul(wasm_f64x2_add(twoV, Y), Y)), wasm_v128_load(dxs + (DX_OFF))); \
      v128_t d = wasm_f64x2_mul(vtwo, wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(vu, Y), wasm_f64x2_mul(vv, X)), wasm_f64x2_mul(X, Y))); \
      if (is_tricorn) { \
        Y = wasm_f64x2_sub(vdy, d); \
      } else if (p == 0.0) { \
        Y = wasm_f64x2_add(wasm_f64x2_abs(d), vdy); \
      } else if (p > 0.0) { \
        v128_t vp = wasm_f64x2_splat(p), neg2p = wasm_f64x2_splat(-2.0 * p); \
        Y = wasm_f64x2_add(wasm_v128_bitselect(d, wasm_f64x2_sub(neg2p, d), wasm_f64x2_ge(wasm_f64x2_add(vp, d), vzero)), vdy); \
      } else { \
        v128_t vp = wasm_f64x2_splat(p), pos2p = wasm_f64x2_splat(2.0 * p); \
        Y = wasm_f64x2_add(wasm_v128_bitselect(wasm_f64x2_neg(d), wasm_f64x2_add(pos2p, d), wasm_f64x2_le(wasm_f64x2_add(vp, d), vzero)), vdy); \
      } \
      X = nx; \
    } while (0)

    FOLD_SAFE_PAIR(xA, yA, 0);
    FOLD_SAFE_PAIR(xB, yB, 2);
    FOLD_SAFE_PAIR(xC, yC, 4);
    FOLD_SAFE_PAIR(xD, yD, 6);
    #undef FOLD_SAFE_PAIR
  }

  if (is_tricorn) {
    eval_deep_folded_4_from_tricorn(xA, yA, xB, yB, dxs, dy, safe_end, end, ref, ref_last, counts);
    eval_deep_folded_4_from_tricorn(xC, yC, xD, yD, dxs + 4, dy, safe_end, end, ref, ref_last, counts + 4);
  } else {
    eval_deep_folded_4_from_ship(xA, yA, xB, yB, dxs, dy, safe_end, end, ref, ref_last, counts);
    eval_deep_folded_4_from_ship(xC, yC, xD, yD, dxs + 4, dy, safe_end, end, ref, ref_last, counts + 4);
  }
}

static __attribute__((noinline)) void eval_deep_folded_8_ship(
  const double dxs[8], double dy, int start, int safe_end, int end,
  const FoldRow* row,
  const double* ref, int ref_last, double counts[8]
) {
  eval_deep_folded_8_t(0, dxs, dy, start, safe_end, end, row, ref, ref_last, counts);
}

static __attribute__((noinline)) void eval_deep_folded_8_tricorn(
  const double dxs[8], double dy, int start, int safe_end, int end,
  const FoldRow* row,
  const double* ref, int ref_last, double counts[8]
) {
  eval_deep_folded_8_t(1, dxs, dy, start, safe_end, end, row, ref, ref_last, counts);
}

typedef struct {
  int start;
  int safe_end;
  int stopped_by_fold;
  double a, b;
  Series series;
  Bivariate folded;
  double fold_scale;
  double xx, xy, yx, yy, err;
} DeepSetup;

static void deep_setup_folded(
  int kind, double radius, int end, const double* ref, int ref_last, DeepSetup* s
) {
  int gStart = 1;
  double gxx = 1.0, gxy = 0.0, gyx = 0.0, gyy = 1.0, gErr = 0.0;
  int stopped_by_fold = 0;
  while (gStart < ref_last - 1 && gStart < end) {
    double u = ref[gStart << 1], v = ref[(gStart << 1) + 1];
    double z = k_hypot2(u, v);
    double delta = k_hypot4(gxx, gxy, gyx, gyy) * radius + gErr;
    if (delta > z * LINEAR_DELTA || z + delta >= 16.0) break;
    double au = k_fabs(u), av = k_fabs(v);
    if (kind == 3 && delta >= (au < av ? au : av)) { stopped_by_fold = 1; break; }
    double sign = (kind == 4 || u * v < 0.0) ? -1.0 : 1.0;
    double a = 2.0 * (u * gxx - v * gyx) + 1.0;
    double b = 2.0 * (u * gxy - v * gyy);
    double c = 2.0 * sign * (v * gxx + u * gyx);
    double d = 2.0 * sign * (v * gxy + u * gyy) + 1.0;
    double next_error = 2.0 * z * gErr + delta * delta;
    if (next_error > LINEAR_ERROR * k_hypot4(a, b, c, d) * radius) break;
    gErr = next_error;
    gxx = a; gxy = b; gyx = c; gyy = d;
    gStart++;
  }

  int gSafeEnd = gStart;
  if (!stopped_by_fold && gStart < ref_last && ref_last > 1) {
    double D = k_hypot4(gxx, gxy, gyx, gyy) * radius + gErr;
    while (gSafeEnd < ref_last - 1 && gSafeEnd < end) {
      double u = ref[gSafeEnd << 1], v = ref[(gSafeEnd << 1) + 1];
      double z = k_hypot2(u, v);
      double nD = (2.0 * z + D) * D + radius;
      double nu = ref[(gSafeEnd + 1) << 1], nv = ref[((gSafeEnd + 1) << 1) + 1];
      double nz = k_hypot2(nu, nv);
      if (!(nz + nD < 15.999 && 2.0 * nD < nz * 0.999)) break;
      D = nD;
      gSafeEnd++;
    }
  }
  s->fold_scale = 0;
  if (gSafeEnd-gStart >= 16 && radius > 0) {
    s->folded = (Bivariate){0};
    s->folded.p[1][0] = (Complex){gxx*radius, gyx*radius};
    s->folded.p[0][1] = (Complex){gxy*radius, gyy*radius};
    double linear = k_hypot4(gxx, gxy, gyx, gyy) * radius;
    // Bound setup work even if the reference stays near a neutral cycle.
    int stop = gSafeEnd-gStart > 2048 ? gStart+2048 : gSafeEnd;
    int next = extend_bivariate(&s->folded, kind, ref, gStart, stop, radius, linear, gErr);
    if (next-gStart >= 8) {
      s->fold_scale = 1/radius;
      gStart = next;
    }
  }
  s->start = gStart;
  s->safe_end = gSafeEnd;
  s->stopped_by_fold = stopped_by_fold;
  s->xx = gxx; s->xy = gxy; s->yx = gyx; s->yy = gyy; s->err = gErr;
}

static void deep_row_refine_folded(
  const DeepSetup* gs, double dy, double dxMax, int end, const double* ref, int ref_last,
  FoldRow* row, int* out_start, int* out_safe_end
) {
  row->scale = gs->fold_scale;
  if (row->scale) {
    specialise(&gs->folded, (Complex){dy*row->scale,0}, row->a);
    *out_start = gs->start; *out_safe_end = gs->safe_end;
    return;
  }
  int start = gs->start, safe_end = gs->safe_end;
  double x0_base = gs->xy * dy, xx = gs->xx, y0_base = gs->yy * dy, yx = gs->yx;
  if (gs->stopped_by_fold && ref_last > 1) {
    double err = gs->err;
    while (start < ref_last - 1 && start < end) {
      double u = ref[start << 1], v = ref[(start << 1) + 1];
      double z = k_hypot2(u, v);
      double rx = k_fabs(xx) * dxMax + err;
      double r_y = k_fabs(yx) * dxMax + err;
      double delta = k_hypot2(k_fabs(x0_base) + rx, k_fabs(y0_base) + r_y);
      if (delta > z * LINEAR_DELTA || z + delta >= 16.0) break;
      double p = 2.0 * u * v;
      double u0 = u + x0_base, v0 = v + y0_base;
      int uPos = (u0 - rx > 0.0), uNeg = (u0 + rx < 0.0);
      int vPos = (v0 - r_y > 0.0), vNeg = (v0 + r_y < 0.0);
      int vZero = (v == 0.0 && y0_base == 0.0 && r_y == 0.0);
      if (!(uPos || uNeg)) break;
      if (!(vPos || vNeg || vZero)) break;
      double sign, yOff;
      if (vZero) {
        sign = 1.0; yOff = 0.0;
      } else {
        int uvPos = (uPos && vPos) || (uNeg && vNeg);
        if (p >= 0.0) {
          if (uvPos) { sign = 1.0; yOff = 0.0; }
          else       { sign = -1.0; yOff = -2.0 * p; }
        } else {
          if (!uvPos) { sign = -1.0; yOff = 0.0; }
          else        { sign = 1.0; yOff = 2.0 * p; }
        }
      }
      double nx0 = 2.0 * (u * x0_base - v * y0_base);
      double nxx = 2.0 * (u * xx - v * yx) + 1.0;
      double ny0 = 2.0 * sign * (v * x0_base + u * y0_base) + yOff + dy;
      double nyx = 2.0 * sign * (v * xx + u * yx);
      double nerr = 2.0 * z * err + delta * delta;
      double sc1 = k_hypot2(nxx, nyx) * dxMax;
      double sc2 = k_hypot2(nx0, ny0);
      double sc = sc1 > sc2 ? sc1 : sc2;
      if (nerr > LINEAR_ERROR * sc) break;
      x0_base = nx0; xx = nxx; y0_base = ny0; yx = nyx; err = nerr;
      start++;
    }
    double rx0 = k_fabs(xx) * dxMax + err, ry0 = k_fabs(yx) * dxMax + err;
    double D = k_hypot2(k_fabs(x0_base) + rx0, k_fabs(y0_base) + ry0);
    double dcMax = k_hypot2(dxMax, dy);
    safe_end = start;
    while (safe_end < ref_last - 1 && safe_end < end) {
      double u = ref[safe_end << 1], v = ref[(safe_end << 1) + 1];
      double z = k_hypot2(u, v);
      double nD = (2.0 * z + D) * D + dcMax;
      double nu = ref[(safe_end + 1) << 1], nv = ref[((safe_end + 1) << 1) + 1];
      double nz = k_hypot2(nu, nv);
      if (!(nz + nD < 15.999 && 2.0 * nD < nz * 0.999)) break;
      D = nD;
      safe_end++;
    }
  }
  *out_start = start; *out_safe_end = safe_end;
  row->a[0] = (Complex){x0_base,y0_base};
  row->a[1] = (Complex){xx,yx};
}

static void deep_setup_complex(
  int mandel, double radius, int end, const double* ref, int ref_last, DeepSetup* s
) {
  int start = mandel ? 1 : 0;
  double a = 1.0, b = 0.0, error = 0.0;
  while (start < ref_last - 1 && start < end) {
    double u = ref[start << 1], v = ref[(start << 1) + 1];
    double z = k_hypot2(u, v);
    double delta = k_hypot2(a, b) * radius + error;
    if (z + delta >= 16.0 || delta > z * LINEAR_DELTA) break;
    double next = 2.0 * (u * a - v * b) + (mandel ? 1.0 : 0.0);
    double imag = 2.0 * (u * b + v * a);
    double bound = 2.0 * z * error + delta * delta;
    if (bound > LINEAR_ERROR * k_hypot2(next, imag) * radius) break;
    a = next; b = imag; error = bound;
    start++;
  }

  int safe_end = start;
  if (start < ref_last) {
    double D = k_hypot2(a, b) * radius + error;
    double dcMax = mandel ? radius : 0.0;
    while (safe_end < ref_last - 1 && safe_end < end) {
      double u = ref[safe_end << 1], v = ref[(safe_end << 1) + 1];
      double z = k_hypot2(u, v);
      double nD = (2.0 * z + D) * D + dcMax;
      double nu = ref[(safe_end + 1) << 1], nv = ref[((safe_end + 1) << 1) + 1];
      double nz = k_hypot2(nu, nv);
      if (!(nz + nD < 15.999 && 2.0 * nD < nz * 0.999)) break;
      D = nD;
      safe_end++;
    }
  }
  s->start = extend_series(&s->series, start, safe_end, ref, a, b, radius, error, mandel);
  s->safe_end = safe_end;
  s->a = a; s->b = b;
}

// When the reference returns very close to zero, rebasing makes the same
// interval useful many times. The linear part of a step maps dz to A dz + B dc.
// Matrices also cover reflection in the Ship and Tricorn maps.
typedef struct { double xx, xy, yx, yy; } Matrix;
typedef struct {
  Matrix a, b;
  double radius, growth, offset;
  int steps;
} LinearBlock;
typedef struct {
  Bivariate series;
  double bound2;
  LinearBlock level[12];
  int count, period;
} ReturnMap;

static inline Matrix compose(Matrix x, Matrix y) {
  return (Matrix){x.xx*y.xx + x.xy*y.yx, x.xx*y.xy + x.xy*y.yy,
                  x.yx*y.xx + x.yy*y.yx, x.yx*y.xy + x.yy*y.yy};
}

// growth*r + offset bounds the true output for |dz| <= r, |dc| <= viewport radius.
// At a leaf the discarded term has norm |dz|^2 <= 1e-11 |Z| |dz|. Its effect
// on a later step is bounded by multiplying by 2*(|Z| + radius) at that step.
// Pull the right block's input disk back through the left output bound.
static LinearBlock join_blocks(LinearBlock left, LinearBlock right) {
  double r = (right.radius - left.offset) / left.growth;
  Matrix b = compose(right.a, left.b);
  b.xx += right.b.xx; b.xy += right.b.xy;
  b.yx += right.b.yx; b.yy += right.b.yy;
  return (LinearBlock){compose(right.a, left.a), b, r < left.radius ? r : left.radius,
    right.growth * left.growth, right.growth * left.offset + right.offset, left.steps + right.steps};
}

static void build_returns(ReturnMap* map, int kind, const double* ref, int last, double radius) {
  map->count = 0;
  map->bound2 = 0;
  if (radius > (kind == 0 ? 1e-6 : 1e-11) || last < 16) return;
  int parameter = kind == 0 || kind >= 3;
  int period = 1;
  // A short reference is safe here: at the return, squaring the reference
  // contributes much less than one pixel to the next perturbation.
  for (; period < last && period <= 2048; period++) {
    double x = ref[2*period], y = ref[2*period+1];
    if (x*x + y*y < radius*1e-14) break;
  }
  if (period < 16 || period >= last || period > 2048) return;
  map->period = period;
  if (radius > 1e-11) {
    // Wider views can leave the linear regime within one lap. Keep
    // both complex variables unscaled to avoid rounding each return.
    // The lower radius cutoff also bounds the unscaled coefficients.
    double bound = 32*radius;
    map->series = (Bivariate){0};
    map->series.p[1][0].x = map->series.p[0][1].x = 1;
    if (extend_bivariate(&map->series, kind, ref, 1, period, radius, bound+radius, 0) == period)
      map->bound2 = bound*bound;
    return;
  }
  int start = parameter ? 1 : 0;
  LinearBlock stack[12];
  for (int m = start; m < period; m++) {
    double x = ref[2*m], y = ref[2*m+1], z = k_sqrt(x*x + y*y);
    double r = z * 1e-11;
    if (kind == 3) {
      if (r >= k_fabs(x)) r = .99 * k_fabs(x);
      if (r >= k_fabs(y)) r = .99 * k_fabs(y);
    }
    if (!(r > 0 && z + r < 15.99)) break;
    double sign = kind == 4 || (kind == 3 && x*y < 0) ? -2 : 2;
    LinearBlock b = {{2*x,-2*y,sign*y,sign*x}, {parameter,0,0,parameter},
                     r, 2*z+r, parameter ? radius : 0, 1};
    int length = m + 1 - start, level = 0;
    while ((length >> level & 1) == 0) {
      b = join_blocks(stack[level], b);
      level++;
    }
    stack[level] = b;
    if (length < 8 || (length != b.steps && m+1 != period)) continue;
    for (int j = level+1; length >> j; j++) if (length >> j & 1) b = join_blocks(stack[j], b);
    if (!(b.radius > radius)) break;
    map->level[map->count++] = b;
  }
}

// At a Mandelbrot nucleus a pixel repeatedly passes near zero. On each
// lap the first difference is z² + dc. The reference need not return to
// exactly zero, so restore Z[period] before the next nonlinear step.
static double eval_return_series(const ReturnMap* map, double dx, double dy, int end,
                                 const double* ref, int last) {
  Complex a[ORDER+1], x = {0,0}, old = x;
  specialise(&map->series, (Complex){dx,dy}, a);
  int period = map->period, n = 0, power = 1, step = 0;
  while (n+period <= end && x.x*x.x + x.y*x.y <= map->bound2) {
    Complex z = a[ORDER];
    for (int i = ORDER-1; i >= 0; i--) z = mul_add(z, x, a[i]);
    double delta2 = z.x*z.x + z.y*z.y;
    z.x += ref[2*period]; z.y += ref[2*period+1];
    cancelled |= z.x*z.x + z.y*z.y < 1e-20 * delta2;
    n += period;
    x = mul_add(z, z, (Complex){0,0});
    double tol = (k_fabs(x.x)+k_fabs(x.y))*1e-14;
    if (k_fabs(x.x-old.x) <= tol && k_fabs(x.y-old.y) <= tol) return -1;
    if (++step == power) {
      old = x; step = 0;
      if (power < 2048) power *= 2;
    }
  }
  // The input disk or remaining iteration budget no longer fits a full lap.
  return deep_scalar_m1(x.x+dx, x.y+dy, dx, dy, 1, n+2, end, ref, last, ref, last);
}

// Select per lane. A single escaping member of a SIMD group must not force
// neighbours that remain close to the critical orbit to iterate one by one.
static double eval_returns(const ReturnMap* map, int kind, double dx, double dy, int end,
                           const double* ref, int last, const double* zero, int zlast) {
  int parameter = kind == 0 || kind >= 3;
  if (map->bound2) return eval_return_series(map, dx, dy, end, ref, last);
  int n = parameter;
  double x = dx, y = dy, ox = x, oy = y;
  int step = 0, power = 1;
  for (;;) {
    double r2 = x*x + y*y;
    int m = parameter;
    for (int j = map->count; j; j--) {
      const LinearBlock* block = &map->level[j-1];
      if (r2 >= block->radius * block->radius || n + block->steps > end) continue;
      Matrix a = block->a, b = block->b;
      double nx = a.xx*x + a.xy*y + (b.xx*dx + b.xy*dy);
      y = a.yx*x + a.yy*y + (b.yx*dx + b.yy*dy);
      x = nx; n += block->steps; m += block->steps;
      break;
    }
    if (m != map->period || !parameter) {
      if (kind == 3) return deep_folded_scalar_ship(x,y,dx,dy,m,n+1,end,ref,last);
      if (kind == 4) return deep_folded_scalar_tricorn(x,y,dx,dy,m,n+1,end,ref,last);
      if (parameter) return deep_scalar_m1(x,y,dx,dy,m,n+1,end,ref,last,zero,zlast);
      return deep_scalar_m0(x,y,m,n+1,end,ref,last,zero,zlast);
    }
    double u = ref[2*m] + x, v = ref[2*m+1] + y;
    if (u*u + v*v >= 256) return k_smooth(n, u*u + v*v);
    if (++n > end) return -2;
    // Exact nonlinear step after rebasing to Z[0] = 0.
    x = u*u - v*v + dx;
    double p = 2*u*v;
    y = (kind == 3 ? k_fabs(p) : kind == 4 ? -p : p) + dy;
    double tol = (k_fabs(x)+k_fabs(y))*1e-12;
    if (k_fabs(x-ox) <= tol && k_fabs(y-oy) <= tol) return -1;
    if (++step == power) {
      ox = x; oy = y; step = 0;
      if (power < 2048) power *= 2;
    }
  }
}

static inline double clamp_limit_count(double c, double dlim) {
  return (c < 0.0 || c > dlim) ? -1.0 : c;
}

// Dynamic chunks of a frame share the same immutable reference and view.
static ReturnMap returns;
static DeepSetup setup;
static void prepare_view(int kind, const double* ref, int last, int end, double radius) {
  static const double* old_ref;
  static int old_kind, old_last, old_end;
  static double old_radius;
  if (reuse_setup && old_ref == ref && old_kind == kind && old_last == last &&
      old_end == end && old_radius == radius) return;
  old_ref = ref; old_kind = kind; old_last = last; old_end = end; old_radius = radius;
  build_returns(&returns, kind, ref, last, radius);
  if (kind >= 3) deep_setup_folded(kind, radius, end, ref, last, &setup);
  else deep_setup_complex(kind == 0, radius, end, ref, last, &setup);
  reuse_setup = 1;
}

static inline double checked_count(double count, int kind, double dx, double dy, int end) {
  if (!cancelled || !retry_orbit) return count;
  cancelled = 0;
  return retry_count(kind, dx, dy, end);
}

static void render_deep_escape_impl(
  uint8_t* pxs, double* ring, int w, double full_hh, double unit, double radius,
  int kind, int limit, int end,
  const double* ref, int ref_last, const double* zero, int zlast,
  const float* pal, double wave,
  const uint32_t* band_desc, int num_bands
) {
  ensure_shade_tables();
  cancelled = 0;
  double hw = (double)w * 0.5;
  double dlim = (double)limit;

  prepare_view(kind, ref, ref_last, end, radius);
  if (kind >= 3) {

    double dxMax = hw * unit;
    uint8_t* out = pxs;
    for (int bi = 0; bi < num_bands; bi++) {
      int y0 = (int)band_desc[bi * 2 + 0];
      int rows = (int)band_desc[bi * 2 + 1];
      // Count one extra row at each internal edge so slopes are independent of strip scheduling.
      int first = y0 > 0 ? -1 : 0, bottom = y0 + rows == (int)(2 * full_hh);
      for (int ry = first; ry < rows + !bottom; ry++) {
        double dy = ((double)(y0 + ry) - full_hh) * unit;
        int start, safe_end;
        FoldRow row;
        deep_row_refine_folded(&setup, dy, dxMax, end, ref, ref_last, &row, &start, &safe_end);

        double* dst_row = ring + ((ry + 3) % 3) * w;
        int x = 0;
        if (retry_orbit && near_real_axis(kind, dy)) {
          for (; x < w; x++)
            dst_row[x] = clamp_limit_count(retry_count(kind, (x-hw)*unit, dy, end), dlim);
        }
        if (returns.count) {
          for (; x < w; x++) {
            double dx = ((double)x - hw) * unit;
            double c = eval_returns(&returns, kind, dx, dy, end, ref, ref_last, zero, zlast);
            dst_row[x] = clamp_limit_count(checked_count(c, kind, dx, dy, end), dlim);
          }
        }
        for (; x + 7 < w; x += 8) {
          double dxs[8] = {
            ((double)x - hw) * unit, ((double)(x + 1) - hw) * unit,
            ((double)(x + 2) - hw) * unit, ((double)(x + 3) - hw) * unit,
            ((double)(x + 4) - hw) * unit, ((double)(x + 5) - hw) * unit,
            ((double)(x + 6) - hw) * unit, ((double)(x + 7) - hw) * unit
          };
          double counts[8];
          if (kind == 4) eval_deep_folded_8_tricorn(dxs, dy, start, safe_end, end, &row, ref, ref_last, counts);
          else           eval_deep_folded_8_ship(dxs, dy, start, safe_end, end, &row, ref, ref_last, counts);
          if (__builtin_expect(cancelled, 0) && retry_orbit) {
            for (int j = 0; j < 8; j++) counts[j] = retry_count(kind, dxs[j], dy, end);
            cancelled = 0;
          }
          for (int j = 0; j < 8; j++) dst_row[x + j] = clamp_limit_count(counts[j], dlim);
        }
        for (; x < w; x++) {
          double dx = ((double)x - hw) * unit;
          Complex z = folded_point(&row, dx);
          double lx = z.x, ly = z.y;
          double cnt;
          if (ref_last == 1) {
            double u = ref[2] + lx, v = ref[3] + ly, r = u * u + v * v;
            cnt = (r >= 256.0) ? k_smooth(1, r)
              : (kind == 4 ? deep_folded_scalar_tricorn(u, v, dx, dy, 0, start + 1, end, ref, ref_last)
                           : deep_folded_scalar_ship(u, v, dx, dy, 0, start + 1, end, ref, ref_last));
          } else {
            cnt = (kind == 4 ? deep_folded_scalar_tricorn(lx, ly, dx, dy, start, start + 1, end, ref, ref_last)
                             : deep_folded_scalar_ship(lx, ly, dx, dy, start, start + 1, end, ref, ref_last));
          }
          dst_row[x] = clamp_limit_count(checked_count(cnt, kind, dx, dy, end), dlim);
        }
        if (retry_orbit && k_fabs(centre_x) <= radius && (kind == 0 || kind >= 3)) {
          int col = (int)k_rint(hw - centre_x/unit);
          double dx = (col-hw)*unit;
          if (col >= 0 && col < w && near_imag_axis(kind, dx))
            dst_row[col] = clamp_limit_count(retry_count(kind, dx, dy, end), dlim);
        }
        if (ry > 0) {
          const double* prev = ry > first + 1 ? (ring + ((ry + 1) % 3) * w) : (const double*)0;
          const double* cur = ring + ((ry - 1) % 3) * w;
          shade_row_const_wave(out + (((ry - 1) * w) << 2), cur, prev, dst_row, w, y0 + ry - 1, pal, wave);
        }
      }
      if (bottom && rows > 0) {
        int last = rows - 1;
        const double* prev = last > first ? (ring + ((last + 2) % 3) * w) : (const double*)0;
        const double* cur = ring + (last % 3) * w;
        shade_row_const_wave(out + ((last * w) << 2), cur, prev, (const double*)0, w, y0 + last, pal, wave);
      }
      out += (rows * w) << 2;
    }
    return;
  }

  // kind = 0, 1, 2
  int mandel = (kind == 0);
  int start = setup.start, safe_end = setup.safe_end;
  double a = setup.a, b = setup.b;

  uint8_t* out = pxs;
  for (int bi = 0; bi < num_bands; bi++) {
    int y0 = (int)band_desc[bi * 2 + 0];
    int rows = (int)band_desc[bi * 2 + 1];
    // Count one extra row at each internal edge so slopes are independent of strip scheduling.
    int first = y0 > 0 ? -1 : 0, bottom = y0 + rows == (int)(2 * full_hh);
    for (int ry = first; ry < rows + !bottom; ry++) {
      double dy = ((double)(y0 + ry) - full_hh) * unit;
      double* dst_row = ring + ((ry + 3) % 3) * w;
      int x = 0;
      if (retry_orbit && near_real_axis(kind, dy)) {
        for (; x < w; x++)
          dst_row[x] = clamp_limit_count(retry_count(kind, (x-hw)*unit, dy, end), dlim);
      }
      if (returns.count || returns.bound2) {
        for (; x < w; x++) {
          double dx = ((double)x - hw) * unit;
          double c = eval_returns(&returns, kind, dx, dy, end, ref, ref_last, zero, zlast);
          dst_row[x] = clamp_limit_count(checked_count(c, kind, dx, dy, end), dlim);
        }
      }
      if (mandel) {
        for (; x + 7 < w; x += 8) {
          double dxs[8] = {
            ((double)x - hw) * unit, ((double)(x + 1) - hw) * unit,
            ((double)(x + 2) - hw) * unit, ((double)(x + 3) - hw) * unit,
            ((double)(x + 4) - hw) * unit, ((double)(x + 5) - hw) * unit,
            ((double)(x + 6) - hw) * unit, ((double)(x + 7) - hw) * unit
          };
          double counts[8];
          eval_deep_8_m1(dxs, dy, start, safe_end, end, a, b, &setup.series, ref, ref_last, zero, zlast, counts);
          if (__builtin_expect(cancelled, 0) && retry_orbit) {
            for (int j = 0; j < 8; j++) counts[j] = retry_count(kind, dxs[j], dy, end);
            cancelled = 0;
          }
          for (int j = 0; j < 8; j++) dst_row[x + j] = clamp_limit_count(counts[j], dlim);
        }
        for (; x < w; x++) {
          double dx = ((double)x - hw) * unit;
          double lx = a * dx - b * dy, ly = a * dy + b * dx;
          if (setup.series.scale) series_point(&setup.series, dx, dy, &lx, &ly);
          double cnt;
          if (start == ref_last) {
            double u = ref[start << 1] + lx, v = ref[(start << 1) + 1] + ly, r = u * u + v * v;
            cnt = (r >= 256.0) ? k_smooth(start, r) : deep_scalar_m1(u, v, dx, dy, 0, start + 1, end, zero, zlast, zero, zlast);
          } else {
            cnt = deep_scalar_m1(lx, ly, dx, dy, start, start + 1, end, ref, ref_last, zero, zlast);
          }
          dst_row[x] = clamp_limit_count(checked_count(cnt, kind, dx, dy, end), dlim);
        }
      } else {
        for (; x + 7 < w; x += 8) {
          double dxs[8] = {
            ((double)x - hw) * unit, ((double)(x + 1) - hw) * unit,
            ((double)(x + 2) - hw) * unit, ((double)(x + 3) - hw) * unit,
            ((double)(x + 4) - hw) * unit, ((double)(x + 5) - hw) * unit,
            ((double)(x + 6) - hw) * unit, ((double)(x + 7) - hw) * unit
          };
          double counts[8];
          eval_deep_8_m0(dxs, dy, start, safe_end, end, a, b, &setup.series, ref, ref_last, zero, zlast, counts);
          if (__builtin_expect(cancelled, 0) && retry_orbit) {
            for (int j = 0; j < 8; j++) counts[j] = retry_count(kind, dxs[j], dy, end);
            cancelled = 0;
          }
          for (int j = 0; j < 8; j++) dst_row[x + j] = clamp_limit_count(counts[j], dlim);
        }
        for (; x < w; x++) {
          double dx = ((double)x - hw) * unit;
          double lx = a * dx - b * dy, ly = a * dy + b * dx;
          if (setup.series.scale) series_point(&setup.series, dx, dy, &lx, &ly);
          double cnt;
          if (start == ref_last) {
            double u = ref[start << 1] + lx, v = ref[(start << 1) + 1] + ly, r = u * u + v * v;
            cnt = (r >= 256.0) ? k_smooth(start, r) : deep_scalar_m0(u, v, 0, start + 1, end, zero, zlast, zero, zlast);
          } else {
            cnt = deep_scalar_m0(lx, ly, start, start + 1, end, ref, ref_last, zero, zlast);
          }
          dst_row[x] = clamp_limit_count(checked_count(cnt, kind, dx, dy, end), dlim);
        }
      }
      if (retry_orbit && k_fabs(centre_x) <= radius && (kind == 0 || kind >= 3)) {
        int col = (int)k_rint(hw - centre_x/unit);
        double dx = (col-hw)*unit;
        if (col >= 0 && col < w && near_imag_axis(kind, dx))
          dst_row[col] = clamp_limit_count(retry_count(kind, dx, dy, end), dlim);
      }
      if (ry > 0) {
        const double* prev = ry > first + 1 ? (ring + ((ry + 1) % 3) * w) : (const double*)0;
        const double* cur = ring + ((ry - 1) % 3) * w;
        shade_row_const_wave(out + (((ry - 1) * w) << 2), cur, prev, dst_row, w, y0 + ry - 1, pal, wave);
      }
    }
    if (bottom && rows > 0) {
      int last = rows - 1;
      const double* prev = last > first ? (ring + ((last + 2) % 3) * w) : (const double*)0;
      const double* cur = ring + (last % 3) * w;
      shade_row_const_wave(out + ((last * w) << 2), cur, prev, (const double*)0, w, y0 + last, pal, wave);
    }
    out += (rows * w) << 2;
  }
}

EXPORT void eval_deep_escape_points(
  const double* pts, int n_pts, double radius,
  int kind, int end,
  const double* ref, int ref_last, const double* zero, int zlast,
  double* out_counts
) {
  prepare_view(kind, ref, ref_last, end, radius);
  cancelled = 0;
  if (returns.count || returns.bound2) {
    for (int i = 0; i < n_pts; i++) {
      double dx = pts[2*i], dy = pts[2*i+1];
      double c = eval_returns(&returns, kind, dx, dy, end, ref, ref_last, zero, zlast);
      cancelled |= near_real_axis(kind, dy) || near_imag_axis(kind, dx);
      out_counts[i] = checked_count(c, kind, dx, dy, end);
    }
    return;
  }
  if (kind >= 3) {
    int i = 0;
    while (i < n_pts) {
      double dy = pts[(i << 1) + 1];
      int run = 1;
      while (i + run < n_pts && run < 8 && pts[((i + run) << 1) + 1] == dy) run++;
      int start, safe_end;
      FoldRow row;
      deep_row_refine_folded(&setup, dy, radius, end, ref, ref_last, &row, &start, &safe_end);
      if (run == 8) {
        double dxs[8];
        for (int j = 0; j < 8; j++) dxs[j] = pts[(i + j) << 1];
        double counts[8];
        if (kind == 4) eval_deep_folded_8_tricorn(dxs, dy, start, safe_end, end, &row, ref, ref_last, counts);
        else           eval_deep_folded_8_ship(dxs, dy, start, safe_end, end, &row, ref, ref_last, counts);
        for (int j = 0; j < 8; j++) out_counts[i + j] = counts[j];
      } else {
        for (int j = 0; j < run; j++) {
          double dx = pts[(i + j) << 1];
          Complex z = folded_point(&row, dx);
          double lx = z.x, ly = z.y;
          if (ref_last == 1) {
            double u = ref[2] + lx, v = ref[3] + ly, r = u * u + v * v;
            out_counts[i + j] = (r >= 256.0) ? k_smooth(1, r)
              : (kind == 4 ? deep_folded_scalar_tricorn(u, v, dx, dy, 0, start + 1, end, ref, ref_last)
                           : deep_folded_scalar_ship(u, v, dx, dy, 0, start + 1, end, ref, ref_last));
          } else {
            out_counts[i + j] = (kind == 4 ? deep_folded_scalar_tricorn(lx, ly, dx, dy, start, start + 1, end, ref, ref_last)
                                           : deep_folded_scalar_ship(lx, ly, dx, dy, start, start + 1, end, ref, ref_last));
          }
        }
      }
      for (int k = i; k < i+run; k++) cancelled |= near_imag_axis(kind, pts[2*k]);
      if ((cancelled || near_real_axis(kind, dy)) && retry_orbit) {
        for (int k = i; k < i+run; k++) out_counts[k] = retry_count(kind, pts[2*k], dy, end);
        cancelled = 0;
      }
      i += run;
    }
    return;
  }
  int mandel = (kind == 0);
  int start = setup.start, safe_end = setup.safe_end;
  double a = setup.a, b = setup.b;
  int i = 0;
  while (i < n_pts) {
    double dy = pts[(i << 1) + 1];
    int run = 1;
    while (i + run < n_pts && run < 8 && pts[((i + run) << 1) + 1] == dy) run++;
    if (run == 8) {
      double dxs[8];
      for (int j = 0; j < 8; j++) dxs[j] = pts[(i + j) << 1];
      double counts[8];
      if (mandel) eval_deep_8_m1(dxs, dy, start, safe_end, end, a, b, &setup.series, ref, ref_last, zero, zlast, counts);
      else        eval_deep_8_m0(dxs, dy, start, safe_end, end, a, b, &setup.series, ref, ref_last, zero, zlast, counts);
      for (int j = 0; j < 8; j++) out_counts[i + j] = counts[j];
    } else {
      for (int j = 0; j < run; j++) {
        double dx = pts[(i + j) << 1];
        double lx = a * dx - b * dy, ly = a * dy + b * dx;
        if (setup.series.scale) series_point(&setup.series, dx, dy, &lx, &ly);
        if (start == ref_last) {
          double u = ref[start << 1] + lx, v = ref[(start << 1) + 1] + ly, r = u * u + v * v;
          out_counts[i + j] = (r >= 256.0) ? k_smooth(start, r)
            : (mandel ? deep_scalar_m1(u, v, dx, dy, 0, start + 1, end, zero, zlast, zero, zlast)
                      : deep_scalar_m0(u, v, 0, start + 1, end, zero, zlast, zero, zlast));
        } else {
          out_counts[i + j] = mandel
            ? deep_scalar_m1(lx, ly, dx, dy, start, start + 1, end, ref, ref_last, zero, zlast)
            : deep_scalar_m0(lx, ly, start, start + 1, end, ref, ref_last, zero, zlast);
        }
      }
    }
    for (int k = i; k < i+run; k++) cancelled |= near_imag_axis(kind, pts[2*k]);
    if ((cancelled || near_real_axis(kind, dy)) && retry_orbit) {
      for (int k = i; k < i+run; k++) out_counts[k] = retry_count(kind, pts[2*k], dy, end);
      cancelled = 0;
    }
    i += run;
  }
}

EXPORT void render_deep_escape_bands(
  uint8_t* pxs, double* ring, int w, int full_h, double unit, double radius,
  int kind, int limit, int end,
  const double* ref, int ref_last, const double* zero, int zlast,
  const float* pal, double wave,
  const uint32_t* band_desc, int num_bands
) {
  render_deep_escape_impl(pxs, ring, w, (double)full_h * 0.5, unit, radius, kind, limit, end, ref, ref_last, zero, zlast, pal, wave, band_desc, num_bands);
}

// Entry point for deep escape-time rendering (computes linear prefix skip + full frame + band-limited shade).
EXPORT void render_deep_escape(
  uint8_t* pxs, double* ring, int w, int h, double unit, double radius,
  int kind, int limit, int end,
  const double* ref, int ref_last, const double* zero, int zlast,
  const float* pal, double wave, double origin_y
) {
  uint32_t desc[2] = { 0u, (uint32_t)h };
  render_deep_escape_impl(pxs, ring, w, origin_y, unit, radius, kind, limit, end, ref, ref_last, zero, zlast, pal, wave, desc, 1);
}

// Fast background-only fill when deep Mandelbrot disk is completely inside radius 1/4.
EXPORT void fill_deep_interior(uint8_t* pxs, int w, int h, double wave) {
  for (int y = 0; y < h; y++) {
    uint8_t* row = pxs + ((y * w) << 2);
    for (int x = 0; x < w; x++) {
      double base = 2.0 + 10.0 * k_grain(x, y) + wave;
      *(uint32_t*)(row + (x << 2)) = pack_rgba_f64(base, base + 3.0, base + 10.0);
    }
  }
}
