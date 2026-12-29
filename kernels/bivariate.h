// Two uses of a bivariate series for dz. For the folded maps the variables
// are the two real pixel offsets, divided by the view radius. For a return
// to the Mandelbrot critical point they are the two complex values z² and
// dc. In both cases the constant coefficient is zero.
enum { ORDER = 6 };
typedef struct { double x, y; } Complex;
typedef struct { Complex p[ORDER+1][ORDER+1]; } Bivariate;

static inline Complex mul_add(Complex a, Complex b, Complex c) {
  return (Complex){a.x*b.x - a.y*b.y + c.x, a.x*b.y + a.y*b.x + c.y};
}

// mag[d] bounds the homogeneous part of degree d over the input domain.
// Track truncation separately. Neither estimate bounds roundoff in a
// chaotic orbit. Stop before an intermediate escape or a possible fold.
static int extend_bivariate(Bivariate* s, int kind, const double* ref, int start, int stop,
                            double radius, double linear, double error, double tolerance) {
  double mag[ORDER+1] = {0,linear};
  for (; start < stop; start++) {
    double x = ref[2*start], y = ref[2*start+1], z = k_hypot2(x,y);
    double total = 0, tail = 0;
    for (int i = 1; i <= ORDER; i++) {
      total += mag[i];
      for (int j = ORDER+1-i; j <= ORDER; j++) tail += mag[i]*mag[j];
    }
    double delta = total + error;
    if (!(z + delta < 15.99)) break;
    if (kind == 3 && (delta >= k_fabs(x) || delta >= k_fabs(y))) break;
    error = (2*(z+total) + error)*error + tail;
    for (int d = ORDER; d >= 1; d--) {
      double value = 2*z*mag[d];
      for (int k = 1; k < d; k++) value += mag[k]*mag[d-k];
      mag[d] = value;
    }
    mag[1] += radius;
    if (!(error <= tolerance * mag[1])) break;
    // At a return we immediately square z again. Bound the last step too.
    if (!kind && start+1 == stop && (2*z+delta)*delta + radius >= 1) break;

    // dz' = 2Z dz + dz² + dc. Descending degree leaves every input of
    // the convolution intact until its last use. Reflect before adding dc.
    int reflect = kind == 4 || (kind == 3 && x*y < 0);
    for (int d = ORDER; d >= 1; d--) for (int i = 0; i <= d; i++) {
      int j = d-i;
      Complex c = mul_add((Complex){2*x,2*y}, s->p[i][j], (Complex){0,0});
      for (int a = 0; a <= i; a++) for (int b = 0; b <= j; b++)
        if (a+b > 0 && a+b < d) c = mul_add(s->p[a][b], s->p[i-a][j-b], c);
      if (reflect) c.y = -c.y;
      s->p[i][j] = c;
    }
    if (kind) {
      s->p[1][0].x += radius;
      s->p[0][1].y += radius;
    } else s->p[0][1].x += 1;
  }
  return start;
}

// Substitute the invariant variable (row y or pixel dc) just once.
static inline void specialise(const Bivariate* s, Complex fixed, Complex a[ORDER+1]) {
  for (int i = 0; i <= ORDER; i++) {
    Complex c = s->p[i][ORDER-i];
    for (int j = ORDER-i-1; j >= 0; j--) c = mul_add(c, fixed, s->p[i][j]);
    a[i] = c;
  }
}

typedef struct {
  Complex a[ORDER+1];
  double scale;
} FoldRow;

static inline Complex folded_point(const FoldRow* row, double dx) {
  if (!row->scale)
    return (Complex){row->a[0].x + row->a[1].x*dx, row->a[0].y + row->a[1].y*dx};
  double t = dx * row->scale;
  Complex z = row->a[ORDER];
  for (int i = ORDER-1; i >= 0; i--) {
    z.x = z.x*t + row->a[i].x;
    z.y = z.y*t + row->a[i].y;
  }
  return z;
}

static inline void folded_pair(const FoldRow* row, v128_t dx, v128_t* x, v128_t* y) {
  if (!row->scale) {
    *x = wasm_f64x2_add(wasm_f64x2_splat(row->a[0].x), wasm_f64x2_mul(wasm_f64x2_splat(row->a[1].x), dx));
    *y = wasm_f64x2_add(wasm_f64x2_splat(row->a[0].y), wasm_f64x2_mul(wasm_f64x2_splat(row->a[1].y), dx));
    return;
  }
  v128_t t = wasm_f64x2_mul(dx, wasm_f64x2_splat(row->scale));
  v128_t u = wasm_f64x2_splat(row->a[ORDER].x), v = wasm_f64x2_splat(row->a[ORDER].y);
  for (int i = ORDER-1; i >= 0; i--) {
    u = wasm_f64x2_add(wasm_f64x2_mul(u,t), wasm_f64x2_splat(row->a[i].x));
    v = wasm_f64x2_add(wasm_f64x2_mul(v,t), wasm_f64x2_splat(row->a[i].y));
  }
  *x = u; *y = v;
}
