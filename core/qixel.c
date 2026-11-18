// qixel engine: halftone QR codes. Freestanding C, compiled to wasm32 (see build.ps1).
//
// Grid: every QR module is split into 3x3 subpixels (S = 3N). Functional modules and
// modules outside the user mask keep all nine subpixels in the QR color. Masked data
// modules keep only the center subpixel; the other eight carry the dithered image.
// The dither is constrained serpentine Floyd-Steinberg with GAED (Chung et al. 2011),
// ported from qr-sys/halftoneqr.
//
// Stages, each recomputed only when its inputs change:
//   qx_prepare  frame image  -> tone-mapped base + gradient fields
//   qx_render   text, mask   -> pattern choice + dither bits
//   qx_colorize colors       -> RGBA

#include "qrcodegen.c"  // unity build: exposes nayuki's internal helpers

#define EXPORT(name) __attribute__((export_name(#name)))
#define NMAX 177
#define SMAX (NMAX * 3)
#define MRES 384  // painted mask side, set by the JS mask canvas
#define ARES 128  // auto-mask analysis side

#define TONE_LO 0.15f   // tonal compression keeps headroom for the forced QR subpixels
#define TONE_HI 0.85f
#define DAMP 0.8f       // damping of error injected by locked subpixels
#define EDGE_K 2.5f     // GAED edge enhancement (paper value)
#define EDGE_T 0.3f     // relative Sobel threshold
#define T_V 0.6f        // GAED neighborhood difference threshold
#define DT_CLAMP 0.4f
#define PI 3.14159265f

__attribute__((import_module("env"), import_name("log")))
extern void js_log(int code, int a, int b);

enum { LOG_PATTERN = 1, LOG_AUTOMASK = 2, LOG_RANGE = 3 };

// ---- libc subset (bulk-memory lowers these builtins to memory.fill / memory.copy) ----

void *memset(void *d, int c, size_t n) { __builtin_memset(d, c, n); return d; }
void *memcpy(void *d, const void *s, size_t n) { __builtin_memmove(d, s, n); return d; }
void *memmove(void *d, const void *s, size_t n) { __builtin_memmove(d, s, n); return d; }
size_t strlen(const char *s) { const char *p = s; while (*p) p++; return (size_t)(p - s); }
char *strchr(const char *s, int c) { for (;; s++) { if (*s == (char)c) return (char *)s; if (!*s) return NULL; } }

// ---- math ----

static inline float absf(float x) { return __builtin_fabsf(x); }
static inline float clampf(float x, float lo, float hi) { return x < lo ? lo : x > hi ? hi : x; }

static float exp2_(float x) {
	if (x < -126.f) return 0.f;
	if (x > 126.f) x = 126.f;
	float fi = __builtin_floorf(x), f = x - fi;
	float p = 1.f + f * (0.6931472f + f * (0.2402265f + f * (0.0555041f + f * (0.0096181f + f * 0.0013334f))));
	union { float f; int i; } u = { .i = ((int)fi + 127) << 23 };
	return p * u.f;
}

static float log2_(float x) {
	union { float f; int i; } u = { .f = x };
	float e = (float)(((u.i >> 23) & 255) - 127);
	u.i = (u.i & 0x7FFFFF) | (127 << 23);
	float t = (u.f - 1.f) / (u.f + 1.f), t2 = t * t;
	return e + 2.8853901f * t * (1.f + t2 * (0.3333333f + t2 * (0.2f + t2 * 0.1428571f)));
}

static inline float exp_(float x) { return exp2_(x * 1.4426950f); }
static inline float pow_(float x, float y) { return x <= 0.f ? 0.f : exp2_(y * log2_(x)); }

static float atan2_(float y, float x) {
	float ax = absf(x), ay = absf(y), mx = ax > ay ? ax : ay, mn = ax > ay ? ay : ax;
	if (mx == 0.f) return 0.f;
	float a = mn / mx, s = a * a;
	float r = ((-0.0464964749f * s + 0.15931422f) * s - 0.327622764f) * s * a + a;
	if (ay > ax) r = 1.57079637f - r;
	if (x < 0.f) r = PI - r;
	return y < 0.f ? -r : r;
}

// GAED's normalized inverted-Gaussian ramp: 0 at v = 0, 1 for v >= t (Fig. 4 / 6).
static float ramp(float v, float t) {
	if (v >= t) return 1.f;
	float sig2 = (t / 1.5f) * (t / 1.5f), floor = exp_(-2.25f);
	return clampf((exp_(-(v - t) * (v - t) / sig2) - floor) / (1.f - floor), 0.f, 1.f);
}

