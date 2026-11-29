// ==========================================================================
// SHELL — shared world for every page: sky, stars, topographic terrain, nav,
// reticle cursor, footer. The homepage uses only SIFX.createTerrain.
// ==========================================================================
(() => {
    'use strict';

    const FX = (window.SIFX = {});

    // ----------------------------------------------------------------------
    // Topographic contour field (marching squares over value noise)
    // ----------------------------------------------------------------------
    const hash = (x, y) => { const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return n - Math.floor(n); };
    function vnoise(x, y) {
        const xi = Math.floor(x), yi = Math.floor(y);
        const xf = x - xi, yf = y - yi;
        const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
        const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    }
    const height = (x, y) => 0.55 * vnoise(x, y) + 0.28 * vnoise(x * 2.1 + 5, y * 2.1) + 0.17 * vnoise(x * 4.3, y * 4.3 + 9);

    FX.createTerrain = (canvas, opt = {}) => {
        const ctx = canvas.getContext('2d');
        const cell = opt.cell || 20;
        const res = opt.res || 0.6;
        const freq = opt.freq || 0.075;
        const levels = [0.30, 0.35, 0.40, 0.45, 0.50, 0.55, 0.60, 0.65, 0.70];
        let W = 0, H = 0, cols = 0, rows = 0, vals = null, sx = 1, sy = 1;

        function resize() {
            W = canvas.width = Math.max(1, Math.round(innerWidth * res));
            H = canvas.height = Math.max(1, Math.round(innerHeight * res));
            cols = Math.ceil(innerWidth / cell);
            rows = Math.ceil(innerHeight / cell);
            vals = new Float32Array((cols + 1) * (rows + 1));
            sx = W / cols;
            sy = H / rows;
        }
        resize();

        function draw(ox, oy) {
            ctx.clearRect(0, 0, W, H);
            const stride = cols + 1;
            for (let j = 0; j <= rows; j++) {
                for (let i = 0; i <= cols; i++) vals[j * stride + i] = height(i * freq + ox, j * freq + oy);
            }
            const paths = levels.map(() => new Path2D());
            for (let j = 0; j < rows; j++) {
                for (let i = 0; i < cols; i++) {
                    const a = vals[j * stride + i], b = vals[j * stride + i + 1];
                    const c = vals[(j + 1) * stride + i + 1], d = vals[(j + 1) * stride + i];
                    const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d);
                    const x0 = i * sx, y0 = j * sy;
                    for (let li = 0; li < levels.length; li++) {
                        const l = levels[li];
                        if (l < lo || l > hi) continue;
                        const idx = (a > l ? 8 : 0) | (b > l ? 4 : 0) | (c > l ? 2 : 0) | (d > l ? 1 : 0);
                        if (idx === 0 || idx === 15) continue;
                        const top = [x0 + sx * ((l - a) / (b - a)), y0];
                        const right = [x0 + sx, y0 + sy * ((l - b) / (c - b))];
                        const bottom = [x0 + sx * ((l - d) / (c - d)), y0 + sy];
                        const left = [x0, y0 + sy * ((l - a) / (d - a))];
                        const p = paths[li];
                        const seg = (u, v) => { p.moveTo(u[0], u[1]); p.lineTo(v[0], v[1]); };
                        switch (idx) {
                            case 1: case 14: seg(left, bottom); break;
                            case 2: case 13: seg(bottom, right); break;
                            case 3: case 12: seg(left, right); break;
                            case 4: case 11: seg(top, right); break;
                            case 5: seg(top, left); seg(bottom, right); break;
                            case 6: case 9: seg(top, bottom); break;
                            case 7: case 8: seg(top, left); break;
                            case 10: seg(top, right); seg(left, bottom); break;
                        }
                    }
                }
            }
            for (let li = 0; li < levels.length; li++) {
                const major = li % 3 === 1;
                ctx.lineWidth = major ? 1.4 : 1;
                ctx.strokeStyle = major ? 'rgba(190, 235, 255, 0.55)' : 'rgba(76, 201, 240, 0.28)';
                ctx.stroke(paths[li]);
            }
        }
        return { draw, resize };
    };

    // ----------------------------------------------------------------------
    // Tools menu (used by the homepage and every content page)
    // ----------------------------------------------------------------------
    const BASE = new URL('../', document.currentScript.src).href;
    const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
    const TOOLS = [
        { href: 'html/sim.html', name: 'Mission Replay', desc: 'Replay an ArduPilot .bin flight: path, power and control surfaces.',
          icon: svg('<circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l6-3.5z"/>') },
        { href: 'html/sync.html', name: 'Overlay Studio', desc: 'Baro altitude and GPS drift analysis, manual sync, browser export.',
          icon: svg('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>') },
        { href: 'html/seeker.html', name: 'Interceptor Bay', desc: 'C-UAS control: fleet, tactical map and radar feed.',
          icon: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>') },
        { href: 'html/plot.html', name: 'VTOL Log Analyzer', desc: 'ArduPilot VTOL telemetry plots straight from a .bin log.',
          icon: svg('<path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-7"/>') },
        { href: 'html/mavlink.html', name: 'MAVLink Inspector', desc: 'Live Pixhawk telemetry and message viewer in the browser.',
          icon: svg('<path d="M2 12h5l2-6 4 12 2-6h7"/>') },
        { href: 'html/mailProfs.html', name: 'Professor Mailer', desc: 'Compose and send emails to professors in bulk.',
          icon: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>') }
    ];
    const TOOLS_ICON = svg('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.4 2.4-2.6-.6-.6-2.6z"/>');

    function initTools(btn) {
        const panel = document.createElement('div');
        panel.className = 'tools-panel';
        panel.id = 'tools-panel';
        panel.innerHTML = `
            <div class="tools-head"><span>[ Tools ]</span><span>${TOOLS.length} utilities</span></div>
            <div class="tools-grid">${TOOLS.map((t) => `
                <a class="tool" href="${BASE}${t.href}" data-cursor="OPEN">${t.icon}<div><b>${t.name}</b><span>${t.desc}</span></div></a>`).join('')}
            </div>`;
        document.body.appendChild(panel);
        btn.setAttribute('aria-controls', 'tools-panel');
        btn.setAttribute('aria-expanded', 'false');

        const set = (open) => {
            panel.classList.toggle('open', open);
            btn.setAttribute('aria-expanded', String(open));
        };
        btn.addEventListener('click', (e) => { e.stopPropagation(); set(!panel.classList.contains('open')); });
        document.addEventListener('click', (e) => { if (!panel.contains(e.target)) set(false); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') set(false); });
    }

    const homeToolsBtn = document.getElementById('tools-btn');
    if (homeToolsBtn) initTools(homeToolsBtn);

    // Everything below only runs on content pages, not the homepage.
    if (document.body.dataset.shell === 'off') return;

    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const coarse = matchMedia('(pointer: coarse)').matches;
    const root = document.documentElement;
    const base = new URL('../', document.currentScript.src).href;
    const here = location.pathname.split('/').pop();

    root.classList.add('site-shell-on');
    document.body.classList.add('site-shell');

    // ----------------------------------------------------------------------
    // Markup
    // ----------------------------------------------------------------------
    const nav = (href, label, id) =>
        `<a href="${base}${href}" data-cursor="GO"${here === id ? ' class="is-here" aria-current="page"' : ''}>${label}</a>`;

    const fx = document.createElement('div');
    fx.className = 'fx';
    fx.innerHTML = `
        <div class="sky" id="sh-sky" aria-hidden="true"></div>
        <div class="sun" id="sh-sun" aria-hidden="true"></div>
        <canvas class="terrain" id="sh-terrain" aria-hidden="true"></canvas>
        <canvas class="stars" id="sh-stars" aria-hidden="true"></canvas>
        <div class="grain" aria-hidden="true"></div>
        <div class="reticle" id="sh-reticle" aria-hidden="true"><i></i><b id="sh-reticle-label"></b></div>
        <div class="progress" aria-hidden="true"><i id="sh-progress"></i></div>
        <header class="nav">
            <a class="nav-brand" href="${base}index.html" data-cursor="HOME"><span class="dot"></span>Sadeq Isaac</a>
            <nav class="nav-links" aria-label="Primary">
                ${nav('index.html', 'Home', 'index.html')}
                ${nav('html/works.html', 'Works', 'works.html')}
                ${nav('html/pubs.html', 'Publications', 'pubs.html')}
                ${nav('html/cv.html', 'CV', 'cv.html')}
                <button class="tools-btn" id="tools-btn" type="button" data-cursor="TOOLS">${TOOLS_ICON}<span class="lbl">Tools</span></button>
                <a href="${base}index.html#contact" class="nav-cta" data-cursor="GO">Contact</a>
            </nav>
        </header>`;
    document.body.prepend(fx);
    initTools(document.getElementById('tools-btn'));

    const foot = document.createElement('footer');
    foot.className = 'shell-footer';
    foot.innerHTML = `
        <a href="${base}index.html" data-cursor="HOME">&larr; Back to the flight deck</a>
        <span>© 2026 <strong>Sadeq Isaac</strong>. All rights reserved.</span>`;
    document.body.appendChild(foot);

    // ----------------------------------------------------------------------
    // Sky colour keyed on scroll progress (same stops as the homepage)
    // ----------------------------------------------------------------------
    const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const SKY = [
        [0.00, hex('#143a66'), hex('#5a9bd0')],
        [0.18, hex('#0e2f58'), hex('#2f6aa3')],
        [0.42, hex('#081c3a'), hex('#17427c')],
        [0.68, hex('#040c1c'), hex('#0b2147')],
        [0.88, hex('#010309'), hex('#050b19')],
        [1.00, hex('#000000'), hex('#02040a')]
    ];
    const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
    function skyAt(p) {
        for (let i = 1; i < SKY.length; i++) {
            if (p <= SKY[i][0]) {
                const a = SKY[i - 1], b = SKY[i];
                const t = (p - a[0]) / (b[0] - a[0]);
                return [mix(a[1], b[1], t), mix(a[2], b[2], t)];
            }
        }
        return [SKY[SKY.length - 1][1], SKY[SKY.length - 1][2]];
    }
    const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

    const skyEl = document.getElementById('sh-sky');
    const sunEl = document.getElementById('sh-sun');
    const terrainCv = document.getElementById('sh-terrain');
    const starCv = document.getElementById('sh-stars');
    const sctx = starCv.getContext('2d');
    const terrain = FX.createTerrain(terrainCv, { cell: 24, res: 0.5 });
    const bar = document.getElementById('sh-progress');

    let SW = 0, SH = 0, dpr = 1;
    const stars = Array.from({ length: 160 }, () => ({ x: Math.random(), y: Math.random(), z: 0.2 + Math.random() * 0.8, f: 0.5 + Math.random() * 2 }));
    function resize() {
        dpr = Math.min(devicePixelRatio || 1, 2);
        SW = starCv.width = Math.round(innerWidth * dpr);
        SH = starCv.height = Math.round(innerHeight * dpr);
        terrain.resize();
    }
    resize();
    addEventListener('resize', resize);

    let frame = 0, lastY = 0, vel = 0;
    function tick(ms) {
        requestAnimationFrame(tick);
        if (document.hidden) return;
        const t = ms / 1000;
        const y = window.scrollY;
        const max = Math.max(root.scrollHeight - innerHeight, 1);
        const p = Math.min(Math.max(y / max, 0), 1);
        vel += ((y - lastY) - vel) * 0.15;
        lastY = y;

        const [top, bot] = skyAt(p);
        skyEl.style.background = `linear-gradient(180deg, rgb(${top}), rgb(${bot}))`;
        sunEl.style.opacity = (0.9 * (1 - smooth(0, 0.3, p))).toFixed(3);
        bar.style.transform = `scaleX(${p})`;

        const vis = smooth(0.05, 0.5, p);
        sctx.clearRect(0, 0, SW, SH);
        if (vis > 0.01) {
            const streak = Math.min(Math.abs(vel) * 1.4, 160) * dpr;
            sctx.lineCap = 'round';
            for (const s of stars) {
                const sy = (s.y * SH + y * dpr * s.z * 0.3) % SH;
                const a = (0.4 + 0.5 * Math.sin(t * s.f + s.x * 20)) * vis;
                sctx.strokeStyle = `rgba(210,230,255,${a.toFixed(3)})`;
                sctx.lineWidth = (0.6 + s.z * 1.2) * dpr;
                sctx.beginPath();
                sctx.moveTo(s.x * SW, sy);
                sctx.lineTo(s.x * SW, sy - Math.max(streak * s.z, 0.1));
                sctx.stroke();
            }
        }

        // Terrain scrolls like the aircraft is flying over it
        if (!reduced && (frame++ & 1) === 0) {
            terrain.draw(0, -(t * 0.12 + y * 0.0018));
            terrainCv.style.opacity = (0.55 * (1 - smooth(0.1, 0.7, p))).toFixed(3);
        } else if (reduced && frame++ === 0) {
            terrain.draw(0, 0);
            terrainCv.style.opacity = 0.4;
        }
    }
    requestAnimationFrame(tick);

    // ----------------------------------------------------------------------
    // Reticle cursor
    // ----------------------------------------------------------------------
    if (!coarse) {
        root.classList.add('has-cursor');
        const ret = document.getElementById('sh-reticle');
        const label = document.getElementById('sh-reticle-label');
        let tx = -100, ty = -100, cx = -100, cy = -100;
        addEventListener('pointermove', (e) => { tx = e.clientX; ty = e.clientY; ret.classList.add('on'); }, { passive: true });
        document.addEventListener('mouseleave', () => ret.classList.remove('on'));
        document.addEventListener('pointerover', (e) => {
            const t = e.target.closest('a, button, [data-cursor]');
            ret.classList.toggle('hot', !!t);
            label.textContent = !t ? '' : (t.dataset.cursor || (t.target === '_blank' ? 'OPEN' : t.tagName === 'A' ? 'GO' : ''));
        });
        (function follow() {
            cx += (tx - cx) * 0.25;
            cy += (ty - cy) * 0.25;
            ret.style.transform = `translate(${cx}px, ${cy}px) translate(-50%, -50%)`;
            requestAnimationFrame(follow);
        })();
    }
})();
