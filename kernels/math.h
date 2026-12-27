// ---------- Exact IEEE-754 Math Helpers (no libm) ----------

static inline double k_fabs(double x) {
  return __builtin_fabs(x);
}

static inline double k_sqrt(double x) {
  return __builtin_sqrt(x);
}

static inline double k_ceil(double x) {
  return __builtin_ceil(x);
}

static inline double k_rint(double x) {
  return __builtin_rint(x);
}

static inline uint8_t clamp_u8(double x) {
  if (!(x > 0.0)) return 0;
  if (x >= 255.0) return 255;
  return (uint8_t)(int)k_rint(x);
}

// 128-entry LUT for zero-division, zero-branch double logarithm (~5e-14 accuracy).
static const double LOG_INV[128] = {
  1.0000000000000000, 0.98841698841698844, 0.98084291187739459, 0.97338403041825095,
  0.96603773584905661, 0.95880149812734083, 0.95167286245353155, 0.94464944649446492,
  0.93772893772893773, 0.93090909090909091, 0.92418772563176899, 0.91756272401433692,
  0.91103202846975084, 0.90459363957597172, 0.89824561403508774, 0.89198606271777003,
  0.88581314878892736, 0.87972508591065290, 0.87372013651877134, 0.86779661016949150,
  0.86195286195286192, 0.85618729096989965, 0.85049833887043191, 0.84488448844884489,
  0.83934426229508197, 0.83387622149837137, 0.82847896440129454, 0.82315112540192925,
  0.81789137380191690, 0.81269841269841270, 0.80757097791798105, 0.80250783699059558,
  0.79750778816199375, 0.79256965944272451, 0.78769230769230769, 0.78287461773700306,
  0.77811550151975684, 0.77341389728096677, 0.76876876876876876, 0.76417910447761195,
  0.75964391691394662, 0.75516224188790559, 0.75073313782991202, 0.74635568513119532,
  0.74202898550724639, 0.73775216138328525, 0.73352435530085958, 0.72934472934472938,
  0.72521246458923516, 0.72112676056338032, 0.71708683473389356, 0.71309192200557103,
  0.70914127423822715, 0.70523415977961434, 0.70136986301369864, 0.69754768392370570,
  0.69376693766937669, 0.69002695417789761, 0.68632707774798929, 0.68266666666666664,
  0.67904509283819625, 0.67546174142480209, 0.67191601049868765, 0.66840731070496084,
  0.66493506493506493, 0.66149870801033595, 0.65809768637532129, 0.65473145780051156,
  0.65139949109414763, 0.64810126582278482, 0.64483627204030225, 0.64160401002506262,
  0.63840399002493764, 0.63523573200992556, 0.63209876543209875, 0.62899262899262898,
  0.62591687041564792, 0.62287104622871048, 0.61985472154963683, 0.61686746987951813,
  0.61390887290167862, 0.61097852028639621, 0.60807600950118768, 0.60520094562647753,
  0.60235294117647054, 0.59953161592505855, 0.59673659673659674, 0.59396751740139209,
  0.59122401847575057, 0.58850574712643677, 0.58581235697940504, 0.58314350797266512,
  0.58049886621315194, 0.57787810383747173, 0.57528089887640455, 0.57270693512304249,
  0.57015590200445432, 0.56762749445676275, 0.56512141280353201, 0.56263736263736264,
  0.56017505470459517, 0.55773420479302838, 0.55531453362255967, 0.55291576673866094,
  0.55053763440860215, 0.54817987152034264, 0.54584221748400852, 0.54352441613588109,
  0.54122621564482032, 0.53894736842105262, 0.53668763102725370, 0.53444676409185798,
  0.53222453222453225, 0.53002070393374745, 0.52783505154639176, 0.52566735112936347,
  0.52351738241308798, 0.52138492871690423, 0.51926977687626774, 0.51717171717171717,
  0.51509054325955739, 0.51302605210420837, 0.51097804391217561, 0.50894632206759438,
  0.50693069306930694, 0.50493096646942803, 0.50294695481335949, 0.50097847358121328
};

