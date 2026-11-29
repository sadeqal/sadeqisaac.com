// ==========================================================================
// HOME — the scroll is the flight.
// Lenis (smooth scroll) + GSAP/ScrollTrigger (choreography) + Three.js (aircraft)
// ==========================================================================
(() => {
    'use strict';

    const $  = (s, c = document) => c.querySelector(s);
    const $$ = (s, c = document) => [...c.querySelectorAll(s)];
    const root = document.documentElement;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const coarse = matchMedia('(pointer: coarse)').matches;

    if (!window.gsap || !window.ScrollTrigger) {
        const pl = $('#preloader');
        if (pl) pl.remove();
        return;
    }
    gsap.registerPlugin(ScrollTrigger);
    ScrollTrigger.config({ ignoreMobileResize: true });
    if (reduced) root.classList.add('reduced');

    // ----------------------------------------------------------------------
    // Shared state
    // ----------------------------------------------------------------------
    // Aircraft pose. x/y are fractions of the half-viewport (1 = screen edge).
    const S = {
        b2: { x: 0, y: -1.5, rx: -0.4, ry: 0, rz: 0, s: 0.7 },
        vt: { x: 0.5, y: -1.7, rx: 0.5, ry: 0.4, rz: 0, s: 0.6 }
    };
    const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
    const scroll = { y: 0, v: 0, max: 1, p: 0 };
    let heroW = 1; // 1 while the hero is on screen: the mouse steers the aircraft

    // B-2 flight path: hero -> banks away -> exits during the manifesto
    const flight = { target: 0, p: 0, intro: 0 };
    const KEYS = [
        { t: 0,   x: 0,    y: 0.2,  rz: 0,    ry: 0,   s: 0.95 },
        { t: 0.4, x: 0.5,  y: 0.3,  rz: -0.5, ry: 0.7, s: 0.62 },
        { t: 1,   x: 0.85, y: 1.7,  rz: -0.9, ry: 1.1, s: 0.4 }
    ];
    function updateB2() {
        flight.p += (flight.target - flight.p) * 0.08;
        const p = flight.p;
        const i = p < KEYS[1].t ? 0 : 1;
        const a = KEYS[i], b = KEYS[i + 1];
        let t = (p - a.t) / (b.t - a.t);
        if (i === 1) t = Math.pow(t, 1.5);
        const lerp = (k) => a[k] + (b[k] - a[k]) * t;
        const k = flight.intro;
        S.b2.x = lerp('x');
        S.b2.y = lerp('y') - (1 - k) * 1.55;
        S.b2.rz = lerp('rz');
        S.b2.ry = lerp('ry');
        S.b2.s = lerp('s') * (0.7 + 0.3 * k);
    }
    let lenis = null;

    // ----------------------------------------------------------------------
    // Text helpers
    // ----------------------------------------------------------------------
    function splitChars(el) {
        const txt = el.textContent.trim();
        el.textContent = '';
        el.setAttribute('aria-hidden', 'true');
        [...txt].forEach((c) => {
            const w = document.createElement('span');
            w.className = 'chw';
            const s = document.createElement('span');
            s.className = 'ch';
            s.textContent = c;
            w.appendChild(s);
            el.appendChild(w);
        });
        return $$('.ch', el);
    }

    function splitWords(el) {
        const out = [];
        const walk = (node) => {
            [...node.childNodes].forEach((n) => {
                if (n.nodeType === 3) {
                    const frag = document.createDocumentFragment();
                    n.textContent.split(/(\s+)/).forEach((part) => {
                        if (!part) return;
                        if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(' ')); return; }
                        const s = document.createElement('span');
                        s.className = 'w';
                        s.textContent = part;
                        frag.appendChild(s);
                        out.push(s);
                    });
                    node.replaceChild(frag, n);
                } else if (n.nodeType === 1) {
                    walk(n);
                }
            });
        };
        walk(el);
        return out;
    }

    function scramble(el, text) {
        const final = text || el.dataset.text || el.textContent;
        el.dataset.text = final;
        const glyphs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/<>+—';
        const o = { p: 0 };
        gsap.to(o, {
            p: 1, duration: 0.9, ease: 'none',
            onUpdate: () => {
                const n = Math.floor(o.p * final.length);
                let s = '';
                for (let i = 0; i < final.length; i++) {
                    const c = final[i];
                    s += i < n || c === ' ' || c === '[' || c === ']' ? c : glyphs[(Math.random() * glyphs.length) | 0];
                }
                el.textContent = s;
            },
            onComplete: () => { el.textContent = final; }
        });
    }

    // ----------------------------------------------------------------------
    // Smooth scroll
    // ----------------------------------------------------------------------
    if (!reduced && window.Lenis) {
        lenis = new Lenis({ lerp: 0.085, smoothWheel: true });
        lenis.on('scroll', ScrollTrigger.update);
        gsap.ticker.add((t) => lenis.raf(t * 1000));
        gsap.ticker.lagSmoothing(0);
        lenis.stop();
    }

    // ----------------------------------------------------------------------
    // Sky: colour keyed on altitude (scroll progress)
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
    const lerpC = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
    function skyAt(p) {
        for (let i = 1; i < SKY.length; i++) {
            if (p <= SKY[i][0]) {
                const a = SKY[i - 1], b = SKY[i];
                const t = (p - a[0]) / (b[0] - a[0]);
                return [lerpC(a[1], b[1], t), lerpC(a[2], b[2], t)];
            }
        }
        return [SKY[SKY.length - 1][1], SKY[SKY.length - 1][2]];
    }
    const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

    const skyEl = $('#sky');
    const sunEl = $('#sun');
    const cloudsEl = $('#clouds');

    // Clouds that drift down past the window as the aircraft climbs
    const clouds = [];
    for (let i = 0; i < 11; i++) {
        const c = document.createElement('div');
        c.className = 'cloud';
        const w = 30 + Math.random() * 40;
        c.style.width = w + 'vw';
        c.style.height = w * 0.32 + 'vw';
        c.style.left = Math.random() * 100 - 15 + 'vw';
        c.style.top = -230 + Math.random() * 320 + 'vh';
        c.style.opacity = 0.35 + Math.random() * 0.5;
        cloudsEl.appendChild(c);
        clouds.push({ el: c, d: 0.25 + Math.random() * 0.6 });
    }

    // ----------------------------------------------------------------------
    // Stars + warp streaks (2D canvas)
    // ----------------------------------------------------------------------
    const starCv = $('#stars');
    const sctx = starCv.getContext('2d');
    let SW = 0, SH = 0, dpr = 1;
    const stars = Array.from({ length: 240 }, () => ({
        x: Math.random(), y: Math.random(), z: 0.15 + Math.random() * 0.85,
        a: 0.4 + Math.random() * 0.6, f: 0.5 + Math.random() * 2
    }));
    function resizeStars() {
        dpr = Math.min(devicePixelRatio || 1, 2);
        SW = starCv.width = Math.round(innerWidth * dpr);
        SH = starCv.height = Math.round(innerHeight * dpr);
    }
    resizeStars();

    function drawStars(t) {
        const vis = smooth(0.1, 0.55, scroll.p);
        sctx.clearRect(0, 0, SW, SH);
        if (vis < 0.01) return;
        const streak = Math.min(Math.abs(scroll.v) * 1.6, 220) * dpr;
        sctx.lineCap = 'round';
        for (const s of stars) {
            const y = (s.y * SH + scroll.y * dpr * s.z * 0.35) % SH;
            const x = s.x * SW;
            const tw = 0.7 + 0.3 * Math.sin(t * s.f + s.x * 20);
            sctx.strokeStyle = `rgba(210,230,255,${(s.a * tw * vis).toFixed(3)})`;
            sctx.lineWidth = (0.6 + s.z * 1.3) * dpr;
            sctx.beginPath();
            sctx.moveTo(x, y);
            sctx.lineTo(x, y - Math.max(streak * s.z, 0.1));
            sctx.stroke();
        }
    }

    // ----------------------------------------------------------------------
    // Three.js: B-2 (hero) + VTOL (work)
    // ----------------------------------------------------------------------
    const GL = { ready: Promise.resolve(), loaded: 0, total: 1, render: () => {}, resize: () => {} };

    function initGL() {
        if (!window.THREE || !THREE.GLTFLoader) return;
        let renderer;
        try {
            renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
        } catch (e) { return; }

        renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
        renderer.setClearColor(0x000000, 0);
        renderer.outputEncoding = THREE.sRGBEncoding;
        $('#gl').appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 1000);
        camera.position.z = 100;

        scene.add(new THREE.HemisphereLight(0xdbeaff, 0x304a70, 0.9));
        const key = new THREE.DirectionalLight(0xffffff, 1.1); key.position.set(-20, 30, 40); scene.add(key);
        const rim = new THREE.PointLight(0x4cc9f0, 1.6, 400); rim.position.set(30, -10, 30); scene.add(rim);
        const dawn = new THREE.PointLight(0xffa040, 1.8, 400); dawn.position.set(-30, -40, 20); scene.add(dawn);

        const mgr = new THREE.LoadingManager();
        mgr.onProgress = (u, l, t) => { GL.loaded = l; GL.total = t; };
        const loader = new THREE.GLTFLoader(mgr);

        const rigs = { b2: null, vt: null };
        GL.rigs = rigs;

        function load(url, baseRot, fix) {
            return new Promise((resolve) => {
                loader.load(url, (g) => {
                    const m = g.scene;
                    m.rotation.set(baseRot[0], baseRot[1], baseRot[2], baseRot[3] || 'XYZ');
                    const meshes = [];
                    m.traverse((c) => { if (c.isMesh) meshes.push(c); });
                    if (fix) meshes.forEach(fix);
                    m.updateMatrixWorld(true);
                    const box = new THREE.Box3().setFromObject(m);
                    const size = box.getSize(new THREE.Vector3());
                    const ctr = box.getCenter(new THREE.Vector3());
                    const k = 1 / Math.max(size.x, size.y, size.z);
                    m.scale.setScalar(k);
                    m.position.copy(ctr).multiplyScalar(-k);
                    const rig = new THREE.Group();
                    rig.rotation.order = 'ZXY';
                    rig.add(m);
                    rig.visible = false;
                    scene.add(rig);
                    resolve(rig);
                }, undefined, (err) => { console.error('Model failed:', url, err); resolve(null); });
            });
        }

        const steel = (c) => {
            if (!c.material.map) c.material = new THREE.MeshStandardMaterial({ color: 0x87cefa, metalness: 0.7, roughness: 0.3 });
        };

        // Blueprint look for the VTOL: translucent hull + cyan edge lines
        const shade = (c) => {
            c.material = new THREE.MeshBasicMaterial({ color: 0x0c3552, transparent: true, opacity: 0.6, side: THREE.DoubleSide });
            const edges = new THREE.LineSegments(
                new THREE.EdgesGeometry(c.geometry, 24),
                new THREE.LineBasicMaterial({ color: 0x8fe6ff, transparent: true, opacity: 0.95 })
            );
            c.add(edges);
        };

        const b2P = load('3dmodels/sr72/scene.gltf', HERO_BASE, steel).then((r) => { rigs.b2 = r; });
        GL.ready = b2P;
        b2P.then(() => load('3dmodels/vtol/VTOL5M.glb', VTOL_BASE, shade)).then((r) => { rigs.vt = r; });

        function view() {
            const h = 2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
            return { h, w: h * camera.aspect };
        }

        GL.resize = () => {
            renderer.setSize(innerWidth, innerHeight);
            camera.aspect = innerWidth / innerHeight;
            camera.updateProjectionMatrix();
        };
        GL.resize();

        function place(rig, st, size, t, phase) {
            if (!rig) return;
            const v = view();
            rig.visible = st.s > 0.02;
            if (!rig.visible) return;
            const bank = THREE.MathUtils.clamp(-scroll.v * 0.012, -0.5, 0.5);
            rig.position.set(
                st.x * v.w * 0.5 + Math.sin(t * 0.6 + phase) * 0.8 + mouse.x * (1.6 + 4 * heroW),
                st.y * v.h * 0.5 + Math.cos(t * 0.8 + phase) * 1.0 - mouse.y * (1.2 + 3 * heroW),
                0
            );
            rig.rotation.set(
                st.rx - mouse.y * (0.12 + 0.3 * heroW),
                st.ry + mouse.x * (0.16 + 0.55 * heroW) + bank,
                st.rz - mouse.x * 0.3 * heroW
            );
            rig.scale.setScalar(size * st.s);
        }

        GL.render = (t) => {
            const v = view();
            const portrait = camera.aspect < 1;
            const b2Size = portrait ? v.w * 1.05 : Math.min(v.w * 0.4, v.h * 0.62);
            const vtSize = portrait ? v.w * 0.8 : Math.min(v.w * 0.4, v.h * 0.85);
            place(rigs.b2, S.b2, b2Size, t, 0);
            place(rigs.vt, S.vt, vtSize, t, 2);
            renderer.render(scene, camera);
        };
    }

    // Base orientation for the models (tuned visually)
    const HERO_BASE = [Math.PI / 2, 0, Math.PI, 'ZYX']; // nose up, seen from above
    const VTOL_BASE = [-Math.PI / 2, 0, 0];

    initGL();

    // ----------------------------------------------------------------------
    // HUD: altitude ladder + telemetry
    // ----------------------------------------------------------------------
    const MAX_KM = 110;
    const LAYERS = [
        [0, 'Sea level'], [12, 'Strato'], [50, 'Meso'], [85, 'Thermo'], [100, 'Space']
    ];
    const ladder = $('#ladder');
    const marker = $('#ladder-marker');
    for (let km = 0; km <= MAX_KM; km += 5) {
        const t = document.createElement('i');
        t.className = 'tick';
        t.style.bottom = (km / MAX_KM) * 100 + '%';
        ladder.appendChild(t);
    }
    LAYERS.forEach(([km, name]) => {
        const t = document.createElement('i');
        t.className = 'tick major';
        t.style.bottom = (km / MAX_KM) * 100 + '%';
        ladder.appendChild(t);
        const l = document.createElement('span');
        l.className = 'lbl';
        l.style.bottom = (km / MAX_KM) * 100 + '%';
        l.textContent = km + ' km · ' + name;
        ladder.appendChild(l);
    });

    const elAlt = $('#t-alt'), elVs = $('#t-vs'), elPhase = $('#t-phase');
    const progressBar = $('#progress');
    let lastAlt = -1, lastPhase = '';
    const fmt = new Intl.NumberFormat('en-US');

    function phaseOf(km) {
        if (km < 12) return 'Troposphere';
        if (km < 50) return 'Stratosphere';
        if (km < 85) return 'Mesosphere';
        if (km < 100) return 'Thermosphere';
        return 'Space';
    }

    function updateHud() {
        const km = scroll.p * MAX_KM;
        const alt = Math.round(km * 1000 / 10) * 10;
        if (alt !== lastAlt) {
            lastAlt = alt;
            elAlt.textContent = fmt.format(alt);
        }
        const vs = Math.round(scroll.v * 24);
        elVs.textContent = (vs >= 0 ? '+' : '') + vs;
        const ph = phaseOf(km);
        if (ph !== lastPhase) { lastPhase = ph; scramble(elPhase, ph); }
        marker.style.bottom = (km / MAX_KM) * 100 + '%';
        progressBar.style.transform = `scaleX(${scroll.p})`;
    }

    // ----------------------------------------------------------------------
    // Topographic terrain flowing under the aircraft
    // ----------------------------------------------------------------------
    const terrainEl = $('#terrain');
    const terrain = window.SIFX ? SIFX.createTerrain(terrainEl, { cell: 22, res: 0.55 }) : null;
    let terrainY = 0, terrainFrame = 0, lastT = 0;

    function drawTerrain(time) {
        if (!terrain) return;
        const dt = Math.min(time - lastT, 0.1);
        lastT = time;
        const alpha = 0.8 * flight.intro * (1 - smooth(0.02, 0.22, scroll.p));
        terrainEl.style.opacity = alpha.toFixed(3);
        if (alpha < 0.01) return;
        terrainY -= dt * (0.11 + Math.abs(scroll.v) * 0.012) + scroll.v * 0.0016;
        if (!reduced && (terrainFrame++ & 1) === 0) terrain.draw(mouse.x * 0.2, terrainY);
        else if (reduced && terrainFrame++ === 0) terrain.draw(0, 0);
    }

    // ----------------------------------------------------------------------
    // Cockpit HUD (canvas): horizon ladder, heading tape, speed/alt tapes,
    // target callouts and a swarm radar. All of it reacts to the mouse.
    // ----------------------------------------------------------------------
    const hudCv = $('#hud');
    const hctx = hudCv.getContext('2d');
    const hud = { intro: 0 };
    let HW = 0, HH = 0, hdpr = 1;
    function resizeHud() {
        hdpr = Math.min(devicePixelRatio || 1, 2);
        HW = innerWidth; HH = innerHeight;
        hudCv.width = Math.round(HW * hdpr);
        hudCv.height = Math.round(HH * hdpr);
    }
    resizeHud();

    const CY = (a) => `rgba(130, 228, 255, ${a})`;
    const AM = (a) => `rgba(255, 176, 32, ${a})`;
    const WH = (a) => `rgba(238, 243, 248, ${a})`;
    const clamp01 = (v) => Math.min(Math.max(v, 0), 1);
    const SWARM = [[0.55, 0.4], [0.8, 1.7], [0.35, 2.6], [0.9, 3.9], [0.62, 5.1]];

    function hudText(txt, x, y, color, size, align) {
        hctx.font = `600 ${size || 10}px 'JetBrains Mono', monospace`;
        hctx.textAlign = align || 'left';
        hctx.fillStyle = color;
        hctx.fillText(txt, x, y);
    }

    function drawHud(t) {
        hctx.setTransform(hdpr, 0, 0, hdpr, 0, 0);
        hctx.clearRect(0, 0, HW, HH);
        const fade = hud.intro * (1 - smooth(0, 0.6, scroll.y / innerHeight));
        if (fade < 0.01) return;

        const W = HW, H = HH;
        const wide = W >= 900;
        const cx = W / 2, cy = H / 2;
        const span = Math.min(0.5 * W, 0.8 * H);
        const roll = mouse.x * 0.5;
        const pitch = mouse.y * 0.35;
        hctx.globalAlpha = fade;
        hctx.lineWidth = 1;
        hctx.textBaseline = 'alphabetic';

        // Frame corners
        const m = 22, L = 22;
        hctx.strokeStyle = CY(0.55);
        hctx.beginPath();
        [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]].forEach(([x, y, sx, sy]) => {
            hctx.moveTo(x + sx * L, y); hctx.lineTo(x, y); hctx.lineTo(x, y + sy * L);
        });
        hctx.stroke();

        // Horizon + pitch ladder, rolled against the aircraft's bank
        hctx.save();
        hctx.translate(cx, cy);
        hctx.rotate(-roll * 0.6);
        const ppd = 7.5;
        for (let k = -5; k <= 5; k++) {
            const y = k * 10 * ppd + pitch * 160;
            const a = clamp01(1 - Math.abs(y) / (H * 0.42));
            if (a <= 0) continue;
            if (k === 0) {
                hctx.strokeStyle = CY(0.7 * a);
                hctx.beginPath();
                hctx.moveTo(-span * 0.45, y); hctx.lineTo(-90, y);
                hctx.moveTo(90, y); hctx.lineTo(span * 0.45, y);
                hctx.stroke();
            } else {
                hctx.strokeStyle = CY(0.45 * a);
                hctx.beginPath();
                hctx.moveTo(-70, y); hctx.lineTo(-24, y);
                hctx.moveTo(24, y); hctx.lineTo(70, y);
                hctx.stroke();
                hudText(String(Math.abs(k) * 10), -78, y + 3, CY(0.6 * a), 9, 'right');
                hudText(String(Math.abs(k) * 10), 78, y + 3, CY(0.6 * a), 9, 'left');
            }
        }
        hctx.restore();

        // Boresight
        hctx.strokeStyle = AM(0.9);
        hctx.beginPath();
        hctx.arc(cx, cy, 7, 0, Math.PI * 2);
        hctx.moveTo(cx - 22, cy); hctx.lineTo(cx - 10, cy);
        hctx.moveTo(cx + 10, cy); hctx.lineTo(cx + 22, cy);
        hctx.stroke();

        // Heading tape
        const hdg = (274 + mouse.x * 24 + Math.sin(t * 0.3) * 2 + 360) % 360;
        const tapeW = Math.min(520, W * 0.5), ty = 140, ppdeg = 9;
        hctx.save();
        hctx.beginPath();
        hctx.rect(cx - tapeW / 2, ty - 24, tapeW, 60);
        hctx.clip();
        const first = Math.floor((hdg - tapeW / 2 / ppdeg) / 5) * 5;
        for (let d = first; d <= hdg + tapeW / 2 / ppdeg; d += 5) {
            const x = cx + (d - hdg) * ppdeg;
            const edge = clamp01(1 - Math.abs(x - cx) / (tapeW / 2));
            const big = d % 10 === 0;
            hctx.strokeStyle = CY(0.7 * edge);
            hctx.beginPath();
            hctx.moveTo(x, ty); hctx.lineTo(x, ty + (big ? 10 : 5));
            hctx.stroke();
            if (big) {
                const dd = ((d % 360) + 360) % 360;
                const name = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[dd];
                hudText(name || String(dd).padStart(3, '0'), x, ty + 24, name ? AM(edge) : WH(0.8 * edge), name ? 11 : 9.5, 'center');
            }
        }
        hctx.restore();
        hctx.fillStyle = AM(1);
        hctx.beginPath();
        hctx.moveTo(cx, ty - 2); hctx.lineTo(cx - 5, ty - 11); hctx.lineTo(cx + 5, ty - 11);
        hctx.fill();
        hudText(String(Math.round(hdg)).padStart(3, '0') + '\u00b0', cx, ty - 17, AM(1), 11, 'center');

        if (wide) {
            // Airspeed tape (left)
            const spd = 160 + Math.abs(scroll.v) * 8 + Math.sin(t * 0.8) * 1.5;
            const sx = Math.max(76, W * 0.07);
            drawTape(sx, cy, spd, 2.6, 10, 'left', 'KT');
            // Altitude tape (right)
            const alt = scroll.p * MAX_KM * 1000;
            drawTape(W - Math.max(110, W * 0.085), cy, alt, 0.1, 100, 'right', 'M');

            // Target callouts
            const calls = [
                { ax: -0.25, ay: -0.02, lx: -0.52, ly: -0.27, k: 'CONTROL LAW', v: 'NONLINEAR \u00b7 THRUST-VECTORING' },
                { ax: 0.03,  ay: -0.13, lx: 0.3,   ly: -0.34, k: 'AUTOPILOT',   v: 'PX4 \u00b7 ARDUPILOT' },
                { ax: 0.25,  ay: 0.04,  lx: 0.33,  ly: 0.27,  k: 'AUTONOMY',    v: 'ENGAGED \u00b7 GCS LINK 99%' }
            ];
            calls.forEach((c, i) => {
                const p = clamp01((hud.intro - 0.35 - i * 0.14) / 0.3);
                if (p <= 0) return;
                const ax = cx + c.ax * span, ay = cy + c.ay * span;
                const lx = cx + c.lx * span, ly = cy + c.ly * span;
                const w = 210;
                const nearEnd = Math.abs(ax - lx) < Math.abs(ax - (lx + w)) ? lx : lx + w;
                hctx.globalAlpha = fade * p;
                hctx.strokeStyle = AM(0.85);
                hctx.beginPath();
                hctx.moveTo(ax, ay); hctx.lineTo(nearEnd, ly + 8);
                hctx.moveTo(lx, ly + 8); hctx.lineTo(lx + w, ly + 8);
                hctx.stroke();
                const pulse = (t * 0.8 + i * 0.3) % 1;
                hctx.beginPath(); hctx.arc(ax, ay, 3, 0, Math.PI * 2); hctx.fillStyle = AM(1); hctx.fill();
                hctx.beginPath(); hctx.arc(ax, ay, 3 + pulse * 12, 0, Math.PI * 2); hctx.strokeStyle = AM(0.6 * (1 - pulse)); hctx.stroke();
                hudText(c.k, lx, ly - 4, AM(1), 10);
                hudText(c.v, lx, ly + 24, WH(0.92), 11);
            });
            hctx.globalAlpha = fade;

            // Swarm radar
            const rx = W - Math.max(190, W * 0.13), ry = H - 210, rr = 72;
            hctx.strokeStyle = CY(0.45);
            for (let i = 1; i <= 3; i++) { hctx.beginPath(); hctx.arc(rx, ry, (rr * i) / 3, 0, Math.PI * 2); hctx.stroke(); }
            hctx.beginPath();
            hctx.moveTo(rx - rr, ry); hctx.lineTo(rx + rr, ry);
            hctx.moveTo(rx, ry - rr); hctx.lineTo(rx, ry + rr);
            hctx.stroke();
            const sw = (t * 1.5) % (Math.PI * 2);
            for (let i = 0; i < 26; i++) {
                const a = sw - i * 0.045;
                hctx.strokeStyle = CY(0.5 * (1 - i / 26));
                hctx.beginPath();
                hctx.moveTo(rx, ry); hctx.lineTo(rx + Math.cos(a) * rr, ry + Math.sin(a) * rr);
                hctx.stroke();
            }
            SWARM.forEach(([r, ang0], i) => {
                const ang = ang0 + t * 0.06 * (i % 2 ? 1 : -1);
                const diff = (((sw - ang) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
                const a = Math.exp(-diff * 0.9);
                hctx.fillStyle = AM(0.25 + 0.75 * a);
                hctx.beginPath();
                hctx.arc(rx + Math.cos(ang) * r * rr, ry + Math.sin(ang) * r * rr, 2.4, 0, Math.PI * 2);
                hctx.fill();
            });
            hudText('SWARM \u00b7 5 UAV', rx, ry + rr + 20, CY(0.9), 10, 'center');
        }
        hctx.globalAlpha = 1;
    }

    // Vertical scrolling tape; side = which side the labels sit on
    function drawTape(x, cy, val, pxPerUnit, step, side, unit) {
        const h = Math.min(H_TAPE(), 260);
        const dir = side === 'left' ? 1 : -1;
        hctx.save();
        hctx.beginPath();
        hctx.rect(x - 60, cy - h / 2, 120, h);
        hctx.clip();
        const span = h / 2 / pxPerUnit;
        const first = Math.floor((val - span) / step) * step;
        for (let v = first; v <= val + span; v += step) {
            const y = cy - (v - val) * pxPerUnit;
            const edge = clamp01(1 - Math.abs(y - cy) / (h / 2));
            const major = Math.round(v / step) % 5 === 0;
            hctx.strokeStyle = CY(0.65 * edge);
            hctx.beginPath();
            hctx.moveTo(x, y); hctx.lineTo(x + dir * (major ? 14 : 7), y);
            hctx.stroke();
            if (major && v >= 0) hudText(String(Math.round(v)), x + dir * 20, y + 3, WH(0.8 * edge), 9.5, side === 'left' ? 'left' : 'right');
        }
        hctx.restore();
        hctx.strokeStyle = CY(0.4);
        hctx.beginPath();
        hctx.moveTo(x, cy - h / 2); hctx.lineTo(x, cy + h / 2);
        hctx.stroke();
        hctx.fillStyle = AM(1);
        hctx.beginPath();
        hctx.moveTo(x - dir * 2, cy); hctx.lineTo(x - dir * 12, cy - 6); hctx.lineTo(x - dir * 12, cy + 6);
        hctx.fill();
        hudText(unit + ' ' + Math.round(val), x - dir * 18, cy - h / 2 - 10, AM(1), 10, side === 'left' ? 'left' : 'right');
    }
    const H_TAPE = () => HH * 0.34;

    // ----------------------------------------------------------------------
    // Master ticker
    // ----------------------------------------------------------------------
    let lastY = 0;
    function measure() {
        updateB2();
        scroll.max = Math.max(root.scrollHeight - innerHeight, 1);
    }

    gsap.ticker.add((time) => {
        const y = lenis ? lenis.scroll : window.scrollY;
        scroll.v += ((y - lastY) - scroll.v) * 0.18;
        lastY = y;
        scroll.y = y;
        scroll.p = Math.min(Math.max(y / scroll.max, 0), 1);

        mouse.x += (mouse.tx - mouse.x) * 0.06;
        mouse.y += (mouse.ty - mouse.y) * 0.06;

        // Sky
        const [top, bot] = skyAt(scroll.p);
        skyEl.style.background = `linear-gradient(180deg, rgb(${top}), rgb(${bot}))`;
        sunEl.style.opacity = (1 - smooth(0, 0.14, scroll.p)).toFixed(3);
        const cloudVis = 1 - smooth(0.04, 0.3, scroll.p);
        cloudsEl.style.opacity = cloudVis.toFixed(3);
        if (cloudVis > 0.01) {
            for (const c of clouds) c.el.style.transform = `translate3d(0, ${(scroll.y * c.d * 0.55).toFixed(1)}px, 0)`;
        }

        drawStars(time);
        heroW = 1 - smooth(0, 0.8, scroll.y / innerHeight);
        drawTerrain(time);
        drawHud(time);
        updateB2();
        GL.render(time);
        updateHud();
    });

    // ----------------------------------------------------------------------
    // Reticle cursor + magnetic buttons
    // ----------------------------------------------------------------------
    if (!coarse) {
        root.classList.add('has-cursor');
        const ret = $('#reticle');
        const label = $('#reticle-label');
        gsap.set(ret, { xPercent: -50, yPercent: -50 });
        const qx = gsap.quickTo(ret, 'x', { duration: 0.28, ease: 'power3' });
        const qy = gsap.quickTo(ret, 'y', { duration: 0.28, ease: 'power3' });
        window.addEventListener('pointermove', (e) => {
            qx(e.clientX); qy(e.clientY);
            ret.classList.add('on');
            mouse.tx = (e.clientX / innerWidth) * 2 - 1;
            mouse.ty = (e.clientY / innerHeight) * 2 - 1;
        }, { passive: true });
        document.addEventListener('mouseleave', () => ret.classList.remove('on'));
        document.addEventListener('pointerover', (e) => {
            const t = e.target.closest('a, button, [data-cursor]');
            ret.classList.toggle('hot', !!t);
            label.textContent = t ? (t.dataset.cursor || '') : '';
        });

        $$('[data-magnet]').forEach((el) => {
            el.addEventListener('pointermove', (e) => {
                const r = el.getBoundingClientRect();
                gsap.to(el, { x: (e.clientX - r.left - r.width / 2) * 0.25, y: (e.clientY - r.top - r.height / 2) * 0.35, duration: 0.4, ease: 'power3.out' });
            });
            el.addEventListener('pointerleave', () => gsap.to(el, { x: 0, y: 0, duration: 0.9, ease: 'elastic.out(1, 0.4)' }));
        });
    }

    // ----------------------------------------------------------------------
    // Anchor links
    // ----------------------------------------------------------------------
    $$('a[href^="#"]').forEach((a) => {
        a.addEventListener('click', (e) => {
            const target = $(a.getAttribute('href'));
            if (!target) return;
            e.preventDefault();
            const st = ScrollTrigger.getAll().find((s) => s.trigger === target && s.pin);
            const dest = st ? st.start : target;
            if (lenis) lenis.scrollTo(dest, { duration: 1.8, easing: (t) => 1 - Math.pow(1 - t, 4) });
            else window.scrollTo({ top: st ? st.start : target.getBoundingClientRect().top + scrollY, behavior: 'smooth' });
        });
    });

    // ----------------------------------------------------------------------
    // Initial hidden states (set from JS so a script failure never hides content)
    // ----------------------------------------------------------------------
    const heroChars = $$('.wordmark [data-split]').flatMap((el) => splitChars(el));
    const manifestoWords = splitWords($('#manifesto-text'));

    // Fit the footer wordmark lines to the full content width
    const bleedLines = $$('.bleed [data-fit]');
    function fitLine(el, avail, maxH) {
        el.style.fontSize = '100px';
        const prevW = el.style.width;
        el.style.width = 'max-content';
        const w = el.getBoundingClientRect().width;
        el.style.width = prevW;
        el.style.fontSize = Math.min((100 * avail) / w, maxH) + 'px';
    }
    function fitWordmark() {
        const bAvail = $('.bleed').clientWidth;
        bleedLines.forEach((el) => fitLine(el, bAvail, 9999));
    }
    fitWordmark();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitWordmark);
    if (!reduced) {
        gsap.set(heroChars, { yPercent: 115 });
        gsap.set('[data-intro]', { autoAlpha: 0, y: 24 });
        gsap.set('.nav, .hud', { autoAlpha: 0 });
    }

    // ----------------------------------------------------------------------
    // Preloader -> intro
    // ----------------------------------------------------------------------
    function runPreloader() {
        const pl = $('#preloader');
        if (reduced) { pl.remove(); return Promise.resolve(); }

        // Already shown this session (e.g. coming back from a subpage): skip straight to the hero
        let seen = false;
        try { seen = sessionStorage.getItem('si-intro') === '1'; } catch (e) { /* storage blocked */ }
        if (seen) {
            pl.remove();
            return Promise.race([GL.ready, new Promise((r) => setTimeout(r, 3000))]);
        }
        try { sessionStorage.setItem('si-intro', '1'); } catch (e) { /* storage blocked */ }
        const logEl = $('#pl-log'), pctEl = $('#pl-pct'), barEl = $('#pl-bar');
        const msgs = ['Init avionics bus', 'Loading airframe // SR-72 Darkstar', 'Calibrating IMU', 'Linking ground station', 'Arming flight controller'];
        const start = performance.now();
        let ready = false, shown = 0, p = 0, finished = false;
        GL.ready.then(() => { ready = true; });
        setTimeout(() => { ready = true; }, 9000);

        return new Promise((done) => {
            const tick = () => {
                if (finished) return;
                const timeP = Math.min((performance.now() - start) / 2400, 1);
                const real = GL.total > 1 ? GL.loaded / GL.total : 0;
                const target = ready ? 1 : Math.min(0.9, 0.12 + real * 0.8);
                p += (Math.min(target, timeP) - p) * 0.1;
                if (ready && timeP >= 1 && p > 0.995) p = 1;

                pctEl.textContent = String(Math.round(p * 100)).padStart(3, '0');
                barEl.style.transform = `scaleX(${p})`;
                while (shown < msgs.length && p >= (shown + 0.5) / msgs.length) {
                    const li = document.createElement('li');
                    li.textContent = msgs[shown++];
                    logEl.appendChild(li);
                    if (logEl.children.length > 1) logEl.children[logEl.children.length - 2].classList.add('ok');
                }
                if (p >= 1) {
                    finished = true;
                    gsap.ticker.remove(tick);
                    logEl.lastChild && logEl.lastChild.classList.add('ok');
                    pl.classList.add('go');
                    setTimeout(() => {
                        gsap.to(pl, {
                            yPercent: -100, duration: 1.1, ease: 'expo.inOut',
                            onStart: () => setTimeout(done, 450),
                            onComplete: () => pl.remove()
                        });
                    }, 700);
                }
            };
            gsap.ticker.add(tick);
        });
    }

    function introHero() {
        if (lenis) lenis.start();
        if (reduced) { flight.intro = 1; hud.intro = 1; return; }
        const tl = gsap.timeline();
        tl.fromTo(heroChars, { yPercent: 115 }, { yPercent: 0, duration: 1.3, stagger: 0.07, ease: 'expo.out' }, 0)
          .to('[data-intro]', { autoAlpha: 1, y: 0, duration: 0.9, stagger: 0.1, ease: 'power3.out' }, 0.5)
          .to('.nav, .hud', { autoAlpha: 1, duration: 1 }, 0.7)
          .to(hud, { intro: 1, duration: 2.6, ease: 'power2.out' }, 0.3)
          .to(flight, { intro: 1, duration: 2.8, ease: 'power3.out' }, 0);
    }

    // ----------------------------------------------------------------------
    // Scroll choreography
    // ----------------------------------------------------------------------
    function buildScroll() {
        const mm = gsap.matchMedia();

        // ---- Always: reveals, counters, scramble, manifesto words, marquee
        $$('[data-reveal]').forEach((el) => {
            if (reduced) return;
            gsap.fromTo(el, { autoAlpha: 0, y: 40 }, {
                autoAlpha: 1, y: 0, duration: 1, ease: 'power3.out',
                scrollTrigger: { trigger: el, start: 'top 88%', once: true }
            });
        });
        $$('.scramble').forEach((el) => {
            if (reduced) return;
            ScrollTrigger.create({ trigger: el, start: 'top 90%', once: true, onEnter: () => scramble(el) });
        });
        $$('[data-count]').forEach((el) => {
            const end = +el.dataset.count;
            if (reduced) { el.textContent = end; return; }
            const o = { v: 0 };
            ScrollTrigger.create({
                trigger: el, start: 'top 92%', once: true,
                onEnter: () => gsap.to(o, { v: end, duration: 1.8, ease: 'power2.out', onUpdate: () => { el.textContent = Math.round(o.v); } })
            });
        });

        if (!reduced) {
            gsap.fromTo(manifestoWords, { opacity: 0.2 }, {
                opacity: 1, ease: 'none', stagger: 0.12,
                scrollTrigger: { trigger: '#manifesto-text', start: 'top 82%', end: 'bottom 48%', scrub: true }
            });

            // Marquee rows slide with scroll velocity
            $$('.marquee-row').forEach((row) => {
                const dir = +row.dataset.dir || 1;
                const tw = gsap.fromTo(row, { xPercent: dir > 0 ? 0 : -50 }, { xPercent: dir > 0 ? -50 : 0, duration: 32, ease: 'none', repeat: -1 });
                gsap.ticker.add(() => {
                    const boost = 1 + Math.min(Math.abs(scroll.v) * 0.35, 8);
                    tw.timeScale(gsap.utils.interpolate(tw.timeScale(), boost, 0.08));
                });
            });
        }

        // ---- Work: pinned horizontal track (desktop, motion allowed)
        mm.add('(min-width: 901px) and (prefers-reduced-motion: no-preference)', () => {
            const track = $('#work-track');
            const dist = () => Math.max(track.scrollWidth - innerWidth, 0);

            const slide = gsap.to(track, {
                x: () => -dist(), ease: 'none',
                scrollTrigger: {
                    trigger: '#work', start: 'top top', end: () => '+=' + dist(),
                    pin: true, scrub: 0.6, anticipatePin: 1, invalidateOnRefresh: true,
                    onUpdate: (self) => { $('#work-bar').style.transform = `scaleX(${self.progress})`; }
                }
            });

            $$('.mission').forEach((card) => {
                gsap.fromTo($('img', card), { xPercent: 0 }, {
                    xPercent: -16, ease: 'none',
                    scrollTrigger: { trigger: card, containerAnimation: slide, start: 'left right', end: 'right left', scrub: true }
                });
            });

            // VTOL: enters, rotates across the whole pinned run, exits
            const tlV = gsap.timeline({
                scrollTrigger: {
                    trigger: '#work', start: 'top bottom', end: () => '+=' + (dist() + innerHeight), scrub: 0.8, invalidateOnRefresh: true,
                    onToggle: (self) => { $('#gl').style.zIndex = self.isActive ? 4 : 2; }
                }
            });
            tlV.fromTo(S.vt, { y: -1.7, x: 0.5, s: 0.45 }, { y: 0.66, x: 0.58, s: 0.75, duration: 2, ease: 'power2.out', immediateRender: false }, 0)
               .fromTo(S.vt, { ry: 0.4 }, { ry: Math.PI * 2.6, duration: 10, ease: 'none', immediateRender: false }, 0)
               .fromTo(S.vt, { y: 0.66 }, { y: 1.8, duration: 1.3, ease: 'power2.in', immediateRender: false }, 8.9);
        });

        // ---- Stages: pinned rocket staging
        mm.add('(prefers-reduced-motion: no-preference)', () => {
            // Falling speed lines
            const streaks = $('#stage-streaks');
            if (!streaks.children.length) {
                for (let i = 0; i < 26; i++) {
                    const l = document.createElement('i');
                    l.style.left = Math.random() * 100 + '%';
                    l.style.height = 60 + Math.random() * 160 + 'px';
                    l.style.animationDuration = 0.5 + Math.random() * 0.7 + 's';
                    l.style.animationDelay = -Math.random() * 1.2 + 's';
                    streaks.appendChild(l);
                }
            }

            // DOM order is PhD, MS, BS; the rocket story runs BS -> MS -> PhD and plays backwards on scroll
            const [cardPhd, cardMs, cardBs] = $$('.stage-card');
            gsap.set([cardMs, cardPhd], { autoAlpha: 0, y: 40 });
            gsap.set('.fl2, .fl3', { autoAlpha: 0 });
            gsap.set('.stg1', { svgOrigin: '100 466' });
            gsap.set('.stg2', { svgOrigin: '100 340' });

            // Engine flicker
            gsap.to('.fl', { scaleY: 1.18, scaleX: 0.92, duration: 0.09, repeat: -1, yoyo: true, ease: 'none' });
            gsap.to('#rocket', { x: 0.8, duration: 0.05, repeat: -1, yoyo: true, ease: 'none' });

            const tl = gsap.timeline({ paused: true, defaults: { ease: 'power2.inOut' } });

            tl.to(streaks, { opacity: 0.9, duration: 1 }, 0)
              // Stage I burns out and drops away
              .to(cardBs, { autoAlpha: 0, y: -40, duration: 0.8 }, 2.6)
              .to('.stg1', { y: 340, rotation: 16, autoAlpha: 0, duration: 1.5, ease: 'power2.in' }, 3)
              .to('.fl1', { autoAlpha: 0, duration: 0.2 }, 3)
              .to('.fl2', { autoAlpha: 1, duration: 0.4 }, 3.1)
              .to('#rocket', { yPercent: 19, duration: 1.4 }, 3.1)
              .fromTo(cardMs, { autoAlpha: 0, y: 40 }, { autoAlpha: 1, y: 0, duration: 0.8 }, 3.5)
              // Stage II drops away
              .to(cardMs, { autoAlpha: 0, y: -40, duration: 0.8 }, 6)
              .to('.stg2', { y: 340, rotation: -16, autoAlpha: 0, duration: 1.5, ease: 'power2.in' }, 6.4)
              .to('.fl2', { autoAlpha: 0, duration: 0.2 }, 6.4)
              .to('.fl3', { autoAlpha: 1, duration: 0.4 }, 6.5)
              .to('#rocket', { yPercent: 34, scale: 1.2, duration: 1.4 }, 6.5)
              .fromTo(cardPhd, { autoAlpha: 0, y: 40 }, { autoAlpha: 1, y: 0, duration: 0.8 }, 6.9)
              // Orbit insertion
              .to(streaks, { opacity: 0, duration: 1 }, 8.6)
              .to('.fl3', { autoAlpha: 0, duration: 0.6 }, 8.8)
              .to('.orbit', { strokeDashoffset: 0, duration: 1.4 }, 8.8)
              .to({}, { duration: 1.2 });

            // Scroll runs the story in reverse: orbit and the PhD first, the launch pad last
            let want = 1;
            tl.progress(1);
            ScrollTrigger.create({
                trigger: '#stages', start: 'top top', end: '+=360%', pin: true, anticipatePin: 1,
                onRefresh: (self) => { want = 1 - self.progress; },
                onUpdate: (self) => { want = 1 - self.progress; }
            });
            const follow = () => {
                const p = tl.progress();
                if (Math.abs(want - p) > 0.0005) tl.progress(p + (want - p) * 0.12);
            };
            gsap.ticker.add(follow);
            return () => gsap.ticker.remove(follow);
        });

        // ---- B-2 choreography (works with any width)
        if (!reduced) {
            ScrollTrigger.create({
                trigger: '#hero', start: 'top top', endTrigger: '#manifesto', end: 'bottom 30%',
                onUpdate: (self) => { flight.target = self.progress; }
            });
        }

        // The VTOL on small screens just hovers in view while the list scrolls
        mm.add('(max-width: 900px) and (prefers-reduced-motion: no-preference)', () => {
            const tlV = gsap.timeline({
                scrollTrigger: {
                    trigger: '#work', start: 'top bottom', end: 'bottom top', scrub: 0.8,
                    onToggle: (self) => { $('#gl').style.zIndex = self.isActive ? 4 : 2; }
                }
            });
            tlV.fromTo(S.vt, { y: -1.7, x: 0.2, s: 0.4 }, { y: 0.75, x: 0.45, s: 0.55, duration: 1, ease: 'power2.out', immediateRender: false }, 0)
               .fromTo(S.vt, { ry: 0.4 }, { ry: Math.PI * 2, duration: 4, ease: 'none', immediateRender: false }, 0)
               .fromTo(S.vt, { y: 0.75 }, { y: 1.8, duration: 1, ease: 'power2.in', immediateRender: false }, 3);
        });
    }

    // ----------------------------------------------------------------------
    // Boot
    // ----------------------------------------------------------------------
    window.addEventListener('resize', () => {
        GL.resize();
        resizeStars();
        resizeHud();
        if (terrain) terrain.resize();
        fitWordmark();
    });
    ScrollTrigger.addEventListener('refresh', measure);

    if (!reduced) window.scrollTo(0, 0);
    buildScroll();
    measure();
    window.addEventListener('load', () => { ScrollTrigger.refresh(); measure(); });

    runPreloader().then(introHero);
})();