// ---- buffers (JS reads/writes through the ptr_* exports) ----

static uint8_t text_[4096];
static uint8_t qr_[qrcodegen_BUFFER_LEN_MAX], tmp_[qrcodegen_BUFFER_LEN_MAX];
static uint8_t rgba_[SMAX * SMAX * 4];   // frame image at S x S (input)
static uint8_t mask_[MRES * MRES];       // painted mask alpha (input)
static uint8_t auto_in_[ARES * ARES * 4], auto_out_[ARES * ARES];
static uint8_t out_[SMAX * SMAX * 4];    // colorized result (output)
static uint8_t luma_[SMAX * SMAX], bits_[SMAX * SMAX], edge_[SMAX * SMAX];
static float base_[SMAX * SMAX], dt_[SMAX * SMAX], dfmg_[SMAX * SMAX], og_[SMAX * SMAX], buf_[SMAX * SMAX];
static uint8_t func_[NMAX * NMAX], free_[NMAX * NMAX], dark_[NMAX * NMAX];
static float dfog_lut_[512];
static int prepared_n_;

EXPORT(ptr_text) uint8_t *ptr_text(void) { return text_; }
EXPORT(ptr_rgba) uint8_t *ptr_rgba(void) { return rgba_; }
EXPORT(ptr_mask) uint8_t *ptr_mask(void) { return mask_; }
EXPORT(ptr_auto_in) uint8_t *ptr_auto_in(void) { return auto_in_; }
EXPORT(ptr_auto_out) uint8_t *ptr_auto_out(void) { return auto_out_; }
EXPORT(ptr_out) uint8_t *ptr_out(void) { return out_; }
EXPORT(ptr_free) uint8_t *ptr_free(void) { return free_; }  // N x N halftoned modules, valid after qx_render
EXPORT(mask_res) int mask_res(void) { return MRES; }
EXPORT(auto_res) int auto_res(void) { return ARES; }

static bool encode(int version, int pattern) {
	return qrcodegen_encodeText((const char *)text_, tmp_, qr_, qrcodegen_Ecc_HIGH,
		version, version, (enum qrcodegen_Mask)pattern, false);
}

/** Smallest version that holds the NUL-terminated text at EC level H, 0 if none. */
EXPORT(qx_fit) int qx_fit(void) {
	if (!qrcodegen_encodeText((const char *)text_, tmp_, qr_, qrcodegen_Ecc_HIGH,
			1, 40, qrcodegen_Mask_0, false)) return 0;
	return (qrcodegen_getSize(qr_) - 17) / 4;
}

// ---- stage 1: tone mapping + GAED gradient fields ----

static void gaed_fields(int s) {
	int n = s * s;
	float mgmax = 0.f;
	for (int y = 0; y < s; y++) {
		int ym = y > 0 ? y - 1 : 0, yp = y + 1 < s ? y + 1 : y;
		const float *a = base_ + ym * s, *b = base_ + y * s, *c = base_ + yp * s;
		for (int x = 0; x < s; x++) {
			int xm = x > 0 ? x - 1 : 0, xp = x + 1 < s ? x + 1 : x;
			float gx = (c[xm] + 2.f * c[x] + c[xp]) - (a[xm] + 2.f * a[x] + a[xp]);
			float gy = (a[xp] + 2.f * b[xp] + c[xp]) - (a[xm] + 2.f * b[xm] + c[xm]);
			float mg = __builtin_sqrtf(gx * gx + gy * gy);
			dfmg_[y * s + x] = mg;  // raw magnitude for now
			og_[y * s + x] = atan2_(gx, gy);
			if (mg > mgmax) mgmax = mg;
			float nb = (a[xm] + a[x] + a[xp] + b[xm] + b[xp] + c[xm] + c[x] + c[xp]) * 0.125f;
			buf_[y * s + x] = nb - b[x];  // scratch: neighborhood difference v
		}
	}

	// 99th percentile normalization so EDGE_T means the same for every image
	static int hist[1024];
	memset(hist, 0, sizeof hist);
	float q = 0.f;
	if (mgmax > 1e-6f) {
		for (int i = 0; i < n; i++) hist[(int)(dfmg_[i] / mgmax * 1023.f)]++;
		int target = n - n / 100, acc = 0, bin = 0;
		while (bin < 1023 && (acc += hist[bin]) < target) bin++;
		q = (bin + 1) / 1024.f * mgmax;
	}

	for (int i = 0; i < n; i++) {
		float m = q > 1e-6f ? clampf(dfmg_[i] / q, 0.f, 1.f) : 0.f;
		float dfmg = ramp(m, EDGE_T), v = buf_[i];
		float dg = (v < 0.f ? -1.f : 1.f) * ramp(absf(v), T_V);
		dfmg_[i] = dfmg;
		edge_[i] = m >= EDGE_T;
		dt_[i] = clampf(EDGE_K * dfmg * dg, -DT_CLAMP, DT_CLAMP);
	}
}

