/* ESC telemetry section (lives inside the left glass column): RPM + current bars per motor. */
(function (root) {
    'use strict';

    const COLORS = ['#22d3ee', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#60a5fa', '#fb923c', '#a3e635'];
    const esc = [];          // index -> { rpm, v, a, mah, temp, t }
    const rows = [];         // index -> { el, rpmBar, rpmTxt, curBar, a, sub }
    let ui = null, isOpen = false, peakRpm = 1000, peakCur = 10, lastDraw = 0;

    const h = (tag, attrs, ...kids) => {
        const e = document.createElement(tag);
        for (const k in attrs || {}) {
            if (k === 'text') e.textContent = attrs[k];
            else e.setAttribute(k, attrs[k]);
        }
        kids.forEach((c) => e.append(c));
        return e;
    };

    function ingest(msg) {
        const m = /^ESC_TELEMETRY_(\d+)_TO_/.exec(msg.name);
        if (!m) return;
        const base = +m[1] - 1, f = msg.fields, now = performance.now();
        for (let k = 0; k < 4; k++) {
            const rpm = f.rpm[k], v = f.voltage[k] / 100, a = f.current[k] / 100, mah = f.totalcurrent[k], temp = f.temperature[k];
            if (!esc[base + k]) {
                if (!(rpm || v || a || mah || temp)) continue;
                esc[base + k] = {};
            }
            Object.assign(esc[base + k], { rpm, v, a, mah, temp, t: now });
            if (rpm > peakRpm) peakRpm = Math.ceil(rpm / 1000) * 1000;
            if (a > peakCur) peakCur = Math.ceil(a / 5) * 5;
        }
    }

    const tempColor = (t) => (t >= 85 ? '#f87171' : t >= 65 ? '#fbbf24' : '#34d399');

    // Round dials in the bottom bezel, like a car cluster
    const dials = [];
    function drawDial(i, e, stale) {
        let d = dials[i];
        const dpr = Math.min(devicePixelRatio || 1, 2);
        if (!d) {
            const canvas = h('canvas');
            canvas.width = canvas.height = 92 * dpr;
            d = dials[i] = { canvas, ctx: canvas.getContext('2d') };
            ui.dials.append(canvas);
            [...ui.dials.children].forEach((n, k) => { n.style.order = k; });
        }
        const g = d.ctx, col = COLORS[i % COLORS.length];
        g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, 92, 92);
        g.globalAlpha = stale ? 0.4 : 1;
        const cx = 46, cy = 46, r = 35, a0 = Math.PI * 0.75, sw = Math.PI * 1.5, fr = Math.min(1, e.rpm / peakRpm);
        g.fillStyle = 'rgba(6,12,24,0.55)'; g.beginPath(); g.arc(cx, cy, 44, 0, 7); g.fill();
        g.lineCap = 'round'; g.lineWidth = 7; g.strokeStyle = 'rgba(255,255,255,0.12)';
        g.beginPath(); g.arc(cx, cy, r, a0, a0 + sw); g.stroke();
        if (fr > 0.004) {
            const gr = g.createLinearGradient(cx - r, cy, cx + r, cy);
            gr.addColorStop(0, col); gr.addColorStop(0.75, '#fbbf24'); gr.addColorStop(1, '#f87171');
            g.strokeStyle = gr; g.shadowColor = col; g.shadowBlur = 8;
            g.beginPath(); g.arc(cx, cy, r, a0, a0 + sw * fr); g.stroke(); g.shadowBlur = 0;
        }
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillStyle = '#ffffff'; g.font = '800 15px SFMono-Regular, Consolas, monospace'; g.fillText(String(e.rpm), cx, cy - 4);
        g.fillStyle = col; g.font = '800 9px system-ui, sans-serif'; g.fillText('M' + (i + 1), cx, cy + 10);
        g.fillStyle = '#fbbf24'; g.font = '700 9px SFMono-Regular, Consolas, monospace'; g.fillText(e.a.toFixed(1) + ' A', cx, 85);
        g.globalAlpha = 1;
    }

    function addRow(i) {
        const col = COLORS[i % COLORS.length];
        const rpmBar = h('i'), rpmTxt = h('em'), curBar = h('i'), a = h('b'), sub = h('small');
        rpmBar.style.background = `linear-gradient(90deg, ${col}, #fbbf24 80%, #f87171)`;
        curBar.style.background = 'linear-gradient(90deg, #fbbf24, #f87171)';
        const el = h('div', { class: 'cx-esc-row' },
            h('span', { class: 'cx-esc-id', text: 'M' + (i + 1) }),
            h('div', { class: 'cx-esc-bars' }, h('div', { class: 'cx-bar rpm' }, rpmBar, rpmTxt), h('div', { class: 'cx-bar cur' }, curBar)),
            h('div', { class: 'cx-esc-vals' }, a, sub));
        el.firstChild.style.color = col;
        rows[i] = { el, rpmBar, rpmTxt, curBar, a, sub };
        el.dataset.i = i;
        ui.list.append(el);
    }

    function frame(now) {
        if (!isOpen || !ui || now - lastDraw < 100) return;
        lastDraw = now;
        const act = esc.map((e, i) => (e ? i : -1)).filter((i) => i >= 0);
        ui.empty.hidden = act.length > 0;
        act.forEach((i) => {
            if (!rows[i]) { addRow(i); [...ui.list.children].sort((a, b) => a.dataset.i - b.dataset.i).forEach((n) => ui.list.append(n)); }
            const e = esc[i], r = rows[i], stale = now - e.t > 2000;
            r.el.style.opacity = stale ? 0.4 : 1;
            r.rpmBar.style.width = Math.min(100, e.rpm / peakRpm * 100) + '%';
            r.rpmTxt.textContent = e.rpm + ' rpm';
            r.curBar.style.width = Math.min(100, e.a / peakCur * 100) + '%';
            r.a.textContent = e.a.toFixed(1) + ' A';
            r.sub.textContent = `${e.temp || '—'}°C · ${e.v.toFixed(1)} V`;
            r.sub.style.color = e.temp ? tempColor(e.temp) : '';
            drawDial(i, e, stale);
        });
        const live = act.map((i) => esc[i]).filter((e) => now - e.t < 2000);
        if (!live.length) { ui.sum.textContent = act.length ? 'ESC telemetry stale' : ''; ui.aside.textContent = ''; return; }
        const I = live.reduce((a, e) => a + e.a, 0), P = live.reduce((a, e) => a + e.v * e.a, 0);
        const rp = live.map((e) => e.rpm), avg = rp.reduce((a, b) => a + b, 0) / rp.length;
        const spread = avg > 200 ? (Math.max(...rp) - Math.min(...rp)) / avg * 100 : 0;
        ui.aside.textContent = `${I.toFixed(1)} A · ${Math.round(P)} W`;
        ui.sum.textContent = `avg ${Math.round(avg)} rpm · spread ${spread.toFixed(0)}% · max ${Math.max(...live.map((e) => e.temp))}°C`;
        ui.sum.style.color = spread > 15 ? '#f87171' : spread > 8 ? '#fbbf24' : '';
    }

    function build() {
        const panel = document.getElementById('escPanel');
        if (!panel || ui) return;
        ui = {
            panel, aside: panel.querySelector('.panel-aside'), list: h('div', { class: 'cx-esc-list' }), dials: document.getElementById('escDials'),
            sum: h('div', { class: 'cx-sum' }),
            empty: h('div', { class: 'cx-empty', text: 'No ESC telemetry yet. Needs BLHeli_32 / AM32 / DShot telemetry or a CAN ESC (SERVO_BLH_TRATE, SERVO_DSHOT_ESC).' })
        };
        panel.append(ui.empty, ui.list, ui.sum);
    }

    function toggle(force) {
        build();
        if (!ui) return false;
        isOpen = force === undefined ? !isOpen : force;
        ui.panel.hidden = !isOpen;
        ui.dials.hidden = !isOpen;
        lastDraw = 0;
        if (isOpen) ui.panel.classList.remove('collapsed');
        return isOpen;
    }

    function reset() {
        esc.length = 0; rows.forEach((r) => r && r.el.remove()); rows.length = 0;
        dials.forEach((d) => d && d.canvas.remove()); dials.length = 0;
        peakRpm = 1000; peakCur = 10;
        if (ui) { ui.sum.textContent = ''; ui.aside.textContent = ''; }
    }

    root.Esc = { ingest, frame, toggle, reset, isOpen: () => isOpen };
})(window);
