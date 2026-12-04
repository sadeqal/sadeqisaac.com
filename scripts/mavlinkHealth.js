/* Vibration + EKF section (right glass column), Mission Planner thresholds. */
(function (root) {
    'use strict';

    const VIB_MAX = 90;                       // m/s/s: <30 good, 30-60 warn, >60 bad
    const FLAGS = [
        [1, 'ATT'], [2, 'VEL H'], [4, 'VEL V'], [8, 'POS REL'], [16, 'POS ABS'], [32, 'ALT'], [64, 'AGL'], [128, 'CONST POS', true], [1024, 'GPS GLITCH', true]
    ];
    const EKF_ROWS = [['velocity_variance', 'Vel'], ['pos_horiz_variance', 'Pos H'], ['pos_vert_variance', 'Pos V'], ['compass_variance', 'Compass'], ['terrain_alt_variance', 'Terrain'], ['airspeed_variance', 'Airspd']];
    const AXES = [['x', '#22d3ee'], ['y', '#a78bfa'], ['z', '#fbbf24']];

    let ui = null, isOpen = false, lastDraw = 0;
    const vib = { x: 0, y: 0, z: 0, clip: [0, 0, 0], clip0: null, hist: [], t: 0 };
    const ekf = { v: {}, flags: 0, t: 0 };

    const h = (tag, attrs, ...kids) => {
        const e = document.createElement(tag);
        for (const k in attrs || {}) {
            if (k === 'text') e.textContent = attrs[k];
            else e.setAttribute(k, attrs[k]);
        }
        kids.forEach((c) => e.append(c));
        return e;
    };
    const vibColor = (v) => (v >= 60 ? '#f87171' : v >= 30 ? '#fbbf24' : '#34d399');
    const ekfColor = (v) => (v >= 0.8 ? '#f87171' : v >= 0.5 ? '#fbbf24' : '#34d399');

    function ingest(msg) {
        const f = msg.fields, now = performance.now();
        if (msg.name === 'VIBRATION') {
            Object.assign(vib, { x: f.vibration_x, y: f.vibration_y, z: f.vibration_z, clip: [f.clipping_0, f.clipping_1, f.clipping_2], t: now });
            if (!vib.clip0) vib.clip0 = vib.clip.slice();
            vib.hist.push([vib.x, vib.y, vib.z]);
            if (vib.hist.length > 240) vib.hist.shift();
        } else if (msg.name === 'EKF_STATUS_REPORT') {
            ekf.v = f; ekf.flags = f.flags; ekf.t = now;
        }
    }

    function drawHist(c) {
        const dpr = Math.min(devicePixelRatio || 1, 2), r = c.getBoundingClientRect();
        const w = Math.max(100, Math.round(r.width)), ht = 52;
        if (c.width !== w * dpr) { c.width = w * dpr; c.height = ht * dpr; }
        const g = c.getContext('2d');
        g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, ht);
        g.setLineDash([3, 3]);
        [[30, 'rgba(251,191,36,.4)'], [60, 'rgba(248,113,113,.4)']].forEach(([v, col]) => {
            const y = ht - v / VIB_MAX * ht; g.strokeStyle = col; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
        });
        g.setLineDash([]);
        AXES.forEach(([, col], a) => {
            g.strokeStyle = col; g.lineWidth = 1.3; g.beginPath();
            vib.hist.forEach((p, i) => { const x = w * i / 239, y = ht - Math.min(1, p[a] / VIB_MAX) * ht; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
            g.stroke();
        });
    }

    function frame(now) {
        if (!isOpen || !ui || now - lastDraw < 200) return;
        lastDraw = now;

        AXES.forEach(([k], i) => {
            const v = vib[k], r = ui.vib[k];
            r.bar.style.width = Math.min(100, v / VIB_MAX * 100) + '%';
            r.bar.style.background = vibColor(v);
            r.val.textContent = vib.t ? v.toFixed(1) : '—';
        });
        const d = vib.clip0 ? vib.clip.map((c, i) => c - vib.clip0[i]) : [0, 0, 0];
        ui.clip.textContent = vib.clip0 ? `CLIP ${vib.clip.join(' / ')}${d.some((x) => x > 0) ? '  (+' + d.join('/+') + ')' : ''}` : 'No VIBRATION messages yet';
        ui.clip.style.color = d.some((x) => x > 0) ? '#f87171' : '';
        drawHist(ui.hist);

        let worst = 0;
        EKF_ROWS.forEach(([key]) => {
            const row = ui.ekf[key], v = ekf.v[key];
            row.row.style.display = key === 'airspeed_variance' && !(v > 0) ? 'none' : '';
            if (v === undefined || !ekf.t) { row.bar.style.width = '0'; row.val.textContent = '—'; return; }
            if (key !== 'airspeed_variance') worst = Math.max(worst, v);
            row.bar.style.width = Math.min(100, v * 100) + '%';
            row.bar.style.background = ekfColor(v);
            row.val.textContent = v.toFixed(2);
        });
        const st = !ekf.t ? ['NO EKF', '#64748b'] : ekf.flags & 1024 || worst >= 0.8 ? ['BAD', '#f87171'] : worst >= 0.5 ? ['WARN', '#fbbf24'] : ['GOOD', '#34d399'];
        ui.aside.textContent = st[0]; ui.aside.style.color = st[1];
        FLAGS.forEach(([bit, , inverse]) => {
            const on = !!(ekf.flags & bit), ok = inverse ? !on : on, critical = bit <= 4 || inverse;
            const col = !ekf.t ? '#64748b' : ok ? '#34d399' : critical ? '#f87171' : '#64748b';
            const chip = ui.flags[bit];
            chip.style.color = col;
            chip.style.borderColor = col === '#64748b' ? 'rgba(255,255,255,.12)' : col + '66';
            chip.style.display = inverse && !on ? 'none' : '';
        });
    }

    function build() {
        const panel = document.getElementById('healthPanel');
        if (!panel || ui) return;
        ui = { panel, aside: panel.querySelector('.panel-aside'), vib: {}, ekf: {}, flags: {}, hist: h('canvas', { class: 'cx-hist' }), clip: h('div', { class: 'cx-sum' }) };
        const row = (label, color) => {
            const fill = h('i'), val = h('b', { text: '—' });
            const lbl = h('span', { class: 'cx-lbl', text: label });
            if (color) lbl.style.color = color;
            return { el: h('div', { class: 'cx-row' }, lbl, h('div', { class: 'cx-bar' }, fill), val), bar: fill, val };
        };
        const vibRows = AXES.map(([k, col]) => { const r = row('VIBE ' + k.toUpperCase(), col); ui.vib[k] = r; r.el.querySelector('.cx-bar').classList.add('vib'); return r.el; });
        const ekfRows = EKF_ROWS.map(([key, label]) => { const r = row(label); ui.ekf[key] = { row: r.el, bar: r.bar, val: r.val }; return r.el; });
        panel.append(...vibRows, ui.clip, ui.hist, h('div', { class: 'cx-sep' }), ...ekfRows,
            h('div', { class: 'cx-chips' }, ...FLAGS.map(([bit, label]) => (ui.flags[bit] = h('span', { class: 'cx-chip', text: label })))));
    }

    function toggle(force) {
        build();
        if (!ui) return false;
        isOpen = force === undefined ? !isOpen : force;
        ui.panel.hidden = !isOpen;
        lastDraw = 0;
        if (isOpen) ui.panel.classList.remove('collapsed');
        return isOpen;
    }

    function reset() {
        Object.assign(vib, { x: 0, y: 0, z: 0, clip: [0, 0, 0], clip0: null, hist: [], t: 0 });
        Object.assign(ekf, { v: {}, flags: 0, t: 0 });
    }

    root.Health = { ingest, frame, toggle, reset, isOpen: () => isOpen };
})(window);