/**
 * Builds the base image for an n-module code from rgba_ (S x S, S = 3n):
 * luma composited on white, 1% autocontrast, contrast around mid-gray, gamma.
 */
EXPORT(qx_prepare) void qx_prepare(int n, float contrast, float gamma) {
	int s = n * 3, count = s * s;
	static int hist[256];
	memset(hist, 0, sizeof hist);
	for (int i = 0; i < count; i++) {
		const uint8_t *p = rgba_ + i * 4;
		int l = (77 * p[0] + 150 * p[1] + 29 * p[2]) >> 8;
		l = (l * p[3] + 255 * (255 - p[3]) + 127) / 255;
		luma_[i] = (uint8_t)l;
		hist[l]++;
	}
	int clip = count / 100, lo = 0, hi = 255, acc = 0;
	while (lo < 255 && (acc += hist[lo]) <= clip) lo++;
	acc = 0;
	while (hi > 0 && (acc += hist[hi]) <= clip) hi--;
	if (hi <= lo) { lo = 0; hi = 255; }
	js_log(LOG_RANGE, lo, hi);

	float lut[256];
	for (int v = 0; v < 256; v++) {
		float t = clampf((v - lo) / (float)(hi - lo), 0.f, 1.f);
		t = clampf(0.5f + (t - 0.5f) * contrast, 0.f, 1.f);
		lut[v] = pow_(t, gamma);
	}
	for (int i = 0; i < count; i++) base_[i] = lut[luma_[i]];
	gaed_fields(s);
	prepared_n_ = n;
}

// ---- stage 2: pattern choice + constrained GAED dither ----

static void function_modules(int version, int n) {
	initializeFunctionModules(version, tmp_);  // marks every functional module dark
	for (int y = 0; y < n; y++)
		for (int x = 0; x < n; x++) func_[y * n + x] = getModuleBounded(tmp_, x, y);
}

/** free_ = data modules whose painted mask covers at least half of their area. */
static int masked_modules(int n) {
	static uint16_t cover[NMAX * NMAX], area[NMAX * NMAX];
	static int col[MRES];
	memset(cover, 0, sizeof(uint16_t) * n * n);
	memset(area, 0, sizeof(uint16_t) * n * n);
	for (int x = 0; x < MRES; x++) col[x] = x * n / MRES;
	for (int y = 0; y < MRES; y++) {
		const uint8_t *row = mask_ + y * MRES;
		uint16_t *c = cover + y * n / MRES * n, *a = area + y * n / MRES * n;
		for (int x = 0; x < MRES; x++) {
			a[col[x]]++;
			c[col[x]] += row[x] >= 128;
		}
	}
	int count = 0;
	for (int i = 0; i < n * n; i++) {
		free_[i] = !func_[i] && cover[i] * 2 >= area[i];
		count += free_[i];
	}
	return count;
}

/**
 * Among the mask patterns with an acceptable ISO penalty, picks the one whose
 * center subpixels agree best with the image under the mask.
 */
static int choose_pattern(int version, int n, int masked) {
	long pen[8], minpen = 0x7fffffffL;
	float cost[8];
	for (int p = 0; p < 8; p++) {
		encode(version, p);
		pen[p] = getPenaltyScore(qr_);
		if (pen[p] < minpen) minpen = pen[p];
		float c = 0.f;
		if (masked) {
			for (int my = 0; my < n; my++)
				for (int mx = 0; mx < n; mx++) {
					if (!free_[my * n + mx]) continue;
					float t = TONE_LO + base_[(my * 3 + 1) * n * 3 + mx * 3 + 1] * (TONE_HI - TONE_LO);
					c += getModuleBounded(qr_, mx, my) ? t : 1.f - t;
				}
		}
		cost[p] = c;
	}
	int best = -1;
	for (int p = 0; p < 8; p++) {
		if (pen[p] * 4 > minpen * 5) continue;  // within +25% of the best penalty
		if (best < 0 || (masked ? cost[p] < cost[best] : pen[p] < pen[best])) best = p;
	}
	js_log(LOG_PATTERN, best, (int)pen[best]);
	return best;
}

