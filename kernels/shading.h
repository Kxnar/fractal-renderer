// ---------- Band-Limited Shading (matches test/shade-reference.cjs) ----------

// Pairs sharing a phase use a single index. The three fast fades are
// functions of slope alone; the two slow ones depend on slope / sqrt(count).
typedef struct { float first, second; } Waves;
typedef struct { float sharp, fast, density; } Fades;
static Waves fast_wave[1025], slow_fade[1025];
static Fades fade[1025];
static float cosine[1025], brightness[1025];
static int shade_ready;

static void ensure_shade_tables(void) {
  if (shade_ready) return;
  const double pi = 3.14159265358979323846;
  for (int i = 0; i <= 1024; i++) {
    double phase = (pi / 512) * i;
    double h = .5 + .5 * k_cos(phase), h2 = h*h, h4 = h2*h2;
    fast_wave[i] = (Waves){.085*k_cos(2*phase), .23*h4*h4*h4*h2};
    cosine[i] = k_cos(phase);
    double t = -.175 * (i/64.) * (i/64.);
    fade[i] = (Fades){k_exp(t*pi*pi), k_exp(t*4*pi*pi), k_exp(t*.55*.55)};
    t *= .25 * 1.41 * 1.41;
    slow_fade[i] = (Waves){k_exp(t), k_exp(t*2.8*2.8)};
    brightness[i] = 1 - k_exp(-.135*i/8.);
  }
  shade_ready = 1;
}

static inline double k_fract(double v) {
  return v - __builtin_floor(v);
}

static inline double k_grain(int x, int y) {
  return k_fract(52.982 * k_fract((double)x * 0.06711 + (double)y * 0.005837));
}

static inline double mix_wave(double a, double b, double t) {
  return a + (b-a)*t;
}

static inline double cos_tbl(double angle) {
  // Add one turn so the small negative angles near count zero truncate down.
  double pos = 1024 + angle * (512 / 3.14159265358979323846);
  int i = (int)pos & 1023;
  return mix_wave(cosine[i], cosine[i+1], pos - __builtin_floor(pos));
}

EXPORT void build_newton_table(
  const float* lutR, const float* lutG, const float* lutB, float* nTbl
) {
  for (int n = 0; n < 40; n++) {
    double val = 0.5 + 0.5 * k_cos((double)n * 1.33);
    if (val < 0.0) val = 0.0;
    else if (val > 1.0) val = 1.0;
    int ci = (int)(val * 1023.0 + 0.5);
    double lv = (double)(n + 1) * 0.084;
    if (lv > 1.0) lv = 1.0;
    float r = (float)((double)lutR[ci] * lv);
    float g = (float)((double)lutG[ci] * lv);
    float b = (float)((double)lutB[ci] * lv);
    nTbl[(n << 2) + 0] = r; nTbl[(n << 2) + 1] = g;         nTbl[(n << 2) + 2] = b;         nTbl[(n << 2) + 3] = 0.0f;
    nTbl[((40 + n) << 2) + 0] = r; nTbl[((40 + n) << 2) + 1] = g * 0.47f; nTbl[((40 + n) << 2) + 2] = b;         nTbl[((40 + n) << 2) + 3] = 0.0f;
    nTbl[((80 + n) << 2) + 0] = r; nTbl[((80 + n) << 2) + 1] = g;         nTbl[((80 + n) << 2) + 2] = b * 1.75f; nTbl[((80 + n) << 2) + 3] = 0.0f;
  }
  // Index 120 is the uncoloured background for poles and unresolved pixels.
  for (int i = 0; i < 4; i++) nTbl[120*4+i] = 0;
}

// ---------- Shading Helpers ----------

static inline uint32_t xorshift32(uint32_t s) {
  s ^= s << 13;
  s ^= s >> 17;
  s ^= s << 5;
  return s;
}

