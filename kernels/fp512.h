// ---------- 512-bit Fixed-Point (448 fractional bits) Reference Orbit ----------
// Represents signed two's-complement numbers in 16 x uint32_t limbs (little-endian):
// limbs 0..13 = fractional bits 0..447, limbs 14..15 = signed integer bits 448..511.

static inline int fp512_abs(const uint32_t a[16], uint32_t mag[16]) {
  int neg = (int)(a[15] >> 31);
  if (!neg) {
    for (int i = 0; i < 16; i++) mag[i] = a[i];
    return 0;
  }
  uint64_t carry = 1;
  for (int i = 0; i < 16; i++) {
    uint64_t v = (uint64_t)(~a[i]) + carry;
    mag[i] = (uint32_t)v;
    carry = v >> 32;
  }
  return 1;
}

static inline void fp512_neg(uint32_t a[16]) {
  uint64_t carry = 1;
  for (int i = 0; i < 16; i++) {
    uint64_t v = (uint64_t)(~a[i]) + carry;
    a[i] = (uint32_t)v;
    carry = v >> 32;
  }
}

static inline void fp512_add(uint32_t dst[16], const uint32_t a[16], const uint32_t b[16]) {
  uint64_t carry = 0;
  for (int i = 0; i < 16; i++) {
    uint64_t v = (uint64_t)a[i] + (uint64_t)b[i] + carry;
    dst[i] = (uint32_t)v;
    carry = v >> 32;
  }
}

// Convert signed 512-bit fixed-point (448 frac bits) to exact IEEE-754 double.
static inline double fp512_to_double(const uint32_t a[16]) {
  uint32_t m[16];
  int neg = fp512_abs(a, m);
  int top = 15;
  while (top >= 0 && m[top] == 0) top--;
  if (top < 0) return 0.0;

  // Build 64-bit normalized significand with bit 63 set
  int lz = __builtin_clz(m[top]);
  int msb_bit = top * 32 + (31 - lz); // bit position of MSB (bit 448 = 1.0)
  int exp = msb_bit - 448;

  uint64_t hi = ((uint64_t)m[top]) << (32 + lz);
  if (top >= 1) {
    hi |= ((uint64_t)m[top - 1]) << lz;
  }
  uint32_t rem_word = 0;
  int sticky_top = top - 2;
  if (lz > 0 && top >= 2) {
    hi |= ((uint64_t)m[top - 2]) >> (32 - lz);
    rem_word = m[top - 2] << lz;
    sticky_top = top - 3;
  } else if (lz == 0 && top >= 2) {
    rem_word = m[top - 2];
    sticky_top = top - 3;
  }

  // Round 64-bit `hi` (bit 63 = 1) to 53-bit significand (bits 63..11)
  uint64_t sig = hi >> 11; // 53 bits, bit 52 set
  uint64_t round_bits = hi & 0x7ffull;
  uint64_t sticky = rem_word;
  for (int i = sticky_top; i >= 0; i--) sticky |= m[i];

  // Round to nearest, ties to even
  if (round_bits > 0x400ull || (round_bits == 0x400ull && (sticky != 0 || (sig & 1ull)))) {
    sig++;
    if (sig == (1ull << 53)) {
      sig >>= 1;
      exp++;
    }
  }

  union { double d; uint64_t u; } out;
  int biased = exp + 1023;
  if (biased <= 0) return 0.0;
  out.u = ((uint64_t)neg << 63) | ((uint64_t)biased << 52) | (sig & 0x000fffffffffffffull);
  return out.d;
}

// Square 15-limb unsigned integer (|x| < 16 => limb 15 is 0) into 30 limbs.
static inline void u480_sqr(const uint32_t a[15], uint32_t out[30]) {
  uint64_t acc[30];
  for (int i = 0; i < 30; i++) acc[i] = 0;

  // Off-diagonal products (will be doubled)
  for (int i = 0; i < 15; i++) {
    uint64_t ai = a[i];
    if (ai == 0) continue;
    uint64_t carry = 0;
    for (int j = i + 1; j < 15; j++) {
      uint64_t prod = ai * (uint64_t)a[j] + acc[i + j] + carry;
      acc[i + j] = prod & 0xffffffffull;
      carry = prod >> 32;
    }
    acc[i + 15] += carry;
  }
  // Double off-diagonal and add diagonal squares
  uint64_t carry = 0;
  for (int i = 0; i < 30; i++) {
    uint64_t v = (acc[i] << 1) + carry;
    // A full diagonal square plus the doubled cross term can need 65 bits.
    uint64_t ai = (i & 1) ? 0 : a[i >> 1];
    uint64_t square = ai * ai;
    v += (uint32_t)square;
    out[i] = (uint32_t)v;
    carry = (square >> 32) + (v >> 32);
  }
}

