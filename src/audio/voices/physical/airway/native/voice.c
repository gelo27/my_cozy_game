/* The numeric part of the airway voice: mouth shapes, folds, tract, resampler, tone, loudness and closing.
 * It follows the JavaScript in the folder above step by step, and that code stays as the fallback and as the
 * reference: scripts/voice-wasm.test.mjs compares both. After a change to either one, change the other too, then run
 * tools/build-voice-wasm.sh. What sound follows what (phonemes, stress, timing) is decided in JavaScript only.
 * Built twice, with and without SIMD. No libc: JavaScript hands over the addresses of all tables. */
#define X(n) __attribute__((export_name(#n)))
#define M 24
#define NOSE 15
#define VELUM 11
#define TONGUE 15
#define POCKET 1
#define BASIS 10
#define HMAX 16
#define STEP 12
#define C_ 35900.0
#define RHO 1.14e-3
#define SECTION (17.5 / 24)
#define PI 3.14159265358979323846
#define RHOC (RHO * C_)
#define AI static inline __attribute__((always_inline))
typedef double v2 __attribute__((vector_size(16)));
typedef double v4 __attribute__((vector_size(32)));
typedef float f4 __attribute__((vector_size(16), aligned(4)));
extern unsigned char __heap_base;
static unsigned long top;
X(alloc) void *alloc(unsigned long n) {
  if (!top) top = ((unsigned long)&__heap_base + 15) & ~15ul;
  unsigned long p = top;
  top += (n + 15) & ~15ul;
  unsigned long h = __builtin_wasm_memory_size(0) * 65536ul;
  if (top > h) __builtin_wasm_memory_grow(0, (top - h + 65535) / 65536);
  return (void *)p;
}
/* Where the tables may start. JavaScript puts everything below back to its first state between lines. */
X(heap) unsigned long heap(void) { return ((unsigned long)&__heap_base + 15) & ~15ul; }
void *memset(void *d, int c, unsigned long n) {
  unsigned char *p = d;
  while (n--) {
    *p++ = c;
    __asm__("");
  }
  return d;
}
void *memcpy(void *restrict d, const void *restrict s, unsigned long n) {
  unsigned char *p = d;
  const unsigned char *q = s;
  while (n--) {
    *p++ = *q++;
    __asm__("");
  }
  return d;
}
AI double mn(double a, double b) { return a < b ? a : b; }
AI double mx(double a, double b) { return a > b ? a : b; }
AI double clampd(double x, double a, double b) { return mn(b, mx(a, x)); }
AI double ab(double x) { return __builtin_fabs(x); }
AI double fl(double x) { return __builtin_floor(x); }
AI double ease(double x) {
  x = clampd(x, 0, 1);
  return x * x * (3 - 2 * x);
}
/* ---- maths: no libm, short series that are exact enough for sound */
AI double cosk(double x) { /* |x|<=pi : via half angle */
  double h = x * 0.25, q = h * h;
  double s =
      h * (1 + q * (-1. / 6 + q * (1. / 120 + q * (-1. / 5040 + q * (1. / 362880 + q * (-1. / 39916800 + q / 6227020800.))))));
  double c = 1 - 2 * s * s;
  return 2 * c * c - 1;
}
AI double sink(double x) {
  double h = x * 0.5, q = h * h;
  double s =
      h *
      (1 + q * (-1. / 6 +
                q * (1. / 120 +
                     q * (-1. / 5040 + q * (1. / 362880 + q * (-1. / 39916800 + q * (1. / 6227020800. - q / 1307674368000.)))))));
  double c =
      1 + q * (-.5 + q * (1. / 24 +
                          q * (-1. / 720 + q * (1. / 40320 + q * (-1. / 3628800 + q * (1. / 479001600. - q / 87178291200.))))));
  return 2 * s * c;
}
AI double expk(double x) {
  x = clampd(x, -700, 700);
  double k = fl(x * 1.4426950408889634 + 0.5);
  double r = x - k * 0.693147180369123816490 - k * 1.90821492927058770002e-10;
  double p =
      1 + r * (1 + r * (1. / 2 +
                        r * (1. / 6 +
                             r * (1. / 24 +
                                  r * (1. / 120 +
                                       r * (1. / 720 + r * (1. / 5040 + r * (1. / 40320 + r * (1. / 362880 + r / 3628800)))))))));
  union {
    long long i;
    double d;
  } u;
  u.i = ((long long)k + 1023) << 52;
  return p * u.d;
}
AI double logk(double x) {
  union {
    double d;
    long long i;
  } u = {x};
  long long e = ((u.i >> 52) & 2047) - 1023;
  u.i = (u.i & 0xfffffffffffffLL) | 0x3ff0000000000000LL;
  double m = u.d;
  if (m > 1.4142135623730951) {
    m *= .5;
    e++;
  }
  double s = (m - 1) / (m + 1), q = s * s;
  return e * 0.6931471805599453 +
         2 * s *
             (1 +
              q * (1. / 3 + q * (1. / 5 + q * (1. / 7 + q * (1. / 9 + q * (1. / 11 + q * (1. / 13 + q * (1. / 15 + q / 17))))))));
}
AI double p10(double x) { return expk(x * 2.302585092994046); }
/* ---- biquads: b0 b1 b2 a1 a2 x1 x2 y1 y2 */
enum { LOW, HIGH, PEAK, BAND, SHELF };
AI double bq(double *b, double x) {
  double y = b[0] * x + b[1] * b[5] + b[2] * b[6] - b[3] * b[7] - b[4] * b[8];
  b[6] = b[5];
  b[5] = x;
  b[8] = b[7];
  b[7] = y;
  return y;
}
static void bset(double *o, int type, double rate, double f, double Q, double g) {
  double w = 2 * PI * mn(f, rate * .499) / rate, c = cosk(w), s = sink(w), b0, b1, b2, a0, a1, a2;
  if (type == PEAK) {
    double A = p10(g / 40), al = s / (2 * Q);
    b0 = 1 + al * A;
    b1 = -2 * c;
    b2 = 1 - al * A;
    a0 = 1 + al / A;
    a1 = b1;
    a2 = 1 - al / A;
  } else if (type == BAND) {
    double al = s / (2 * Q);
    b0 = al;
    b1 = 0;
    b2 = -al;
    a0 = 1 + al;
    a1 = -2 * c;
    a2 = 1 - al;
  } else if (type == SHELF) {
    double A = p10(g / 40), k = 2 * __builtin_sqrt(A) * s / (2 * Q);
    b0 = A * (A + 1 + (A - 1) * c + k);
    b1 = -2 * A * (A - 1 + (A + 1) * c);
    b2 = A * (A + 1 + (A - 1) * c - k);
    a0 = A + 1 - (A - 1) * c + k;
    a1 = 2 * (A - 1 - (A + 1) * c);
    a2 = A + 1 - (A - 1) * c - k;
  } else {
    double al = s / (2 * p10(Q / 20)), k = type == LOW ? 1 - c : 1 + c;
    b0 = b2 = k / 2;
    b1 = type == LOW ? k : -k;
    a0 = 1 + al;
    a1 = -2 * c;
    a2 = 1 - al;
  }
  double i = 1 / a0;
  o[0] = b0 * i;
  o[1] = b1 * i;
  o[2] = b2 * i;
  o[3] = a1 * i;
  o[4] = a2 * i;
}
/* four filters in a row over a short buffer */
static void cascade4(double *x, int n, double *B) {
#ifdef __wasm_simd128__
  if (n >= 4) { /* each filter works one sample behind the one before it, so all four advance together */
    double *a = B, *b = B + 9, *c = B + 18, *d = B + 27;
    double y0, y1, y2;
    double p0, p1, p2; /* outputs waiting for the next filter */
    y0 = bq(a, x[0]);
    p0 = y0;
    y0 = bq(a, x[1]);
    y1 = bq(b, p0);
    p0 = y0;
    p1 = y1;
    y0 = bq(a, x[2]);
    y1 = bq(b, p0);
    y2 = bq(c, p1);
    p0 = y0;
    p1 = y1;
    p2 = y2;
#define LD(i) v2 ab##i = {a[i], b[i]}, cd##i = {c[i], d[i]};
    LD(0) LD(1) LD(2) LD(3) LD(4) LD(5) LD(6) LD(7) LD(8) v2 in2 = {p1, p2};
    double carry = p0;
    for (int i = 3; i < n; i++) {
      v2 in1 = {x[i], carry};
      v2 o1 = ab0 * in1 + ab1 * ab5 + ab2 * ab6 - ab3 * ab7 - ab4 * ab8,
         o2 = cd0 * in2 + cd1 * cd5 + cd2 * cd6 - cd3 * cd7 - cd4 * cd8;
      ab6 = ab5;
      ab5 = in1;
      ab8 = ab7;
      ab7 = o1;
      cd6 = cd5;
      cd5 = in2;
      cd8 = cd7;
      cd7 = o2;
      carry = o1[0];
      in2 = __builtin_shufflevector(o1, o2, 1, 2);
      x[i - 3] = o2[1];
    }
#define ST(i)                                                                                                                    \
  a[i] = ab##i[0];                                                                                                               \
  b[i] = ab##i[1];                                                                                                               \
  c[i] = cd##i[0];                                                                                                               \
  d[i] = cd##i[1];
    ST(5) ST(6) ST(7) ST(8) p0 = carry;
    p1 = in2[0];
    p2 = in2[1];
    y1 = bq(b, p0);
    y2 = bq(c, p1);
    x[n - 3] = bq(d, p2);
    p1 = y1;
    p2 = y2;
    y2 = bq(c, p1);
    x[n - 2] = bq(d, p2);
    p2 = y2;
    x[n - 1] = bq(d, p2);
    return;
  }
#endif
  for (int k = 0; k < 4; k++, B += 9)
    for (int i = 0; i < n; i++) x[i] = bq(B, x[i]);
}
/* ---- shared tables, addresses given by JS */
enum {
  A_AREAS,
  A_LOGS,
  A_GN,
  A_GRIP,
  A_TIGHT,
  A_PLACE,
  A_SHUT,
  A_TARGET,
  A_WEIGHT,
  A_BENDS,
  A_FREES,
  A_OWN, /* shapes */
  A_OPEN,
  A_OUT,
  A_DRY,
  A_RAW,
  A_ROWS,
  A_STRENGTH,
  A_VOICE,
  A_LEVEL,
  A_AIRY,
  A_TILT,
  A_VIGOUR,
  A_AH,
  A_AF,
  A_RUSH,
  A_OQ,
  A_ASIDE,
  A_NF,
  A_NQ,
  A_BRIGHT,
  A_STRUCK,
  A_PALATE,
  A_NECK,
  A_DIM,
  A_ROUND,
  A_HISSING,
  A_TEETH,
  A_DARK,
  A_TROWS,
  A_HUES,
  A_GAIN,
  A_SPOTS,
  A_BURSTS,
  A_POW,
  A_POWH,
  A_PLAIN,
  A_HRAW,
  A_HGAIN,
  A_S0,
  A_S1,
  A_S2,
  A_S3,
  A_KEPT,
  A_SAMPLES,
  NA
};
static unsigned long T[NA];
X(tab) void *tab(void) { return T; }
#define FA(i) ((float *)T[i])
#define DA(i) ((double *)T[i])
enum {
  O_CR,
  O_N,
  O_RATE,
  O_LEN,
  O_LOSS,
  O_DAMP,
  O_WALL,
  O_MIST,
  O_LIVELY,
  O_LATERAL,
  O_HOLLOW,
  O_DRAIN,
  O_KEEN,
  O_NARROW,
  O_BODY,
  O_THUD,
  O_EDGE,
  O_LEAK,
  O_OPENING,
  O_PRESS,
  O_BREATH,
  O_HISS,
  O_AIR,
  O_CROWN,
  O_CROWNAT,
  O_CROWNHISS,
  O_GLOSS,
  O_SCALE,
  O_TIMBRE,
  O_CALMBODY,
  O_CALMBEND,
  O_SKEW,
  O_PHASE,
  O_TEETHN,
  NO
};
static double O[NO];
X(opt) void *opt(void) { return O; }
/* ---- mouth shapes */
static double basis[BASIS][M], Q[BASIS];
static int shapeN, doneN;
typedef struct {
  double load, c, s, pc, ps;
} wave_t;
static wave_t grid[73 + 4];
AI wave_t wavef(double f) {
  double w = 2 * PI * f, th = w * SECTION / C_;
  wave_t v = {w * 8 / (3 * PI * C_) * 0.5641895835477563, cosk(th), sink(th), cosk(th * 3), sink(th * 3) * 0.6};
  return v;
}
static double flow(const double *A, double f, double *tr) {
  wave_t v = wavef(f);
  double u = 1, p = v.load / __builtin_sqrt(A[M - 1]);
  for (int i = M - 1; i >= 0; i--) {
    if (i == POCKET) {
      double u2 = u * v.pc - p * v.ps;
      p *= v.pc;
      u = u2;
      if (tr)
        for (int k = i + 1; k < M; k++) {
          tr[k] *= v.pc * v.pc;
          tr[M + k] *= v.pc * v.pc;
        }
    }
    double a = A[i], ia = 1 / a, q = p * v.c + v.s * u * ia, w = u * v.c - p * a * v.s;
    if (tr) {
      double m = (u * u + w * w) * ia, e = (p * p + q * q) * a;
      tr[i] = m - e;
      tr[M + i] = m + e;
    }
    u = w;
    p = q;
  }
  return u;
}
static void flow4(const double *A, const double *IA, const wave_t *g, double *o) { /* four pitches side by side */
  v4 c = {g[0].c, g[1].c, g[2].c, g[3].c}, s = {g[0].s, g[1].s, g[2].s, g[3].s}, pc = {g[0].pc, g[1].pc, g[2].pc, g[3].pc},
     ps = {g[0].ps, g[1].ps, g[2].ps, g[3].ps};
  double is = 1 / __builtin_sqrt(A[M - 1]);
  v4 u = {1, 1, 1, 1}, p = {g[0].load * is, g[1].load * is, g[2].load * is, g[3].load * is};
  for (int i = M - 1; i >= 0; i--) {
    if (i == POCKET) {
      v4 u2 = u * pc - p * ps;
      p *= pc;
      u = u2;
    }
    v4 q = p * c + s * u * IA[i], w = u * c - p * s * A[i];
    u = w;
    p = q;
  }
  for (int k = 0; k < 4; k++) o[k] = u[k];
}
static void resonances(const double *A, double *F) {
  double G[77], IA[M];
  for (int i = 0; i < M; i++) IA[i] = 1 / A[i];
  int have = 0, cnt = 0;
  for (int g = 2; g <= 72 && cnt < 4; g++) {
    while (have < g) {
      flow4(A, IA, grid + have + 1, G + have + 1);
      have += 4;
    }
    double a = G[g - 1], b = G[g];
    if (a * b < 0) {
      double lo = 80. * (g - 1), hi = 80. * g, l = a, h = b;
      for (int k = 0; k < 3; k++) {
        double m = (lo * h - hi * l) / (h - l), v = flow(A, m, 0);
        if (v * l > 0) {
          lo = m;
          l = v;
          h /= 2;
        } else {
          hi = m;
          h = v;
          l /= 2;
        }
      }
      F[cnt++] = (lo * h - hi * l) / (h - l);
    }
  }
  while (cnt < 4) F[cnt++] = 5760;
}
static void bend(const double *A, const double *q, const double *fr, double *o) {
  double s[M] = {0};
  for (int k = 0; k < BASIS; k++)
    for (int i = 0; i < M; i++) s[i] += q[k] * basis[k][i];
  for (int i = 0; i < M; i++) o[i] = clampd(A[i] * expk(clampd(s[i], -2.2, 2.2) * fr[i]), .02, 14);
}
static void tune(const double *A, const double *tg, const double *wt, const double *fr, int rounds) {
  for (; rounds--;) {
    double S[M], F[4], J[4][BASIS], pull[2 * M], a[BASIS][BASIS], b[BASIS], e[4];
    bend(A, Q, fr, S);
    resonances(S, F);
    for (int j = 0; j < 4; j++) {
      flow(S, F[j], pull);
      double en = 0;
      for (int i = 0; i < M; i++) {
        en += pull[M + i];
        pull[i] *= fr[i];
      }
      for (int k = 0; k < BASIS; k++) {
        double d = 0;
        for (int i = 0; i < M; i++) d += pull[i] * basis[k][i];
        J[j][k] = d / en;
      }
      e[j] = wt[j] * clampd(logk(tg[j] / F[j]), -.25, .25);
    }
    for (int x = 0; x < BASIS; x++) {
      for (int y = 0; y < BASIS; y++) a[x][y] = 0;
      b[x] = -.0015 * Q[x];
      for (int j = 0; j < 4; j++) {
        double v = wt[j] * J[j][x];
        for (int y = 0; y < BASIS; y++) a[x][y] += v * J[j][y];
        b[x] += J[j][x] * e[j];
      }
      a[x][x] += .0015;
    }
    for (int i = 0; i < BASIS; i++)
      for (int r = i + 1; r < BASIS; r++) {
        double m = a[r][i] / a[i][i];
        for (int c = i; c < BASIS; c++) a[r][c] -= m * a[i][c];
        b[r] -= m * b[i];
      }
    for (int i = BASIS - 1; i >= 0; i--) {
      for (int c = i + 1; c < BASIS; c++) b[i] -= a[i][c] * b[c];
      b[i] /= a[i][i];
    }
    for (int k = 0; k < BASIS; k++) Q[k] += clampd(b[k], -.35, .35);
  }
}
static void calm(const double *rows, int w, int i, int cnt, int reach, double *o) {
  double sum = 0;
  for (int j = 0; j < w; j++) o[j] = 0;
  for (int k = -reach; k <= reach; k++) {
    double g = 1 + cosk(PI * k / (reach + 1));
    sum += g;
    int at = i + k;
    at = at < 0 ? 0 : at > cnt - 1 ? cnt - 1 : at;
    const double *r = rows + at * w;
    for (int j = 0; j < w; j++) o[j] += g * r[j];
  }
  double is = 1 / sum;
  for (int j = 0; j < w; j++) o[j] *= is;
}
X(shapes_init) void shapes_init(void) {
  shapeN = doneN = 0;
  for (int k = 0; k < BASIS; k++) {
    Q[k] = 0;
    for (int i = 0; i < M; i++) {
      double x = (k + 1) * (i + .5) / M;
      x -= 2 * fl(x / 2 + .5);
      basis[k][i] = cosk(PI * x);
    }
  }
  for (int g = 1; g < 77; g++) grid[g] = wavef(80. * g);
}
X(shapes) void shapes(int count) {
  int N = (int)O[O_N], cb = (int)O[O_CALMBEND];
  double *own = DA(A_OWN), *fre = DA(A_FREES), *be = DA(A_BENDS);
  if (count > N) count = N;
  for (; doneN < count; doneN++) {
    while (shapeN < doneN + cb + 1 && shapeN < N) {
      int i = shapeN;
      double lg[M], *fr = fre + i * M, *ow = own + i * M;
      calm(DA(A_LOGS), M, i, N, (int)O[O_CALMBODY], lg);
      for (int j = 0; j < M; j++) fr[j] = 1;
      int gn = (int)FA(A_GN)[i];
      double *gr = DA(A_GRIP) + i * 9;
      for (int g = 0; g < gn; g++, gr += 3) {
        double hold = ease((1.4 - gr[1]) / .8), goal = logk(mx(gr[1], .02));
        for (int j = 0; j < M; j++) {
          double z = (j - gr[0]) / gr[2], pin = expk(-z * z) * hold;
          lg[j] = mn(lg[j], lg[j] + (goal - lg[j]) * pin);
          fr[j] = mn(fr[j], 1 - pin);
        }
      }
      for (int j = 0; j < M; j++) ow[j] = expk(lg[j]);
      if (!(i & 1)) tune(ow, DA(A_TARGET) + i * 4, DA(A_WEIGHT) + i * 4, fr, i ? 1 : 12);
      for (int k = 0; k < BASIS; k++) be[i * BASIS + k] = Q[k];
      shapeN++;
    }
    double cq[BASIS], *row = DA(A_AREAS) + doneN * M;
    calm(be, BASIS, doneN, N, cb, cq);
    bend(own + doneN * M, cq, fre + doneN * M, row);
    double tight = FA(A_TIGHT)[doneN];
    int kind = (int)FA(A_SHUT)[doneN], pl = (int)FA(A_PLACE)[doneN]; /* 0 none 1 N 2 A 3 other */
    if (kind) {
      double nr = kind == 1 ? .5 : .16;
      if (tight < nr) {
        double sh = nr * expk(-6 * (1 - tight / nr)) + (kind == 2 ? tight * .9 : 0);
        row[pl] = mn(row[pl], sh);
      }
    }
  }
}
/* ---- folds */
AI double hill(double x, double rise, double kr, double kf, double width) {
  double u = mn(x, rise) * kr, v = clampd(x - rise, 0, width - rise) * kf;
  double a = .5 * (1 - cosk(u)), b = cosk(v);
  return x < rise ? a : b;
}
X(fold) void fold(double t, double period, double oq, double gain, double loose) {
  float *ar = FA(A_OPEN);
  double rate = O[O_RATE];
  int len = (int)O[O_LEN];
  double lag = O[O_PHASE] / 360, w = oq + lag, rise = w * (.5 + O[O_SKEW] / 2 - .07 * loose), fall = w - rise,
         sharp = 1 + .6 * loose, ir = 1 / rate, ip = 1 / period;
  int a = (int)mx(0, __builtin_ceil(t * rate)), e = (int)mn(len, __builtin_ceil((t + period) * rate));
  double off = t + (1 - oq) * period;
  int s0 = (int)fl(off * rate) + 1, s2 = (int)__builtin_ceil((off + oq * period) * rate);
  s0 = s0 < a ? a : s0 > e ? e : s0;
  s2 = s2 < s0 ? s0 : s2 > e ? e : s2;
  for (int i = a; i < s0; i++) ar[i] = 0;
  double kr = PI / rise, kf = PI / 2 / fall;
  if (sharp == 1)
    for (int i = s0; i < s2; i++) {
      double x = (i * ir - off) * ip;
      ar[i] = gain * mn(hill(x, rise, kr, kf, w), hill(x + lag, rise, kr, kf, w));
    }
  else
    for (int i = s0; i < s2; i++) {
      double x = (i * ir - off) * ip, p = hill(x, rise, kr, kf, w), q = hill(x + lag, rise, kr, kf, w);
      if (x >= rise) p = expk(sharp * logk(mx(1e-300, p)));
      if (x + lag >= rise) q = expk(sharp * logk(mx(1e-300, q)));
      ar[i] = gain * mn(p, q);
    }
  for (int i = s2; i < e; i++) ar[i] = 0;
}
/* ---- tract */
static unsigned rng;
AI double noise(void) {
  rng += 0x6D2B79F5u;
  unsigned t = (rng ^ (rng >> 15)) * (1u | rng);
  t = (t + (t ^ (t >> 7)) * (61u | t)) ^ t;
  return (double)(t ^ (t >> 14)) / 2147483648.0 - 1;
}
typedef double R_;
static R_ R1[M + 2 + 2], L1[M + 2 + 2], Rn1[NOSE + 2 + 3], Ln1[NOSE + 2 + 3];
#define Rr (R1 + 1)
#define Ll (L1 + 1)
#define Rn (Rn1 + 1)
#define Ln (Ln1 + 1)
static R_ r[M], dr[M], rn[NOSE + 1], ahead[M + 1], behind[M + 1], stay[M + 1], aheadN[NOSE + 1], behindN[NOSE + 1],
    stayN[NOSE + 1];