static inline uint32_t pack_rgba_f64(double r, double g, double b) {
  const v128_t v0 = wasm_f64x2_const(0.0, 0.0);
  const v128_t v255 = wasm_f64x2_splat(255.0);
  v128_t rg = wasm_f64x2_pmin(wasm_f64x2_pmax(wasm_f64x2_nearest(wasm_f64x2_make(r, g)), v0), v255);
  v128_t rgi = wasm_i32x4_trunc_sat_f64x2_zero(rg);
  uint32_t ur = (uint32_t)wasm_i32x4_extract_lane(rgi, 0);
  uint32_t ug = (uint32_t)wasm_i32x4_extract_lane(rgi, 1);
  double bc = k_rint(b);
  uint32_t ub = !(bc > 0.0) ? 0u : (bc >= 255.0 ? 255u : (uint32_t)(int)bc);
  return ur | (ug << 8) | (ub << 16) | 0xff000000u;
}

static inline void shade_pixel_bl(
  uint8_t* dst, double count, double slope, const float* pal, int x, int y, double wave
) {
  double base = 2.0 + 10.0 * k_grain(x, y) + wave;
  if (__builtin_expect(count < 0.0, 0)) {
    *(uint32_t*)dst = pack_rgba_f64(base, base + 3.0, base + 10.0);
    return;
  }
  double root = k_sqrt(count > .01 ? count : .01), angle = 2.82*root - .18;
  double pos = count * 512;
  int i = (int)pos & 1023;
  double t = pos - __builtin_floor(pos);
  double ripple = mix_wave(fast_wave[i].first, fast_wave[i+1].first, t);
  double line = mix_wave(fast_wave[i].second, fast_wave[i+1].second, t);

  pos = __builtin_wasm_min_f64(slope*64, 1023.);
  i = (int)pos; t = pos - i;
  double sharp = mix_wave(fade[i].sharp, fade[i+1].sharp, t);
  double fast = mix_wave(fade[i].fast, fade[i+1].fast, t);
  // The first palette colour's fourth lane holds the preview pixel scale (zero at full size).
  if (pal[3] > 0) {
    pos = __builtin_wasm_min_f64(slope * pal[3] * 64, 1023.);
    i = (int)pos; t = pos - i;
  }
  double density = mix_wave(fade[i].density, fade[i+1].density, t);
  pos = __builtin_wasm_min_f64(slope*128/root, 1023.);
  i = (int)pos; t = pos - i;
  double slow = mix_wave(slow_fade[i].first, slow_fade[i+1].first, t);
  double slow28 = mix_wave(slow_fade[i].second, slow_fade[i+1].second, t);

  double value = .4343735 + .34*cos_tbl(angle)*slow + .17*cos_tbl(2.8*angle)*slow28
    + ripple*fast + (line-.0343735)*sharp;
  value = 4 * __builtin_wasm_max_f64(0, __builtin_wasm_min_f64(1, value));
  pos = __builtin_wasm_min_f64(count*8, 1023.);
  i = (int)pos;
  double level = mix_wave(brightness[i], brightness[i+1], pos-i) * (.25 + .75*density);
  int k = (int)value;
  if (k > 3) k = 3;
  t = value - (double)k;
  const float* p0 = pal + (k << 2);
  const float* p1 = p0 + 4;
  v128_t lo = wasm_v128_load(p0), hi = wasm_v128_load(p1);
  v128_t ink = wasm_f32x4_add(lo, wasm_f32x4_mul(wasm_f32x4_sub(hi, lo), wasm_f32x4_splat(t)));
  v128_t ground = wasm_f32x4_add(wasm_f32x4_splat(base), wasm_f32x4_const(0,3,10,256));
  v128_t rgb = wasm_f32x4_add(ground, wasm_f32x4_mul(ink, wasm_f32x4_splat(level)));
  v128_t rounded = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_nearest(rgb));
  v128_t short_rgb = wasm_i16x8_narrow_i32x4(rounded,rounded);
  wasm_v128_store32_lane(dst, wasm_u8x16_narrow_i16x8(short_rgb,short_rgb), 0);
}

static inline double slope_step(double c, double nb) {
  if (nb < 0.0) return 40.0;
  double d = k_fabs(nb - c);
  return d < 40.0 ? d : 40.0;
}

