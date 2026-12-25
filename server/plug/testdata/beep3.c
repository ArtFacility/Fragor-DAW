// A small VST3 plugin for the tests, written out without the VST3 headers: a sine per key and one knob, in two halves that send each
// other a message, and on X11 a window.
//   cc -shared -fPIC -o beep3.so beep3.c -lm
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef uint8_t id_t16[16]; typedef struct obj { void *const *t; } obj; typedef int32_t R;
#define W(a) (a) >> 24 & 255, (a) >> 16 & 255, (a) >> 8 & 255, (a) & 255
#define ID(n, a, b, c, d) static const id_t16 n = {W(a##u), W(b##u), W(c##u), W(d##u)}
ID(UNKNOWN, 0x00000000, 0x00000000, 0xC0000000, 0x00000046); ID(FACTORY2, 0x0007B650, 0xF24B4C0B, 0xA464EDB9, 0xF00B2ABB); ID(COMPONENT, 0xE831FF31, 0xF2D54301, 0x928EBBEE, 0x25697802);
ID(PROCESSOR, 0x42043F99, 0xB7DA453C, 0xA569E79D, 0x9AAEC33D); ID(CONTROLLER, 0xDCD7BBE3, 0x7742448D, 0xA874AACC, 0x979C759E); ID(CONNECTION, 0x70A4156F, 0x6E6E4026, 0x989148BF, 0xAA60D8D1);
ID(HOST, 0x58E595CC, 0xDB2D4969, 0x8B6AAF8C, 0x36A664E5); ID(MESSAGE, 0x936F033B, 0xC6C047DB, 0xBB0882F8, 0x13C1E613); ID(LOOP, 0x18C35366, 0x97764F1A, 0x9C5B8385, 0x7A871389); ID(TIMER, 0x10BDD94F, 0x41424774, 0x821FAD8F, 0xECA72CA9);
ID(MINE, 0x46524147, 0x4F520001, 0x00000000, 0x00000001); ID(MINE2, 0x46524147, 0x4F520001, 0x00000000, 0x00000002);
#define SAME(a, b) !memcmp(a, b, 16)
#define DO(o, n, T, ...) ((T)((obj *)(o))->t[n])((void *)(o), ##__VA_ARGS__)
typedef R (*F0)(void *); typedef R (*F1)(void *, void *); typedef R (*F2)(void *, void *, void *); typedef R (*F3)(void *, void *, void *, void *); typedef void *(*P0)(void *);
typedef struct { id_t16 cid; int32_t many; char category[32], name[64]; uint32_t flags; char sub[128], vendor[64], version[64], sdk[64]; } class_t;
typedef struct { int32_t media, dir, channels; uint16_t name[128]; int32_t kind; uint32_t flags; } bus_t;
typedef struct { int32_t mode, size, most; double rate; } setup_t; typedef struct { int32_t channels; uint64_t silent; float **rows; } buf_t;
typedef struct { int32_t mode, size, frames, ins, outs; buf_t *in, *out; obj *changes, *out_changes, *events, *out_events; void *context; } data_t;
typedef struct { int32_t bus, offset; double ppq; uint16_t flags, type; union { struct { int16_t ch, key; float tuning, vel; int32_t len, id; } on; struct { int16_t ch, key; float vel; int32_t id; float tuning; } off; void *biggest[3]; } u; } event_t;
typedef struct { uint32_t id; uint16_t title[128], small[128], units[128]; int32_t steps; double def; int32_t unit, flags; } param_t;

static obj *host, *peer, *handler, *frame, *loop; static double rate, gain = 0.5, knob = 0.5, phase[128], vel[128]; static int active, told, timers;
static uint32_t one(void *s) { return 1; } static R ok(void *s) { return 0; } static R no(void *s) { return 1; }
static void wide(uint16_t *to, const char *s) { while ((*to++ = *s++)); }

