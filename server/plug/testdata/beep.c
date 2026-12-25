// A small CLAP plugin for the tests, written out without the CLAP headers: a sine per key, one knob, and on X11 a window.
//   cc -shared -fPIC -o beep.clap beep.c -lm
#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <pthread.h>

typedef struct { uint32_t major, minor, revision; } version_t;
typedef struct { version_t v; const char *id, *name, *vendor, *url, *manual, *support, *version, *description; const char *const *features; } desc_t;
typedef struct host { version_t v; void *data; const char *name, *vendor, *url, *version; const void *(*get_extension)(const struct host *, const char *); void (*request_restart)(const struct host *); void (*request_process)(const struct host *); void (*request_callback)(const struct host *); } host_t;
typedef struct { uint32_t size, time; uint16_t space, type; uint32_t flags; } header_t;
typedef struct { header_t h; int32_t id; int16_t port, channel, key; double velocity; } note_t;
typedef struct { header_t h; uint32_t param; void *cookie; int32_t note; int16_t port, channel, key; double value; } value_t;
typedef struct in { void *ctx; uint32_t (*size)(const struct in *); const header_t *(*get)(const struct in *, uint32_t); } in_t;
typedef struct out { void *ctx; bool (*push)(const struct out *, const header_t *); } out_t;
typedef struct { float **data32; double **data64; uint32_t channels, latency; uint64_t constant; } buffer_t;
typedef struct { int64_t steady; uint32_t frames; const void *transport; const buffer_t *in; buffer_t *out; uint32_t in_count, out_count; const in_t *in_events; const out_t *out_events; } process_t;
typedef struct plugin { const desc_t *desc; void *data; bool (*init)(const struct plugin *); void (*destroy)(const struct plugin *); bool (*activate)(const struct plugin *, double, uint32_t, uint32_t); void (*deactivate)(const struct plugin *); bool (*start)(const struct plugin *); void (*stop)(const struct plugin *); void (*reset)(const struct plugin *); int32_t (*process)(const struct plugin *, const process_t *); const void *(*get_extension)(const struct plugin *, const char *); void (*on_main)(const struct plugin *); } plugin_t;
typedef struct { uint32_t id, flags; void *cookie; char name[256], module[1024]; double min, max, def; } info_t;
typedef struct { uint32_t id; char name[256]; uint32_t flags, channels; const char *type; uint32_t pair; } audio_t;
typedef struct { uint32_t id, dialects, preferred; char name[256]; } notes_t;
typedef struct ostream { void *ctx; int64_t (*write)(const struct ostream *, const void *, uint64_t); } ostream_t;
typedef struct istream { void *ctx; int64_t (*read)(const struct istream *, void *, uint64_t); } istream_t;
typedef struct { const char *api; unsigned long x11; } window_t;

static const host_t *host; static double rate, gain = 0.5, phase[128], vel[128]; static const char *const features[] = {"instrument", "synthesizer", 0};
static const desc_t desc = {{1, 2, 0}, "test.beep", "Beep", "Nobody", "", "", "", "1.0", "", features};
static bool yes(const plugin_t *p) { return true; } static void none(const plugin_t *p) {}
static bool activate(const plugin_t *p, double r, uint32_t a, uint32_t b) { rate = r; return r > 7999 && a == 1 && b >= 16; }
static void reset(const plugin_t *p) { memset(vel, 0, sizeof vel); }
static void event(const header_t *h) {
  if (h->space) return;
  if (h->type == 0) { const note_t *n = (const void *)h; vel[n->key] = n->velocity; phase[n->key] = 0; if (n->key == 127) abort(); /* the test wants to see it crash */ }
  if (h->type == 1) vel[((const note_t *)h)->key] = 0;
  if (h->type == 5 && ((const value_t *)h)->param == 3) gain = ((const value_t *)h)->value;
}
static int32_t process(const plugin_t *p, const process_t *q) {
  uint32_t n = q->in_events->size(q->in_events), next = 0;
  for (uint32_t i = 0; i < q->frames; i++) {
    for (const header_t *h; next < n && (h = q->in_events->get(q->in_events, next))->time <= i; next++) event(h);
    double x = 0; for (int k = 0; k < 128; k++) if (vel[k]) { x += vel[k] * gain * sin(phase[k]); phase[k] += 2 * M_PI * 440 * pow(2, (k - 69) / 12.0) / rate; }
    q->out[0].data32[0][i] = x; q->out[0].data32[1][i] = x / 2;
  }
  return 1;
}
static uint32_t one(const plugin_t *p) { return 1; } static uint32_t outs(const plugin_t *p, bool in) { return !in; } static uint32_t ins(const plugin_t *p, bool in) { return in; }
static bool audio(const plugin_t *p, uint32_t i, bool in, audio_t *a) { memset(a, 0, sizeof *a); a->channels = 2; a->type = "stereo"; return true; }
static bool notes(const plugin_t *p, uint32_t i, bool in, notes_t *a) { memset(a, 0, sizeof *a); a->dialects = a->preferred = 1; return true; }
static bool info(const plugin_t *p, uint32_t i, info_t *a) { memset(a, 0, sizeof *a); a->id = 3; strcpy(a->name, "Gain"); a->max = 1; a->def = 0.5; return true; }
static bool value(const plugin_t *p, uint32_t id, double *v) { *v = gain; return true; }
static bool to_text(const plugin_t *p, uint32_t id, double v, char *s, uint32_t n) { snprintf(s, n, "%.0f %%", v * 100); return true; }
static bool from_text(const plugin_t *p, uint32_t id, const char *s, double *v) { *v = atof(s) / 100; return true; }
static void flush(const plugin_t *p, const in_t *in, const out_t *out) { for (uint32_t i = 0, n = in->size(in); i < n; i++) event(in->get(in, i)); }
static bool save(const plugin_t *p, const ostream_t *s) { return s->write(s, &gain, 8) == 8; } static bool load(const plugin_t *p, const istream_t *s) { double g; if (s->read(s, &g, 8) != 8) return false; gain = g; return true; }