static void shade_row_const_wave(
  uint8_t* dst, const double* cur, const double* prev, const double* next,
  int w, int y, const float* pal, double wave
) {
  for (int x = 0; x < w; x++) {
    double c = cur[x];
    double slope = 0.0;
    if (c >= 0.0) {
      double sum = 0.0;
      int cnt = 0;
      if (x > 0) { sum += slope_step(c, cur[x - 1]); cnt++; }
      if (x + 1 < w) { sum += slope_step(c, cur[x + 1]); cnt++; }
      if (prev) { sum += slope_step(c, prev[x]); cnt++; }
      if (next) { sum += slope_step(c, next[x]); cnt++; }
      if (cnt > 0) slope = sum / (double)cnt;
    }
    shade_pixel_bl(dst + (x << 2), c, slope, pal, x, y, wave);
  }
}

static void shade_row_shallow_wave(
  uint8_t* dst, const double* cur, const double* prev, const double* next,
  int w, int y, const float* pal, double cx, double hw, double py8, double unit
) {
  int sinStep = unit < 0.015 ? 4 : 1;
  if (sinStep == 1) {
    for (int x = 0; x < w; x++) {
      double c = cur[x];
      double slope = 0.0;
      if (c >= 0.0) {
        double sum = 0.0; int cnt = 0;
        if (x > 0) { sum += slope_step(c, cur[x - 1]); cnt++; }
        if (x + 1 < w) { sum += slope_step(c, cur[x + 1]); cnt++; }
        if (prev) { sum += slope_step(c, prev[x]); cnt++; }
        if (next) { sum += slope_step(c, next[x]); cnt++; }
        if (cnt > 0) slope = sum / (double)cnt;
      }
      double px = cx + ((double)x - hw) * unit;
      double wave = 3.0 * k_sin(px * 7.0 + k_sin(py8 + px));
      shade_pixel_bl(dst + (x << 2), c, slope, pal, x, y, wave);
    }
    return;
  }
  double px0 = cx - hw * unit;
  double w0 = 3.0 * k_sin(px0 * 7.0 + k_sin(py8 + px0));
  for (int x = 0; x < w; ) {
    int nx = x + 4 < w ? x + 4 : w;
    double px1 = cx + ((double)nx - hw) * unit;
    double w1 = 3.0 * k_sin(px1 * 7.0 + k_sin(py8 + px1));
    double dw = (w1 - w0) / (double)(nx - x);
    double wave = w0;
    for (; x < nx; x++, wave += dw) {
      double c = cur[x];
      double slope = 0.0;
      if (c >= 0.0) {
        double sum = 0.0; int cnt = 0;
        if (x > 0) { sum += slope_step(c, cur[x - 1]); cnt++; }
        if (x + 1 < w) { sum += slope_step(c, cur[x + 1]); cnt++; }
        if (prev) { sum += slope_step(c, prev[x]); cnt++; }
        if (next) { sum += slope_step(c, next[x]); cnt++; }
        if (cnt > 0) slope = sum / (double)cnt;
      }
      shade_pixel_bl(dst + (x << 2), c, slope, pal, x, y, wave);
    }
    w0 = w1;
  }
}

EXPORT void shade_counts_bl(
  uint8_t* pxs, const double* counts, int w, int h, int y0,
  const float* pal, double cx, double cy, double unit, double full_hh,
  int preview, int is_deep, double deep_wave
) {
  ensure_shade_tables();
  double hw = (double)w * 0.5;
  for (int ry = 0; ry < h; ry++) {
    const double* cur = counts + ry * w;
    const double* prev = ry > 0 ? (cur - w) : (const double*)0;
    const double* next = ry + 1 < h ? (cur + w) : (const double*)0;
    uint8_t* row = pxs + ((ry * w) << 2);
    int y = y0 + ry;
    if (preview || is_deep) {
      shade_row_const_wave(row, cur, prev, next, w, y, pal, preview ? 0.0 : deep_wave);
    } else {
      double py = cy + ((double)y - full_hh) * unit;
      shade_row_shallow_wave(row, cur, prev, next, w, y, pal, cx, hw, py * 8.0, unit);
    }
  }
}