// Multiply two 15-limb unsigned integers into 30 limbs.
static inline void u480_mul(const uint32_t a[15], const uint32_t b[15], uint32_t out[30]) {
  for (int i = 0; i < 30; i++) out[i] = 0;
  for (int i = 0; i < 15; i++) {
    uint64_t ai = a[i];
    if (ai == 0) continue;
    uint64_t carry = 0;
    for (int j = 0; j < 15; j++) {
      uint64_t prod = ai * (uint64_t)b[j] + (uint64_t)out[i + j] + carry;
      out[i + j] = (uint32_t)prod;
      carry = prod >> 32;
    }
    out[i + 15] = (uint32_t)carry;
  }
}

// Exact signed arithmetic shift right by 448 bits (14 limbs) of a signed magnitude (neg, mag[30]).
static inline void signed_u960_shr448(int neg, const uint32_t mag[30], uint32_t dst[16]) {
  if (!neg) {
    for (int i = 0; i < 16; i++) dst[i] = mag[i + 14];
  } else {
    uint32_t low_or = 0;
    for (int i = 0; i < 14; i++) low_or |= mag[i];
    uint64_t carry = (low_or != 0) ? 1 : 0;
    for (int i = 0; i < 16; i++) {
      uint64_t v = (uint64_t)mag[i + 14] + carry;
      dst[i] = (uint32_t)v;
      carry = v >> 32;
    }
    fp512_neg(dst);
  }
}

// A worker owns one reference pair. Replacing either orbit invalidates
// any prefix or return map derived from its previous contents.
static int reuse_setup;

// Preserve the rounding residual for the start of the worker's Ship
// reference. A full-precision retry writes to scratch and must leave
// this cache alone. Periodic fills may stop early, hence ship_low_end.
enum { SHIP_CACHE = 2048 };
static double ship_low[2*(SHIP_CACHE+1)];
static int ship_low_end;
static double* retry_orbit;
static void add_displacement(uint32_t* p, double delta);
static double residual(const uint32_t* p, double hi) {
  uint32_t t[16];
  for (int i = 0; i < 16; i++) t[i] = p[i];
  add_displacement(t, -hi);
  return fp512_to_double(t);
}