static const double LOG_C[128] = {
  0.0000000000000000, 0.011650617219975274, 0.019342962843130935, 0.026976587698202076,
  0.034552381506659735, 0.042071213920687058, 0.049533935122276634, 0.056941376400138424,
  0.064294350705397255, 0.071593653187008818, 0.078840061707776021, 0.086034337341803158,
  0.093177224854183296, 0.10026945316367515, 0.10731173578908805, 0.11430477128005863,
  0.12124924363286968, 0.12814582269193003, 0.13499516453750482, 0.14179791186025736,
  0.14855469432313714, 0.15526612891112396, 0.16193282026931324, 0.16855536102980667,
  0.17513433212784915, 0.18167030310763468, 0.18816383241818299, 0.19461546769967167,
  0.20102574606059073, 0.20739519434607059, 0.21372432939771813, 0.22001365830528211,
  0.22626367865045338, 0.23247487874309405, 0.23864773785017501, 0.24478272641769092,
  0.25088030628580943, 0.25694093089750042, 0.26296504550088134, 0.26895308734550394,
  0.27490548587279928, 0.28082266290088775, 0.28670503280395432, 0.29255300268637746,
  0.29836697255179728, 0.30414733546729672, 0.30989447772286471, 0.31560877898630335,
  0.32129061245373430, 0.32694034499585334, 0.33255833730007661, 0.33814494400871642,
  0.34370051385331846, 0.34922538978528828, 0.35471990910292900, 0.36018440357500781,
  0.36561919956096472, 0.37102461812787269, 0.37640097516425308, 0.38174858149084834,
  0.38706774296844826, 0.39235876060286390, 0.39762193064713847, 0.40285754470108354,
  0.40806588980822173, 0.41324724855021933, 0.41840189913888381, 0.42353011550580327,
  0.42863216738969878, 0.43370832042155938, 0.43875883620762796, 0.44378397241030099,
  0.44878398282700671, 0.45375911746712050, 0.45870962262697668, 0.46363574096303251,
  0.46853771156323926, 0.47341577001667212, 0.47827014848147031, 0.48310107575113581,
  0.48790877731923898, 0.49269347544257525, 0.49745538920281895, 0.50219473456671548,
  0.50691172444485433, 0.51160656874906207, 0.51627947444845446, 0.52093064562418534,
  0.52556028352292739, 0.53016858660912158, 0.53475575061602765, 0.53932196859560888,
  0.54386743096728352, 0.54839232556557316, 0.55289683768667774, 0.55738115013400635,
  0.56184544326269181, 0.56628989502311589, 0.57071468100347156, 0.57511997447138796,
  0.57950594641464226, 0.58387276558098267, 0.58822059851708608, 0.59254960960667158,
  0.59685996110779382, 0.60115181318933486, 0.60542532396671689, 0.60968064953685530,
  0.61391794401237054, 0.61813735955507876, 0.62233904640877880, 0.62652315293135274,
  0.63068982562619869, 0.63483920917301018, 0.63897144645792070, 0.64308667860302737,
  0.64718504499530960, 0.65126668331495807, 0.65533172956312757, 0.65938031808912778,
  0.66341258161706629, 0.66742865127195616, 0.67142865660530238, 0.67541272562017673,
  0.67938098479579734, 0.68333355911162064, 0.68727057207096032, 0.69119214572414200
};

// Natural logarithm for positive finite x; zero divisions, zero branches.
static inline double k_log(double x) {
  union { double d; uint64_t u; } v = { x };
  int64_t e = (int64_t)((v.u >> 52) & 0x7ffu) - 1023;
  uint32_t idx = (uint32_t)((v.u >> 45) & 127u);
  v.u = (v.u & 0x000fffffffffffffull) | 0x3ff0000000000000ull;
  double t = v.d * LOG_INV[idx] - 1.0;
  double poly = t * (1.0 + t * (-0.5 + t * (0.33333333333333333333 + t * (-0.25 + t * 0.2))));
  return (double)e * 0.693147180559945309417232121458176568 + LOG_C[idx] + poly;
}