// The half that plays.
static R com_query(void *, const id_t16, void **); static R pro_query(void *, const id_t16, void **); static R link_query(void *, const id_t16, void **);
static R com_init(void *s, obj *h) { return DO(h, 0, F2, (void *)HOST, &host); }
static R controller(void *s, uint8_t *to) { memcpy(to, MINE2, 16); return 0; }
static R buses(void *s, int32_t media, int32_t dir) { return media != dir; } // audio out, events in
static R bus(void *s, int32_t media, int32_t dir, int32_t i, bus_t *b) { memset(b, 0, sizeof *b); b->media = media; b->dir = dir; b->channels = media ? 16 : 2; b->flags = 1; return 0; }
static R set_active(void *s, uint8_t on) { active = on; memset(vel, 0, sizeof vel); return 0; }
static R set_state(void *s, obj *st) { double g; int32_t n = 0; if (DO(st, 3, R (*)(void *, void *, int32_t, int32_t *), &g, 8, &n) || n != 8) return 1; gain = g; return 0; }
static R get_state(void *s, obj *st) { int32_t n = 0; return DO(st, 4, R (*)(void *, void *, int32_t, int32_t *), &gain, 8, &n) || n != 8; }
static R arrange(void *s, uint64_t *in, int32_t ins, uint64_t *out, int32_t outs) { return !(ins == 0 && outs == 1 && *out == 3); }
static uint32_t latency(void *s) { return 100; }
static R setup(void *s, setup_t *p) { rate = p->rate; return active || p->size != 0 || p->most < 16; }
static R process(void *s, data_t *d) {
  if (!active) return 1; int32_t n = d->events ? DO(d->events, 3, F0) : 0, next = 0;
  for (int32_t i = 0, m = d->changes ? DO(d->changes, 3, F0) : 0; i < m; i++) { obj *q = DO(d->changes, 4, obj *(*)(void *, int32_t), i); int32_t at, last = DO(q, 4, F0) - 1; double v; if (DO(q, 3, uint32_t (*)(void *)) == 3 && !DO(q, 5, R (*)(void *, int32_t, int32_t *, double *), last, &at, &v)) gain = v; }
  { uint32_t id = 3; int32_t at = -1, x = -1; obj *q = DO(d->out_changes, 5, obj *(*)(void *, uint32_t *, int32_t *), &id, &at); if (!q || at || DO(q, 6, R (*)(void *, int32_t, double, int32_t *), 0, 0.25, &x) || x) return 1; }
  for (int32_t i = 0; i < d->frames; i++) {
    for (event_t e; next < n && !DO(d->events, 4, R (*)(void *, int32_t, event_t *), next, &e) && e.offset <= i; next++) { if (e.type == 0) { vel[e.u.on.key] = e.u.on.vel; phase[e.u.on.key] = 0; if (e.u.on.key == 127) abort(); } if (e.type == 1) vel[e.u.off.key] = 0; }
    double x = 0; for (int k = 0; k < 128; k++) if (vel[k]) { x += vel[k] * gain * sin(phase[k]); phase[k] += 2 * M_PI * 440 * pow(2, (k - 69) / 12.0) / rate; }
    d->out[0].rows[0][i] = x; d->out[0].rows[1][i] = x / 2;
  }
  return 0;
}
// As soon as it is connected it tells the other half what to be called, by a message that the host makes.
static R connect(void *s, obj *other) {
  obj *m = 0; id_t16 mid; memcpy(mid, MESSAGE, 16); if (DO(host, 4, F3, mid, mid, &m) || !m) return 1; DO(m, 4, void (*)(void *, const char *), "hello"); obj *a = DO(m, 5, P0); int64_t v = 41; uint16_t t[8]; wide(t, "Gain");
  DO(a, 3, R (*)(void *, const char *, int64_t), "n", v); DO(a, 7, R (*)(void *, const char *, uint16_t *), "name", t); DO(a, 9, R (*)(void *, const char *, void *, uint32_t), "raw", "abc", 3); R r = DO(other, 5, F1, m); DO(m, 2, F0); return r;
}

// The half that shows.
static uint16_t called[8]; static R con_query(void *, const id_t16, void **); static R link2_query(void *, const id_t16, void **);
static R heard(void *s, obj *m) {
  const char *id = DO(m, 3, const char *(*)(void *)); obj *a = DO(m, 5, P0); int64_t v = 0; const void *raw = 0; uint32_t n = 0;
  if (strcmp(id, "hello") || DO(a, 4, R (*)(void *, const char *, int64_t *), "n", &v) || v != 41 || DO(a, 8, R (*)(void *, const char *, uint16_t *, uint32_t), "name", called, sizeof called) || DO(a, 10, R (*)(void *, const char *, const void **, uint32_t *), "raw", &raw, &n) || n != 3 || memcmp(raw, "abc", 3)) return 1; told = 1; return 0;
}
static R con_component_state(void *s, obj *st) { int32_t n = 0; return DO(st, 3, R (*)(void *, void *, int32_t, int32_t *), &knob, 8, &n) || n != 8; }
static R info(void *s, int32_t i, param_t *p) { memset(p, 0, sizeof *p); p->id = 3; if (told) memcpy(p->title, called, sizeof called); wide(p->units, "%"); p->def = 0.5; p->flags = 1; return i != 0; }
static R as_text(void *s, uint32_t id, double v, uint16_t *to) { char b[32]; snprintf(b, 32, "%.0f", v * 100); wide(to, b); return 0; }
static double same(void *s, uint32_t id, double v) { return v; } static double get(void *s, uint32_t id) { return knob; } static R set(void *s, uint32_t id, double v) { knob = v; return id != 3; } static R set_handler(void *s, obj *h) { handler = h; return 0; }