static void dither(int s, int n) {
	const float base_w[4] = { 7.f / 16, 3.f / 16, 5.f / 16, 1.f / 16 };
	const float rank_w[4] = { 7.f / 16, 5.f / 16, 3.f / 16, 1.f / 16 };
	for (int i = 0; i < s * s; i++) buf_[i] = TONE_LO + base_[i] * (TONE_HI - TONE_LO);

	for (int y = 0; y < s; y++) {
		int serp = y & 1, dx = serp ? -1 : 1, my = y / 3, cy = y % 3 == 1;
		for (int k = 0; k < s; k++) {
			int x = serp ? s - 1 - k : k, i = y * s + x, m = my * n + x / 3;
			bool locked = !free_[m] || (cy && x % 3 == 1);
			float old = buf_[i], nv;
			if (locked) nv = dark_[m] ? 0.f : 1.f;
			else nv = old >= 0.5f + dt_[i] ? 1.f : 0.f;
			bits_[i] = nv > 0.5f;
			float err = (old - nv) * (locked ? DAMP : 1.f);
			if (err == 0.f) continue;

			// FS neighbors: ahead, below-behind, below, below-ahead
			int nx[4] = { x + dx, x - dx, x, x + dx }, ny[4] = { y, y + 1, y + 1, y + 1 };
			bool in[4];
			for (int j = 0; j < 4; j++) in[j] = nx[j] >= 0 && nx[j] < s && ny[j] < s;
			float wt[4] = { base_w[0], base_w[1], base_w[2], base_w[3] };

			// RULE_2: on edges, hand the larger weights to the neighbors with the
			// strongest edge response so error travels along edges, not across them
			bool adaptive = false;
			if (edge_[i])
				for (int j = 0; j < 4; j++)
					if (in[j] && edge_[ny[j] * s + nx[j]]) { adaptive = true; break; }
			if (adaptive) {
				float r[4];
				for (int j = 0; j < 4; j++) {
					if (!in[j]) { r[j] = -1.f; continue; }
					int ni = ny[j] * s + nx[j];
					float d = absf(og_[i] - og_[ni]);
					if (d > PI) d = 2.f * PI - d;
					r[j] = dfmg_[ni] * dfog_lut_[(int)(d * (511.f / PI))];
				}
				for (int rank = 0; rank < 4; rank++) {
					int b = -1;
					for (int j = 0; j < 4; j++)
						if (r[j] > -1.5f && (b < 0 || r[j] > r[b])) b = j;
					if (b < 0) break;
					wt[b] = rank_w[rank];
					r[b] = -2.f;
				}
			}
			for (int j = 0; j < 4; j++)
				if (in[j]) buf_[ny[j] * s + nx[j]] += err * wt[j];
		}
	}
}

/** Renders the prepared base into bits_. Returns the chosen mask pattern, -1 on error. */
EXPORT(qx_render) int qx_render(int version) {
	int n = version * 4 + 17;
	if (version < 1 || version > 40 || n != prepared_n_) return -1;
	function_modules(version, n);
	int masked = masked_modules(n);
	int pattern = choose_pattern(version, n, masked);
	if (!encode(version, pattern)) return -1;
	for (int y = 0; y < n; y++)
		for (int x = 0; x < n; x++) dark_[y * n + x] = getModuleBounded(qr_, x, y);
	dither(n * 3, n);
	return pattern;
}

// ---- stage 3: duotone ----

/** Colors are packed little-endian RGBA (r | g << 8 | b << 16 | a << 24). */
EXPORT(qx_colorize) void qx_colorize(int n, uint32_t dark, uint32_t light) {
	int count = n * 3 * n * 3;
	uint32_t *o = (uint32_t *)out_;
	for (int i = 0; i < count; i++) o[i] = bits_[i] ? light : dark;
}

// ---- auto mask: alpha if present, else distance from the border color ----

static int median_bin(const int *hist, int total) {
	int acc = 0, i = 0;
	while (i < 255 && (acc += hist[i]) * 2 < total) i++;
	return i;
}