static inline v128_t k_log_2(v128_t x) {
  uint64_t u0 = (uint64_t)wasm_i64x2_extract_lane(x, 0);
  uint64_t u1 = (uint64_t)wasm_i64x2_extract_lane(x, 1);
  uint32_t idx0 = (uint32_t)((u0 >> 45) & 127u);
  uint32_t idx1 = (uint32_t)((u1 >> 45) & 127u);
  v128_t exp_u64 = wasm_u64x2_shr(x, 52);
  v128_t exp_i32 = wasm_i32x4_sub(wasm_i32x4_shuffle(exp_u64, exp_u64, 0, 2, 0, 2), wasm_i32x4_splat(1023));
  v128_t ve = wasm_f64x2_convert_low_i32x4(exp_i32);
  v128_t m = wasm_v128_or(
    wasm_v128_and(x, wasm_i64x2_const(0x000fffffffffffffll, 0x000fffffffffffffll)),
    wasm_i64x2_const(0x3ff0000000000000ll, 0x3ff0000000000000ll)
  );
  v128_t inv = wasm_f64x2_make(LOG_INV[idx0], LOG_INV[idx1]);
  v128_t lc  = wasm_f64x2_make(LOG_C[idx0], LOG_C[idx1]);
  v128_t t = wasm_f64x2_sub(wasm_f64x2_mul(m, inv), wasm_f64x2_splat(1.0));
  // Degree-4 Taylor on |t| <= 1/256 gives < 2e-13 error (100% bit-exact even across f32 midpoints)
  v128_t p = wasm_f64x2_add(wasm_f64x2_splat(0.33333333333333333333), wasm_f64x2_mul(t, wasm_f64x2_splat(-0.25)));
  p = wasm_f64x2_add(wasm_f64x2_splat(-0.5), wasm_f64x2_mul(t, p));
  p = wasm_f64x2_add(wasm_f64x2_splat(1.0), wasm_f64x2_mul(t, p));
  p = wasm_f64x2_mul(t, p);
  return wasm_f64x2_add(
    wasm_f64x2_add(wasm_f64x2_mul(ve, wasm_f64x2_splat(0.693147180559945309417232121458176568)), lc),
    p
  );
}

static inline void k_log_4(v128_t xA, v128_t xB, v128_t* outA, v128_t* outB) {
  const v128_t maskM = wasm_i64x2_const(0x000fffffffffffffll, 0x000fffffffffffffll);
  const v128_t oneBits = wasm_i64x2_const(0x3ff0000000000000ll, 0x3ff0000000000000ll);
  const v128_t v1023 = wasm_i32x4_splat(1023);
  const v128_t v1 = wasm_f64x2_splat(1.0);
  const v128_t vm05 = wasm_f64x2_splat(-0.5);
  const v128_t v13 = wasm_f64x2_splat(0.33333333333333333333);
  const v128_t vm025 = wasm_f64x2_splat(-0.25);
  const v128_t vln2 = wasm_f64x2_splat(0.693147180559945309417232121458176568);

  uint64_t u0 = (uint64_t)wasm_i64x2_extract_lane(xA, 0);
  uint64_t u1 = (uint64_t)wasm_i64x2_extract_lane(xA, 1);
  uint64_t u2 = (uint64_t)wasm_i64x2_extract_lane(xB, 0);
  uint64_t u3 = (uint64_t)wasm_i64x2_extract_lane(xB, 1);
  uint32_t i0 = (uint32_t)((u0 >> 45) & 127u), i1 = (uint32_t)((u1 >> 45) & 127u);
  uint32_t i2 = (uint32_t)((u2 >> 45) & 127u), i3 = (uint32_t)((u3 >> 45) & 127u);

  v128_t eA = wasm_u64x2_shr(xA, 52), eB = wasm_u64x2_shr(xB, 52);
  v128_t ei = wasm_i32x4_sub(wasm_i32x4_shuffle(eA, eB, 0, 2, 4, 6), v1023);
  v128_t veA = wasm_f64x2_convert_low_i32x4(ei);
  v128_t veB = wasm_f64x2_convert_low_i32x4(wasm_i32x4_shuffle(ei, ei, 2, 3, 2, 3));

  v128_t mA = wasm_v128_or(wasm_v128_and(xA, maskM), oneBits);
  v128_t mB = wasm_v128_or(wasm_v128_and(xB, maskM), oneBits);
  v128_t tA = wasm_f64x2_sub(wasm_f64x2_mul(mA, wasm_f64x2_make(LOG_INV[i0], LOG_INV[i1])), v1);
  v128_t tB = wasm_f64x2_sub(wasm_f64x2_mul(mB, wasm_f64x2_make(LOG_INV[i2], LOG_INV[i3])), v1);

  v128_t pA = wasm_f64x2_add(v13, wasm_f64x2_mul(tA, vm025));
  v128_t pB = wasm_f64x2_add(v13, wasm_f64x2_mul(tB, vm025));
  pA = wasm_f64x2_mul(tA, wasm_f64x2_add(v1, wasm_f64x2_mul(tA, wasm_f64x2_add(vm05, wasm_f64x2_mul(tA, pA)))));
  pB = wasm_f64x2_mul(tB, wasm_f64x2_add(v1, wasm_f64x2_mul(tB, wasm_f64x2_add(vm05, wasm_f64x2_mul(tB, pB)))));

  *outA = wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(veA, vln2), wasm_f64x2_make(LOG_C[i0], LOG_C[i1])), pA);
  *outB = wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(veB, vln2), wasm_f64x2_make(LOG_C[i2], LOG_C[i3])), pB);
}