// Resumable exact 448-bit fixed-point reference orbit into interleaved `out[2*(end+1)]`.
// State `st[100]`: x[0..15], y[16..31], cr[32..47], ci[48..63], ox[64..79], oy[80..95],
// power[96], lam[97], period[98], escape index + 1[99].
// Returns `last` index.
EXPORT int compute_deep_orbit_resumable(
  int kind, uint32_t* st, int start_n, int end, double* out
) {
  if (!start_n) {
    reuse_setup = 0;
    if (out != retry_orbit) ship_low_end = 0;
  }
  if (start_n > 0) {
    if (st[99]) return (int)st[99] - 1;
    int per = (int)st[98];
    if (per > 0) {
      for (int k = start_n + 1; k <= end; k++) {
        int src = k - per;
        out[k << 1] = out[src << 1];
        out[(k << 1) + 1] = out[(src << 1) + 1];
      }
      return end;
    }
  }
  uint32_t x[16], y[16], cr[16], ci[16], ox[16], oy[16];
  for (int i = 0; i < 16; i++) {
    x[i] = st[i];
    y[i] = st[16 + i];
    cr[i] = st[32 + i];
    ci[i] = st[48 + i];
    ox[i] = (start_n == 0) ? x[i] : st[64 + i];
    oy[i] = (start_n == 0) ? y[i] : st[80 + i];
  }
  int power = (start_n == 0) ? 1 : (int)st[96];
  int lam = (start_n == 0) ? 0 : (int)st[97];
  if (start_n == 0) {
    st[98] = 0u;
    st[99] = 0u;
    double u0 = fp512_to_double(x), v0 = fp512_to_double(y);
    out[0] = u0; out[1] = v0;
    if (end == 0 || u0 * u0 + v0 * v0 >= 256.0) {
      if (u0 * u0 + v0 * v0 >= 256.0) st[99] = 1u;
      return 0;
    }
  }

  for (int n = start_n; n < end; n++) {
    uint32_t mx[16], my[16];
    int sx = fp512_abs(x, mx);
    int sy = fp512_abs(y, my);

    uint32_t xx[30], yy[30], xy[30];
    u480_sqr(mx, xx);
    u480_sqr(my, yy);
    u480_mul(mx, my, xy);

    int cmp = 0;
    for (int i = 29; i >= 0; i--) {
      if (xx[i] != yy[i]) { cmp = (xx[i] > yy[i]) ? 1 : -1; break; }
    }
    uint32_t diff[30];
    int diff_neg = 0;
    if (cmp >= 0) {
      int64_t borrow = 0;
      for (int i = 0; i < 30; i++) {
        int64_t d = (int64_t)xx[i] - (int64_t)yy[i] - borrow;
        if (d < 0) { d += 0x100000000ll; borrow = 1; } else { borrow = 0; }
        diff[i] = (uint32_t)d;
      }
      diff_neg = 0;
    } else {
      int64_t borrow = 0;
      for (int i = 0; i < 30; i++) {
        int64_t d = (int64_t)yy[i] - (int64_t)xx[i] - borrow;
        if (d < 0) { d += 0x100000000ll; borrow = 1; } else { borrow = 0; }
        diff[i] = (uint32_t)d;
      }
      diff_neg = 1;
    }
    uint32_t next_x[16];
    signed_u960_shr448(diff_neg, diff, next_x);
    fp512_add(next_x, next_x, cr);

    uint32_t two_xy[30];
    uint32_t c2 = 0, nonzero = 0;
    for (int i = 0; i < 30; i++) {
      uint32_t w = xy[i];
      nonzero |= w;
      two_xy[i] = (w << 1) | c2;
      c2 = w >> 31;
    }
    int prod_neg = (nonzero != 0) ? (sx ^ sy) : 0;
    if (kind == 4) {
      if (nonzero != 0) prod_neg ^= 1;
    } else if (kind == 3) {
      prod_neg = 0;
    }
    uint32_t next_y[16];
    signed_u960_shr448(prod_neg, two_xy, next_y);
    fp512_add(next_y, next_y, ci);

    for (int i = 0; i < 16; i++) {
      x[i] = next_x[i];
      y[i] = next_y[i];
    }

    int nn = n + 1;
    double u = fp512_to_double(x);
    double v = fp512_to_double(y);
    if (kind == 3 && nn <= SHIP_CACHE && out != retry_orbit) {
      ship_low[2*nn] = residual(x, u);
      ship_low[2*nn+1] = residual(y, v);
      ship_low_end = nn;
    }
    out[nn << 1] = u;
    out[(nn << 1) + 1] = v;
    if (u * u + v * v >= 256.0) {
      st[99] = (uint32_t)nn + 1;
      return nn;
    }

    lam++;
    if (__builtin_expect(x[14] == ox[14] && y[14] == oy[14] && x[0] == ox[0] && y[0] == oy[0], 0)) {
      int eq = 1;
      for (int i = 1; i < 16; i++) {
        if (x[i] != ox[i] || y[i] != oy[i]) { eq = 0; break; }
      }
      if (eq) {
        st[98] = (uint32_t)lam;
        for (int k = nn + 1; k <= end; k++) {
          int src = k - lam;
          out[k << 1] = out[src << 1];
          out[(k << 1) + 1] = out[(src << 1) + 1];
        }
        return end;
      }
    }
    if (lam == power) {
      for (int i = 0; i < 16; i++) { ox[i] = x[i]; oy[i] = y[i]; }
      if (power < 4096) power <<= 1;
      lam = 0;
    }
  }
  for (int i = 0; i < 16; i++) {
    st[i] = x[i]; st[16 + i] = y[i];
    st[64 + i] = ox[i]; st[80 + i] = oy[i];
  }
  st[96] = (uint32_t)power;
  st[97] = (uint32_t)lam;
  return end;
}

