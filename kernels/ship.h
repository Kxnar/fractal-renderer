// Extra precision for Burning Ship pixels whose orbits diverge rapidly.
// Keep the shared prefix, including the fold checks. Only the Jacobian
// needs two doubles: near |dz| = 2^-26, rounding a quadratic term in
// binary64 costs about 2^-105, comparable to rounding the orbit in two
// doubles. The rest of the series stays in ordinary double precision.
typedef struct { double hi, lo; } ShipDD;

static inline ShipDD ship_sum(double a, double b) {
  double s = a + b;
  return (ShipDD){s, b - (s - a)};
}

static inline ShipDD ship_add(ShipDD a, ShipDD b) {
  double s = a.hi + b.hi, v = s - a.hi;
  return ship_sum(s, ((a.hi - (s-v)) + (b.hi-v)) + (a.lo+b.lo));
}

static inline ShipDD ship_neg(ShipDD a) {
  return (ShipDD){-a.hi, -a.lo};
}

// Dekker split. The WASM build disables floating point contraction.
static inline double ship_split(double x) {
  double t = x * 134217729.;
  return t - (t-x);
}

static inline ShipDD ship_mul(ShipDD x, ShipDD y) {
  double p = x.hi*y.hi;
  double a = ship_split(x.hi), b = x.hi-a, c = ship_split(y.hi), d = y.hi-c;
  return ship_sum(p, (((a*c-p) + a*d + b*c) + b*d) + (x.hi*y.lo + x.lo*y.hi));
}

static struct {
  int step;
  ShipDD zx, zy, xx, xy, yx, yy;
  Bivariate nonlinear;
  double scale;
} ship;

static inline ShipDD ship_reference(const double* ref, int i) {
  return (ShipDD){ref[i], ship_low[i]};
}

static void ship_prepare(const double* ref, int safe, double radius) {
  if (safe > ship_low_end || k_hypot2(centre_x, centre_y) + radius > 2.5) return;
  Bivariate* p = &ship.nonlinear;
  *p = (Bivariate){0};
  p->p[1][0].x = p->p[0][1].y = radius;
  // The omitted seventh degree is O(delta^6) relative to the linear
  // part. Aim for delta ~ 2^-26 before switching to fixed point.
  int n = extend_bivariate(p, 3, ref, 1, safe, radius, 2*radius, 0, 0x1p-156);
  double strength = k_hypot4(p->p[1][0].x, p->p[1][0].y, p->p[0][1].x, p->p[0][1].y);
  // A fold may have stopped the series before the pixel displacement
  // has enough significant bits at the new scale.
  if (!(strength >= 0x1p-40 && strength < .125) || k_hypot2(ref[2*n], ref[2*n+1]) > 2.5) return;
  ShipDD xx = {1}, xy = {0}, yx = {0}, yy = {1};
  for (int i = 1; i < n; i++) {
    ShipDD x = ship_reference(ref, 2*i), y = ship_reference(ref, 2*i+1);
    x.hi *= 2; x.lo *= 2; y.hi *= 2; y.lo *= 2;
    ShipDD a = ship_add(ship_mul(x, xx), ship_neg(ship_mul(y, yx)));
    ShipDD b = ship_add(ship_mul(x, xy), ship_neg(ship_mul(y, yy)));
    ShipDD c = ship_add(ship_mul(x, yx), ship_mul(y, xx));
    ShipDD d = ship_add(ship_mul(x, yy), ship_mul(y, xy));
    int flip = x.hi*y.hi < 0;
    xx = ship_add(a, (ShipDD){1}); xy = b;
    yx = flip ? ship_neg(c) : c; yy = ship_add(flip ? ship_neg(d) : d, (ShipDD){1});
  }
  p->p[1][0] = p->p[0][1] = (Complex){0};
  ship.scale = 1/radius;
  ship.zx = ship_reference(ref, 2*n); ship.zy = ship_reference(ref, 2*n+1);
  ship.xx = xx; ship.xy = xy; ship.yx = yx; ship.yy = yy;
  ship.step = n;
}

// Four base-2^28 digits, each with weight 2^-28 times the preceding
// digit. Only a is signed. At |x|, |y| < 3, even a doubled column of
// four products fits comfortably in a signed 64-bit accumulator.
typedef struct { int64_t a, b, c, d; } ShipFixed;
#define SHIP_MASK ((1LL << 28) - 1)

static inline ShipFixed ship_fixed(ShipDD x) {
  double high = x.hi * 0x1p56;
  int64_t top = (int64_t)high;
  int64_t low = (int64_t)(((high - (double)top) + x.lo*0x1p56) * 0x1p56);
  top += low >> 56;
  return (ShipFixed){top >> 28, top & SHIP_MASK, (low >> 28) & SHIP_MASK, low & SHIP_MASK};
}

static inline double ship_value(ShipFixed x) {
  return x.a*0x1p-28 + x.b*0x1p-56;
}