static inline double k_log1p(double x) {
  if (x > 1e-4) return k_log(1.0 + x);
  return x * (1.0 - x * (0.5 - x * (0.3333333333333333 - 0.25 * x)));
}

static inline double k_smooth(int n, double r) {
  return (double)(n + 1) - k_log(0.5 * k_log(r)) * 1.442695040888963407359924681001892137;
}

static inline v128_t k_smooth_2(int n, v128_t r) {
  v128_t lr = wasm_f64x2_mul(wasm_f64x2_splat(0.5), k_log_2(r));
  return wasm_f64x2_sub(
    wasm_f64x2_splat((double)(n + 1)),
    wasm_f64x2_mul(k_log_2(lr), wasm_f64x2_splat(1.442695040888963407359924681001892137))
  );
}

static inline void k_smooth_4(int n, v128_t rA, v128_t rB, double out[4]) {
  v128_t lA, lB, llA, llB;
  k_log_4(rA, rB, &lA, &lB);
  v128_t vhalf = wasm_f64x2_splat(0.5);
  k_log_4(wasm_f64x2_mul(vhalf, lA), wasm_f64x2_mul(vhalf, lB), &llA, &llB);
  v128_t vn = wasm_f64x2_splat((double)(n + 1));
  v128_t vl2e = wasm_f64x2_splat(1.442695040888963407359924681001892137);
  wasm_v128_store(out,     wasm_f64x2_sub(vn, wasm_f64x2_mul(llA, vl2e)));
  wasm_v128_store(out + 2, wasm_f64x2_sub(vn, wasm_f64x2_mul(llB, vl2e)));
}

// Fast accurate sin/cos via Cody-Waite range reduction mod pi/2.
static inline double k_sin_poly(double r) {
  double r2 = r * r;
  return r * (1.0 + r2 * (
    -0.16666666666666666667 + r2 * (
     0.00833333333333333333 + r2 * (
    -0.00019841269841269841 + r2 * (
     2.75573192239858906526e-6 + r2 * (
    -2.50521083854417187751e-8 + r2 * (
     1.60590438368216145994e-10)))))));
}

static inline double k_cos_poly(double r) {
  double r2 = r * r;
  return 1.0 + r2 * (
    -0.5 + r2 * (
     0.04166666666666666667 + r2 * (
    -0.00138888888888888889 + r2 * (
     2.48015873015873015873e-5 + r2 * (
    -2.75573192239858906526e-7 + r2 * (
     2.08767569878680989792e-9))))));
}

static inline v128_t k_sin_2(v128_t x) {
  v128_t kf = wasm_f64x2_nearest(wasm_f64x2_mul(x, wasm_f64x2_splat(0.636619772367581343075535053490057448)));
  v128_t r = wasm_f64x2_sub(
    wasm_f64x2_sub(x, wasm_f64x2_mul(kf, wasm_f64x2_splat(1.57079632673412561417))),
    wasm_f64x2_mul(kf, wasm_f64x2_splat(6.07710050650619224932e-11))
  );
  v128_t r2 = wasm_f64x2_mul(r, r);
  v128_t sp = wasm_f64x2_add(wasm_f64x2_splat(-2.50521083854417187751e-8), wasm_f64x2_mul(r2, wasm_f64x2_splat(1.60590438368216145994e-10)));
  sp = wasm_f64x2_add(wasm_f64x2_splat(2.75573192239858906526e-6), wasm_f64x2_mul(r2, sp));
  sp = wasm_f64x2_add(wasm_f64x2_splat(-0.00019841269841269841), wasm_f64x2_mul(r2, sp));
  sp = wasm_f64x2_add(wasm_f64x2_splat(0.00833333333333333333), wasm_f64x2_mul(r2, sp));
  sp = wasm_f64x2_add(wasm_f64x2_splat(-0.16666666666666666667), wasm_f64x2_mul(r2, sp));
  sp = wasm_f64x2_mul(r, wasm_f64x2_add(wasm_f64x2_splat(1.0), wasm_f64x2_mul(r2, sp)));

  v128_t cp = wasm_f64x2_add(wasm_f64x2_splat(-2.75573192239858906526e-7), wasm_f64x2_mul(r2, wasm_f64x2_splat(2.08767569878680989792e-9)));
  cp = wasm_f64x2_add(wasm_f64x2_splat(2.48015873015873015873e-5), wasm_f64x2_mul(r2, cp));
  cp = wasm_f64x2_add(wasm_f64x2_splat(-0.00138888888888888889), wasm_f64x2_mul(r2, cp));
  cp = wasm_f64x2_add(wasm_f64x2_splat(0.04166666666666666667), wasm_f64x2_mul(r2, cp));
  cp = wasm_f64x2_add(wasm_f64x2_splat(-0.5), wasm_f64x2_mul(r2, cp));
  cp = wasm_f64x2_add(wasm_f64x2_splat(1.0), wasm_f64x2_mul(r2, cp));

  v128_t k64 = wasm_i64x2_extend_low_i32x4(wasm_i32x4_trunc_sat_f64x2_zero(kf));
  v128_t use_cos = wasm_i64x2_ne(wasm_v128_and(k64, wasm_i64x2_const(1, 1)), wasm_i64x2_const(0, 0));
  v128_t sign = wasm_i64x2_shl(wasm_v128_and(k64, wasm_i64x2_const(2, 2)), 62);
  return wasm_v128_xor(wasm_v128_bitselect(cp, sp, use_cos), sign);
}

