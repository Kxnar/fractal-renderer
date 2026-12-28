// Optimized deterministic interactive preview renderer for Branching Tree.
// Self-contained so renderTreeMotion.toString() can be serialized directly into a Web Worker.
function renderTreeMotion(job) {
  if (!job || typeof job !== 'object') return null;
  if (job.id !== 'tree') return null;
  if (job.bands || job.points || job.probeOnly || job.evaluate || job.geometryPlan) return null;

  const w = job.w;
  const h = job.h;
  const span = job.span;
  if (
    typeof w !== 'number' ||
    typeof h !== 'number' ||
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w <= 0 ||
    h <= 0
  ) {
    return null;
  }
  const total = w * h;
  if (!Number.isSafeInteger(total * 4)) return null;
  if (typeof span !== 'number' || !Number.isFinite(span) || !(span > 0)) return null;

  const minDim = w < h ? w : h;
  const unit = span / minDim;
  if (!Number.isFinite(unit) || !(unit > 0)) return null;

  const fx = job.fx;
  const fy = job.fy;
  const isDeep = fx !== undefined || fy !== undefined;
  const S = 2 ** 448;
  const MIN_INT_F64 = 9007199254740992; // 2**53: guarantees BigInt(float) is an exact integer

  let cx = job.cx;
  let cy = job.cy;
  if (isDeep) {
    if (typeof fx !== 'bigint' || typeof fy !== 'bigint') return null;
    if (
      !Number.isFinite(span * 1000 * S) ||
      !(span * 0.0025 * S >= MIN_INT_F64) ||
      !Number.isFinite(S * unit) ||
      !(S * unit > 0) ||
      !Number.isFinite(w * unit * 0.5 * S) ||
      !Number.isFinite(h * unit * 0.5 * S)
    ) {
      return null;
    }
    if (typeof cx !== 'number' || !Number.isFinite(cx)) cx = Number(fx) / S;
    if (typeof cy !== 'number' || !Number.isFinite(cy)) cy = Number(fy) / S;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
      cx = 0;
      cy = 0;
    }
  } else {
    if (typeof cx !== 'number' || typeof cy !== 'number' || !Number.isFinite(cx) || !Number.isFinite(cy)) {
      return null;
    }
  }

  // Match settled frame brightness when rendering at a lower motion resolution.
  const fullW = typeof job.fullW === 'number' && Number.isFinite(job.fullW) && job.fullW > 0 ? job.fullW : w;
  const fullH = typeof job.fullH === 'number' && Number.isFinite(job.fullH) && job.fullH > 0 ? job.fullH : h;
  const fullMin = fullW < fullH ? fullW : fullH;
  const resRatio = fullMin > minDim ? minDim / fullMin : 1;

  let mem = renderTreeMotion._c;
  if (!mem) {
    // Dendrite palette used by Branching Tree in engine.js (fieldPalette('tree')).
    const colors = [
      [6, 15, 24],
      [16, 52, 64],
      [44, 98, 92],
      [203, 145, 70],
      [255, 239, 174],
    ];
    const lutR = new Float32Array(1024);
    const lutG = new Float32Array(1024);
    const lutB = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const p = i * 0.00390625;
      const a = p | 0;
      const t = p - a;
      const c0 = colors[a];
      const c1 = colors[a + 1];
      lutR[i] = c0[0] + (c1[0] - c0[0]) * t;
      lutG[i] = c0[1] + (c1[1] - c0[1]) * t;
      lutB[i] = c0[2] + (c1[2] - c0[2]) * t;
    }

    // Exact RGB delta lookup tables at native resolution (resRatio === 1),
    // matching repeated Float32Array += 0.9 (shallow) and += 1.4 (deep) + applyHits.
    const sR = new Float64Array(21);
    const sG = new Float64Array(21);
    const sB = new Float64Array(21);
    const dR = new Float64Array(14);
    const dG = new Float64Array(14);
    const dB = new Float64Array(14);
    const acc = new Float32Array(1);
    for (let c = 1; c <= 20; c++) {
      acc[0] += 0.9;
      const glow = Math.min(1, Math.log1p(acc[0]) * 0.34);
      const ci = (450 + 570 * glow) | 0;
      sR[c] = lutR[ci] * glow;
      sG[c] = lutG[ci] * glow;
      sB[c] = lutB[ci] * glow;
    }
    acc[0] = 0;
    for (let c = 1; c <= 13; c++) {
      acc[0] += 1.4;
      const glow = Math.min(1, Math.log1p(acc[0]) * 0.34);
      const ci = (450 + 570 * glow) | 0;
      dR[c] = lutR[ci] * glow;
      dG[c] = lutG[ci] * glow;
      dB[c] = lutB[ci] * glow;
    }

    // Packed RGBA background LUT for quantized base = (idx - 16) / 16 in [-1, 15.25].
    const littleEndian = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
    const packU32 = new Uint32Array(260);
    for (let i = 0; i < 260; i++) {
      const b = (i - 16) / 16;
      const r0 = b > 0 ? Math.min(255, Math.round(b)) : 0;
      const g0 = Math.min(255, Math.max(0, Math.round(b + 3)));
      const b0 = Math.min(255, Math.max(0, Math.round(b + 10)));
      packU32[i] = littleEndian
        ? 0xff000000 | (b0 << 16) | (g0 << 8) | r0
        : (r0 << 24) | (g0 << 16) | (b0 << 8) | 0xff;
    }

    // Precompute the static 13-level shallow tree (8,191 segments) in exact engine.js DFS order.
    const N = 8191;
    const nX = new Float64Array(N);
    const nY = new Float64Array(N);
    const nDX = new Float64Array(N);
    const nDY = new Float64Array(N);
    const nL = new Float64Array(N);
    const nR = new Float64Array(N);
    const nBX0 = new Float64Array(N);
    const nBX1 = new Float64Array(N);
    const nBY0 = new Float64Array(N);
    const nBY1 = new Float64Array(N);
    const nSkip = new Int32Array(N);
    const reach = new Float64Array(13);
    for (let d = 0; d <= 12; d++) reach[d] = (1 - Math.pow(0.685, d + 1)) / 0.315 + 0.025;
    const deg = Math.PI / 180;
    const stX = new Float64Array(64);
    const stY = new Float64Array(64);
    const stA = new Float64Array(64);
    const stL = new Float64Array(64);
    const stD = new Int32Array(64);
    stX[0] = 0;
    stY[0] = 1.2;
    stA[0] = 0;
    stL[0] = 0.86;
    stD[0] = 12;
    let top = 1;
    let idx = 0;
    while (top > 0) {
      top--;
      const x = stX[top];
      const y = stY[top];
      const angle = stA[top];
      const len = stL[top];
      const depth = stD[top];
      const dx = Math.sin(angle) * len;
      const dy = -Math.cos(angle) * len;
      const x2 = x + dx;
      const y2 = y + dy;
      nX[idx] = x;
      nY[idx] = y;
      nDX[idx] = dx;
      nDY[idx] = dy;
      nL[idx] = len;
      nR[idx] = len * reach[depth];
      nBX0[idx] = x < x2 ? x : x2;
      nBX1[idx] = x < x2 ? x2 : x;
      nBY0[idx] = y < y2 ? y : y2;
      nBY1[idx] = y < y2 ? y2 : y;
      nSkip[idx] = (1 << (depth + 1)) - 1;
      idx++;
      if (depth > 0) {
        const sp = (28 + depth * 2) * deg;
        const nlen = len * 0.685;
        const nd = depth - 1;
        stX[top] = x2;
        stY[top] = y2;
        stA[top] = angle - sp;
        stL[top] = nlen;
        stD[top] = nd;
        top++;
        stX[top] = x2;
        stY[top] = y2;
        stA[top] = angle + sp;
        stL[top] = nlen;
        stD[top] = nd;
        top++;
      }
    }

    // Trig tables for deep float64 subtrees (all tree angles are integer degrees).
    const sinT = new Float64Array(360);
    const cosT = new Float64Array(360);
    for (let a = 0; a < 360; a++) {
      const th = (a * Math.PI) / 180;
      sinT[a] = Math.sin(th);
      cosT[a] = Math.cos(th);
    }

    const rootLenBig = BigInt(0.86 * S);
    mem = renderTreeMotion._c = {
      lutR,
      lutG,
      lutB,
      sR,
      sG,
      sB,
      dR,
      dG,
      dB,
      packU32,
      constLut: new Uint32Array(161),
      N,
      nX,
      nY,
      nDX,
      nDY,
      nL,
      nR,
      nBX0,
      nBX1,
      nBY0,
      nBY1,
      nSkip,
      sinT,
      cosT,
      rootYBig: BigInt(1.2 * S),
      lenBig: [rootLenBig],
      len4Big: [rootLenBig << 2n],
      sinFMap: new Map(),
      cosFMap: new Map(),
      fX: new Float64Array(512),
      fY: new Float64Array(512),
      fL: new Float64Array(512),
      fA: new Int32Array(512),
      fD: new Int32Array(512),
      grainCap: 0,
      grainSeed: 14739 ^ 0x9e3779b9,
      grainQ: null,
      constBgCap: 0,
      constBgOff: -1,
      constBgU32: null,
      phaseCap: 0,
      phase: null,
      scratchCap: 0,
      hits8: null,
      touched: null,
      scaledKey: '',
      scaledMaxC: 255,
      scaledR: new Float64Array(256),
      scaledG: new Float64Array(256),
      scaledB: new Float64Array(256),
    };
  }

  // Grow cached deterministic grain sequence incrementally (matches engine.js fillBg grain).
  if (mem.grainCap < total) {
    const nextQ = new Uint8Array(total);
    if (mem.grainCap > 0) nextQ.set(mem.grainQ);
    let s = mem.grainSeed;
    for (let i = mem.grainCap; i < total; i++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      nextQ[i] = Math.round((s & 1023) * 0.15625); // (s & 1023) * (10 / 1024) * 16 in [0..160]
    }
    mem.grainQ = nextQ;
    mem.grainCap = total;
    mem.grainSeed = s;
    mem.constBgOff = -1;
  }

  if (mem.scratchCap < total) {
    mem.hits8 = new Uint8Array(total);
    mem.touched = new Int32Array(total);
    mem.scratchCap = total;
  }

  // Select or compute resolution-matched tone table.
  let shadeR;
  let shadeG;
  let shadeB;
  let maxC;
  if (resRatio >= 0.999) {
    if (isDeep) {
      shadeR = mem.dR;
      shadeG = mem.dG;
      shadeB = mem.dB;
      maxC = 13;
    } else {
      shadeR = mem.sR;
      shadeG = mem.sG;
      shadeB = mem.sB;
      maxC = 20;
    }
  } else {
    const rq = Math.round(resRatio * 10000);
    const key = (isDeep ? 'd:' : 's:') + rq;
    if (mem.scaledKey !== key) {
      const r = rq / 10000;
      const str = isDeep ? 1.4 : 0.9;
      const unitHits = isDeep ? 2.8 : 1.5;
      const satC = Math.min(255, Math.ceil((isDeep ? 26 : 40) / Math.max(0.15, r)));
      const { lutR, lutG, lutB, scaledR, scaledG, scaledB } = mem;
      const uR = new Float64Array(64);
      const uG = new Float64Array(64);
      const uB = new Float64Array(64);
      for (let m = 1; m < 64; m++) {
        const glow = Math.min(1, Math.log1p(m * unitHits) * 0.34);
        const ci = (450 + 570 * glow) | 0;
        uR[m] = lutR[ci] * glow;
        uG[m] = lutG[ci] * glow;
        uB[m] = lutB[ci] * glow;
      }
      for (let c = 1; c <= satC; c++) {
        const expected = r * c * str;
        const lam = expected / unitHits;
        if (lam > 30) {
          const glow = Math.min(1, Math.log1p(expected) * 0.34);
          const ci = (450 + 570 * glow) | 0;
          scaledR[c] = lutR[ci] * glow;
          scaledG[c] = lutG[ci] * glow;
          scaledB[c] = lutB[ci] * glow;
        } else {
          let sr = 0;
          let sg = 0;
          let sb = 0;
          let p = Math.exp(-lam);
          for (let m = 1; m < 64; m++) {
            p *= lam / m;
            sr += p * uR[m];
            sg += p * uG[m];
            sb += p * uB[m];
          }
          scaledR[c] = sr;
          scaledG[c] = sg;
          scaledB[c] = sb;
        }
      }
      mem.scaledKey = key;
      mem.scaledMaxC = satC;
    }
    shadeR = mem.scaledR;
    shadeG = mem.scaledG;
    shadeB = mem.scaledB;
    maxC = mem.scaledMaxC;
  }

  // Return a freshly owned buffer so callers/workers can safely transfer result.buffer.
  const pixels = new Uint8ClampedArray(total * 4);
  const rgba = new Uint32Array(pixels.buffer);
  const grainQ = mem.grainQ;
  const packU32 = mem.packU32;
  const hw = w * 0.5;
  const hh = h * 0.5;

  // Fill background with deterministic grain + settled sine wave (matches engine.js fillBg).
  if ((w > h ? w : h) * unit < 0.005) {
    const wave = 3 * Math.sin(cx * 7 + Math.sin(cy * 8 + cx));
    const off = Math.round((wave + 3) * 16);
    if (mem.constBgOff === off && mem.constBgCap >= total) {
      rgba.set(mem.constBgU32.subarray(0, total));
    } else {
      const constLut = mem.constLut;
      for (let j = 0; j <= 160; j++) constLut[j] = packU32[j + off];
      if (mem.constBgCap < total) {
        mem.constBgU32 = new Uint32Array(total);
        mem.constBgCap = total;
      }
      const bgU32 = mem.constBgU32;
      for (let i = 0; i < total; i++) {
        const px = constLut[grainQ[i]];
        bgU32[i] = px;
        rgba[i] = px;
      }
      mem.constBgOff = off;
    }
  } else {
    const step = Math.max(4, Math.min(64, (0.09 / unit) | 0));
    const cols = Math.ceil(w / step) + 1;
    if (mem.phaseCap < cols * 3) {
      mem.phase = new Float64Array(cols * 3);
      mem.phaseCap = cols * 3;
    }
    const phase = mem.phase;
    for (let i = 0; i < cols; i++) {
      const xSample = i * step < w ? i * step : w;
      const p = cx + (xSample - hw) * unit;
      const o = i * 3;
      phase[o] = p * 7;
      phase[o + 1] = Math.cos(p);
      phase[o + 2] = Math.sin(p);
    }
    for (let y = 0, i = 0; y < h; y++) {
      const py = (cy + (y - hh) * unit) * 8;
      const sy = Math.sin(py);
      const cy8 = Math.cos(py);
      let left = 3 * Math.sin(phase[0] + sy * phase[1] + cy8 * phase[2]);
      for (let x = 0, q = 3; x < w; q += 3) {
        const end = x + step < w ? x + step : w;
        const right = 3 * Math.sin(phase[q] + sy * phase[q + 1] + cy8 * phase[q + 2]);
        const slope = ((right - left) * 16) / (end - x);
        let v16 = (left + 3) * 16 + 0.5;
        for (; x < end; x++, i++, v16 += slope) {
          rgba[i] = packU32[grainQ[i] + (v16 | 0)];
        }
        left = right;
      }
    }
  }

  const hits8 = mem.hits8;
  const touched = mem.touched;
  let touchedLen = 0;

  if (!isDeep) {
    const invUnit = 1 / unit;
    const ox = hw - cx * invUnit;
    const oy = hh - cy * invUnit;
    const minX = cx - hw * unit;
    const maxX = cx + hw * unit;
    const minY = cy - hh * unit;
    const maxY = cy + hh * unit;
    const { N, nX, nY, nDX, nDY, nL, nR, nBX0, nBX1, nBY0, nBY1, nSkip } = mem;
    let s = 29173 ^ 0x9e3779b9;
    let idx = 0;

    while (idx < N) {
      const x = nX[idx];
      const y = nY[idx];
      const r = nR[idx];
      if (x + r < minX || x - r > maxX || y + r < minY || y - r > maxY) {
        idx += nSkip[idx];
        continue;
      }
      const len = nL[idx];
      const pad = len * 0.02 + unit;
      const bx0 = nBX0[idx];
      const bx1 = nBX1[idx];
      const by0 = nBY0[idx];
      const by1 = nBY1[idx];
      if (bx1 + pad >= minX && bx0 - pad <= maxX && by1 + pad >= minY && by0 - pad <= maxY) {
        const dx = nDX[idx];
        const dy = nDY[idx];
        const count = Math.ceil(len * invUnit * 3);
        const jit = len * 0.035 * invUnit;
        const invC = 1 / count;
        const dpx = dx * invUnit * invC;
        const dpy = dy * invUnit * invC;
        if (bx0 - pad >= minX && bx1 + pad <= maxX && by0 - pad >= minY && by1 + pad <= maxY) {
          let px = x * invUnit + ox;
          let py = y * invUnit + oy;
          for (let i = 0; i < count; i++, px += dpx, py += dpy) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            const off = ((s & 1023) * 0.0009765625 - 0.5) * jit;
            const pi = ((py + off) | 0) * w + ((px + off) | 0);
            const c = hits8[pi];
            if (c === 0) {
              touched[touchedLen++] = pi;
              hits8[pi] = 1;
            } else if (c < maxC) {
              hits8[pi] = c + 1;
            }
          }
        } else {
          let t0 = 0;
          let t1 = 1;
          if (dx !== 0) {
            const invDx = 1 / dx;
            let a = (minX - pad - x) * invDx;
            let b = (maxX + pad - x) * invDx;
            if (a > b) {
              const t = a;
              a = b;
              b = t;
            }
            if (a > t0) t0 = a;
            if (b < t1) t1 = b;
          }
          if (dy !== 0) {
            const invDy = 1 / dy;
            let a = (minY - pad - y) * invDy;
            let b = (maxY + pad - y) * invDy;
            if (a > b) {
              const t = a;
              a = b;
              b = t;
            }
            if (a > t0) t0 = a;
            if (b < t1) t1 = b;
          }
          if (t0 <= t1) {
            const i0 = Math.max(0, Math.floor(t0 * count));
            const i1 = Math.min(count - 1, Math.ceil(t1 * count));
            let px = x * invUnit + ox + dpx * i0;
            let py = y * invUnit + oy + dpy * i0;
            for (let i = i0; i <= i1; i++, px += dpx, py += dpy) {
              s ^= s << 13;
              s ^= s >>> 17;
              s ^= s << 5;
              const off = ((s & 1023) * 0.0009765625 - 0.5) * jit;
              const qx = px + off;
              const qy = py + off;
              if (qx >= 0 && qx < w && qy >= 0 && qy < h) {
                const pi = (qy | 0) * w + (qx | 0);
                const c = hits8[pi];
                if (c === 0) {
                  touched[touchedLen++] = pi;
                  hits8[pi] = 1;
                } else if (c < maxC) {
                  hits8[pi] = c + 1;
                }
              }
            }
          }
        }
      }
      idx++;
    }
  } else {
    // Deep mode: 448-bit BigInt ancestor traversal switching into Float64 pixel space
    // once branch length <= 1000 * span, matching engine.js deepGeometry('tree').
    const Q = 1n << 448n;
    const pixel = S * unit;
    const W = BigInt(hw * unit * S);
    const H = BigInt(hh * unit * S);
    const cutoff = BigInt(span * 0.0025 * S);
    const cutoffPx = Number(cutoff) / pixel;
    const switchLen = BigInt(span * 1000 * S);
    const wm = w - 1e-6;
    const hm = h - 1e-6;
    const { sinT, cosT, lenBig, len4Big, sinFMap, cosFMap, fX, fY, fL, fA, fD } = mem;
    const fMax = fX.length - 2;

    if (sinFMap.size > 4096) {
      sinFMap.clear();
      cosFMap.clear();
    }

    const bigStack = [-fx, mem.rootYBig - fy, 0, 0];
    let visited = 0;

    while (bigStack.length > 0 && visited < 60000) {
      const depth = bigStack.pop();
      const angle = bigStack.pop();
      const y = bigStack.pop();
      const x = bigStack.pop();

      while (lenBig.length <= depth) {
        const nxt = (lenBig[lenBig.length - 1] * 685n) / 1000n;
        lenBig.push(nxt);
        len4Big.push(nxt << 2n);
      }
      const len = lenBig[depth];
      const len4 = len4Big[depth];
      const ax = x < 0n ? -x : x;
      const ay = y < 0n ? -y : y;
      if (ax > W + len4 || ay > H + len4) {
        visited++;
        continue;
      }

      if (len <= switchLen) {
        let top = 1;
        fX[0] = Number(x) / pixel;
        fY[0] = Number(y) / pixel;
        fL[0] = Number(len) / pixel;
        fA[0] = ((angle % 360) + 360) % 360;
        fD[0] = depth;

        while (top > 0 && visited < 60000) {
          visited++;
          top--;
          const bx = fX[top];
          const by = fY[top];
          const blen = fL[top];
          const ba = fA[top];
          const bd = fD[top];
          const r4 = blen * 4;
          if (bx > hw + r4 || bx < -hw - r4 || by > hh + r4 || by < -hh - r4) continue;

          const dx = blen * sinT[ba];
          const dy = -blen * cosT[ba];
          const u0 = bx + hw;
          const v0 = by + hh;
          const u1 = u0 + dx;
          const v1 = v0 + dy;

          if (u0 >= 0 && u0 < wm && v0 >= 0 && v0 < hm && u1 >= 0 && u1 < wm && v1 >= 0 && v1 < hm) {
            const steps = Math.ceil(blen * 2);
            if (steps > 0) {
              const invS = 1 / steps;
              const su = dx * invS;
              const sv = dy * invS;
              let cu = u0;
              let cv = v0;
              for (let i = 0; i < steps; i++, cu += su, cv += sv) {
                const pi = (cv | 0) * w + (cu | 0);
                const c = hits8[pi];
                if (c === 0) {
                  touched[touchedLen++] = pi;
                  hits8[pi] = 1;
                } else if (c < maxC) {
                  hits8[pi] = c + 1;
                }
              }
            }
          } else {
            const adx = dx < 0 ? -dx : dx;
            const ady = dy < 0 ? -dy : dy;
            if (bx <= hw + adx && bx >= -hw - adx && by <= hh + ady && by >= -hh - ady) {
              let lo = 0;
              let hi = 1;
              if (dx !== 0) {
                const invDx = 1 / dx;
                let a = (-hw - bx) * invDx;
                let b = (hw - bx) * invDx;
                if (a > b) {
                  const t = a;
                  a = b;
                  b = t;
                }
                if (a > lo) lo = a;
                if (b < hi) hi = b;
              }
              if (dy !== 0) {
                const invDy = 1 / dy;
                let a = (-hh - by) * invDy;
                let b = (hh - by) * invDy;
                if (a > b) {
                  const t = a;
                  a = b;
                  b = t;
                }
                if (a > lo) lo = a;
                if (b < hi) hi = b;
              }
              if (lo < hi) {
                const cu0 = u0 + dx * lo;
                const cv0 = v0 + dy * lo;
                const du = dx * (hi - lo);
                const dv = dy * (hi - lo);
                const steps = Math.ceil(Math.sqrt(du * du + dv * dv) * 2);
                if (steps > 0) {
                  const invS = 1 / steps;
                  const su = du * invS;
                  const sv = dv * invS;
                  let cu = cu0;
                  let cv = cv0;
                  for (let i = 0; i < steps; i++, cu += su, cv += sv) {
                    if (cu >= 0 && cu < w && cv >= 0 && cv < h) {
                      const pi = (cv | 0) * w + (cu | 0);
                      const c = hits8[pi];
                      if (c === 0) {
                        touched[touchedLen++] = pi;
                        hits8[pi] = 1;
                      } else if (c < maxC) {
                        hits8[pi] = c + 1;
                      }
                    }
                  }
                }
              }
            }
          }

          if (blen < cutoffPx || top > fMax) continue;
          const spread = bd < 11 ? 52 - 2 * bd : 30;
          const nlen = blen * 0.685;
          const nd = bd + 1;
          const nx = bx + dx;
          const ny = by + dy;
          let a1 = ba - spread;
          if (a1 < 0) a1 += 360;
          let a2 = ba + spread;
          if (a2 >= 360) a2 -= 360;
          fX[top] = nx;
          fY[top] = ny;
          fL[top] = nlen;
          fA[top] = a1;
          fD[top] = nd;
          top++;
          fX[top] = nx;
          fY[top] = ny;
          fL[top] = nlen;
          fA[top] = a2;
          fD[top] = nd;
          top++;
        }
        continue;
      }

      visited++;
      let sf = sinFMap.get(angle);
      let cf;
      if (sf === undefined) {
        const th = (angle * Math.PI) / 180;
        sf = BigInt(Math.sin(th) * S);
        cf = BigInt(Math.cos(th) * S);
        sinFMap.set(angle, sf);
        cosFMap.set(angle, cf);
      } else {
        cf = cosFMap.get(angle);
      }
      const pxProd = len * sf;
      const pyProd = len * cf;
      const dx = pxProd < 0n ? -((-pxProd) >> 448n) : pxProd >> 448n;
      const dy = -(pyProd < 0n ? -((-pyProd) >> 448n) : pyProd >> 448n);
      const adx = dx < 0n ? -dx : dx;
      const ady = dy < 0n ? -dy : dy;

      if (ax <= W + adx && ay <= H + ady) {
        let lo = 0n;
        let hi = Q;
        if (dx !== 0n) {
          let a = ((-W - x) << 448n) / dx;
          let b = ((W - x) << 448n) / dx;
          if (a > b) {
            const t = a;
            a = b;
            b = t;
          }
          if (a > lo) lo = a;
          if (b < hi) hi = b;
        }
        if (dy !== 0n) {
          let a = ((-H - y) << 448n) / dy;
          let b = ((H - y) << 448n) / dy;
          if (a > b) {
            const t = a;
            a = b;
            b = t;
          }
          if (a > lo) lo = a;
          if (b < hi) hi = b;
        }
        if (lo < hi) {
          const dxLo = dx * lo;
          const dyLo = dy * lo;
          const u = Number(x + (dxLo < 0n ? -((-dxLo) >> 448n) : dxLo >> 448n)) / pixel + hw;
          const v = Number(y + (dyLo < 0n ? -((-dyLo) >> 448n) : dyLo >> 448n)) / pixel + hh;
          const spanLoHi = hi - lo;
          const dxSpan = dx * spanLoHi;
          const dySpan = dy * spanLoHi;
          const du = Number(dxSpan < 0n ? -((-dxSpan) >> 448n) : dxSpan >> 448n) / pixel;
          const dv = Number(dySpan < 0n ? -((-dySpan) >> 448n) : dySpan >> 448n) / pixel;
          const steps = Math.ceil(Math.hypot(du, dv) * 2);
          for (let i = 0; i < steps; i++) {
            const cu = u + (du * i) / steps;
            const cv = v + (dv * i) / steps;
            if (cu >= 0 && cu < w && cv >= 0 && cv < h) {
              const pi = (cv | 0) * w + (cu | 0);
              const c = hits8[pi];
              if (c === 0) {
                touched[touchedLen++] = pi;
                hits8[pi] = 1;
              } else if (c < maxC) {
                hits8[pi] = c + 1;
              }
            }
          }
        }
      }

      if (len < cutoff) continue;
      const spread = depth < 11 ? 52 - 2 * depth : 30;
      const nd = depth + 1;
      const nx = x + dx;
      const ny = y + dy;
      bigStack.push(nx, ny, angle - spread, nd);
      bigStack.push(nx, ny, angle + spread, nd);
    }
  }

  for (let t = 0; t < touchedLen; t++) {
    const i = touched[t];
    const c = hits8[i];
    hits8[i] = 0;
    const k = i << 2;
    pixels[k] += shadeR[c];
    pixels[k + 1] += shadeG[c];
    pixels[k + 2] += shadeB[c];
  }
  return pixels;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { renderTreeMotion };
}
