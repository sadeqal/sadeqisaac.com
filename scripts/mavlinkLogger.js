/* Always-on flight recorder: every MAVLink packet is written to IndexedDB every 2 s, so nothing is lost if the
   vehicle crashes, the link dies or the tab closes. Auto-downloads .tlog + .param on disconnect or link loss. */
(function (root) {
    'use strict';

    const DB_NAME = 'mavlive-logs', KEEP = 12, FLUSH_MS = 2000;
    let db = null, cur = null, pending = [], pendingBytes = 0, ui = null, open = false, lossSaved = false, frozen = false;
    const stamp = (t) => new Date(t).toISOString().replace(/[-:]/g, '').slice(0, 15);
    const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

    const h = (tag, attrs, ...kids) => {
        const e = document.createElement(tag);
        for (const k in attrs || {}) {
            if (attrs[k] == null) continue;
            if (k === 'text') e.textContent = attrs[k];
            else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
            else e.setAttribute(k, attrs[k]);
        }
        kids.forEach((c) => e.append(c));
        return e;
    };

    // ---------------- IndexedDB ----------------
    function openDb() {
        return new Promise((resolve) => {
            if (!('indexedDB' in window)) { resolve(null); return; }
            const rq = indexedDB.open(DB_NAME, 1);
            rq.onupgradeneeded = () => {
                rq.result.createObjectStore('sessions', { keyPath: 'id' });
                rq.result.createObjectStore('chunks', { keyPath: ['sid', 'seq'] });
            };
            rq.onsuccess = () => resolve(rq.result);
            rq.onerror = () => resolve(null);
        });
    }
    const wrap = (rq) => new Promise((res, rej) => { rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
    const put = (store, val) => (db ? wrap(db.transaction(store, 'readwrite').objectStore(store).put(val)).catch(() => {}) : Promise.resolve());
    const all = (store) => (db ? wrap(db.transaction(store).objectStore(store).getAll()).catch(() => []) : Promise.resolve([]));

    async function chunksOf(id) {
        if (!db) return [];
        const range = IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
        return wrap(db.transaction('chunks').objectStore('chunks').getAll(range)).catch(() => []);
    }
    async function removeSession(id) {
        if (!db) return;
        const tx = db.transaction(['sessions', 'chunks'], 'readwrite');
        tx.objectStore('sessions').delete(id);
        tx.objectStore('chunks').delete(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]));
        await new Promise((r) => { tx.oncomplete = tx.onerror = tx.onabort = r; });
    }
    async function prune() {
        const list = (await all('sessions')).sort((a, b) => b.id - a.id);
        for (const s of list.slice(KEEP)) await removeSession(s.id);
    }

    // ---------------- recording ----------------
    function add(raw) {
        if (!cur) return;
        const head = new Uint8Array(8);
        new DataView(head.buffer).setBigUint64(0, BigInt(Date.now()) * 1000n, false);
        pending.push(head, raw);
        pendingBytes += 8 + raw.length;
        cur.msgs++;
    }

    async function flush() {
        if (!cur) return;
        if (!cur.params && root.Params && root.Params.text) {
            const p = root.Params.text();
            if (p) cur.params = p;
        }
        if (pending.length) {
            const blob = new Blob(pending);
            pending = []; pendingBytes = 0;
            await put('chunks', { sid: cur.id, seq: cur.seq++, blob });
            cur.bytes += blob.size;
        }
        cur.end = Date.now();
        await put('sessions', cur);
        if (ui) ui.size.textContent = fmtSize(cur.bytes + pendingBytes);
    }

    async function begin(kind) {
        if (cur) await end();
        const id = Date.now();
        cur = { id, start: id, end: id, kind, bytes: 0, msgs: 0, seq: 0, clean: false, params: '' };
        lossSaved = false;
        if (!db) db = await openDb();
        await put('sessions', cur);
        prune();
        if (ui) { ui.btn.classList.add('recording'); ui.size.textContent = '0 KB'; }
    }

    async function end() {
        if (!cur) return;
        await flush();
        if (frozen) return;   // tab is closing: keep the session unclean so the next load offers the download
        const s = cur;
        s.clean = true;
        await put('sessions', s);
        cur = null; pending = []; pendingBytes = 0;
        if (ui) ui.btn.classList.remove('recording');
        if (s.bytes > 0) autoSave(s);
        if (open) renderList();
    }

    function linkLost() {
        if (!cur || lossSaved) return;
        lossSaved = true;
        flush().then(() => { if (cur && cur.bytes > 0) autoSave(cur); });
    }
    function linkBack() { lossSaved = false; }

    // ---------------- downloads ----------------
    function save(name, parts, type) {
        const url = URL.createObjectURL(new Blob(parts, { type }));
        const a = h('a', { href: url, download: name });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
    async function downloadTlog(s) {
        const chunks = await chunksOf(s.id);
        if (!chunks.length) return false;
        save(`flight-${stamp(s.start)}.tlog`, chunks.map((c) => c.blob), 'application/octet-stream');
        return true;
    }
    function downloadParams(s) {
        if (!s.params) return false;
        save(`params-${stamp(s.start)}.param`, [s.params], 'text/plain');
        return true;
    }
    async function autoSave(s) {
        await downloadTlog(s);
        if (s.params) setTimeout(() => downloadParams(s), 500);
    }

    // ---------------- recovery + UI ----------------
    async function recover() {
        db = db || await openDb();
        const stale = (await all('sessions')).filter((s) => !s.clean && s.bytes > 0 && (!cur || s.id !== cur.id)).sort((a, b) => b.id - a.id);
        if (!stale.length) return;
        const s = stale[0];
        const bar = h('div', { class: 'log-toast' },
            h('span', { text: `Unsaved flight log from ${new Date(s.start).toLocaleString()} (${fmtSize(s.bytes)}) was recovered.` }),
            h('button', { type: 'button', text: 'Download', onclick: async () => { await autoSave(s); s.clean = true; await put('sessions', s); bar.remove(); } }),
            h('button', { type: 'button', text: 'Dismiss', onclick: async () => { s.clean = true; await put('sessions', s); bar.remove(); } }));
        document.querySelector('.flight-sim-container').append(bar);
    }

    async function renderList() {
        if (!ui) return;
        const list = (await all('sessions')).sort((a, b) => b.id - a.id);
        ui.list.replaceChildren(...(list.length ? list.map((s) => h('div', { class: 'log-row' },
            h('div', { class: 'log-info' },
                h('b', { text: new Date(s.start).toLocaleString() }),
                h('small', { text: `${s.kind.toUpperCase()} · ${fmtSize(s.bytes)} · ${s.msgs} msgs${cur && cur.id === s.id ? ' · recording' : ''}` })),
            h('button', { type: 'button', text: '.tlog', onclick: () => downloadTlog(s) }),
            h('button', { type: 'button', text: '.param', disabled: s.params ? null : 'true', onclick: () => downloadParams(s) }),
            h('button', { type: 'button', class: 'del', text: '×', title: 'Delete', onclick: async () => { await removeSession(s.id); renderList(); } }))) : [h('div', { class: 'cx-empty', text: 'No flight logs yet.' })]));
        ui.list.querySelectorAll('button[disabled="true"]').forEach((b) => { b.disabled = true; });
    }

    function toggle(force) {
        if (!ui) return;
        open = force === undefined ? !open : force;
        ui.panel.hidden = !open;
        if (open) { flush().then(renderList); }
    }

    function init() {
        const btn = document.getElementById('btnLog');
        if (!btn) return;
        ui = {
            btn, size: btn.querySelector('.log-size'),
            list: h('div', { class: 'log-list' }),
            panel: h('div', { class: 'log-panel', hidden: '' })
        };
        ui.panel.append(h('div', { class: 'log-head' }, h('b', { text: 'FLIGHT LOGS' }), h('small', { text: 'Recorded in the background every 2 s' })), ui.list,
            h('div', { class: 'log-foot', text: 'A .tlog (opens in Mission Planner / QGC) and the .param file download automatically when the link drops or you disconnect. After a crash or closed tab, the last log is offered on next load.' }));
        document.querySelector('.flight-sim-container').append(ui.panel);
        btn.addEventListener('click', () => toggle());
        setInterval(flush, FLUSH_MS);
        const quick = () => { if (cur && pending.length) flush(); };
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') quick(); });
        window.addEventListener('pagehide', quick);
        window.addEventListener('beforeunload', () => { frozen = true; quick(); });
        recover();
    }

    root.Logger = { init, begin, end, add, linkLost, linkBack, toggle, active: () => !!cur };
})(window);