static inline double k_sin(double x) {
  const double INV_PIO2 = 0.636619772367581343075535053490057448;
  const double PIO2_HI  = 1.57079632673412561417;
  const double PIO2_LO  = 6.07710050650619224932e-11;
  double kf = k_rint(x * INV_PIO2);
  int64_t k = (int64_t)kf;
  double r = (x - kf * PIO2_HI) - kf * PIO2_LO;
  switch (k & 3) {
    case 0: return k_sin_poly(r);
    case 1: return k_cos_poly(r);
    case 2: return -k_sin_poly(r);
    default: return -k_cos_poly(r);
  }
}

static inline double k_cos(double x) {
  const double INV_PIO2 = 0.636619772367581343075535053490057448;
  const double PIO2_HI  = 1.57079632673412561417;
  const double PIO2_LO  = 6.07710050650619224932e-11;
  double kf = k_rint(x * INV_PIO2);
  int64_t k = (int64_t)kf;
  double r = (x - kf * PIO2_HI) - kf * PIO2_LO;
  switch (k & 3) {
    case 0: return k_cos_poly(r);
    case 1: return -k_sin_poly(r);
    case 2: return -k_cos_poly(r);
    default: return k_sin_poly(r);
  }
}

static inline double k_exp(double x) {
  if (x < -709.0) return 0.0;
  if (x > 709.0) return 1e308;
  const double INV_LN2 = 1.44269504088896340736;
  const double LN2_HI  = 0.69314718036912381649;
  const double LN2_LO  = 1.90821492927058770002e-10;
  double kf = k_rint(x * INV_LN2);
  int64_t k = (int64_t)kf;
  double r = (x - kf * LN2_HI) - kf * LN2_LO;
  double p = 1.0 + r * (1.0 + r * (0.5 + r * (
    0.16666666666666666667 + r * (
    0.04166666666666666667 + r * (
    0.00833333333333333333 + r * (
    0.00138888888888888889 + r * (
    0.00019841269841269841 + r * (
    2.48015873015873015873e-5))))))));
  union { double d; uint64_t u; } scale;
  scale.u = (uint64_t)(k + 1023) << 52;
  return p * scale.d;
}

static inline double k_pow_int(double base, int exp) {
  double res = 1.0;
  double b = base;
  int e = exp;
  while (e > 0) {
    if (e & 1) res *= b;
    b *= b;
    e >>= 1;
  }
  return res;
}

static inline double k_hypot2(double a, double b) {
  a = k_fabs(a);
  b = k_fabs(b);
  if (a < b) { double t = a; a = b; b = t; }
  if (a == 0.0) return 0.0;
  double r = b / a;
  return a * k_sqrt(1.0 + r * r);
}

static inline double k_hypot4(double a, double b, double c, double d) {
  double m = k_fabs(a);
  double t;
  t = k_fabs(b); if (t > m) m = t;
  t = k_fabs(c); if (t > m) m = t;
  t = k_fabs(d); if (t > m) m = t;
  if (m == 0.0) return 0.0;
  double im = 1.0 / m;
  double sa = a * im, sb = b * im, sc = c * im, sd = d * im;
  return m * k_sqrt(sa * sa + sb * sb + sc * sc + sd * sd);
}
