// ---------- Geometry / IFS Helpers (fillBg, applyHits, IFS Chaos Sampling) ----------

EXPORT void fill_bg(uint8_t* pxs, int w, int h, double cx, double cy, double unit, int preview) {
  uint32_t s = 14739u ^ 0x9e3779b9u;
  if (preview) {
    int n = w * h;
    for (int i = 0; i < n; i++) {
      s = xorshift32(s);
      double base = 7.0 + ((double)(s & 1023u) * 0.009765625 - 5.0);
      uint8_t* dst = pxs + (i << 2);
      dst[0] = clamp_u8(base);
      dst[1] = clamp_u8(base + 3.0);
      dst[2] = clamp_u8(base + 10.0);
      dst[3] = 255;
    }
    return;
  }
  double hw = (double)w * 0.5, hh = (double)h * 0.5;
  int sinStep = unit < 0.015 ? 4 : 1;
  double invStep = 1.0 / (double)sinStep;
  for (int y = 0; y < h; y++) {
    double py = cy + ((double)y - hh) * unit, py8 = py * 8.0;
    uint8_t* row = pxs + ((y * w) << 2);
    if (sinStep == 1) {
      for (int x = 0; x < w; x++) {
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

EXPORT void apply_hits(
  uint8_t* pxs, const float* hits, int n,
  const float* lutR, const float* lutG, const float* lutB
) {
  for (int i = 0; i < n; i++) {
    float hi = hits[i];
    if (hi == 0.0f) continue;
    double glow = k_log1p((double)hi) * 0.34;
    if (glow > 1.0) glow = 1.0;
    int ci = (int)(450.0 + 570.0 * glow);
    uint8_t* dst = pxs + (i << 2);
    dst[0] = clamp_u8((double)dst[0] + (double)lutR[ci] * glow);
    dst[1] = clamp_u8((double)dst[1] + (double)lutG[ci] * glow);
    dst[2] = clamp_u8((double)dst[2] + (double)lutB[ci] * glow);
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

// Shallow Sierpinski leaf sampling: 4 doubles per leaf [sx, lx, ly, steps]
EXPORT void sample_sierpinski_shallow(
  float* hits, int w, int h, float str, const double* leaves, int num_leaves
) {
  uint32_t s = 29173u ^ 0x9e3779b9u;
  double x = 0.0, y = 0.0;
  for (int i = 0; i < 24; i++) {
    s = xorshift32(s);
    x = x * 0.5 + (s < 1431655765u ? -0.68 : (s < 2863311531u ? 0.68 : 0.0));
    y = y * 0.5 + (s < 2863311531u ? 0.56 : -0.62);
  }
  double dw = (double)w, dh = (double)h;
  for (int li = 0; li < num_leaves; li++) {
    const double* lf = leaves + (li << 2);
    double sx = lf[0], lx = lf[1], ly = lf[2];
    int steps = (int)lf[3];
    for (int step = 0; step < steps; step++) {
      s = xorshift32(s);
      if (s < 1431655765u)      { x = x * 0.5 - 0.68; y = y * 0.5 + 0.56; }
      else if (s < 2863311531u) { x = x * 0.5 + 0.68; y = y * 0.5 + 0.56; }
      else                      { x = x * 0.5;        y = y * 0.5 - 0.62; }
      double fx = x * sx + lx, fy = y * sx + ly;
      if (fx >= 0.0 && fx < dw && fy >= 0.0 && fy < dh) {
        hits[(int)fy * w + (int)fx] += str;
      }
    }
  }
}

// Shallow Fern leaf sampling: 7 doubles per leaf [a, b, e, c, d, f, steps]
EXPORT void sample_fern_shallow(
  float* hits, int w, int h, float str, const double* leaves, int num_leaves
) {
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
}