// Replay from the more accurate shared prefix, never from the rounded
// point that triggered the retry. The cap bounds work on slow interiors.
static __attribute__((noinline)) double ship_replay(double dx, double dy, int end) {
  // The series only covers the view disk. Extremely small offsets
  // may still need more than 112 fractional bits even after the skip.
  double sx = dx*ship.scale, sy = dy*ship.scale;
  if (!(sx*sx + sy*sy <= 1.000000000000001)) return -3;
  ShipFixed cx = ship_fixed(ship_add((ShipDD){centre_x, ship_low[2]}, (ShipDD){dx}));
  ShipFixed cy = ship_fixed(ship_add((ShipDD){centre_y, ship_low[3]}, (ShipDD){dy}));
  FoldRow row = {.scale = ship.scale};
  specialise(&ship.nonlinear, (Complex){sy}, row.a);
  Complex z = folded_point(&row, dx);
  ShipDD lx = ship_add(ship_mul(ship.xx, (ShipDD){dx}), ship_mul(ship.xy, (ShipDD){dy}));
  ShipDD ly = ship_add(ship_mul(ship.yx, (ShipDD){dx}), ship_mul(ship.yy, (ShipDD){dy}));
  lx = ship_add(lx, (ShipDD){z.x}); ly = ship_add(ly, (ShipDD){z.y});
  double delta2 = lx.hi*lx.hi + ly.hi*ly.hi;
  if (!(delta2 >= 0x1p-96 && delta2 < .25)) return -3;
  ShipFixed x = ship_fixed(ship_add(ship.zx, lx));
  ShipFixed y = ship_fixed(ship_add(ship.zy, ly));
  for (int i = ship.step+1; i <= end; i++) {
    int64_t a = x.a, b = x.b, c = x.c, d = x.d;
    int64_t u = y.a, v = y.b, w = y.c, t = y.d;
    // Square once and fold 2xy as a whole, using the input signs.
    // Keep the fifth column for its carry into the fourth.
    int64_t sign = (a ^ u) >> 63;
    int64_t x2 = a*a - u*u;
    int64_t x3 = 2*(a*b - u*v);
    int64_t x4 = 2*(a*c - u*w) + b*b - v*v;
    int64_t x5 = 2*(a*d - u*t + b*c - v*w);
    int64_t y2 = 2*(((a*u) ^ sign) - sign);
    int64_t y3 = 2*(((a*v + b*u) ^ sign) - sign);
    int64_t y4 = 2*(((a*w + b*v + c*u) ^ sign) - sign);
    int64_t y5 = 2*(((a*t + b*w + c*v + d*u) ^ sign) - sign);
    x4 += cx.d + (x5 >> 28); y4 += cy.d + (y5 >> 28);
    x3 += cx.c + (x4 >> 28); y3 += cy.c + (y4 >> 28);
    x2 += cx.b + (x3 >> 28); y2 += cy.b + (y3 >> 28);
    int64_t x1 = cx.a + (x2 >> 28), y1 = cy.a + (y2 >> 28);
    x = (ShipFixed){x1, x2 & SHIP_MASK, x3 & SHIP_MASK, x4 & SHIP_MASK};
    y = (ShipFixed){y1, y2 & SHIP_MASK, y3 & SHIP_MASK, y4 & SHIP_MASK};
    // Beyond radius 3 and |c| <= 2.5 the magnitude must grow.
    // Finish the last few steps to the usual radius 16 in binary64.
    if (x1 < -(3LL<<28) || x1 >= (3LL<<28) || y1 < -(3LL<<28) || y1 >= (3LL<<28)) {
      double a = ship_value(x), b = ship_value(y);
      for (; i <= end; i++) {
        double r = a*a + b*b;
        if (r >= 256) return k_smooth(i, r);
        double next = a*a - b*b + ship_value(cx);
        b = k_fabs(2*a*b) + ship_value(cy);
        a = next;
      }
      break;
    }
  }
  return -2;
}
#undef SHIP_MASK

// After a large rebase direct iteration avoids scattered reference
// reads. Each square multiplies the norm of a local error by 2|z|;
// reflection preserves that norm. Track squared amplification with a
// fresh unit of roundoff per step. This is a trigger, not a proof.
// Return -3 if the bounded trial cannot decide: resume perturbation.
static __attribute__((noinline)) double ship_direct(double x, double y, double dx, double dy, int n, int end) {
  double cx = centre_x+dx, cy = centre_y+dy, gain = 1;
  int stop = end < ship.step+512 ? end : ship.step+512;
  // A gain of 2^102 amplifies a 2^-53 roundoff to about 1/4
  // in the escaping orbit before logarithmic smoothing.
  for (; n <= stop; n++) {
    double xx = x*x, yy = y*y;
    gain = 4*(xx+yy)*gain + 1;
    y = k_fabs(2*x*y) + cy;
    x = xx-yy + cx;
    double r = x*x + y*y;
    if (r >= 256) {
      if (gain <= 0x1p102) return k_smooth(n, r);
      double count = ship_replay(dx, dy, stop);
      return count < 0 && stop < end ? -3 : count;
    }
  }
  if (stop < end) return -3;
  return gain > 0x1p102 ? ship_replay(dx, dy, end) : -2;
}

// Stay with perturbation while the difference is small. Only try a
// direct finish in the first half of the bounded replay window.
static inline int ship_trial(double delta2, int n) {
  return delta2 >= 0x1p-6 && n <= ship.step+256;
}