EXPORT int compute_deep_orbit(
  int kind, const uint32_t* x0_in, const uint32_t* y0_in,
  const uint32_t* cr_in, const uint32_t* ci_in,
  int end, double* out
) {
  uint32_t st[100];
  for (int i = 0; i < 16; i++) {
    st[i] = x0_in[i];
    st[16 + i] = y0_in[i];
    st[32 + i] = cr_in[i];
    st[48 + i] = ci_in[i];
  }
  return compute_deep_orbit_resumable(kind, st, 0, end, out);
}

// A rebase to a rounded near-zero sum cannot recover cancelled bits.
// Retry the original pixel from its fixed-point coordinates, before shading.
static uint32_t retry_origin[64];
static double centre_x, centre_y;
static int cancelled;

EXPORT void set_deep_origin(int kind, const uint32_t* state, double* scratch) {
  for (int i = 0; i < 64; i++) retry_origin[i] = state[i];
  const uint32_t* centre = state + (kind == 1 || kind == 2 ? 0 : 32);
  centre_x = fp512_to_double(centre);
  centre_y = fp512_to_double(centre+16);
  retry_orbit = scratch;
}

// Add round(delta * 2^448) without first rounding the camera to binary64.
static void add_displacement(uint32_t* p, double delta) {
  if (delta == 0) return;
  union { double d; uint64_t bits; } value = { k_fabs(delta) };
  int shift = (int)(value.bits >> 52) - 1023 + 448 - 52;
  if (shift < -53 || shift >= 512) return;
  uint64_t sig = (1ull << 52) | (value.bits & ((1ull << 52)-1));
  if (shift < 0) {
    sig = (sig + (1ull << (-shift-1)) - (delta < 0)) >> -shift;
    shift = 0;
  }
  uint32_t d[16] = {0};
  int i = shift >> 5, b = shift & 31;
  d[i] = (uint32_t)(sig << b);
  if (i+1 < 16) d[i+1] = (uint32_t)(sig >> (32-b));
  if (b && i+2 < 16) d[i+2] = (uint32_t)(sig >> (64-b));
  if (delta < 0) fp512_neg(d);
  fp512_add(p, p, d);
}

static int near_real_axis(int kind, double dy) {
  return (kind == 0 || kind >= 3) && k_fabs(centre_y + dy) <= 1e-11 * k_fabs(dy);
}

static int near_imag_axis(int kind, double dx) {
  return (kind == 0 || kind >= 3) && k_fabs(centre_x + dx) <= 1e-11 * k_fabs(dx);
}

static __attribute__((noinline)) double retry_count(int kind, double dx, double dy, int end) {
  uint32_t args[64];
  for (int i = 0; i < 64; i++) args[i] = retry_origin[i];
  int parameter = kind == 0 || kind >= 3;
  uint32_t* px = args + (parameter ? 32 : 0);
  add_displacement(px, dx);
  add_displacement(px+16, dy);
  if (parameter) {
    uint32_t imag = 0, low = 0;
    for (int i = 0; i < 16; i++) imag |= px[16+i];
    for (int i = 0; i < 13; i++) low |= px[i];
    // Real c in [-2,1/4] stays real and bounded for all three maps.
    int64_t whole = (int64_t)(((uint64_t)px[15] << 32) | px[14]);
    if (!imag && whole == -3) {
      // Just outside the real tip use the exact local reference c = -2.
      // For c = -2-t, z2 = 2 + 3t + t² and subsequent deltas grow
      // monotonically. Subtract the tip on the fixed grid before rounding.
      px[14] += 2;
      double t = -fp512_to_double(px), d = t * (3+t);
      for (int i = 2; i <= end; i++) {
        if (d >= 14) return k_smooth(i, (2+d)*(2+d));
        d = d*(4+d) - t;
      }
      return -2;
    }
    if (!imag && whole >= -2 && (whole < 0 || (whole == 0 &&
        (px[13] < 0x40000000u || (px[13] == 0x40000000u && !low))))) return -1;
  }
  int n = compute_deep_orbit(kind, args, args+16, args+32, args+48, end, retry_orbit);
  double u = retry_orbit[2*n], v = retry_orbit[2*n+1], r = u*u + v*v;
  return r >= 256 ? k_smooth(n, r) : -2;
}

static inline void watch_rebase(v128_t r, v128_t delta2) {
  cancelled |= wasm_v128_any_true(wasm_f64x2_lt(r, wasm_f64x2_mul(delta2, wasm_f64x2_splat(1e-20))));
}
