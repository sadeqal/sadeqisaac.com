// ==========================================================================
// MAVLink Plot Studio: every numeric field of every message becomes a signal.
// Multi-signal plots, linked time axis, zoom/pan, dual axes, FFT, math channels,
// cursors, stats, presets and export. All client-side.
// ==========================================================================
(() => {
    'use strict';

    const R2D = 180 / Math.PI;
    const PALETTE = ['#22d3ee', '#f59e0b', '#a3e635', '#f472b6', '#818cf8', '#fb7185', '#2dd4bf', '#facc15', '#60a5fa', '#c084fc'];
    const MAX_PTS = 400000;
    const STORE_KEY = 'mavstudio.layout.v1';

    // MAVLink field unit -> [scale to a human unit, label]
    const UNIT_RULES = {
        degE7: [1e-7, '°'], degE5: [1e-5, '°'], rad: [R2D, '°'], 'rad/s': [R2D, '°/s'], 'mrad/s': [R2D / 1000, '°/s'], cdeg: [0.01, '°'], 'ddeg/s': [0.1, '°/s'],
        mm: [1e-3, 'm'], cm: [0.01, 'm'], dm: [0.1, 'm'], dam: [10, 'm'], 'cm/s': [0.01, 'm/s'], 'mm/s': [1e-3, 'm/s'], 'dm/s': [0.1, 'm/s'],
        mV: [1e-3, 'V'], cV: [0.01, 'V'], cA: [0.01, 'A'], mA: [1e-3, 'A'], cdegC: [0.01, '°C'], degC: [1, '°C'],
        'c%': [0.01, '%'], 'd%': [0.1, '%'], us: [1, 'µs'], deg: [1, '°'], 'deg/s': [1, '°/s'], 'm/s/s': [1, 'm/s²'], cs: [0.01, 's'], ds: [0.1, 's']
    };

    const $ = (sel, ctx = document) => ctx.querySelector(sel);
    function h(tag, props, ...kids) {
        const el = document.createElement(tag);
        if (props) for (const [k, v] of Object.entries(props)) {
            if (k === 'class') el.className = v;
            else if (k === 'text') el.textContent = v;
            else if (k === 'html') el.innerHTML = v;
            else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
            else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
        }
        kids.flat().forEach((k) => { if (k != null) el.append(k.nodeType ? k : document.createTextNode(k)); });
        return el;
    }
    const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
    const fmtV = (v) => (v == null || Number.isNaN(v) ? '—' : String(Number(Math.abs(v) >= 1e5 ? v.toFixed(0) : v.toPrecision(5))));

    // ----------------------------------------------------------------------
    // Signal store
    // ----------------------------------------------------------------------
    class Series {
        constructor(key, msg, field, unit, scale) {
            this.key = key; this.msg = msg; this.field = field; this.unit = unit; this.scale = scale;
            this.cap = 1024; this.t = new Float64Array(this.cap); this.v = new Float64Array(this.cap); this.n = 0;
            this.count = 0; this.lastCount = 0; this.hz = 0;
        }
        push(t, v) {
            if (this.n === this.cap) {
                if (this.cap < MAX_PTS) {
                    this.cap *= 2;
                    const nt = new Float64Array(this.cap), nv = new Float64Array(this.cap);
                    nt.set(this.t); nv.set(this.v);
                    this.t = nt; this.v = nv;
                } else {
                    const q = this.cap >> 2;
                    this.t.copyWithin(0, q); this.v.copyWithin(0, q);
                    this.n -= q;
                }
            }
            this.t[this.n] = t; this.v[this.n] = v; this.n++; this.count++;
        }
        // first index with t[i] >= x
        lower(x) {
            let lo = 0, hi = this.n;
            while (lo < hi) { const m = (lo + hi) >> 1; if (this.t[m] < x) lo = m + 1; else hi = m; }
            return lo;
        }
        last() { return this.n ? this.v[this.n - 1] : NaN; }
    }

    const store = new Map();
    const msgStats = new Map();
    let T0 = performance.now();
    const sessionT = () => (performance.now() - T0) / 1000;
    let treeDirty = true;

    function metaFor(msg, field) {
        const def = Mav.defByName(msg);
        const f = def && def.fields.find((x) => x.name === field);
        const rule = f && UNIT_RULES[f.unit];
        return { scale: rule ? rule[0] : 1, unit: rule ? rule[1] : (f ? f.unit : '') };
    }
    function ensureSeries(key) {
        let s = store.get(key);
        if (s) return s;
        const m = /^([A-Z0-9_]+)\.(.+)$/.exec(key);
        const msg = m ? m[1] : 'MATH';
        const field = m ? m[2] : key;
        const meta = msg === 'MATH' ? { scale: 1, unit: '' } : metaFor(msg, field.replace(/\[\d+\]$/, ''));
        s = new Series(key, msg, field, meta.unit, meta.scale);
        store.set(key, s);
        treeDirty = true;
        return s;
    }

    function ingest(msg, sys) {
        if (sys == null || msg.sys !== sys) return;
        const def = Mav.defByName(msg.name);
        if (!def) return;
        const t = sessionT();

        let st = msgStats.get(msg.name);
        if (!st) { st = { id: msg.id, name: msg.name, count: 0, lastCount: 0, hz: 0, fields: null }; msgStats.set(msg.name, st); treeDirty = true; }
        st.count++;
        st.fields = msg.fields;

        if (!def._keys) {
            def._keys = def.fields.map((f) => f.type === 'char' ? null
                : f.count ? Array.from({ length: Math.min(f.count, 16) }, (_, i) => `${def.name}.${f.name}[${i}]`)
                    : `${def.name}.${f.name}`);
        }
        for (let i = 0; i < def.fields.length; i++) {
            const f = def.fields[i];
            const k = def._keys[i];
            if (!k) continue;
            const val = msg.fields[f.name];
            if (f.count) {
                for (let j = 0; j < k.length; j++) pushSample(k[j], f, val[j], t);
            } else {
                pushSample(k, f, val, t);
            }
        }
        runMath(msg.name, t);
    }

    function pushSample(key, f, raw, t) {
        if (!Number.isFinite(raw)) return;
        // Typical "invalid" sentinels
        if ((raw === 65535 && f.type === 'uint16_t') || (raw === 4294967295 && f.type === 'uint32_t') || (raw === 2147483647 && f.type === 'int32_t') || (raw === 32767 && f.type === 'int16_t')) return;
        let s = store.get(key);
        if (!s) {
            const rule = UNIT_RULES[f.unit];
            const m = /^([A-Z0-9_]+)\.(.+)$/.exec(key);
            s = new Series(key, m[1], m[2], rule ? rule[1] : f.unit, rule ? rule[0] : 1);
            store.set(key, s);
            treeDirty = true;
        }
        s.push(t, raw * s.scale);
    }

    // ----------------------------------------------------------------------
    // Math channels:  e.g.  ATTITUDE.roll - NAV_CONTROLLER_OUTPUT.nav_roll
    // ----------------------------------------------------------------------
    const maths = [];
    const V = new Proxy({}, { get: (_, k) => { const s = store.get(k); return s && s.n ? s.v[s.n - 1] : NaN; } });
    const wrap180 = (a) => ((a + 540) % 360) - 180;

    function compileMath(expr) {
        const keys = [];
        const code = expr.replace(/\b([A-Z][A-Z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*(?:\[\d+\])?)/g, (m, a, b) => {
            const k = a + '.' + b;
            if (!keys.includes(k)) keys.push(k);
            return `V[${JSON.stringify(k)}]`;
        });
        const fn = new Function('V', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'abs', 'sqrt', 'pow', 'min', 'max', 'hypot', 'log', 'log10', 'exp', 'PI', 'deg', 'rad', 'wrap180',
            `"use strict"; return (${code});`);
        return { fn, keys };
    }
    function evalMath(m) {
        return m.fn(V, Math.sin, Math.cos, Math.tan, Math.asin, Math.acos, Math.atan, Math.atan2, Math.abs, Math.sqrt, Math.pow, Math.min, Math.max, Math.hypot, Math.log, Math.log10, Math.exp, Math.PI,
            (r) => r * R2D, (d) => d / R2D, wrap180);
    }
    function addMath(name, expr) {
        name = name.trim().replace(/[^A-Za-z0-9_]/g, '_');
        if (!name) throw new Error('Give the channel a name');
        const { fn, keys } = compileMath(expr);
        const m = { name, expr, fn, keys, msgs: new Set(keys.map((k) => k.split('.')[0])), key: 'MATH.' + name };
        const test = evalMath(m); // throws on syntax errors
        if (typeof test !== 'number') throw new Error('Expression must return a number');
        const old = maths.findIndex((x) => x.name === name);
        if (old >= 0) maths.splice(old, 1);
        maths.push(m);
        ensureSeries(m.key).unit = '';
        treeDirty = true;
        persist();
        return m;
    }
    function runMath(msgName, t) {
        for (const m of maths) {
            if (!m.msgs.has(msgName)) continue;
            try {
                const v = evalMath(m);
                if (Number.isFinite(v)) ensureSeries(m.key).push(t, v);
            } catch (e) { /* missing input yet */ }
        }
    }

    // ----------------------------------------------------------------------
    // View + panes state
    // ----------------------------------------------------------------------
    const view = { live: true, spanSel: 30, span: 30, x0: 0, x1: 30 };
    const hover = { paneId: null, t: null, px: 0, py: 0 };
    const cursor = { a: null, b: null };
    const panes = [];
    let activePane = null;
    let paneSeq = 1;
    let colorIdx = 0;
    let isOpen = false;
    let tab = 'plots';

    const nextColor = () => PALETTE[colorIdx++ % PALETTE.length];

    function firstT() {
        let m = Infinity;
        store.forEach((s) => { if (s.n && s.t[0] < m) m = s.t[0]; });
        return Number.isFinite(m) ? m : 0;
    }
    function timeRange() {
        if (view.live) {
            const now = sessionT();
            const span = view.spanSel === 'all' ? Math.max(5, now - firstT()) : view.span;
            const x1 = Math.max(now, span);
            return [x1 - span, x1];
        }
        return [view.x0, view.x1];
    }

    // ----------------------------------------------------------------------
    // Pane model / DOM
    // ----------------------------------------------------------------------
    function newPane(opts) {
        const p = Object.assign({ id: paneSeq++, sigs: [], mode: 'time', norm: false, stats: false, fftDb: true, yL: null, yR: null, fx: null, w: 0, h: 0, dpr: 1, fftCache: new Map(), lastY: {} }, opts);
        buildPaneDom(p);
        panes.push(p);
        if (!activePane) activePane = p;
        persist();
        return p;
    }
    function removePane(p) {
        const i = panes.indexOf(p);
        if (i < 0) return;
        panes.splice(i, 1);
        if (p.ro) p.ro.disconnect();
        p.el.remove();
        if (activePane === p) activePane = panes[0] || null;
        refreshActive();
        persist();
    }
    function addSignal(p, key, extra) {
        if (!p) p = activePane || newPane();
        if (p.sigs.some((s) => s.key === key)) return;
        ensureSeries(key);
        p.sigs.push(Object.assign({ key, color: nextColor(), axis: 0, visible: true }, extra));
        buildLegend(p);
        persist();
    }
    function removeSignal(p, key) {
        p.sigs = p.sigs.filter((s) => s.key !== key);
        buildLegend(p);
        persist();
    }

    function refreshActive() {
        panes.forEach((p) => p.el.classList.toggle('active', p === activePane));
    }

    function buildPaneDom(p) {
        p.legend = h('div', { class: 'legend' });
        const btn = (txt, title, fn, cls) => h('button', { type: 'button', class: 'pb ' + (cls || ''), title, onclick: fn, text: txt });
        p.btns = {
            fft: btn('FFT', 'Frequency spectrum of the signals in the current window', () => { p.mode = p.mode === 'fft' ? 'time' : 'fft'; p.fx = null; syncPaneBtns(p); persist(); }),
            db: btn('dB', 'Spectrum in dB / linear', () => { p.fftDb = !p.fftDb; p.fftCache.clear(); syncPaneBtns(p); persist(); }),
            norm: btn('NORM', 'Normalize every signal to its own min..max so different units overlay', () => { p.norm = !p.norm; syncPaneBtns(p); persist(); }),
            stats: btn('Σ', 'Show min / mean / max of the visible window', () => { p.stats = !p.stats; syncPaneBtns(p); persist(); }),
            auto: btn('Y AUTO', 'Reset Y zoom to automatic', () => { p.yL = p.yR = null; p.fx = null; syncPaneBtns(p); }),
            del: btn('✕', 'Remove this plot', () => removePane(p), 'danger')
        };
        const tools = h('div', { class: 'pane-tools' }, Object.values(p.btns));
        const head = h('div', { class: 'pane-head' }, p.legend, tools);
        p.canvas = h('canvas');
        p.plot = h('div', { class: 'pane-plot' }, p.canvas);
        p.el = h('section', { class: 'pane' }, head, p.plot);
        p.el.addEventListener('pointerdown', () => { activePane = p; refreshActive(); }, true);
        p.el.addEventListener('dragover', (e) => { e.preventDefault(); p.el.classList.add('drop'); });
        p.el.addEventListener('dragleave', () => p.el.classList.remove('drop'));
        p.el.addEventListener('drop', (e) => { e.preventDefault(); p.el.classList.remove('drop'); handleDrop(e, p); });

        attachPlotEvents(p);
        p.ro = new ResizeObserver(() => {
            const r = p.plot.getBoundingClientRect();
            p.dpr = Math.min(window.devicePixelRatio || 1, 2);
            p.w = Math.max(0, Math.floor(r.width)); p.h = Math.max(0, Math.floor(r.height));
            p.canvas.width = p.w * p.dpr; p.canvas.height = p.h * p.dpr;
            p.canvas.style.width = p.w + 'px'; p.canvas.style.height = p.h + 'px';
        });
        p.ro.observe(p.plot);
        $('#stPanes').insertBefore(p.el, $('#stDrop'));
        buildLegend(p);
        syncPaneBtns(p);
        refreshActive();
    }
    function syncPaneBtns(p) {
        p.btns.fft.classList.toggle('on', p.mode === 'fft');
        p.btns.norm.classList.toggle('on', p.norm);
        p.btns.stats.classList.toggle('on', p.stats);
        p.btns.db.style.display = p.mode === 'fft' ? '' : 'none';
        p.btns.norm.style.display = p.mode === 'fft' ? 'none' : '';
        p.btns.auto.classList.toggle('on', !!(p.yL || p.yR || p.fx));
    }

    function buildLegend(p) {
        p.legend.textContent = '';
        p.chips = {};
        if (!p.sigs.length) p.legend.append(h('span', { class: 'legend-empty', text: 'Empty plot: drag a signal here or click + on a signal' }));
        for (const sig of p.sigs) {
            const s = ensureSeries(sig.key);
            const val = h('em', { class: 'val', text: '—' });
            const stats = h('span', { class: 'cst' });
            const chip = h('span', { class: 'chip-sig' + (sig.visible ? '' : ' off'), draggable: 'true', title: sig.key },
                h('i', { class: 'dot', style: `background:${sig.color}`, title: 'Change color', onclick: () => { sig.color = nextColor(); buildLegend(p); persist(); } }),
                h('b', { class: 'nm', text: sig.key.replace('.', ' · '), onclick: () => { sig.visible = !sig.visible; buildLegend(p); persist(); } }),
                h('small', { text: s.unit || '' }),
                val,
                h('button', { type: 'button', class: 'ax', title: 'Left / right Y axis', text: sig.axis ? 'R' : 'L', onclick: () => { sig.axis = sig.axis ? 0 : 1; buildLegend(p); persist(); } }),
                h('button', { type: 'button', class: 'rm', title: 'Remove', text: '×', onclick: () => removeSignal(p, sig.key) }),
                stats);
            chip.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', JSON.stringify({ key: sig.key, from: p.id, color: sig.color, axis: sig.axis })); });
            p.chips[sig.key] = { val, stats };
            p.legend.append(chip);
        }
    }

    function handleDrop(e, target) {
        let info;
        try { info = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (err) { return; }
        if (!info || !info.key) return;
        const src = info.from ? panes.find((x) => x.id === info.from) : null;
        if (src === target) return;
        if (src) removeSignal(src, info.key);
        if (!target) target = newPane();
        addSignal(target, info.key, info.from ? { color: info.color, axis: info.axis } : null);
        if (src && !src.sigs.length && panes.length > 1) removePane(src);
    }

    // ----------------------------------------------------------------------
    // Data access (time series or spectrum) for drawing
    // ----------------------------------------------------------------------
    function fft(re, im) {
        const n = re.length;
        for (let i = 1, j = 0; i < n; i++) {
            let bit = n >> 1;
            for (; j & bit; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
        }
        for (let len = 2; len <= n; len <<= 1) {
            const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
            for (let i = 0; i < n; i += len) {
                let cr = 1, ci = 0;
                for (let k = 0; k < len / 2; k++) {
                    const a = i + k, b = a + len / 2;
                    const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - xr; im[b] = im[a] - xi;
                    re[a] += xr; im[a] += xi;
                    const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
                }
            }
        }
    }

    function spectrum(p, s, t0, t1) {
        const i0 = s.lower(t0), i1 = s.lower(t1);
        const cnt = i1 - i0;
        if (cnt < 64) return null;
        const ck = `${s.key}|${p.fftDb}|${Math.round(t0 * 4)}|${Math.round(t1 * 4)}|${Math.floor(s.n / 8)}`;
        const hit = p.fftCache.get(s.key);
        if (hit && hit.ck === ck) return hit.data;
        const ta = s.t[i0], tb = s.t[i1 - 1];
        if (tb <= ta) return null;
        let N = 1;
        while (N * 2 <= Math.min(cnt, 16384)) N *= 2;
        const dt = (tb - ta) / (N - 1), fs = 1 / dt;
        const re = new Float64Array(N), im = new Float64Array(N);
        let j = i0, mean = 0;
        for (let k = 0; k < N; k++) {
            const tt = ta + k * dt;
            while (j < i1 - 1 && s.t[j + 1] < tt) j++;
            const j2 = Math.min(j + 1, i1 - 1);
            const span = s.t[j2] - s.t[j];
            const f = span > 0 ? clamp((tt - s.t[j]) / span, 0, 1) : 0;
            re[k] = s.v[j] + (s.v[j2] - s.v[j]) * f;
            mean += re[k];
        }
        mean /= N;
        let wsum = 0;
        for (let k = 0; k < N; k++) {
            const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * k / (N - 1));
            re[k] = (re[k] - mean) * w;
            wsum += w;
        }
        fft(re, im);
        const half = N / 2;
        const x = new Float64Array(half), y = new Float64Array(half);
        for (let k = 1; k < half; k++) {
            const mag = 2 * Math.hypot(re[k], im[k]) / wsum;
            x[k] = k * fs / N;
            y[k] = p.fftDb ? 20 * Math.log10(mag + 1e-12) : mag;
        }
        x[0] = 0; y[0] = p.fftDb ? -120 : 0;
        const data = { x, y, n: half, fmax: fs / 2 };
        p.fftCache.set(s.key, { ck, data });
        return data;
    }

    function getData(p, sig, x0, x1) {
        const s = store.get(sig.key);
        if (!s || !s.n) return null;
        if (p.mode === 'fft') {
            const [t0, t1] = timeRange();
            const d = spectrum(p, s, t0, t1);
            if (!d) return null;
            let i0 = 0, i1 = d.n;
            while (i0 < d.n && d.x[i0] < x0) i0++;
            while (i1 > i0 && d.x[i1 - 1] > x1) i1--;
            return { x: d.x, y: d.y, i0: Math.max(0, i0 - 1), i1: Math.min(d.n, i1 + 1), fmax: d.fmax, series: s };
        }
        return { x: s.t, y: s.v, i0: Math.max(0, s.lower(x0) - 1), i1: Math.min(s.n, s.lower(x1) + 1), series: s };
    }
    function rangeOf(d) {
        let mn = Infinity, mx = -Infinity;
        const stride = Math.max(1, Math.floor((d.i1 - d.i0) / 40000));
        for (let i = d.i0; i < d.i1; i += stride) { const v = d.y[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
        return [mn, mx];
    }
    function valueAt(d, x) {
        let lo = d.i0, hi = d.i1;
        while (lo < hi) { const m = (lo + hi) >> 1; if (d.x[m] < x) lo = m + 1; else hi = m; }
        const i = clamp(lo, d.i0, d.i1 - 1);
        // nearest sample at-or-before x
        const j = (d.x[i] > x && i > d.i0) ? i - 1 : i;
        return d.y[j];
    }

    function xRange(p) {
        if (p.mode === 'fft') {
            if (p.fx) return p.fx;
            let fm = 0;
            p.sigs.forEach((sig) => { if (!sig.visible) return; const s = store.get(sig.key); if (!s) return; const d = spectrum(p, s, ...timeRange()); if (d) fm = Math.max(fm, d.fmax); });
            return [0, fm || 25];
        }
        return timeRange();
    }

    // ----------------------------------------------------------------------
    // Drawing
    // ----------------------------------------------------------------------
    function niceStep(range, target) {
        const raw = range / Math.max(1, target);
        const pw = Math.pow(10, Math.floor(Math.log10(raw)));
        const n = raw / pw;
        return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * pw;
    }
    function fmtTick(v, step) {
        if (Math.abs(v) >= 1e6) return v.toExponential(1);
        const d = step >= 1 ? 0 : clamp(Math.ceil(-Math.log10(step)), 0, 6);
        return v.toFixed(d);
    }
    function fmtTime(t, span) {
        if (span > 120) { const m = Math.floor(Math.max(0, t) / 60), s = Math.floor(Math.max(0, t) % 60); return `${m}:${String(s).padStart(2, '0')}`; }
        return t.toFixed(span > 20 ? 0 : span > 4 ? 1 : 2) + 's';
    }

    function drawPane(p) {
        if (!p.w || !p.h) return;
        const ctx = p.canvas.getContext('2d');
        ctx.setTransform(p.dpr, 0, 0, p.dpr, 0, 0);
        ctx.clearRect(0, 0, p.w, p.h);

        const fftMode = p.mode === 'fft';
        const hasR = !p.norm && p.sigs.some((s) => s.visible && s.axis === 1);
        const M = { l: 58, r: hasR ? 58 : 14, t: 8, b: 22 };
        const pw = p.w - M.l - M.r, ph = p.h - M.t - M.b;
        if (pw < 30 || ph < 20) return;
        p.rect = { l: M.l, t: M.t, w: pw, h: ph };

        const [x0, x1] = xRange(p);
        const xs = x1 - x0 || 1;
        const items = [];
        for (const sig of p.sigs) {
            if (!sig.visible) continue;
            const d = getData(p, sig, x0, x1);
            if (d && d.i1 > d.i0) items.push({ sig, d, range: rangeOf(d) });
        }

        // Y ranges
        const yr = { 0: null, 1: null };
        const pad = (a, b) => { if (!(b > a)) { const m = Math.abs(a) * 0.05 || 1; return [a - m, b + m]; } const q = (b - a) * 0.06; return [a - q, b + q]; };
        if (!p.norm) {
            [0, 1].forEach((ax) => {
                const man = ax ? p.yR : p.yL;
                if (man) { yr[ax] = man; return; }
                let mn = Infinity, mx = -Infinity;
                items.forEach((it) => { if (it.sig.axis === ax) { mn = Math.min(mn, it.range[0]); mx = Math.max(mx, it.range[1]); } });
                if (Number.isFinite(mn)) yr[ax] = pad(mn, mx);
            });
        } else {
            yr[0] = [-0.03, 1.03];
        }
        p.lastY = { 0: yr[0], 1: yr[1] };
        const yMain = yr[0] || yr[1] || [0, 1];
        const px = (x) => M.l + (x - x0) / xs * pw;
        const mapY = (ax) => { const r = yr[ax] || yMain; return (v) => M.t + ph - (v - r[0]) / (r[1] - r[0]) * ph; };

        // grid + axes
        ctx.font = '10px "SFMono-Regular", Consolas, monospace';
        ctx.lineWidth = 1;
        const yStep = niceStep(yMain[1] - yMain[0], ph / 38);
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        for (let v = Math.ceil(yMain[0] / yStep) * yStep; v <= yMain[1]; v += yStep) {
            const y = Math.round(M.t + ph - (v - yMain[0]) / (yMain[1] - yMain[0]) * ph) + 0.5;
            ctx.strokeStyle = 'rgba(148,163,184,0.12)';
            ctx.beginPath(); ctx.moveTo(M.l, y); ctx.lineTo(M.l + pw, y); ctx.stroke();
            ctx.fillStyle = '#94a3b8';
            const lab = p.norm ? Math.round(v * 100) + '%' : fmtTick(v, yStep);
            ctx.fillText(lab, M.l - 6, y);
        }
        if (hasR && yr[1]) {
            const rs = niceStep(yr[1][1] - yr[1][0], ph / 38);
            ctx.textAlign = 'left';
            ctx.fillStyle = '#fbbf24';
            for (let v = Math.ceil(yr[1][0] / rs) * rs; v <= yr[1][1]; v += rs) {
                const y = M.t + ph - (v - yr[1][0]) / (yr[1][1] - yr[1][0]) * ph;
                ctx.fillText(fmtTick(v, rs), M.l + pw + 6, y);
            }
        }
        const xStep = niceStep(xs, pw / 90);
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        for (let v = Math.ceil(x0 / xStep) * xStep; v <= x1; v += xStep) {
            const x = Math.round(px(v)) + 0.5;
            ctx.strokeStyle = 'rgba(148,163,184,0.12)';
            ctx.beginPath(); ctx.moveTo(x, M.t); ctx.lineTo(x, M.t + ph); ctx.stroke();
            ctx.fillStyle = '#94a3b8';
            ctx.fillText(fftMode ? fmtTick(v, xStep) + (v + xStep > x1 ? ' Hz' : '') : fmtTime(v, xs), x, M.t + ph + 5);
        }
        ctx.strokeStyle = 'rgba(148,163,184,0.35)';
        ctx.strokeRect(M.l + 0.5, M.t + 0.5, pw, ph);

        if (!items.length) {
            ctx.fillStyle = '#475569'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.font = '12px system-ui, sans-serif';
            ctx.fillText(p.sigs.length ? (fftMode ? 'Need at least 64 samples in the window' : 'No data in this window') : 'Add signals from the list', M.l + pw / 2, M.t + ph / 2);
            return;
        }

        // series
        ctx.save();
        ctx.beginPath(); ctx.rect(M.l, M.t, pw, ph); ctx.clip();
        for (const it of items) {
            const { d, sig, range } = it;
            let my;
            if (p.norm) { const a = range[0], b = range[1] > range[0] ? range[1] : range[0] + 1; my = (v) => M.t + ph - ((v - a) / (b - a)) * ph * 0.94 - ph * 0.03; }
            else my = mapY(sig.axis);
            ctx.strokeStyle = sig.color;
            ctx.fillStyle = sig.color;
            ctx.lineWidth = 1.5;
            ctx.lineJoin = 'round';
            ctx.beginPath();
            const count = d.i1 - d.i0;
            if (count > pw * 1.5) {
                let col = NaN, first = 0, mn = 0, mx = 0, last = 0, started = false;
                const flush = () => {
                    const cx = col + 0.5;
                    if (!started) { ctx.moveTo(cx, first); started = true; } else ctx.lineTo(cx, first);
                    ctx.lineTo(cx, mn); ctx.lineTo(cx, mx); ctx.lineTo(cx, last);
                };
                for (let i = d.i0; i < d.i1; i++) {
                    const x = Math.floor(px(d.x[i]));
                    const y = my(d.y[i]);
                    if (x !== col) {
                        if (!Number.isNaN(col)) flush();
                        col = x; first = mn = mx = last = y;
                    } else { if (y < mn) mn = y; if (y > mx) mx = y; last = y; }
                }
                if (!Number.isNaN(col)) flush();
                ctx.stroke();
            } else {
                let prevT = -Infinity;
                for (let i = d.i0; i < d.i1; i++) {
                    const x = px(d.x[i]), y = my(d.y[i]);
                    if (i === d.i0 || (!fftMode && d.x[i] - prevT > 3)) ctx.moveTo(x, y); else ctx.lineTo(x, y);
                    prevT = d.x[i];
                }
                ctx.stroke();
                if (count * 10 < pw) {
                    for (let i = d.i0; i < d.i1; i++) { ctx.beginPath(); ctx.arc(px(d.x[i]), my(d.y[i]), 2.2, 0, 6.2832); ctx.fill(); }
                }
            }
            it.my = my;
        }

        // cursors A / B
        const vline = (t, color, label) => {
            if (t == null || fftMode || t < x0 || t > x1) return;
            const x = Math.round(px(t)) + 0.5;
            ctx.strokeStyle = color; ctx.setLineDash([5, 4]);
            ctx.beginPath(); ctx.moveTo(x, M.t); ctx.lineTo(x, M.t + ph); ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = color; ctx.font = '700 10px monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
            ctx.fillText(label, x + 4, M.t + 3);
        };
        vline(cursor.a, '#f59e0b', 'A'); vline(cursor.b, '#a78bfa', 'B');
        if (cursor.a != null && cursor.b != null && !fftMode) {
            const xa = px(cursor.a), xb = px(cursor.b);
            ctx.fillStyle = 'rgba(245,158,11,0.07)';
            ctx.fillRect(Math.min(xa, xb), M.t, Math.abs(xb - xa), ph);
        }

        // hover crosshair
        p.hoverVals = null;
        const hx = fftMode ? (hover.paneId === p.id ? x0 + (hover.px - M.l) / pw * xs : null) : hover.t;
        if (hx != null && hx >= x0 && hx <= x1) {
            const x = Math.round(px(hx)) + 0.5;
            ctx.strokeStyle = 'rgba(226,232,240,0.55)';
            ctx.beginPath(); ctx.moveTo(x, M.t); ctx.lineTo(x, M.t + ph); ctx.stroke();
            p.hoverVals = {};
            for (const it of items) {
                const v = valueAt(it.d, hx);
                p.hoverVals[it.sig.key] = v;
                ctx.fillStyle = it.sig.color;
                ctx.beginPath(); ctx.arc(x, it.my(v), 3.5, 0, 6.2832); ctx.fill();
                ctx.strokeStyle = '#020617'; ctx.lineWidth = 1; ctx.stroke();
            }
            ctx.fillStyle = 'rgba(2,6,23,0.85)';
            const tl = fftMode ? hx.toFixed(2) + ' Hz' : fmtTime(hx, xs);
            ctx.font = '10px monospace';
            const tw = ctx.measureText(tl).width + 8;
            const bx = clamp(x - tw / 2, M.l, M.l + pw - tw);
            ctx.fillRect(bx, M.t + ph - 16, tw, 15);
            ctx.fillStyle = '#e2e8f0'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
            ctx.fillText(tl, bx + 4, M.t + ph - 8);
        }
        ctx.restore();

        // box-zoom selection
        if (p.sel) {
            ctx.fillStyle = 'rgba(34,211,238,0.12)'; ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 1;
            const sx = Math.min(p.sel.x0, p.sel.x1), sy = Math.min(p.sel.y0, p.sel.y1);
            ctx.fillRect(sx, sy, Math.abs(p.sel.x1 - p.sel.x0), Math.abs(p.sel.y1 - p.sel.y0));
            ctx.strokeRect(sx + 0.5, sy + 0.5, Math.abs(p.sel.x1 - p.sel.x0), Math.abs(p.sel.y1 - p.sel.y0));
        }
        p.items = items;
    }

    // ----------------------------------------------------------------------
    // Pointer interaction (wheel zoom, drag pan, Ctrl+drag box zoom, cursors)
    // ----------------------------------------------------------------------
    function attachPlotEvents(p) {
        const el = p.plot;
        let drag = null;
        const local = (e) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
        const tAt = (x) => { const r = p.rect; const [a, b] = xRange(p); return a + (x - r.l) / r.w * (b - a); };
        const inRight = (x) => p.rect && x > p.rect.l + p.rect.w / 2;

        el.addEventListener('pointermove', (e) => {
            if (!p.rect) return;
            const { x, y } = local(e);
            hover.paneId = p.id; hover.px = x; hover.py = y;
            hover.t = p.mode === 'time' ? tAt(x) : null;
            if (!drag) return;
            const dx = x - drag.x, dy = y - drag.y;
            if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
            if (drag.kind === 'box') { p.sel = { x0: drag.x, y0: drag.y, x1: x, y1: y }; return; }
            if (!drag.moved) return;
            if (drag.kind === 'panx') {
                const [a, b] = drag.range; const dt = -dx / p.rect.w * (b - a);
                if (p.mode === 'fft') p.fx = [a + dt, b + dt];
                else { view.live = false; view.x0 = a + dt; view.x1 = b + dt; syncLiveBtn(); }
                // vertical drag moves the left axis too
                if (p.lastY[0] && !e.shiftKey) { /* X only */ }
            } else if (drag.kind === 'pany') {
                const key = drag.axis ? 'yR' : 'yL';
                const r = drag.yr; const dv = dy / p.rect.h * (r[1] - r[0]);
                p[key] = [r[0] + dv, r[1] + dv];
                syncPaneBtns(p);
            }
        });
        el.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || !p.rect) return;
            const { x, y } = local(e);
            const r = p.rect;
            if (x < r.l || x > r.l + r.w || y < r.t || y > r.t + r.h) return;
            el.setPointerCapture(e.pointerId);
            const axis = inRight(x) && p.lastY[1] ? 1 : 0;
            drag = { x, y, moved: false, kind: e.ctrlKey || e.metaKey ? 'box' : e.shiftKey ? 'pany' : 'panx', range: xRange(p), axis, yr: (p.lastY[axis] || p.lastY[0] || [0, 1]).slice(), shift: e.shiftKey };
        });
        const end = (e) => {
            if (!drag) return;
            const d = drag; drag = null;
            if (d.kind === 'box') {
                const s = p.sel; p.sel = null;
                if (s && Math.abs(s.x1 - s.x0) > 8 && Math.abs(s.y1 - s.y0) > 8) {
                    const r = p.rect, [a, b] = xRange(p);
                    const xa = a + (Math.min(s.x0, s.x1) - r.l) / r.w * (b - a), xb = a + (Math.max(s.x0, s.x1) - r.l) / r.w * (b - a);
                    if (p.mode === 'fft') p.fx = [xa, xb]; else { view.live = false; view.x0 = xa; view.x1 = xb; syncLiveBtn(); }
                    [0, 1].forEach((ax) => {
                        const yr = p.lastY[ax]; if (!yr) return;
                        const va = yr[1] - (Math.max(s.y0, s.y1) - r.t) / r.h * (yr[1] - yr[0]);
                        const vb = yr[1] - (Math.min(s.y0, s.y1) - r.t) / r.h * (yr[1] - yr[0]);
                        p[ax ? 'yR' : 'yL'] = [va, vb];
                    });
                    syncPaneBtns(p);
                }
            } else if (!d.moved && p.mode === 'time') {
                const t = tAt(d.x);
                if (d.shift) cursor.b = t; else cursor.a = t;
            }
        };
        el.addEventListener('pointerup', end);
        el.addEventListener('pointercancel', () => { drag = null; p.sel = null; });
        el.addEventListener('pointerleave', () => { if (hover.paneId === p.id) { hover.paneId = null; hover.t = null; } });
        el.addEventListener('contextmenu', (e) => { e.preventDefault(); cursor.a = cursor.b = null; });
        el.addEventListener('dblclick', () => {
            p.yL = p.yR = null; p.fx = null;
            if (p.mode === 'time') { view.live = true; syncLiveBtn(); }
            syncPaneBtns(p);
        });
        el.addEventListener('wheel', (e) => {
            if (!p.rect) return;
            e.preventDefault();
            const { x, y } = local(e);
            const f = Math.exp(clamp(e.deltaY, -200, 200) * 0.0016);
            if (e.shiftKey || e.altKey) {
                const axis = inRight(x) && p.lastY[1] ? 1 : 0;
                const r = p.lastY[axis] || p.lastY[0]; if (!r) return;
                const c = r[1] - (y - p.rect.t) / p.rect.h * (r[1] - r[0]);
                p[axis ? 'yR' : 'yL'] = [c - (c - r[0]) * f, c + (r[1] - c) * f];
                syncPaneBtns(p);
                return;
            }
            if (p.mode === 'fft') {
                const [a, b] = xRange(p); const c = a + (x - p.rect.l) / p.rect.w * (b - a);
                p.fx = [Math.max(0, c - (c - a) * f), c + (b - c) * f];
                syncPaneBtns(p);
                return;
            }
            if (view.live) {
                const span = Math.min(timeRange()[1] - timeRange()[0], Math.max(sessionT(), 1));
                view.span = clamp(span * f, 0.1, 86400); view.spanSel = view.span;
                syncSpanSel();
            } else {
                const [a, b] = view.live ? timeRange() : [view.x0, view.x1];
                const c = a + (x - p.rect.l) / p.rect.w * (b - a);
                view.x0 = c - (c - a) * f; view.x1 = c + (b - c) * f;
            }
        }, { passive: false });
    }

    // ----------------------------------------------------------------------
    // Presets / layouts
    // ----------------------------------------------------------------------
    const PRESETS = {
        'Attitude': [
            { sigs: ['ATTITUDE.roll', 'ATTITUDE.pitch', 'NAV_CONTROLLER_OUTPUT.nav_roll', 'NAV_CONTROLLER_OUTPUT.nav_pitch'] },
            { sigs: ['ATTITUDE.yaw', 'VFR_HUD.heading'] }
        ],
        'Angular rates': [{ sigs: ['ATTITUDE.rollspeed', 'ATTITUDE.pitchspeed', 'ATTITUDE.yawspeed'] }],
        'Altitude / speed': [
            { sigs: ['GLOBAL_POSITION_INT.relative_alt', ['VFR_HUD.climb', 1]] },
            { sigs: ['VFR_HUD.airspeed', 'VFR_HUD.groundspeed', ['VFR_HUD.throttle', 1]] }
        ],
        'Power': [
            { sigs: ['SYS_STATUS.voltage_battery', ['SYS_STATUS.current_battery', 1]] },
            { sigs: ['SYS_STATUS.battery_remaining'] }
        ],
        'Servo outputs': [{ sigs: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `SERVO_OUTPUT_RAW.servo${i}_raw`) }],
        'RC inputs': [{ sigs: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `RC_CHANNELS.chan${i}_raw`) }],
        'Vibration / IMU': [
            { sigs: ['VIBRATION.vibration_x', 'VIBRATION.vibration_y', 'VIBRATION.vibration_z'] },
            { sigs: ['SCALED_IMU2.zacc', 'SCALED_IMU2.xacc', 'SCALED_IMU2.yacc'], mode: 'fft' }
        ]
    };
    function applyPreset(name) {
        const spec = PRESETS[name];
        if (!spec) return;
        clearPanes();
        spec.forEach((ps) => {
            const p = newPane(ps.mode ? { mode: ps.mode } : {});
            ps.sigs.forEach((s) => (Array.isArray(s) ? addSignal(p, s[0], { axis: s[1] }) : addSignal(p, s)));
            syncPaneBtns(p);
        });
        persist();
    }
    function clearPanes() {
        [...panes].forEach((p) => { if (p.ro) p.ro.disconnect(); p.el.remove(); });
        panes.length = 0;
        activePane = null;
        colorIdx = 0;
    }

    function serialize() {
        return {
            span: view.spanSel,
            panes: panes.map((p) => ({ mode: p.mode, norm: p.norm, stats: p.stats, fftDb: p.fftDb, sigs: p.sigs.map((s) => ({ key: s.key, color: s.color, axis: s.axis, visible: s.visible })) })),
            math: maths.map((m) => ({ name: m.name, expr: m.expr }))
        };
    }
    let persistTimer = null;
    function persist() {
        clearTimeout(persistTimer);
        persistTimer = setTimeout(() => { try { localStorage.setItem(STORE_KEY, JSON.stringify(serialize())); } catch (e) { /* storage full or blocked */ } }, 400);
    }
    function restore(data) {
        clearPanes();
        (data.math || []).forEach((m) => { try { addMath(m.name, m.expr); } catch (e) { /* skip broken */ } });
        (data.panes || []).forEach((pd) => {
            const p = newPane({ mode: pd.mode, norm: pd.norm, stats: pd.stats, fftDb: pd.fftDb !== false });
            pd.sigs.forEach((s) => addSignal(p, s.key, { color: s.color, axis: s.axis, visible: s.visible }));
            syncPaneBtns(p);
        });
        if (data.span) { view.spanSel = data.span; view.span = data.span === 'all' ? 30 : data.span; syncSpanSel(); }
        if (!panes.length) applyPreset('Attitude');
    }

    // ----------------------------------------------------------------------
    // Sidebar: signal tree, math, messages tab
    // ----------------------------------------------------------------------
    const openGroups = new Set(['ATTITUDE']);
    let treeRefs = new Map();
    let filterText = '';

    function renderTree() {
        const root = $('#stTree');
        if (!root) return;
        const top = root.scrollTop;
        root.textContent = '';
        treeRefs = new Map();
        const groups = new Map();
        store.forEach((s) => { if (!groups.has(s.msg)) groups.set(s.msg, []); groups.get(s.msg).push(s); });
        const names = [...groups.keys()].sort((a, b) => {
            if (a === 'MATH') return -1; if (b === 'MATH') return 1;
            const A = msgStats.get(a), B = msgStats.get(b);
            return (A ? A.id : 9999) - (B ? B.id : 9999);
        });
        const f = filterText.toLowerCase();
        for (const name of names) {
            let list = groups.get(name);
            if (f) list = list.filter((s) => (name + '.' + s.field).toLowerCase().includes(f) || name.toLowerCase().includes(f));
            if (!list.length) continue;
            const open = f ? true : openGroups.has(name);
            const st = msgStats.get(name);
            const head = h('div', { class: 'tg-head' + (open ? ' open' : ''), onclick: () => { if (open) openGroups.delete(name); else openGroups.add(name); treeDirty = true; } },
                h('span', { class: 'caret', text: '▸' }), h('b', { text: name }), h('small', { text: st ? st.hz + ' Hz' : '' }), h('em', { text: String(list.length) }));
            root.append(head);
            if (!open) continue;
            for (const s of list) {
                const val = h('b', { class: 'tv', text: fmtV(s.last()) });
                treeRefs.set(s.key, val);
                const row = h('div', { class: 'tg-item', draggable: 'true', title: 'Drag into a plot, or click +\nShift+click + creates a new plot' },
                    h('span', { class: 'k', text: s.field }), h('small', { class: 'u', text: s.unit }), val,
                    h('button', { type: 'button', class: 'add', text: '+', onclick: (e) => addSignal(e.shiftKey ? newPane() : activePane || newPane(), s.key) }));
                row.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', JSON.stringify({ key: s.key })));
                row.addEventListener('dblclick', () => addSignal(activePane || newPane(), s.key));
                root.append(row);
            }
        }
        if (!root.children.length) root.append(h('div', { class: 'empty-note', text: store.size ? 'No signal matches' : 'Connect (or run the demo) to see signals' }));
        root.scrollTop = top;
        treeDirty = false;
    }
    function updateTreeValues() { treeRefs.forEach((el, key) => { const s = store.get(key); if (s) el.textContent = fmtV(s.last()); }); }

    function renderMath() {
        const box = $('#stMathList');
        box.textContent = '';
        maths.forEach((m) => box.append(h('div', { class: 'math-item' },
            h('span', { class: 'mn', text: m.name }), h('code', { text: m.expr }),
            h('button', { type: 'button', class: 'add', title: 'Plot', text: '+', onclick: () => addSignal(activePane || newPane(), m.key) }),
            h('button', { type: 'button', class: 'add', title: 'Delete', text: '×', onclick: () => { maths.splice(maths.indexOf(m), 1); store.delete(m.key); panes.forEach((p) => { removeSignal(p, m.key); }); treeDirty = true; renderMath(); persist(); } }))));
    }

    const openRows = new Set();
    function renderMessages() {
        const list = [...msgStats.values()].sort((a, b) => a.id - b.id);
        $('#stMsgSub').textContent = `${list.length} message types · ${list.reduce((a, m) => a + m.count, 0)} packets`;
        const body = $('#stMsgBody');
        body.textContent = '';
        for (const m of list) {
            const open = openRows.has(m.name);
            body.append(h('tr', { class: 'msg-row' + (open ? ' open' : ''), 'data-name': m.name }, h('td', { text: m.id }), h('td', { class: 'name', text: m.name }), h('td', { text: m.hz }), h('td', { text: m.count })));
            if (open && m.fields) {
                const grid = h('div', { class: 'fields-grid' });
                Object.entries(m.fields).forEach(([k, v]) => {
                    const arr = Array.isArray(v);
                    grid.append(h('span', { text: k }), h('b', { text: arr ? '[' + v.slice(0, 10).join(', ') + (v.length > 10 ? ', …' : '') + ']' : String(typeof v === 'number' && !Number.isInteger(v) ? Number(v.toFixed(5)) : v) }),
                        typeof v === 'number' ? h('button', { type: 'button', class: 'add', text: '+', title: 'Plot this field', onclick: () => { addSignal(activePane || newPane(), `${m.name}.${k}`); setTab('plots'); } }) : h('i'));
                });
                body.append(h('tr', { class: 'fields' }, h('td', { colspan: 4 }, grid)));
            }
        }
    }

    // ----------------------------------------------------------------------
    // Header controls, footer, export
    // ----------------------------------------------------------------------
    function syncLiveBtn() {
        const b = $('#stLive');
        if (!b) return;
        b.classList.toggle('on', view.live);
        b.textContent = view.live ? '● LIVE' : '▶ GO LIVE';
        $('#stPause').classList.toggle('on', !view.live);
    }
    function syncSpanSel() {
        const sel = $('#stSpan');
        if (!sel) return;
        const known = [...sel.options].some((o) => String(o.value) === String(view.spanSel));
        sel.value = known ? String(view.spanSel) : 'custom';
    }
    function setLive(on) {
        if (on) { view.live = true; if (view.spanSel !== 'all') view.span = typeof view.spanSel === 'number' ? view.spanSel : view.span; }
        else { const [a, b] = timeRange(); view.live = false; view.x0 = a; view.x1 = b; }
        syncLiveBtn();
    }

    function allVisibleSeries() {
        const keys = new Set();
        panes.forEach((p) => p.sigs.forEach((s) => { if (s.visible) keys.add(s.key); }));
        return [...keys].map((k) => store.get(k)).filter((s) => s && s.n);
    }
    function download(name, parts, type) {
        const url = URL.createObjectURL(new Blob(parts, { type }));
        const a = h('a', { href: url, download: name });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
    const stamp = () => new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);

    function exportCsv() {
        const series = allVisibleSeries();
        if (!series.length) return;
        const [x0, x1] = timeRange();
        const idx = series.map((s) => s.lower(x0));
        const times = new Set();
        series.forEach((s, k) => { for (let i = idx[k]; i < s.n && s.t[i] <= x1; i++) times.add(s.t[i]); });
        const ts = [...times].sort((a, b) => a - b);
        const ptr = idx.slice();
        const rows = ['t_s,' + series.map((s) => s.key + (s.unit ? ` [${s.unit}]` : '')).join(',')];
        const last = series.map(() => '');
        for (const t of ts) {
            series.forEach((s, k) => { while (ptr[k] < s.n && s.t[ptr[k]] <= t) { last[k] = s.v[ptr[k]]; ptr[k]++; } });
            rows.push(t.toFixed(4) + ',' + last.join(','));
        }
        download(`plots-${stamp()}.csv`, [rows.join('\n')], 'text/csv');
    }
    function exportPng() {
        if (!panes.length) return;
        const w = Math.max(...panes.map((p) => p.w)), legendH = 22;
        const total = panes.reduce((a, p) => a + p.h + legendH, 0);
        const c = h('canvas'); c.width = w * 2; c.height = total * 2;
        const g = c.getContext('2d'); g.scale(2, 2);
        g.fillStyle = '#060b16'; g.fillRect(0, 0, w, total);
        let y = 0;
        panes.forEach((p) => {
            g.font = '11px monospace'; g.textBaseline = 'middle';
            let x = 8;
            p.sigs.forEach((s) => { if (!s.visible) return; g.fillStyle = s.color; g.fillRect(x, y + 7, 8, 8); g.fillStyle = '#cbd5e1'; const lab = s.key.replace('.', ' · '); g.fillText(lab, x + 12, y + 11); x += g.measureText(lab).width + 28; });
            g.drawImage(p.canvas, 0, y + legendH, p.w, p.h);
            y += p.h + legendH;
        });
        c.toBlob((b) => download(`plots-${stamp()}.png`, [b], 'image/png'));
    }

    function updateLegends() {
        for (const p of panes) {
            for (const sig of p.sigs) {
                const chip = p.chips && p.chips[sig.key];
                if (!chip) continue;
                const s = store.get(sig.key);
                let v = s ? s.last() : NaN;
                if (p.hoverVals && p.hoverVals[sig.key] != null) v = p.hoverVals[sig.key];
                chip.val.textContent = fmtV(v);
                if (p.stats && s && s.n && p.mode === 'time') {
                    const [a, b] = timeRange();
                    const i0 = s.lower(a), i1 = Math.min(s.n, s.lower(b) + 1);
                    let mn = Infinity, mx = -Infinity, sum = 0, cnt = 0;
                    const stride = Math.max(1, Math.floor((i1 - i0) / 20000));
                    for (let i = i0; i < i1; i += stride) { const x = s.v[i]; if (x < mn) mn = x; if (x > mx) mx = x; sum += x; cnt++; }
                    chip.stats.textContent = cnt ? `min ${fmtV(mn)}  ·  avg ${fmtV(sum / cnt)}  ·  max ${fmtV(mx)}` : '';
                } else if (chip.stats.textContent) chip.stats.textContent = '';
            }
        }
        // footer
        const parts = [];
        if (hover.t != null) parts.push(`t = ${hover.t.toFixed(3)} s`);
        if (cursor.a != null) parts.push(`A = ${cursor.a.toFixed(3)} s`);
        if (cursor.b != null) parts.push(`B = ${cursor.b.toFixed(3)} s`);
        if (cursor.a != null && cursor.b != null) {
            const dt = Math.abs(cursor.b - cursor.a);
            parts.push(`Δt = ${dt.toFixed(3)} s (${dt > 0 ? (1 / dt).toFixed(2) : '∞'} Hz)`);
            const first = panes.flatMap((p) => p.sigs).find((s) => s.visible);
            const s = first && store.get(first.key);
            if (s && s.n) {
                const at = (t) => { const i = clamp(s.lower(t) - (s.t[Math.min(s.lower(t), s.n - 1)] > t ? 1 : 0), 0, s.n - 1); return s.v[i]; };
                const va = at(cursor.a), vb = at(cursor.b);
                parts.push(`${first.key}: ${fmtV(va)} → ${fmtV(vb)}  (Δ ${fmtV(vb - va)}${s.unit ? ' ' + s.unit : ''})`);
            }
        }
        $('#stFootInfo').textContent = parts.join('   ·   ') || 'Drag = pan · Wheel = zoom time · Shift+wheel = zoom Y · Ctrl+drag = box zoom · Click = cursor A · Shift+click = B · Right-click = clear · Double-click = reset';
    }

    function setTab(t) {
        tab = t;
        $('#stPlotsView').hidden = t !== 'plots';
        $('#stMsgView').hidden = t !== 'msgs';
        document.querySelectorAll('.st-tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
        $('#stPlotTools').style.visibility = t === 'plots' ? 'visible' : 'hidden';
        if (t === 'msgs') renderMessages();
    }

    // ----------------------------------------------------------------------
    // Build + lifecycle
    // ----------------------------------------------------------------------
    let built = false;
    function build() {
        const root = $('#studio');
        root.textContent = '';
        const presetSel = h('select', { id: 'stPreset', class: 'st-sel', title: 'Load a ready-made set of plots', onchange: (e) => { if (e.target.value) applyPreset(e.target.value); e.target.value = ''; } },
            h('option', { value: '', text: 'Presets…' }), Object.keys(PRESETS).map((n) => h('option', { value: n, text: n })));
        const spanSel = h('select', { id: 'stSpan', class: 'st-sel', title: 'Visible time window', onchange: (e) => {
            const v = e.target.value;
            if (v === 'custom') return;
            view.spanSel = v === 'all' ? 'all' : Number(v);
            if (v !== 'all') view.span = Number(v);
            setLive(true);
            persist();
        } }, [['5', '5 s'], ['10', '10 s'], ['30', '30 s'], ['60', '1 min'], ['300', '5 min'], ['900', '15 min'], ['all', 'All'], ['custom', 'Custom']].map(([v, t]) => h('option', { value: v, text: t })));

        const head = h('header', { class: 'st-head' },
            h('div', { class: 'st-title' }, h('span', { text: 'PLOT STUDIO' }), h('small', { id: 'stMsgSub2', text: 'every field, every message' })),
            h('div', { class: 'st-tabs' },
                h('button', { type: 'button', class: 'st-tab on', 'data-tab': 'plots', text: 'Plots', onclick: () => setTab('plots') }),
                h('button', { type: 'button', class: 'st-tab', 'data-tab': 'msgs', text: 'Messages', onclick: () => setTab('msgs') })),
            h('div', { class: 'st-tools', id: 'stPlotTools' },
                spanSel,
                h('button', { type: 'button', id: 'stLive', class: 'st-btn on', text: '● LIVE', onclick: () => setLive(true) }),
                h('button', { type: 'button', id: 'stPause', class: 'st-btn', text: '⏸ PAUSE', onclick: () => setLive(false) }),
                h('span', { class: 'st-sep' }),
                h('button', { type: 'button', class: 'st-btn', text: '+ PLOT', title: 'Add an empty plot', onclick: () => { activePane = newPane(); refreshActive(); } }),
                h('button', { type: 'button', class: 'st-btn', text: 'MERGE', title: 'Put all signals in one plot', onclick: mergeAll }),
                h('button', { type: 'button', class: 'st-btn', text: 'SPLIT', title: 'One plot per signal', onclick: splitAll }),
                presetSel,
                h('span', { class: 'st-sep' }),
                h('button', { type: 'button', class: 'st-btn', text: 'PNG', title: 'Save the plots as an image', onclick: exportPng }),
                h('button', { type: 'button', class: 'st-btn', text: 'CSV', title: 'Export the visible window as CSV', onclick: exportCsv }),
                h('button', { type: 'button', class: 'st-btn', text: 'CLEAR', title: 'Delete all collected data', onclick: () => { resetData(); } })),
            h('button', { type: 'button', class: 'st-close', title: 'Close (Esc)', text: '×', onclick: () => close() }));

        const side = h('aside', { class: 'st-side' },
            h('input', { id: 'stSearch', class: 'st-search', type: 'search', placeholder: 'Search signals…  (e.g. roll, servo, VIBRATION)', oninput: (e) => { filterText = e.target.value.trim(); treeDirty = true; } }),
            h('div', { id: 'stTree', class: 'st-tree' }),
            h('div', { class: 'st-math' },
                h('div', { class: 'st-math-title', text: 'MATH CHANNEL' }),
                h('input', { id: 'stMathName', class: 'st-search', placeholder: 'name  (e.g. roll_err)' }),
                h('input', { id: 'stMathExpr', class: 'st-search', placeholder: 'ATTITUDE.roll - NAV_CONTROLLER_OUTPUT.nav_roll' }),
                h('div', { class: 'st-math-row' }, h('button', { type: 'button', class: 'st-btn', text: 'ADD', onclick: () => {
                    const err = $('#stMathErr');
                    try { addMath($('#stMathName').value, $('#stMathExpr').value); err.textContent = ''; renderMath(); $('#stMathExpr').value = ''; }
                    catch (e) { err.textContent = e.message; }
                } }), h('small', { text: 'sin cos sqrt abs atan2 min max deg() rad() wrap180()' })),
                h('div', { id: 'stMathErr', class: 'st-math-err' }),
                h('div', { id: 'stMathList' })));

        const plotsView = h('div', { id: 'stPlotsView', class: 'st-plots' },
            h('div', { id: 'stPanes', class: 'st-panes' },
                h('div', { id: 'stDrop', class: 'st-drop', text: '＋ Drop a signal here for a new plot', onclick: () => { activePane = newPane(); refreshActive(); } })));
        const msgView = h('div', { id: 'stMsgView', class: 'st-msgs', hidden: true },
            h('div', { id: 'stMsgSub', class: 'st-msgsub', text: '' }),
            h('table', { class: 'inspector-table' }, h('thead', null, h('tr', null, ['ID', 'MESSAGE', 'Hz', 'COUNT'].map((t) => h('th', { text: t })))), h('tbody', { id: 'stMsgBody' })));
        const foot = h('footer', { class: 'st-foot' }, h('span', { id: 'stFootInfo' }));

        root.append(head, h('div', { class: 'st-body' }, side, h('main', { class: 'st-main' }, plotsView, msgView)), foot);

        const drop = $('#stDrop');
        drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('hot'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('hot'));
        drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('hot'); handleDrop(e, null); });

        $('#stMsgBody').addEventListener('click', (e) => {
            const row = e.target.closest('tr.msg-row');
            if (!row) return;
            const n = row.dataset.name;
            if (openRows.has(n)) openRows.delete(n); else openRows.add(n);
            renderMessages();
        });
        document.addEventListener('keydown', (e) => {
            if (!isOpen) return;
            if (e.key === 'Escape') close();
            else if (e.key === ' ' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); setLive(!view.live); }
        });

        built = true;
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) { /* none */ }
        if (saved && saved.panes && saved.panes.length) restore(saved); else applyPreset('Attitude');
        renderMath();
        syncLiveBtn();
        syncSpanSel();
    }

    function mergeAll() {
        const sigs = panes.flatMap((p) => p.sigs);
        if (!sigs.length) return;
        clearPanes();
        const p = newPane();
        sigs.forEach((s) => addSignal(p, s.key, { color: s.color, axis: s.axis, visible: s.visible }));
    }
    function splitAll() {
        const sigs = panes.flatMap((p) => p.sigs);
        if (!sigs.length) return;
        clearPanes();
        sigs.forEach((s) => { const p = newPane(); addSignal(p, s.key, { color: s.color, visible: s.visible }); });
    }
    function resetData() {
        store.forEach((s) => { s.n = 0; s.count = 0; s.lastCount = 0; });
        msgStats.forEach((m) => { m.count = 0; m.lastCount = 0; });
        T0 = performance.now();
        panes.forEach((p) => p.fftCache.clear());
        cursor.a = cursor.b = null;
    }
    function reset() {
        store.clear();
        msgStats.clear();
        maths.forEach((m) => ensureSeries(m.key));
        T0 = performance.now();
        cursor.a = cursor.b = null;
        panes.forEach((p) => { p.fftCache.clear(); p.sigs.forEach((s) => ensureSeries(s.key)); });
        view.live = true;
        if (built) { syncLiveBtn(); }
        treeDirty = true;
    }

    function open() {
        if (!built) build();
        isOpen = true;
        $('#studio').classList.add('open');
        $('#studio').setAttribute('aria-hidden', 'false');
        treeDirty = true;
    }
    function close() {
        isOpen = false;
        $('#studio').classList.remove('open');
        $('#studio').setAttribute('aria-hidden', 'true');
    }

    // ----------------------------------------------------------------------
    // Frame hook (called from the app's rAF loop)
    // ----------------------------------------------------------------------
    let lastDraw = 0, lastSlow = 0, lastRate = 0;
    function frame(now) {
        if (!isOpen) return;
        if (now - lastRate > 1000) {
            lastRate = now;
            msgStats.forEach((m) => { m.hz = m.count - m.lastCount; m.lastCount = m.count; });
        }
        if (now - lastDraw >= 33 && tab === 'plots') {
            lastDraw = now;
            for (const p of panes) drawPane(p);
        }
        if (now - lastSlow >= 150) {
            lastSlow = now;
            if (treeDirty) renderTree(); else updateTreeValues();
            if (tab === 'plots') updateLegends();
            else renderMessages();
        }
    }

    window.Studio = { open, close, toggle: () => (isOpen ? close() : open()), ingest, reset, frame, isOpen: () => isOpen };
})();