// Its window: when a timer of the host rings, it turns the knob as if somebody did.
static void *display; static unsigned long win; void *dlopen(const char *, int), *dlsym(void *, const char *);
static void *x(const char *n) { static void *l; if (!l) l = dlopen("libX11.so.6", 2); return dlsym(l, n); }
static R self_query(void *s, const id_t16 i, void **to) { *to = s; return 0; } static R timer_ring(void *);
static void *const timer_t_[] = {self_query, one, one, timer_ring}; static obj timer = {timer_t_};
static R timer_ring(void *s) { DO(loop, 6, F1, &timer); timers++; DO(handler, 3, R (*)(void *, uint32_t), 3); knob = 0.125; DO(handler, 4, R (*)(void *, uint32_t, double), 3, knob); DO(handler, 5, R (*)(void *, uint32_t), 3); return 0; }
static R fits(void *s, const char *t) { return strcmp(t, "X11EmbedWindowID") != 0; }
static R attached(void *s, unsigned long parent, const char *t) {
  if (!frame || fits(s, t) || DO(frame, 0, F2, (void *)LOOP, &loop) || !(display = ((void *(*)(char *))x("XOpenDisplay"))(0))) return 1;
  win = ((unsigned long (*)(void *, unsigned long, int, int, unsigned, unsigned, unsigned, unsigned long, unsigned long))x("XCreateSimpleWindow"))(display, parent, 0, 0, 300, 120, 0, 0, 0xC77FA8); ((int (*)(void *, unsigned long))x("XMapWindow"))(display, win); ((int (*)(void *, int))x("XSync"))(display, 0); return DO(loop, 5, R (*)(void *, void *, uint64_t), &timer, 20);
}
static R removed(void *s) { if (display) ((int (*)(void *))x("XCloseDisplay"))(display); display = 0; return 0; }
static R get_size(void *s, int32_t *r) { r[0] = r[1] = 0; r[2] = 300; r[3] = 120; return 0; } static R set_frame(void *s, obj *f) { frame = f; return 0; }
static void *const view_t[] = {self_query, one, one, fits, attached, removed, no, no, no, get_size, ok, ok, set_frame, no, ok}; static obj view = {view_t}; static void *make_view(void *s, const char *n) { return strcmp(n, "editor") ? 0 : &view; }

static void *const com_t[] = {com_query, one, one, com_init, ok, controller, ok, buses, bus, no, ok, set_active, set_state, get_state}, *const pro_t[] = {pro_query, one, one, arrange, no, ok, latency, setup, ok, process, latency}, *const link_t[] = {link_query, one, one, connect, ok, no};
static void *const con_t[] = {con_query, one, one, ok, ok, con_component_state, ok, ok, one, info, as_text, no, same, same, get, set, set_handler, make_view}, *const link2_t[] = {link2_query, one, one, ok, ok, heard};
static obj com = {com_t}, pro = {pro_t}, link1 = {link_t}, con = {con_t}, link2 = {link2_t};
static R com_query(void *s, const id_t16 i, void **to) { *to = SAME(i, COMPONENT) || SAME(i, UNKNOWN) ? &com : SAME(i, PROCESSOR) ? &pro : SAME(i, CONNECTION) ? &link1 : 0; return *to ? 0 : -1; } static R pro_query(void *s, const id_t16 i, void **to) { return com_query(s, i, to); } static R link_query(void *s, const id_t16 i, void **to) { return com_query(s, i, to); }
static R con_query(void *s, const id_t16 i, void **to) { *to = SAME(i, CONTROLLER) || SAME(i, UNKNOWN) ? &con : SAME(i, CONNECTION) ? &link2 : 0; return *to ? 0 : -1; } static R link2_query(void *s, const id_t16 i, void **to) { return con_query(s, i, to); }

static R fac_query(void *s, const id_t16 i, void **to) { *to = SAME(i, FACTORY2) || SAME(i, UNKNOWN) ? s : 0; return *to ? 0 : -1; } static R two(void *s) { return 2; }
static R class2(void *s, int32_t i, class_t *c) { memset(c, 0, sizeof *c); memcpy(c->cid, i ? MINE2 : MINE, 16); strcpy(c->category, i ? "Component Controller Class" : "Audio Module Class"); strcpy(c->name, "Beep 3"); strcpy(c->sub, "Instrument|Synth"); strcpy(c->vendor, "Nobody"); strcpy(c->version, "1.0"); return 0; }
static R create(void *s, const id_t16 cid, const id_t16 iid, void **to) { *to = 0; return SAME(cid, MINE) ? com_query(0, iid, to) : SAME(cid, MINE2) ? con_query(0, iid, to) : -1; }
static void *const fac_t[] = {fac_query, one, one, ok, two, no, create, class2}; static obj factory = {fac_t}; static int entered;
#define OUT __attribute__((visibility("default")))
OUT uint8_t ModuleEntry(void *lib) { entered = lib != 0; return entered; } OUT uint8_t ModuleExit(void) { return 1; } OUT void *GetPluginFactory(void) { return entered ? &factory : 0; }
