/* Parameter editor: read all params from the autopilot, edit and write them back (PARAM_SET). */
(function (root) {
    'use strict';

    const ROW_H = 30;
    const INT_TYPES = new Set([1, 2, 3, 4, 5, 6, 7, 8]);
    const TYPE_NAMES = { 1: 'U8', 2: 'I8', 3: 'U16', 4: 'I16', 5: 'U32', 6: 'I32', 7: 'U64', 8: 'I64', 9: 'F32', 10: 'F64' };
    const DEF_KEY = 'mavparams.defaults.v1';

    let io = null;                       // { send, target, connected, armed }
    const params = new Map();            // name -> { name, value, type, index }
    const edits = new Map();             // name -> string typed by the user
    const writing = new Map();           // name -> { value, tries, timer }
    const flash = new Map();             // name -> 'ok' | 'err'
    let defaults = new Map();
    let total = 0, isOpen = false, loading = false, retryTimer = null, lastRx = 0;
    let ui = null, filtered = [], raf = 0;

    try { defaults = new Map(JSON.parse(localStorage.getItem(DEF_KEY) || '[]')); } catch (e) { /* ignore */ }

    const h = (tag, attrs, ...kids) => {
        const e = document.createElement(tag);
        for (const k in attrs || {}) {
            if (k === 'text') e.textContent = attrs[k];
            else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
            else e.setAttribute(k, attrs[k]);
        }
        kids.forEach((c) => e.append(c));
        return e;
    };

    const isInt = (t) => INT_TYPES.has(t);
    const fmt = (v, t) => (isInt(t) ? String(Math.round(v)) : String(Number(v.toPrecision(7))));
    const f32 = (v) => Math.fround(v);
    const same = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
    const cleanName = (s) => String(s || '').replace(/\0.*$/, '').trim();

    function parseValue(name, txt) {
        const p = params.get(name);
        const v = Number(String(txt).trim());
        if (!String(txt).trim() || !Number.isFinite(v)) return null;
        if (p && isInt(p.type) && !Number.isInteger(v)) return null;
        return v;
    }

    // ---------------- protocol ----------------
    function requestAll() {
        if (!io || !io.connected()) { setStatus('Connect to a real autopilot first (not available in demo mode).'); return; }
        params.clear(); total = 0; loading = true; lastRx = performance.now();
        io.send('PARAM_REQUEST_LIST', io.target());
        clearInterval(retryTimer);
        retryTimer = setInterval(retryMissing, 1500);
        setStatus('Downloading parameters…');
        refilter();
    }

    function retryMissing() {
        if (!loading) return;
        if (!io || !io.connected()) { stopLoading('Link lost.'); return; }
        if (total && params.size >= total) { stopLoading(); return; }
        if (performance.now() - lastRx < 1200) return;
        if (!total) { io.send('PARAM_REQUEST_LIST', io.target()); return; }
        const have = new Set([...params.values()].map((p) => p.index));
        let n = 0;
        for (let i = 0; i < total && n < 30; i++) {
            if (!have.has(i)) { io.send('PARAM_REQUEST_READ', { ...io.target(), param_index: i, param_id: '' }); n++; }
        }
    }

    function stopLoading(msg) {
        loading = false; clearInterval(retryTimer);
        setStatus(msg || (total && params.size < total ? `Incomplete: ${params.size}/${total} parameters.` : `${params.size} parameters loaded.`));
        refilter();
    }

    function ingest(f) {
        const name = cleanName(f.param_id);
        if (!name) return;
        lastRx = performance.now();
        const prev = params.get(name);
        const p = { name, value: f.param_value, type: f.param_type, index: f.param_index };
        if (prev && f.param_index === 65535) p.index = prev.index;
        params.set(name, p);
        if (f.param_count) total = f.param_count;

        const w = writing.get(name);
        if (w) {
            clearTimeout(w.timer); writing.delete(name);
            if (same(f32(w.value), p.value)) { edits.delete(name); flash.set(name, 'ok'); }
            else { flash.set(name, 'err'); setStatus(`${name}: the autopilot kept ${fmt(p.value, p.type)} (value rejected or clamped).`); }
            setTimeout(() => { flash.delete(name); schedule(); }, 2500);
        }
        if (loading) {
            setStatus(`Downloading… ${params.size}/${total || '?'}`);
            if (total && params.size >= total) stopLoading();
        }
        if (isOpen) schedule(loading ? 400 : 0);
    }

    function writeOne(name) {
        const p = params.get(name);
        if (!p || !edits.has(name)) return false;
        const v = parseValue(name, edits.get(name));
        if (v === null) { flash.set(name, 'err'); setStatus(`${name}: invalid value.`); schedule(); return false; }
        if (same(f32(v), p.value)) { edits.delete(name); return true; }
        if (!io || !io.connected()) { setStatus('Not connected.'); return false; }
        const attempt = (tries) => {
            io.send('PARAM_SET', { ...io.target(), param_id: name, param_value: v, param_type: p.type });
            const w = { value: v, tries, timer: setTimeout(() => {
                if (tries < 3) attempt(tries + 1);
                else { writing.delete(name); flash.set(name, 'err'); setStatus(`${name}: no confirmation from the autopilot.`); schedule(); }
            }, 1200) };
            writing.set(name, w);
        };
        attempt(1);
        return true;
    }

    function writeAll() {
        const names = [...edits.keys()].filter((n) => params.has(n) && parseValue(n, edits.get(n)) !== null && !same(f32(parseValue(n, edits.get(n))), params.get(n).value));
        if (!names.length) { setStatus('Nothing to write.'); return; }
        const warn = io.armed() ? '\n\nTHE VEHICLE IS ARMED.' : '';
        if (!confirm(`Write ${names.length} parameter${names.length > 1 ? 's' : ''} to the autopilot?\n\n${names.slice(0, 12).join('\n')}${names.length > 12 ? '\n…' : ''}${warn}`)) return;
        names.forEach((n, i) => setTimeout(() => { writeOne(n); schedule(); }, i * 60));
        setStatus(`Writing ${names.length} parameters…`);
    }

    // ---------------- files ----------------
    function parseParamFile(text) {
        const out = new Map();
        text.split(/\r?\n/).forEach((line) => {
            const m = /^\s*([A-Za-z0-9_]+)\s*[,=\s]\s*([-+]?[0-9.]+(?:[eE][-+]?\d+)?)/.exec(line);
            if (m && !line.trim().startsWith('#')) out.set(m[1], Number(m[2]));
        });
        return out;
    }
    function pickFile(cb) {
        const i = h('input', { type: 'file', accept: '.param,.parm,.txt,.csv' });
        i.addEventListener('change', async () => { if (i.files[0]) cb(parseParamFile(await i.files[0].text())); });
        i.click();
    }
    function exportParams() {
        if (!params.size) return;
        const lines = [...params.values()].sort((a, b) => (a.name < b.name ? -1 : 1)).map((p) => `${p.name},${fmt(p.value, p.type)}`);
        const url = URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/plain' }));
        const a = h('a', { href: url, download: `params-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}.param` });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
    function importEdits(map) {
        let n = 0;
        map.forEach((v, name) => { const p = params.get(name); if (p && !same(f32(v), p.value)) { edits.set(name, fmt(v, p.type)); n++; } });
        setStatus(`${n} parameter${n === 1 ? '' : 's'} staged from file. Review and press Write.`);
        refilter();
    }
    function loadDefaults(map) {
        defaults = map;
        try { localStorage.setItem(DEF_KEY, JSON.stringify([...map])); } catch (e) { /* quota */ }
        setStatus(`${map.size} default values loaded.`);
        refilter();
    }

    // ---------------- UI ----------------
    function setStatus(t) { if (ui) ui.status.textContent = t; }

    function refilter() {
        if (!ui) return;
        const q = ui.search.value.trim().toUpperCase();
        const mode = ui.filter.value;
        filtered = [...params.values()].filter((p) => {
            if (q && !p.name.includes(q)) return false;
            if (mode === 'pending' && !edits.has(p.name)) return false;
            if (mode === 'diff') { const d = defaults.get(p.name); if (d === undefined || same(d, p.value)) return false; }
            return true;
        }).sort((a, b) => (a.name < b.name ? -1 : 1));
        ui.inner.style.height = filtered.length * ROW_H + 'px';
        updateCounts();
        schedule();
    }

    function updateCounts() {
        const pend = [...edits.keys()].filter((n) => params.has(n)).length;
        ui.write.textContent = `Write ${pend || ''}`.trim();
        ui.write.disabled = !pend;
        let diff = 0;
        if (defaults.size) params.forEach((p) => { const d = defaults.get(p.name); if (d !== undefined && !same(d, p.value)) diff++; });
        ui.count.textContent = `${filtered.length}/${params.size} shown` + (defaults.size ? ` · ${diff} differ from default` : '');
        ui.bar.style.width = loading && total ? Math.min(100, params.size / total * 100) + '%' : '0';
    }

    function schedule(delay) {
        if (!ui || raf) return;
        raf = delay ? setTimeout(() => { raf = 0; render(); }, delay) : requestAnimationFrame(() => { raf = 0; render(); });
    }

    function render() {
        if (!ui || !isOpen) return;
        updateCounts();
        const top = ui.scroll.scrollTop, vh = ui.scroll.clientHeight;
        const a = Math.max(0, Math.floor(top / ROW_H) - 4), b = Math.min(filtered.length, Math.ceil((top + vh) / ROW_H) + 4);
        const focused = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.name : null;
        ui.rows.replaceChildren();
        ui.rows.style.transform = `translateY(${a * ROW_H}px)`;
        for (let i = a; i < b; i++) ui.rows.append(row(filtered[i]));
        if (focused) { const el = ui.rows.querySelector(`input[data-name="${focused}"]`); if (el) el.focus(); }
    }

    function row(p) {
        const edited = edits.has(p.name);
        const d = defaults.get(p.name);
        const differs = d !== undefined && !same(d, p.value);
        const state = flash.get(p.name) || (writing.has(p.name) ? 'busy' : '');
        const input = h('input', { type: 'text', spellcheck: 'false', 'data-name': p.name, value: edited ? edits.get(p.name) : fmt(p.value, p.type) });
        input.addEventListener('input', () => {
            const txt = input.value;
            if (txt === fmt(p.value, p.type)) edits.delete(p.name); else edits.set(p.name, txt);
            r.classList.toggle('pend', edits.has(p.name));
            r.classList.toggle('bad', edits.has(p.name) && parseValue(p.name, txt) === null);
            updateCounts();
        });
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); if (io.armed() && !confirm(`Vehicle is ARMED. Write ${p.name}?`)) return; writeOne(p.name); schedule(); }
            else if (e.key === 'Escape' && edits.has(p.name)) { e.stopPropagation(); edits.delete(p.name); refilter(); }
        });
        const reset = d === undefined || same(d, p.value) ? h('span') : h('button', { type: 'button', class: 'pm-reset', title: 'Stage the default value', text: '↺', onclick: () => { edits.set(p.name, fmt(d, p.type)); refilter(); } });
        const r = h('div', { class: 'pm-row' + (edited ? ' pend' : '') + (differs ? ' diff' : '') + (state ? ' ' + state : '') },
            h('span', { class: 'pm-name', text: p.name }), input,
            h('span', { class: 'pm-def', text: d === undefined ? '—' : fmt(d, p.type) }), reset,
            h('span', { class: 'pm-type', text: TYPE_NAMES[p.type] || p.type }));
        return r;
    }

    function build() {
        const el = document.getElementById('params');
        if (!el || ui) return;
        const btn = (text, title, fn, cls) => h('button', { type: 'button', class: 'st-btn ' + (cls || ''), title, text, onclick: fn });
        ui = {
            el,
            status: h('span', { class: 'pm-status', text: 'Not loaded.' }),
            count: h('span', { class: 'pm-count' }),
            search: h('input', { class: 'st-search', type: 'search', placeholder: 'Search parameter…  (e.g. PTCH2SRV, SERVO1)', spellcheck: 'false' }),
            filter: h('select', { class: 'st-sel' }, h('option', { value: 'all', text: 'All' }), h('option', { value: 'pending', text: 'Edited (unwritten)' }), h('option', { value: 'diff', text: 'Differ from default' })),
            bar: h('div', { class: 'pm-bar' }),
            scroll: h('div', { class: 'pm-scroll' }),
            inner: h('div', { class: 'pm-inner' }),
            rows: h('div', { class: 'pm-rows' })
        };
        ui.write = btn('Write', 'Write every edited parameter to the autopilot', writeAll, 'pm-write');
        ui.write.disabled = true;
        ui.inner.append(ui.rows); ui.scroll.append(ui.inner);
        ui.search.addEventListener('input', refilter);
        ui.filter.addEventListener('change', refilter);
        ui.scroll.addEventListener('scroll', () => schedule());
        el.append(
            h('div', { class: 'st-head' },
                h('div', { class: 'st-title' }, h('span', { text: 'PARAMETERS' }), h('small', { text: 'Read · edit · write to the autopilot' })),
                h('div', { class: 'st-tools' },
                    btn('↻ Download', 'Request all parameters from the autopilot', requestAll, 'pm-dl'),
                    ui.search, ui.filter, ui.write,
                    h('span', { class: 'st-sep' }),
                    btn('Export', 'Save all parameters as a .param file', exportParams),
                    btn('Import', 'Stage values from a .param file (nothing is written until you press Write)', () => pickFile(importEdits)),
                    btn('Defaults', 'Load a .param file as the reference default values', () => pickFile(loadDefaults))),
                h('button', { type: 'button', class: 'st-close', title: 'Close (Esc)', text: '×', onclick: () => toggle(false) })),
            ui.bar,
            h('div', { class: 'pm-colhead' }, h('span', { text: 'PARAMETER' }), h('span', { text: 'VALUE (Enter = write)' }), h('span', { text: 'DEFAULT' }), h('span'), h('span', { text: 'TYPE' })),
            ui.scroll,
            h('div', { class: 'pm-foot' }, ui.status, ui.count));
        new ResizeObserver(() => schedule()).observe(ui.scroll);
        document.addEventListener('keydown', (e) => { if (isOpen && e.key === 'Escape') toggle(false); });
    }

    function toggle(force) {
        build();
        if (!ui) return;
        isOpen = force === undefined ? !isOpen : force;
        ui.el.classList.toggle('open', isOpen);
        ui.el.setAttribute('aria-hidden', String(!isOpen));
        if (isOpen) { refilter(); if (!params.size && !loading && io && io.connected()) requestAll(); }
    }

    function reset() {
        params.clear(); edits.clear(); writing.forEach((w) => clearTimeout(w.timer)); writing.clear(); flash.clear();
        total = 0; loading = false; clearInterval(retryTimer);
        if (ui) { setStatus('Not loaded.'); refilter(); }
    }

    function text() {
        if (!params.size || (total && params.size < total)) return '';
        return [...params.values()].sort((a, b) => (a.name < b.name ? -1 : 1)).map((p) => `${p.name},${fmt(p.value, p.type)}`).join('\n') + '\n';
    }
    function autoLoad() {
        if (!params.size && !loading && io && io.connected() && !io.armed()) requestAll();
    }

    root.Params = { init: (o) => { io = o; }, ingest, toggle, reset, text, autoLoad };
})(window);