/** Fills auto_out_ (ARES x ARES, 0/255). Returns 0 alpha, 1 background distance, 2 fallback disc. */
EXPORT(qx_auto_mask) int qx_auto_mask(void) {
	const int r = ARES, count = r * r;
	int clear = 0;
	for (int i = 0; i < count; i++) clear += auto_in_[i * 4 + 3] < 128;
	int kind = 0;

	if (clear > count / 50 && clear < count - count / 50) {
		for (int i = 0; i < count; i++) auto_out_[i] = auto_in_[i * 4 + 3] >= 128 ? 255 : 0;
	} else {
		kind = 1;
		static int hr[256], hg[256], hb[256], hd[256];
		memset(hr, 0, sizeof hr); memset(hg, 0, sizeof hg); memset(hb, 0, sizeof hb); memset(hd, 0, sizeof hd);
		int ring = 0;
		for (int y = 0; y < r; y++)
			for (int x = 0; x < r; x++) {
				if (x > 1 && y > 1 && x < r - 2 && y < r - 2) continue;
				const uint8_t *p = auto_in_ + (y * r + x) * 4;
				hr[p[0]]++; hg[p[1]]++; hb[p[2]]++; ring++;
			}
		int br = median_bin(hr, ring), bg = median_bin(hg, ring), bb = median_bin(hb, ring);
		for (int i = 0; i < count; i++) {
			const uint8_t *p = auto_in_ + i * 4;
			auto_out_[i] = (uint8_t)((abs(p[0] - br) + abs(p[1] - bg) + abs(p[2] - bb)) / 3);
		}
		// foreground = differs from the background color clearly more than the border does
		// (median, so a subject touching the edge doesn't raise the bar)
		for (int y = 0; y < r; y++)
			for (int x = 0; x < r; x++)
				if (x <= 1 || y <= 1 || x >= r - 2 || y >= r - 2) hd[auto_out_[y * r + x]]++;
		int t = median_bin(hd, ring) * 2 + 12;
		if (t < 20) t = 20;
		for (int i = 0; i < count; i++) auto_out_[i] = auto_out_[i] > t ? 255 : 0;
	}

	// majority filter (5x5, twice) removes speckle and small holes
	static uint8_t tmp[ARES * ARES];
	for (int pass = 0; pass < 2; pass++) {
		for (int y = 0; y < r; y++)
			for (int x = 0; x < r; x++) {
				int on = 0, all = 0;
				for (int v = y - 2; v <= y + 2; v++)
					for (int u = x - 2; u <= x + 2; u++)
						if (u >= 0 && v >= 0 && u < r && v < r) { all++; on += auto_out_[v * r + u] != 0; }
				tmp[y * r + x] = on * 2 > all ? 255 : 0;
			}
		memcpy(auto_out_, tmp, sizeof tmp);
	}

	// fill holes: background not reachable from the border belongs to the subject (a face
	// enclosed by darker hair and clothes). Alpha masks keep their holes on purpose.
	if (kind == 1) {
		static int queue[ARES * ARES];
		int head = 0, tail = 0;
		for (int i = 0; i < count; i++) {
			int x = i % r, y = i / r;
			if ((x == 0 || y == 0 || x == r - 1 || y == r - 1) && !auto_out_[i]) { auto_out_[i] = 1; queue[tail++] = i; }
		}
		while (head < tail) {
			int i = queue[head++], x = i % r, y = i / r;
			int nb[4] = { x > 0 ? i - 1 : -1, x < r - 1 ? i + 1 : -1, y > 0 ? i - r : -1, y < r - 1 ? i + r : -1 };
			for (int k = 0; k < 4; k++)
				if (nb[k] >= 0 && !auto_out_[nb[k]]) { auto_out_[nb[k]] = 1; queue[tail++] = nb[k]; }
		}
		for (int i = 0; i < count; i++) auto_out_[i] = auto_out_[i] == 1 ? 0 : 255;
	}

	int on = 0;
	for (int i = 0; i < count; i++) on += auto_out_[i] != 0;
	if (on < count / 25 || on > count - count / 12) {
		kind = 2;
		float c = (r - 1) * 0.5f, rad = r * 0.34f;
		for (int y = 0; y < r; y++)
			for (int x = 0; x < r; x++)
				auto_out_[y * r + x] = (x - c) * (x - c) + (y - c) * (y - c) <= rad * rad ? 255 : 0;
	}
	js_log(LOG_AUTOMASK, kind, on * 100 / count);
	return kind;
}

EXPORT(qx_init) void qx_init(void) {
	// DF_OG (Eq. 7) by orientation difference d in [0, pi]
	float sig2 = (PI / 3.f) * (PI / 3.f), emin = exp_(-(PI * PI / 4.f) / sig2);
	for (int i = 0; i < 512; i++) {
		float d = i * (PI / 511.f) - PI / 2.f;
		dfog_lut_[i] = 1.f - (exp_(-d * d / sig2) - emin) / (1.f - emin);
	}
}