static double Rp[3], Lp[3], Rs[HMAX], Ls[HMAX];
static const double noseShape[NOSE] = {1e-4, .9, 1.5, 2.2, 2.9, 3.3, 3.4, 3.2, 2.8, 2.3, 1.9, 1.7, 1.5, 1.2, .95};
static double An[NOSE], lipE[5], nosE[5], Bz[9], Bm[9], Be[9], Bs[9], Bh[9], Bd[9], Bp[36];
static double lastLip, lastNose, thr, thr2;
static int noseOpen, sideOpen;
AI double refl(double *e, double x) {
  double y = e[2] * x + e[3] * e[0] - e[4] * e[1];
  e[0] = x;
  e[1] = y;
  return y;
}
static void radiate(double *e, double area) {
  double res = 128 / (9 * PI * PI), l = 8 * __builtin_sqrt(area / PI) / (3 * PI * C_) * 2 * O[O_RATE] / O[O_TIMBRE],
         a0 = l * res + res + l;
  e[2] = (l * res - res - l) / a0;
  e[3] = (-l * res - res + l) / a0;
  e[4] = (-l * res + res - l) / a0;
}
AI double at(int c, double t) {
  const float *v = FA(c);
  int n = (int)O[O_N];
  double x = mx(0, t * O[O_CR]);
  int i = (int)x;
  if (i > n - 1) i = n - 1;
  int j = i + 1 > n - 1 ? n - 1 : i + 1;
  return v[i] + ((double)v[j] - v[i]) * mn(1, x - i);
}
AI double lerp(int c, double x) {
  const float *v = FA(c);
  int n = (int)O[O_N], i = (int)x;
  double b = i + 1 < n ? v[i + 1] : v[i];
  return v[i] + (b - v[i]) * (x - i);
}
X(tract_init) void tract_init(unsigned seed) {
  rng = seed;
  double rate = O[O_RATE];
  for (int i = 0; i < NOSE; i++) An[i] = noseShape[i];
  for (int i = 1; i < NOSE - 1; i++) rn[i] = (An[i] - An[i + 1]) / (An[i] + An[i + 1]);
  for (int i = 2; i < NOSE; i++) {
    double g = O[O_DAMP] * 1.5 * mn(An[i - 1], An[i]);
    aheadN[i - 1] = g / An[i - 1];
    behindN[i] = g / An[i];
  }
  for (int i = 0; i < NOSE; i++) {
    stayN[i] = (1 - aheadN[i] - behindN[i]) * .982;
  }
  for (int i = 0; i < NOSE; i++) {
    aheadN[i] *= .982;
    behindN[i] *= .982;
  }
  radiate(nosE, An[NOSE - 1]);
  noseOpen = 1;
  bset(Bm, HIGH, rate, 8000, 0, 0);
  bset(Be, HIGH, rate, 8000, 2, 0);
  bset(Bd, BAND, rate, 1500, 1.6, 0);
  bset(Bs, BAND, rate, 2200, .35, 0);
  Bp[27] = 1;
}
typedef struct {
  double a, b, c, da, db, dc;
} meet_t;
AI meet_t meet(double a, double b, double c, double a2, double b2, double c2) {
  double h = 2 / (a + b + c), g = 2 / (a2 + b2 + c2);
  meet_t j = {a * h, b * h, c * h, (a2 * g - a * h) / STEP, (b2 * g - b * h) / STEP, (c2 * g - c * h) / STEP};
  return j;
}
AI void slip(meet_t *j) {
  j->a += j->da;
  j->b += j->db;
  j->c += j->dc;
}
X(tract) void tract(int from, int stop) {
  double rate = O[O_RATE], cr = O[O_CR];
  int N = (int)O[O_N];
  double *out = DA(A_OUT);
  const float *op_ = FA(A_OPEN);
  double hol = O[O_HOLLOW];
  int la = (int)hol - 1;
  for (int n0 = from; n0 < stop; n0 += STEP) {
    double t = n0 / rate, t2 = t + STEP / rate, x = mn(N - 1.001, t * cr), later = mn(N - 1.001, x + STEP / rate * cr);
    int i = (int)x, i2 = (int)later;
    double f = x - i, g = later - i2, A[M], G[M];
    const double *h = DA(A_AREAS) + i * M, *h2 = DA(A_AREAS) + i2 * M;
    for (int j = 0; j < M; j++) {
      A[j] = h[j] + (h[j + M] - h[j]) * f;
      G[j] = h2[j] + (h2[j + M] - h2[j]) * g;
    }
    double av = at(A_STRENGTH, t), dav = (at(A_STRENGTH, t2) - av) / STEP, ah = at(A_AH, t), af = at(A_AF, t) * at(A_RUSH, t);
    if (av + ah + af < 1e-6) {
      double e = 0;
      for (int j = 0; j < M; j++) e = mx(e, mx(ab(Rr[j]), ab(Ll[j])));
      for (int j = 0; j < NOSE; j++) e = mx(e, mx(ab(Rn[j]), ab(Ln[j])));
      if (e < .05) {
        for (int j = 0; j < M; j++) Rr[j] = Ll[j] = 0;
        for (int j = 0; j < NOSE; j++) Rn[j] = Ln[j] = 0;
        for (int j = 0; j < 3; j++) Rp[j] = Lp[j] = 0;
        lipE[0] = lipE[1] = nosE[0] = nosE[1] = lastLip = lastNose = thr = thr2 = 0;
        continue;
      }
    }
    for (int j = 0; j < M - 1; j++) {
      double q = (A[j] - A[j + 1]) / (A[j] + A[j + 1]);
      r[j] = q;
      dr[j] = ((G[j] - G[j + 1]) / (G[j] + G[j + 1]) - q) / STEP;
    }
    double wk = .00035 * O[O_WALL], wall = wk * lerp(A_NECK, x), dwall = (wk * lerp(A_NECK, later) - wall) / STEP;
    double mist = O[O_MIST] * at(A_AIRY, t) / mx(1, at(A_LEVEL, t)), vv = at(A_VOICE, t) / .7,
           puffing = mn(1.5, O[O_LIVELY] == 1 ? vv
                             : vv <= 0        ? 0
                                              : expk(O[O_LIVELY] * logk(vv))),
           mopen = mn(1, FA(A_TIGHT)[i] / 1.2);
    double mouth = A[M - 1], dmouth = (G[M - 1] - mouth) / STEP;
    int place = (int)FA(A_PLACE)[i], teeth = FA(A_TEETH)[i] != 0 ? (int)O[O_TEETHN] : 0, dark = FA(A_DARK)[i] != 0;
    double ls[M], ia[M], ahd[M], bhd[M];
    for (int j = 0; j < M; j++) {
      ia[j] = 1 / A[j];
      ls[j] = 1 - O[O_LOSS] * mn(.05, .0032 + .0030 * __builtin_sqrt(ia[j]));
    }
    ahd[M - 1] = 0;
    bhd[0] = 0;
    for (int j = 1; j < M; j++) {
      double q = O[O_DAMP] * mn(A[j - 1], A[j]);
      ahd[j - 1] = q * ia[j - 1];
      bhd[j] = q * ia[j];
    }
    bset(Bz, LOW, rate, at(A_TILT, t) * O[O_EDGE] * at(A_VIGOUR, t), -3, 0);
    double oq = at(A_OQ, t);
    double port = lerp(A_PALATE, x), port2 = lerp(A_PALATE, later), nose = 1e-4 + 1.6 * port * __builtin_sqrt(port),
           nose2 = 1e-4 + 1.6 * port2 * __builtin_sqrt(port2);
    double rn0 = (nose - An[1]) / (nose + An[1]), dn = ((nose2 - An[1]) / (nose2 + An[1]) - rn0) / STEP;
    rn[0] = rn0;
    if (port > 1e-4) noseOpen = 1;
    else if (noseOpen) {
      double e = 0;
      for (int j = 0; j < NOSE; j++) e = mx(e, mx(ab(Rn[j]), ab(Ln[j])));
      if (e < .02) {
        noseOpen = 0;
        for (int j = 0; j < NOSE; j++) Rn[j] = Ln[j] = 0;
        lastNose = 0;
      }
    }
    double sd = O[O_LATERAL] * at(A_ASIDE, t), sd2 = O[O_LATERAL] * at(A_ASIDE, t2);
    if (mx(sd, sd2) > 1e-3) sideOpen = 1;
    else if (sideOpen) {
      sideOpen = 0;
      for (int j = 0; j < HMAX; j++) Rs[j] = Ls[j] = 0;
    }
    double dl = 1 - O[O_DRAIN] * mn(1, af * 2);
    for (int j = place + 1; j < M; j++) ls[j] *= dl;
    for (int j = 0; j < M; j++) {
      stay[j] = (1 - ahd[j] - bhd[j]) * ls[j];
      ahead[j] = ahd[j] * ls[j];
      behind[j] = bhd[j] * ls[j];
    }
    radiate(lipE, A[M - 1]);
    double nf = at(A_NF, t), nq = at(A_NQ, t);
    int hi = nf > 5000;
    bset(Bh, BAND, rate, nf * (hi ? O[O_KEEN] : 1), mx(.5, nq * (hi ? O[O_NARROW] : .55)), 0);
    double deep = O[O_BODY] * at(A_BRIGHT, t) + O[O_THUD] * at(A_STRUCK, t);
    if (dark) bset(Bd, BAND, rate, nf, 1.6, 0);
    double spread = O[O_LEAK] + .02 * clampd(oq - .55, 0, .3) + .10 * ease(ah * 8) * (1 - ease(av * 6));
    meet_t jv = meet(A[VELUM], A[VELUM + 1], nose, G[VELUM], G[VELUM + 1], nose2),
           jp = meet(A[POCKET], A[POCKET + 1], .6 * .85, G[POCKET], G[POCKET + 1], .6 * .85), jt = {0};
    if (sideOpen) jt = meet(A[TONGUE], A[TONGUE + 1], sd, G[TONGUE], G[TONGUE + 1], sd2);
    double imp = RHOC / A[0], dimp = (RHOC / G[0] - imp) / STEP;
    int spot = place + 1 + teeth;
    if (spot > M - 1) spot = M - 1;
    int cnt = stop - n0 < STEP ? stop - n0 : STEP;
    for (int n = n0; n < n0 + cnt; n++) {
      av += dav;
      double op = op_[n];
      double back = (double)Ll[0] * stay[0] + (double)Ll[1] * ahead[0], z = imp += dimp, lung = O[O_PRESS] * av * av,
             Ag = O[O_OPENING] * mx(0, bq(Bz, op)) + spread, drive = lung - 2 * back, k2 = .5 * RHO * 1.2 / (Ag * Ag),
             k1 = z + 1.2e-2 * 1.8e-2 / (Ag * Ag * Ag) * .3, ad = ab(drive),
             u = (__builtin_sqrt(k1 * k1 + 4 * k2 * ad) - k1) / (2 * k2);
      if (drive < 0) u = -u;
      double white = noise(), voiced = mn(1, av * 3), puff = 1 - voiced + voiced * (.15 + 1.5 * op),
             o = bq(Be, bq(Bm, white)) * mn(1.2, av) * puffing * (.25 + op) * mopen * mist, soft = bq(Bs, white),
             into = back + z * u + soft * (ah + .02 * av) * puff * 900 * O[O_BREATH];
      double raw = bq(Bh, white) + deep * soft,
             hs = (dark ? 2 * bq(Bd, raw) : raw) * af * 5200 * O[O_HISS] * (1 + .8 * voiced * (op - .5));
      R_ ri[M], le[M];
      for (int j = 0; j < M; j++) ri[j] = Rr[j] * stay[j] + Rr[j - 1] * behind[j] + Rr[j + 1] * ahead[j];
      for (int j = 0; j < M; j++) le[j] = Ll[j] * stay[j] + Ll[j - 1] * behind[j] + Ll[j + 1] * ahead[j];
      for (int j = 0; j < M - 1; j++) r[j] += dr[j];
      for (int j = 0; j < M - 1; j++) {
        R_ w = r[j] * (ri[j] - le[j + 1]);
        Ll[j] = le[j + 1] + w;
        Rr[j + 1] = ri[j] + w;
      }
      Rr[0] = into;
      {
        slip(&jp);
        double s = Lp[0] * .93, p = jp.a * ri[1] + jp.b * le[2] + jp.c * s;
        Ll[1] = p - ri[1];
        Rr[2] = p - le[2];
        double e = Rp[2] * .93;
        Rp[2] = Rp[1];
        Rp[1] = Rp[0];
        Lp[0] = Lp[1];
        Lp[1] = Lp[2];
        Rp[0] = p - s;
        Lp[2] = e;
      }
      if (noseOpen) {
        slip(&jv);
        rn[0] += dn;
        double s = Ln[0] * .982, p = jv.a * ri[VELUM] + jv.b * le[VELUM + 1] + jv.c * s;
        Ll[VELUM] = p - ri[VELUM];
        Rr[VELUM + 1] = p - le[VELUM + 1];
        R_ a[NOSE], b[NOSE];
        for (int j = 0; j < NOSE; j++) a[j] = Rn[j] * stayN[j] + Rn[j - 1] * behindN[j] + Rn[j + 1] * aheadN[j];
        for (int j = 0; j < NOSE; j++) b[j] = Ln[j] * stayN[j] + Ln[j - 1] * behindN[j] + Ln[j + 1] * aheadN[j];
        for (int j = 0; j < NOSE - 1; j++) {
          R_ w = rn[j] * (a[j] - b[j + 1]);
          Ln[j] = b[j + 1] + w;
          Rn[j + 1] = a[j] + w;
        }
        Rn[0] = p - s;
        double rf = refl(nosE, a[NOSE - 1]), uN = (a[NOSE - 1] - rf) * An[NOSE - 1] / RHOC;
        Ln[NOSE - 1] = rf;
        o += uN - lastNose;
        lastNose = uN;
      }
      if (sideOpen) {
        slip(&jt);
        double s = Ls[0] * .98, p = jt.a * ri[TONGUE] + jt.b * le[TONGUE + 1] + jt.c * s;
        Ll[TONGUE] = p - ri[TONGUE];
        Rr[TONGUE + 1] = p - le[TONGUE + 1];
        double e = Rs[la] * .98;
        for (int q = la; q > 0; q--) Rs[q] = Rs[q - 1];
        for (int q = 0; q < la; q++) Ls[q] = Ls[q + 1];
        Rs[0] = p - s;
        Ls[la] = e;
      }
      Rr[spot] += hs;
      double rt = ri[M - 1], rf = refl(lipE, rt), uL = (rt - rf) * (mouth += dmouth) / RHOC;
      Ll[M - 1] = rf;
      o += uL - lastLip;
      lastLip = uL;
      thr += (into + back - thr) * .035;
      thr2 += (thr - thr2) * .035;
      out[n] = o + thr2 * (wall += dwall);
    }
  }
  float *dry = FA(A_DRY);
  for (int n = from; n < stop; n += 64) {
    double t = n / rate, dim = T[A_DIM] ? 1 - .62 * at(A_DIM, t) : 1, st = at(A_STRUCK, t);
    bset(Bp, LOW, rate, O[O_AIR] * dim + 3800 * at(A_BRIGHT, t) * mn(1, 3 * at(A_AF, t)), -2, 0);
    bset(Bp + 9, SHELF, rate, O[O_CROWNAT], .8,
         O[O_CROWN] * dim * (1 - (1 - O[O_CROWNHISS]) * at(A_HISSING, t) - O[O_CROWNHISS] * st));
    bset(Bp + 18, PEAK, rate, 3300, .55, O[O_GLOSS] * (at(A_ROUND, t) - 1));
    double loud = at(A_LEVEL, t) * O[O_SCALE], sl = (at(A_LEVEL, t + 64 / rate) * O[O_SCALE] - loud) / 64;
    int c = stop - n < 64 ? stop - n : 64;
    cascade4(out + n, c, Bp);
    for (int i = 0; i < c; i++) dry[n + i] = out[n + i] * (loud + sl * i);
  }
}
/* ---- resampler */
static int rsN, rsStride, rsBefore;
static double rsRatio, rsHalf;
X(rs_init) int rs_init(double ratio) {
  rsRatio = ratio;
  rsHalf = 11 * mx(1, ratio);
  double cut = .92 / mx(1, ratio);
  rsBefore = (int)__builtin_ceil(rsHalf);
  int taps = 2 * rsBefore + 1;
  rsStride = (taps + 3) & ~3;
  rsN = 0;
  float *w = FA(A_ROWS);
  for (int f = 0; f <= 512; f++)
    for (int k = 0; k < rsStride; k++) {
      double x = ab(k - rsBefore - f / 512.), v = 0;
      if (x < rsHalf) {
        double y = x * cut, z = y - 2 * fl(y / 2 + .5);
        double u = x / rsHalf;
        v = cut * (x > 1e-9 ? sink(PI * z) / (PI * y) : 1) *
            (.42 + .5 * cosk(PI * u) + .08 * (2 * cosk(PI * u) * cosk(PI * u) - 1));
      }
      w[f * rsStride + k] = v;
    }
  return rsStride;
}
X(resample) int resample(int ready, int last, int outLen) {
  int len = (int)O[O_LEN];
  const float *in = FA(A_DRY), *rows = FA(A_ROWS);
  float *out = FA(A_RAW);
  for (; rsN < outLen; rsN++) {
    double p = rsN * rsRatio;
    int e = (int)(p + rsHalf);
    if (e > len - 1) e = len - 1;
    if (!last && e >= ready) break;
    int c = (int)p, f = (int)((p - c) * 512 + .5);
    const float *w = rows + f * rsStride, *s = in + c - rsBefore; /* dry has zeros on both sides */
    f4 a = {0, 0, 0, 0};
    for (int k = 0; k < rsStride; k += 4) a += *(const f4 *)(s + k) * *(const f4 *)(w + k);
    out[rsN] = a[0] + a[1] + a[2] + a[3];
  }
  return rsN;
}
/* ---- tone */
static double Bt[16 * 9], Wt[8] = {1.3, 1.3, 1.3, 1.5, 1.9, 2.1, 2, 1.6}, Ft[8] = {240, 480, 900, 1500, 2500, 3500, 4800, 7000};
X(btone) void *btone(void) {
  Bt[15 * 9] = 1;
  return Bt;
}
X(tone) int tone(int n, int ready, int count, double size) {
  float *s = FA(A_RAW);
  const float *rows = FA(A_TROWS), *hues = FA(A_HUES), *gain = FA(A_GAIN);
  static double w[41], sum;
  if (!sum)
    for (int k = 0; k < 41; k++) sum += w[k] = 1 + cosk(PI * (k - 20) / 21.);
  while (n < ready) {
    int k = n / 48, end = (k + 1) * 48;
    if (end > ready) end = ready;
    if (n % 48 == 0)
      for (int b = 0; b < 8; b++) {
        double v = 0;
        for (int j = -20; j <= 20; j++) {
          int q = k + j;
          if (q >= 0 && q < count) v += w[j + 20] * rows[b * count + q];
        }
        bset(Bt + (2 + b) * 9, PEAK, 48000, mn(10500, Ft[b] * size), Wt[b], v / sum + hues[b * count + k]);
      }
    double x[48];
    int c = end - n;
    for (int i = 0; i < c; i++) x[i] = s[n + i] * (gain[k] + (gain[k + 1] - gain[k]) * ((n + i) / 48. - k));
    for (int q = 0; q < 4; q++) cascade4(x, c, Bt + q * 36);
    for (int i = 0; i < c; i++) s[n + i] = x[i];
    n = end;
  }
  return n;
}
/* ---- loudness */
static double Bea[2][18];
X(ear_init) void ear_init(void) {
  for (int i = 0; i < 2; i++) {
    bset(Bea[i], HIGH, 48000, 420, -3, 0);
    bset(Bea[i] + 9, PEAK, 48000, 2600, .7, 2.5);
  }
}
X(ear) void ear(int w, int a, int b) {
  const float *s = FA(A_RAW);
  double *p = DA(w ? A_POWH : A_POW), *q = DA(A_PLAIN);
  double acc = p[a], ac2 = w ? q[a] : 0;
  for (int i = a; i < b; i++) {
    double v = bq(Bea[w] + 9, bq(Bea[w], s[i]));
    p[i + 1] = acc += v * v;
    if (w) q[i + 1] = ac2 += (double)s[i] * s[i];
  }
}
static int ek, ej;
X(even) void even(int g0, int end, int ns, int nb, double most) {
  float *s = FA(A_RAW);
  const double *sp = DA(A_SPOTS), *bu = DA(A_BURSTS);
  double was = 1e9, m = 1;
  for (int n = g0; n < end; n++) {
    double t = n / 48000.;
    while (ek < ns - 1 && t > sp[ek * 4 + 4] - sp[ek * 4 + 5]) ek++;
    const double *a = sp + ek * 4, *b = ek + 1 < ns ? a + 4 : 0;
    double g = a[2], l = a[3];
    if (b && t > a[0] + a[1]) {
      double x = ease((t - a[0] - a[1]) / (b[0] - b[1] - a[0] - a[1]));
      g += (b[2] - a[2]) * x;
      l += (b[3] - a[3]) * x;
    }
    while (ej < nb && t > bu[ej * 2 + 1] + .025) ej++;
    if (l > most && ej < nb && t > bu[ej * 2])
      g += (most - l) * ease((t - bu[ej * 2]) / .02) * (1 - ease((t - bu[ej * 2 + 1] - .008) / .017));
    if (g != was) {
      m = p10(g / 20);
      was = g;
    }
    s[n] *= m;
  }
}
X(hshape) void hshape(int a, int b, int steps) {
  const float *r = FA(A_HRAW);
  float *g = FA(A_HGAIN);
  double w[9], wt = 0;
  for (int k = -4; k <= 4; k++) wt += w[k + 4] = 1 + cosk(PI * k / 5.);
  for (; a < b; a++) {
    double sum = 0;
    for (int k = -4; k <= 4; k++) {
      double l = 0;
      for (int q = -3; q <= 3; q++) {
        int i = a + k + q;
        if (i >= 0 && i < steps) l = mn(l, r[i]);
      }
      sum += w[k + 4] * l;
    }
    g[a] = sum == 0 ? 1 : p10(sum / wt / 20);
  }
}
X(hgain) void hgain(int a, int b) {
  float *s = FA(A_RAW);
  const float *g = FA(A_HGAIN);
  for (; a < b; a++) {
    int k = a / 48;
    double f = a / 48. - k;
    s[a] *= g[k] + ((double)g[k + 1] - g[k]) * f;
  }
}
/* ---- closing */
static double Bf[36];
X(bfin) void *bfin(void) {
  Bf[27] = 1;
  return Bf;
}
AI double tanhk(double x) {
  x = clampd(x, -12, 12) / 16;
  double q = x * x, t = x * (10395 + q * (1260 + q * 21)) / (10395 + q * (4725 + q * (210 + q)));
  t = 2 * t / (1 + t * t);
  t = 2 * t / (1 + t * t);
  t = 2 * t / (1 + t * t);
  return 2 * t / (1 + t * t);
}
X(allpass) void allpass(int k, int from, int to, int d, double sp, double scale) {
  const float *restrict f = FA(k ? A_S0 + k - 1 : A_RAW);
  float *restrict x = FA(A_S0 + k);
  int i = from;
  for (; i < to && i < d; i++) x[i] = -sp * scale * f[i];
  float a = -sp * scale, c = scale, e = sp;
  for (; i < to;) {
    int m = i + 16 < to ? i + 16 : to;
#pragma clang loop vectorize(assume_safety)
    for (int q = i; q < m; q++) x[q] = a * f[q] + c * f[q - d] + e * x[q - d];
    i = m;
  }
}
X(echo) void echo(int from, int to, int d, float g) {
  float *restrict o = FA(A_SAMPLES);
  const float *restrict k = FA(A_KEPT);
  if (from < d) from = d;
  for (int i = from; i < to; i++) o[i] += g * k[i - d];
}
X(tail) void tail(int from, int to, double gain) {
  float *o = FA(A_SAMPLES);
  double x[64];
  for (int n = from; n < to; n += 64) {
    int c = to - n < 64 ? to - n : 64;
    for (int i = 0; i < c; i++) x[i] = o[n + i];
    cascade4(x, c, Bf);
    for (int i = 0; i < c; i++) {
      double v = (float)(tanhk(1.5 * x[i]) / 1.5) * gain, z = ab(v), y = .8 + .18 * tanhk((z - .8) / .18);
      o[n + i] = z < .8 ? v : v < 0 ? -y : y;
    }
  }
}