static void *display; static unsigned long win, colour; static int shown; void *dlopen(const char *, int), *dlsym(void *, const char *);
static void *x(const char *n) { static void *l; if (!l) l = dlopen("libX11.so.6", 2); return dlsym(l, n); }
static bool supported(const plugin_t *p, const char *api, bool floating) { return !strcmp(api, "x11") && !floating; } static bool create(const plugin_t *p, const char *api, bool floating) { display = ((void *(*)(char *))x("XOpenDisplay"))(0); return display != 0; }
static void gone(const plugin_t *p) { ((int (*)(void *))x("XCloseDisplay"))(display); display = 0; } static bool scaled(const plugin_t *p, double s) { return s > 0.5 && s < 8; } static bool size(const plugin_t *p, uint32_t *w, uint32_t *h) { *w = 300; *h = 120; return true; }
static bool no(const plugin_t *p) { return false; } static bool set_size(const plugin_t *p, uint32_t w, uint32_t h) { return true; }
static bool parent(const plugin_t *p, const window_t *w) { win = ((unsigned long (*)(void *, unsigned long, int, int, unsigned, unsigned, unsigned, unsigned long, unsigned long))x("XCreateSimpleWindow"))(display, w->x11, 0, 0, 300, 120, 0, 0, 0xC77FA8); return win != 0; }
static bool show(const plugin_t *p) { ((int (*)(void *, unsigned long))x("XMapWindow"))(display, win); ((int (*)(void *, int))x("XSync"))(display, 0); gain = 0.125; const void *const *hp = host->get_extension(host, "clap.params"); ((void (*)(const host_t *))hp[2])(host); return true; } // as if somebody turned the knob in it

static const void *extension(const plugin_t *p, const char *id) {
  static const void *const params[] = {one, info, value, to_text, from_text, flush}, *const state[] = {save, load}, *const ap[] = {outs, audio}, *const np[] = {ins, notes}, *const gui[] = {supported, no, create, gone, scaled, size, no, no, no, set_size, parent, no, no, show, yes};
  return !strcmp(id, "clap.params") ? params : !strcmp(id, "clap.state") ? state : !strcmp(id, "clap.audio-ports") ? ap : !strcmp(id, "clap.note-ports") ? np : !strcmp(id, "clap.gui") ? (const void *)gui : 0;
}
static void *elsewhere(void *a) { const void *const *l = host->get_extension(host, "clap.log"); ((void (*)(const host_t *, int32_t, const char *))l[0])(host, 1, "said on a thread of the plugin"); host->request_callback(host); return 0; }
static bool init(const plugin_t *p) { printf("this line must not disturb the talk with Fragor\n"); fflush(stdout); pthread_t t; pthread_create(&t, 0, elsewhere, 0); pthread_join(t, 0); return !strcmp(host->name, "Fragor"); }
static const plugin_t plugin = {&desc, 0, init, none, activate, none, yes, none, reset, process, extension, none};
static uint32_t count(const void *f) { return 1; } static const desc_t *describe(const void *f, uint32_t i) { return &desc; } static const plugin_t *make(const void *f, const host_t *h, const char *id) { host = h; return strcmp(id, desc.id) ? 0 : &plugin; }
static const void *const factory[] = {count, describe, make};
static bool enter(const char *path) { return strstr(path, "beep") != 0; } static void leave(void) {} static const void *get(const char *id) { return strcmp(id, "clap.plugin-factory") ? 0 : factory; }
__attribute__((visibility("default"))) const struct { version_t v; bool (*init)(const char *); void (*deinit)(void); const void *(*get)(const char *); } clap_entry = {{1, 2, 0}, enter, leave, get};
