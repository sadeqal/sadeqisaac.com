// ==========================================================================
// MAVLink Live — Web Serial -> MAVLink decode -> live GCS dashboard.
// Everything runs in the browser: no backend, no installs.
// ==========================================================================
(() => {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const R2D = 180 / Math.PI;
    const MAPBOX_TOKEN = 'pk.eyJ1Ijoic2FkZXFhbCIsImEiOiJjbDA0ZHBpZDgwYjl5M2Rud2wweDVhaWVtIn0.PSwxdzBQL8ZCh0kYT4UA9g';

    // ----------------------------------------------------------------------
    // State
    // ----------------------------------------------------------------------
    const T = {};
    function resetState() {
        Object.assign(T, {
            sys: null, comp: 1, type: null, autopilot: null, armed: false, mode: '—', status: null,
            roll: 0, pitch: 0, yaw: 0, hasAtt: false,
            lat: null, lon: null, altRel: 0, altMsl: 0, hdg: 0, gs: 0, as: 0, climb: 0, thr: 0,
            fix: 0, sats: null, hdop: null,
            servos: new Array(16).fill(0), rc: new Array(18).fill(0), rssi: null,
            bats: {}, home: null, texts: [],
            armedSince: null, flightSecs: 0, lastHB: 0, requested: 0, retries: 0
        });
    }
    resetState();

    const disp = { roll: 0, pitch: 0, yaw: 0 };
    const link = { bytes: 0, lastBytes: 0, bps: 0, count: 0, lastCount: 0, mps: 0 };
    let parser = null;
    let session = null;

    // ----------------------------------------------------------------------
    // Small DOM helpers (skip writes when nothing changed)
    // ----------------------------------------------------------------------
    const cache = {};
    function setText(id, v) {
        if (cache[id] === v) return;
        cache[id] = v;
        const el = $(id);
        if (el) el.textContent = v;
    }
    function setHtml(id, v) {
        if (cache[id] === v) return;
        cache[id] = v;
        const el = $(id);
        if (el) el.innerHTML = v;
    }
    const num = (v, d = 1) => (v == null || Number.isNaN(v) ? '—' : v.toFixed(d));
    const wrap180 = (a) => ((a + 540) % 360) - 180;
    const wrap360 = (a) => ((a % 360) + 360) % 360;
    const pad2 = (n) => String(n).padStart(2, '0');
    const clock = (s) => `${pad2(Math.floor(s / 60))}:${pad2(Math.floor(s % 60))}`;

    function haversine(lat1, lon1, lat2, lon2) {
        const toR = Math.PI / 180;
        const dLat = (lat2 - lat1) * toR, dLon = (lon2 - lon1) * toR;
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLon / 2) ** 2;
        return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    // ----------------------------------------------------------------------
    // Message handling
    // ----------------------------------------------------------------------
    const GPS_FIX = { 0: 'NO GPS', 1: 'NO FIX', 2: '2D', 3: '3D', 4: 'DGPS', 5: 'RTK FLOAT', 6: 'RTK FIX' };

    function onMessage(msg) {
        const now = performance.now();
        link.count++;
        if (rec.on) tlogAdd(msg.raw);
        Logger.add(msg.raw);

        const f = msg.fields;
        if (msg.name === 'HEARTBEAT') {
            const isVehicle = f.autopilot !== 8 && f.type !== 6 && f.type !== 18 && f.type !== 27;
            if (T.sys == null && isVehicle) { T.sys = msg.sys; T.comp = msg.comp; }
            if (msg.sys === T.sys && isVehicle) onHeartbeat(f, now);
            Studio.ingest(msg, T.sys);
            return;
        }
        if (T.sys == null || msg.sys !== T.sys) return;
        if (msg.name === 'PARAM_VALUE') { Params.ingest(f); return; }
        Studio.ingest(msg, T.sys);
        if (msg.name.startsWith('ESC_TELEMETRY_')) Esc.ingest(msg);
        else if (msg.name === 'VIBRATION' || msg.name === 'EKF_STATUS_REPORT') Health.ingest(msg);
        const h = HANDLERS[msg.name];
        if (h) h(f, now);
    }

    function onHeartbeat(f, now) {
        const firstTime = !T.lastHB;
        T.lastHB = now;
        T.type = f.type;
        T.autopilot = f.autopilot;
        T.status = f.system_status;
        const armed = !!(f.base_mode & 128);
        if (armed && !T.armed) { T.armedSince = now; }
        if (!armed && T.armed) { T.armedSince = null; }
        T.armed = armed;
        T.mode = Mav.modeName(f.type, f.autopilot, f.custom_mode);
        const copter = COPTER_TYPES.has(f.type), col = document.querySelector('.left-column');
        if (col.classList.contains('copter') !== copter) {
            col.classList.toggle('copter', copter);
            $('servoPanel').classList.toggle('collapsed', copter);
        }
        if (firstTime) {
            requestStreams();
            // Background parameter download while still on the ground: it is saved with the flight log
            setTimeout(() => { if (!T.armed) Params.autoLoad(); }, 4000);
        }
    }

    const HANDLERS = {
        ATTITUDE(f) {
            T.roll = f.roll * R2D; T.pitch = f.pitch * R2D; T.yaw = f.yaw * R2D; T.hasAtt = true;
        },
        VFR_HUD(f) {
            T.as = f.airspeed; T.gs = f.groundspeed; T.hdg = f.heading; T.thr = f.throttle; T.climb = f.climb;
            if (T.lat == null) T.altMsl = f.alt;
        },
        GPS_RAW_INT(f) {
            T.fix = f.fix_type;
            T.sats = f.satellites_visible === 255 ? null : f.satellites_visible;
            T.hdop = f.eph === 65535 ? null : f.eph / 100;
        },
        GLOBAL_POSITION_INT(f) {
            T.altMsl = f.alt / 1000;
            T.altRel = f.relative_alt / 1000;
            if (f.hdg !== 65535) T.hdgGpi = f.hdg / 100;
            if (f.lat === 0 && f.lon === 0) return;
            T.lat = f.lat / 1e7;
            T.lon = f.lon / 1e7;
            if (!T.home && T.fix >= 3) T.home = { lat: T.lat, lon: T.lon };
            onPosition();
        },
        HOME_POSITION(f) {
            if (f.latitude || f.longitude) T.home = { lat: f.latitude / 1e7, lon: f.longitude / 1e7 };
        },
        SYS_STATUS(f) {
            const b = T.bats.sys || (T.bats.sys = {});
            b.v = f.voltage_battery === 65535 ? null : f.voltage_battery / 1000;
            b.i = f.current_battery === -1 ? null : f.current_battery / 100;
            b.rem = f.battery_remaining === -1 ? null : f.battery_remaining;
        },
        BATTERY_STATUS(f) {
            const b = T.bats[f.id] || (T.bats[f.id] = {});
            const cells = (f.voltages || []).filter((v) => v !== 65535);
            b.v = cells.length ? cells.reduce((a, c) => a + c, 0) / 1000 : null;
            b.i = f.current_battery === -1 ? null : f.current_battery / 100;
            b.used = f.current_consumed === -1 ? null : f.current_consumed;
            b.rem = f.battery_remaining === -1 ? null : f.battery_remaining;
            b.temp = f.temperature === 32767 ? null : f.temperature / 100;
            b.cells = cells.length;
        },
        SERVO_OUTPUT_RAW(f) {
            for (let i = 1; i <= 16; i++) { const v = f['servo' + i + '_raw']; if (v !== undefined) T.servos[i - 1] = v; }
        },
        RC_CHANNELS(f) {
            for (let i = 1; i <= 18; i++) { const v = f['chan' + i + '_raw']; if (v !== undefined) T.rc[i - 1] = v; }
            T.rssi = f.rssi === 255 ? null : f.rssi;
        },
        STATUSTEXT(f) {
            T.texts.unshift({ sev: f.severity, text: f.text, t: new Date() });
            if (T.texts.length > 40) T.texts.pop();
            logDirty = true;
        }
    };

    // ----------------------------------------------------------------------
    // Outgoing: GCS heartbeat + data-rate requests (no vehicle commands)
    // ----------------------------------------------------------------------
    function send(name, values) {
        if (!session || session.kind === 'demo') return;
        try { session.writer.write(Mav.pack(name, values)).catch(() => {}); } catch (e) { /* port closing */ }
    }
    function sendGcsHeartbeat() {
        send('HEARTBEAT', { type: 6, autopilot: 8, base_mode: 0, custom_mode: 0, system_status: 4, mavlink_version: 3 });
    }
    function requestStreams() {
        if (!session || session.kind === 'demo' || T.sys == null) return;
        T.requested++;
        const tgt = { target_system: T.sys, target_component: T.comp || 1 };
        [[10, 20], [6, 5], [2, 3], [3, 5], [11, 5], [12, 2], [1, 2]].forEach(([id, rate]) =>
            send('REQUEST_DATA_STREAM', { ...tgt, req_stream_id: id, req_message_rate: rate, start_stop: 1 }));
        // MAV_CMD_SET_MESSAGE_INTERVAL: only changes telemetry rates
        [[30, 50000], [33, 200000], [74, 200000], [1, 500000], [24, 500000], [36, 200000], [65, 200000], [147, 1000000], [242, 5000000], [11030, 200000], [11031, 200000], [11032, 200000], [11033, 200000], [241, 500000], [193, 500000]].forEach(([mid, us]) =>
            send('COMMAND_LONG', { ...tgt, command: 511, confirmation: 0, param1: mid, param2: us, param3: 0, param4: 0, param5: 0, param6: 0, param7: 0 }));
    }

    // ----------------------------------------------------------------------
    // Sessions: serial + demo
    // ----------------------------------------------------------------------
    function freshSession() {
        resetState();
        link.bytes = link.lastBytes = link.count = link.lastCount = 0;
        trail.length = 0;
        updateTrailSource();
        Studio.reset();
        Params.reset();
        Esc.reset();
        Health.reset();
        if (session && session.kind !== 'demo') Logger.begin(session.kind); else Logger.end();
        parser = new Mav.Parser(onMessage);
        buildBatteryKey = '';
        logDirty = true;
        $('connectLayer').classList.add('fade-out');
        $('connectError').hidden = true;
        syncButtons();
    }

    async function connectSerial(baud) {
        if (!('serial' in navigator)) throw new Error('Web Serial is not supported in this browser.');
        const port = await navigator.serial.requestPort();
        await port.open({ baudRate: baud, bufferSize: 1 << 16 });
        const s = { kind: 'serial', port, reader: port.readable.getReader(), writer: port.writable.getWriter(), hb: null, closing: false };
        session = s;
        freshSession();
        s.hb = setInterval(sendGcsHeartbeat, 1000);
        sendGcsHeartbeat();
        readLoop(s);
    }

    async function readLoop(s) {
        try {
            while (true) {
                const { value, done } = await s.reader.read();
                if (done) break;
                if (value && value.length) { link.bytes += value.length; parser.push(value); }
            }
        } catch (e) {
            if (!s.closing) showError('Serial read error: ' + e.message);
        } finally {
            clearInterval(s.hb);
            try { s.reader.releaseLock(); } catch (e) { /* already released */ }
            try { s.writer.releaseLock(); } catch (e) { /* already released */ }
            try { await s.port.close(); } catch (e) { /* already closed */ }
            Logger.end();
            if (session === s) { session = null; syncButtons(); }
        }
    }

    async function disconnect() {
        const s = session;
        if (!s) return;
        if (s.kind === 'demo') { clearInterval(s.timer); session = null; syncButtons(); return; }
        s.closing = true;
        if (s.kind === 'udp') { s.ws.close(); return; }
        try { await s.reader.cancel(); } catch (e) { /* ignore */ }
    }

    function showError(text) {
        const el = $('connectError');
        el.textContent = text;
        el.hidden = false;
        $('connectLayer').classList.remove('fade-out');
    }

    async function onConnectClick(from) {
        if (session) { await disconnect(); return; }
        try {
            if ($('linkSelect').value === 'udp') {
                const port = parseInt($(from === 'start' ? 'udpPortStart' : 'udpPort').value, 10);
                if (!(port >= 1 && port <= 65535)) throw new Error('Enter a UDP port between 1 and 65535.');
                await connectUdp(port, $('udpRemote').value.trim());
            } else {
                await connectSerial(parseInt($(from === 'start' ? 'baudSelectStart' : 'baudSelect').value, 10) || 115200);
            }
        } catch (e) {
            if (e && e.name === 'NotFoundError') return; // user dismissed the port picker
            showError(e.message || String(e));
        }
    }

    // Browsers have no UDP sockets: scripts/udp2ws.py relays a UDP port over a local WebSocket
    const BRIDGE_PORT = 5799;
    function connectUdp(port, remote) {
        return new Promise((resolve, reject) => {
            const ws = new WebSocket(`ws://127.0.0.1:${BRIDGE_PORT}`);
            ws.binaryType = 'arraybuffer';
            let settled = false;
            const s = { kind: 'udp', ws, hb: null, closing: false, writer: { write: (b) => { if (ws.readyState === 1) ws.send(b); return Promise.resolve(); } } };
            const fail = (m) => { if (settled) return; settled = true; try { ws.close(); } catch (e) { /* closed */ } reject(new Error(m)); };
            ws.onopen = () => ws.send(JSON.stringify({ udp: port, remote }));
            ws.onerror = () => fail('Cannot reach the UDP bridge. Open a terminal and run: python udp2ws.py  (leave it open, then press Connect). If it is running and still fails, read its console: it prints the rejected page origin.');
            ws.onmessage = (ev) => {
                if (typeof ev.data === 'string') {
                    const r = JSON.parse(ev.data);
                    if (r.error) { fail(`UDP port ${port}: ${r.error}`); return; }
                    if (settled) return;
                    settled = true;
                    session = s;
                    freshSession();
                    s.hb = setInterval(sendGcsHeartbeat, 1000);
                    sendGcsHeartbeat();
                    resolve();
                    return;
                }
                const u = new Uint8Array(ev.data);
                link.bytes += u.length;
                parser.push(u);
            };
            ws.onclose = () => {
                if (!settled) { fail('The UDP bridge closed the connection.'); return; }
                clearInterval(s.hb);
                Logger.end();
                if (session === s) { session = null; syncButtons(); if (!s.closing) showError('UDP bridge disconnected.'); }
            };
        });
    }

    // ----------------------------------------------------------------------
    // Demo flight: synthetic MAVLink frames through the real parser
    // ----------------------------------------------------------------------
    function startDemo() {
        if (session) return;
        const s = { kind: 'demo', timer: null };
        session = s;
        freshSession();

        const lat0 = 40.4168, lon0 = -3.7038, R = 170, V = 22, g = 9.81;
        const w = V / R;
        let t = 0, tick = 0, used = 0;
        const frame = (name, v) => parser.push(Mav.pack(name, v, { sys: 1, comp: 1 }));
        const text = (sev, str) => frame('STATUSTEXT', { severity: sev, text: str });
        const bank = Math.atan(V * V / (g * R)) * R2D;

        s.timer = setInterval(() => {
            const dt = 0.05;
            t += dt; tick++;
            const th = t * w;
            const east = R * Math.sin(th), north = R * Math.cos(th);
            const lat = lat0 + north / 111320;
            const lon = lon0 + east / (111320 * Math.cos(lat0 * Math.PI / 180));
            const hdg = wrap360((th + Math.PI / 2) * R2D);
            const roll = bank + 7 * Math.sin(t * 0.8);
            const pitch = 3 + 5 * Math.sin(t * 0.5);
            const altRel = 120 + 18 * Math.sin(t * 0.2);
            const climb = 18 * 0.2 * Math.cos(t * 0.2);
            const armed = t > 1.5;
            used += 17 * dt / 3.6;

            if (tick === 1) frame('HEARTBEAT', { type: 20, autopilot: 3, base_mode: armed ? 217 : 89, custom_mode: 10, system_status: 4, mavlink_version: 3 });
            if (tick === 2) text(6, 'ArduPlane V4.5.1 (demo)');
            if (tick === 12) text(4, 'PreArm: demo link, nothing is flying');
            if (tick === 32) text(6, 'Armed');
            if (tick % 400 === 0) text(6, 'Reached waypoint ' + (1 + (tick / 400) % 5));
            if (tick % 20 === 0) frame('HEARTBEAT', { type: 20, autopilot: 3, base_mode: armed ? 217 : 89, custom_mode: 10, system_status: 4, mavlink_version: 3 });

            frame('ATTITUDE', {
                time_boot_ms: Math.round(t * 1000),
                roll: roll / R2D, pitch: pitch / R2D, yaw: ((hdg + 180) % 360 - 180) / R2D,
                rollspeed: 0.05 * Math.cos(t * 0.8), pitchspeed: 0.02, yawspeed: w
            });
            if (tick % 4 === 0) {
                frame('GLOBAL_POSITION_INT', {
                    time_boot_ms: Math.round(t * 1000), lat: Math.round(lat * 1e7), lon: Math.round(lon * 1e7),
                    alt: Math.round((650 + altRel) * 1000), relative_alt: Math.round(altRel * 1000),
                    vx: Math.round(V * Math.cos(hdg / R2D) * 100), vy: Math.round(V * Math.sin(hdg / R2D) * 100), vz: Math.round(-climb * 100),
                    hdg: Math.round(hdg * 100)
                });
                frame('VFR_HUD', { airspeed: V + 1.2 * Math.sin(t), groundspeed: V, heading: Math.round(hdg), throttle: 55 + Math.round(8 * Math.sin(t * 0.4)), alt: 650 + altRel, climb });
            }
            if (tick % 8 === 0) {
                frame('GPS_RAW_INT', { time_usec: Math.round(t * 1e6), fix_type: 3, lat: Math.round(lat * 1e7), lon: Math.round(lon * 1e7), alt: Math.round((650 + altRel) * 1000), eph: 92, epv: 130, vel: Math.round(V * 100), cog: Math.round(hdg * 100), satellites_visible: 15 });
                const aileron = 1500 + Math.round(6 * (roll - bank)) * 8;
                const elev = 1500 - Math.round(pitch * 14);
                frame('SERVO_OUTPUT_RAW', {
                    time_usec: Math.round(t * 1e6), port: 0,
                    servo1_raw: aileron, servo2_raw: elev, servo3_raw: 1560 + Math.round(60 * Math.sin(t * 0.4)), servo4_raw: 1500 + Math.round(roll * 4),
                    servo5_raw: 1000, servo6_raw: 1000, servo7_raw: 1000, servo8_raw: 1000
                });
                frame('RC_CHANNELS', {
                    time_boot_ms: Math.round(t * 1000), chancount: 8,
                    chan1_raw: 1500 + Math.round(120 * Math.sin(t * 0.8)), chan2_raw: 1500 + Math.round(90 * Math.sin(t * 0.5)), chan3_raw: 1560, chan4_raw: 1500,
                    chan5_raw: 1800, chan6_raw: 1100, chan7_raw: 1500, chan8_raw: 2000, rssi: 214
                });
            }
            if (tick % 4 === 0) {
                const thr = 0.55 + 0.08 * Math.sin(t * 0.4);
                const mot = [0, 1, 2, 3].map((k) => {
                    const share = 1 + 0.06 * Math.sin(t * 0.8 + k * 1.7) + (k % 2 ? roll : -roll) * 0.004;
                    return { rpm: Math.round(2200 + 7600 * thr * share), cur: Math.round(share * thr * 800 + 40), temp: Math.round(42 + t * 0.05 + 8 * thr + k * 1.5) };
                });
                frame('ESC_TELEMETRY_1_TO_4', {
                    voltage: mot.map(() => Math.round((25.2 - t * 0.0015) * 100)), current: mot.map((m) => m.cur),
                    totalcurrent: mot.map((m) => Math.round(used / 4)), rpm: mot.map((m) => m.rpm), count: [0, 0, 0, 0], temperature: mot.map((m) => m.temp)
                });
            }
            if (tick % 10 === 0) {
                const rem = Math.max(0, 100 - t * 0.04);
                frame('SYS_STATUS', { load: 410 + Math.round(30 * Math.sin(t)), voltage_battery: Math.round((25.2 - t * 0.0015) * 1000), current_battery: Math.round((17 + 2 * Math.sin(t)) * 100), battery_remaining: Math.round(rem) });
                frame('BATTERY_STATUS', {
                    id: 0, battery_function: 1, type: 1, temperature: 3150, voltages: [4180, 4175, 4182, 4178, 4181, 4176, 65535, 65535, 65535, 65535],
                    current_battery: Math.round((17 + 2 * Math.sin(t)) * 100), current_consumed: Math.round(used), energy_consumed: -1, battery_remaining: Math.round(rem)
                });
            }
        }, 50);
    }

    // ----------------------------------------------------------------------
    // Recording: .tlog (raw, replayable in Mission Planner / QGC) + CSV
    // ----------------------------------------------------------------------
    const rec = { on: false, tlog: [], rows: [], timer: null, t0: 0 };

    function tlogAdd(raw) {
        const head = new Uint8Array(8);
        new DataView(head.buffer).setBigUint64(0, BigInt(Date.now()) * 1000n, false);
        rec.tlog.push(head, raw);
    }
    function recordRow() {
        rec.rows.push([
            ((performance.now() - rec.t0) / 1000).toFixed(2), T.lat ?? '', T.lon ?? '', T.altRel.toFixed(2), T.altMsl.toFixed(2),
            T.roll.toFixed(2), T.pitch.toFixed(2), T.yaw.toFixed(2), T.gs.toFixed(2), T.as.toFixed(2), T.climb.toFixed(2), T.thr,
            (T.bats.sys && T.bats.sys.v != null ? T.bats.sys.v.toFixed(2) : ''), (T.bats.sys && T.bats.sys.i != null ? T.bats.sys.i.toFixed(1) : ''), T.mode, T.armed ? 1 : 0
        ].join(','));
    }
    function toggleRec() {
        if (!rec.on) {
            rec.on = true; rec.tlog = []; rec.rows = []; rec.t0 = performance.now();
            rec.timer = setInterval(recordRow, 200);
        } else {
            rec.on = false;
            clearInterval(rec.timer);
        }
        syncButtons();
    }
    function download(name, parts, type) {
        const url = URL.createObjectURL(new Blob(parts, { type }));
        const a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
    const stamp = () => new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);

    // ----------------------------------------------------------------------
    // Buttons / layout state
    // ----------------------------------------------------------------------
    function syncButtons() {
        const live = !!session;
        $('btnConnect').classList.toggle('live', live && session.kind !== 'demo');
        $('btnConnectLbl').textContent = live && session.kind !== 'demo' ? 'Disconnect' : 'Connect';
        $('btnDemo').textContent = live && session.kind === 'demo' ? 'Stop demo' : 'Demo';
        $('btnConnect').disabled = !!session && session.kind === 'demo';
        $('btnRec').classList.toggle('recording', rec.on);
        $('btnRecLbl').textContent = rec.on ? 'STOP' : 'REC';
        const has = !rec.on && rec.tlog.length > 0;
        $('btnTlog').disabled = !has;
        $('btnCsv').disabled = !has;
    }

    // ----------------------------------------------------------------------
    // Map
    // ----------------------------------------------------------------------
    let map = null, mapReady = false, marker = null, markerRot = null, homeMarker = null;
    let follow = true, firstFix = true, lastTrail = 0, lastFollow = 0;
    const trail = [];

    function setupMap() {
        if (typeof mapboxgl === 'undefined') return;
        mapboxgl.accessToken = MAPBOX_TOKEN;
        map = new mapboxgl.Map({
            container: 'simMap', style: 'mapbox://styles/mapbox/satellite-streets-v12',
            center: [-3.7038, 40.4168], zoom: 13, pitch: 0, attributionControl: false, pixelRatio: 2
        });
        map.on('load', () => {
            map.addSource('trail', { type: 'geojson', data: lineFeature([]) });
            map.addLayer({
                id: 'trail', type: 'line', source: 'trail',
                layout: { 'line-join': 'round', 'line-cap': 'round' },
                paint: { 'line-color': '#22d3ee', 'line-width': 3.5, 'line-opacity': 0.95 }
            });
            mapReady = true;
        });
        map.on('dragstart', () => setFollow(false));
    }
    const lineFeature = (coords) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
    function updateTrailSource() {
        if (map && mapReady) map.getSource('trail').setData(lineFeature(trail));
    }

    function ensureMarker() {
        if (marker || !map) return;
        const el = document.createElement('div');
        el.className = 'aircraft-marker';
        el.innerHTML = `
            <div class="aircraft-pulse"></div>
            <div class="aircraft-icon-rotator">
                <svg viewBox="0 0 24 24" width="30" height="30"><path d="M12 2 L19 20 L12 16 L5 20 Z" fill="#22d3ee" stroke="#03181c" stroke-width="0.8"/></svg>
            </div>`;
        markerRot = el.querySelector('.aircraft-icon-rotator');
        marker = new mapboxgl.Marker({ element: el, anchor: 'center' }).setLngLat([T.lon, T.lat]).addTo(map);
    }

    function onPosition() {
        if (!map) return;
        ensureMarker();
        marker.setLngLat([T.lon, T.lat]);
        const now = performance.now();
        if (now - lastTrail > 250) {
            lastTrail = now;
            trail.push([T.lon, T.lat]);
            if (trail.length > 8000) trail.shift();
            updateTrailSource();
        }
        if (T.home && !homeMarker) {
            const el = document.createElement('div');
            el.className = 'home-marker';
            el.textContent = 'H';
            homeMarker = new mapboxgl.Marker({ element: el }).setLngLat([T.home.lon, T.home.lat]).addTo(map);
        }
        if (follow && now - lastFollow > 500) {
            lastFollow = now;
            if (firstFix) { firstFix = false; map.jumpTo({ center: [T.lon, T.lat], zoom: 16 }); }
            else map.easeTo({ center: [T.lon, T.lat], duration: 500, easing: (x) => x });
        }
    }
    function setFollow(v) {
        follow = v;
        $('btnFollow').classList.toggle('active', v);
    }

    // ----------------------------------------------------------------------
    // 3D attitude view (three.js): the aircraft banks/pitches, the world turns with yaw
    // ----------------------------------------------------------------------
    const three = { ready: false, want: 'vtol' };
    // VTOL5M.glb is Z-up with its long axis on +Y: tip Z-up onto Y-up and the long axis onto forward (-Z)
    const MODEL_BASE = [-Math.PI / 2, 0, 0, 'XYZ'];
    // drizzle.glb orientation is fixed after inspection of its axes
    // The interceptor hovers nose-up: at zero attitude its long axis points at the sky
    const DRIZZLE_BASE = [Math.PI / 2, -Math.PI / 2, 0, 'XYZ'];
    const COPTER_TYPES = new Set([2, 3, 4, 13, 14, 15, 29, 35]);

    function labelSprite(txt, color) {
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const g = c.getContext('2d');
        g.fillStyle = color;
        g.font = '700 38px monospace';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(txt, 32, 34);
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
        s.scale.set(0.55, 0.55, 1);
        return s;
    }

    function fallbackAircraft() {
        const g = new THREE.Group();
        const mat = new THREE.MeshStandardMaterial({ color: 0x8fe6ff, metalness: 0.3, roughness: 0.5 });
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 2.2, 12), mat);
        body.rotation.x = Math.PI / 2;
        const wing = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.05, 0.5), mat);
        const tail = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.04, 0.3), mat);
        tail.position.z = 0.95;
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.4, 0.3), mat);
        fin.position.set(0, 0.2, 0.95);
        g.add(body, wing, tail, fin);
        return g;
    }

    function init3D() {
        const wrap = $('att3d');
        if (!window.THREE) { $('att3dFallback').textContent = '3D view unavailable (three.js did not load)'; $('att3dFallback').style.display = 'grid'; return; }
        let renderer;
        try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
        catch (e) { $('att3dFallback').textContent = '3D view unavailable (WebGL is disabled or out of contexts)'; $('att3dFallback').style.display = 'grid'; return; }

        renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
        wrap.appendChild(renderer.domElement);
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
        camera.position.set(3.4, 2.0, 4.6);
        camera.lookAt(0, 0, 0);

        scene.add(new THREE.HemisphereLight(0xdbeaff, 0x203050, 1.0));
        const key = new THREE.DirectionalLight(0xffffff, 0.9);
        key.position.set(-3, 5, 4);
        scene.add(key);

        const world = new THREE.Group();
        world.position.y = -1.0;
        const grid = new THREE.GridHelper(7, 14, 0x22d3ee, 0x164e63);
        grid.material.transparent = true;
        grid.material.opacity = 0.55;
        world.add(grid);
        const ring = new THREE.Mesh(new THREE.RingGeometry(3.0, 3.05, 72), new THREE.MeshBasicMaterial({ color: 0x22d3ee, side: THREE.DoubleSide, transparent: true, opacity: 0.7 }));
        ring.rotation.x = -Math.PI / 2;
        world.add(ring);
        [['N', 0, -3.45, '#f87171'], ['E', 3.45, 0, '#cbd5e1'], ['S', 0, 3.45, '#cbd5e1'], ['W', -3.45, 0, '#cbd5e1']].forEach(([t, x, z, c]) => {
            const s = labelSprite(t, c);
            s.position.set(x, 0.1, z);
            world.add(s);
        });
        scene.add(world);

        // Fixed artificial-horizon disc at aircraft height: tilt is read against it
        const horizon = new THREE.Mesh(new THREE.RingGeometry(1.5, 1.52, 64), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.35 }));
        horizon.rotation.x = -Math.PI / 2;
        scene.add(horizon);

        const pivot = new THREE.Group();
        pivot.rotation.order = 'YXZ';
        scene.add(pivot);

        const fb = fallbackAircraft();
        pivot.add(fb);
        const nose = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.28, 12), new THREE.MeshBasicMaterial({ color: 0xffb020 }));
        nose.rotation.x = -Math.PI / 2;
        nose.position.set(0, 0, -1.9);
        pivot.add(nose);

        if (THREE.GLTFLoader) {
            const loader = new THREE.GLTFLoader();
            // From file:// the browser blocks fetching the .glb, so decode the embedded copy instead
            const loadModel = (key, url, ok, _progress, fail) => {
                const b64 = window.MODEL_B64 && window.MODEL_B64[key];
                if (!b64) { loader.load(url, ok, undefined, fail); return; }
                const bin = atob(b64), buf = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
                loader.parse(buf.buffer, '', ok, fail);
            };
            const models = {};
            let current = fb;
            const failed = new Set();
            const swap = (key) => {
                const next = models[key] || (failed.has(key) ? models.vtol : null);
                if (!next || current === next) return;
                pivot.remove(current); pivot.add(next); current = next;
            };
            const prepare = (m, base, solid, edge, edgeAngle) => {
                m.rotation.set(base[0], base[1], base[2], base[3]);
                m.traverse((c) => {
                    if (!c.isMesh) return;
                    c.material = solid;
                    c.add(new THREE.LineSegments(new THREE.EdgesGeometry(c.geometry, edgeAngle), edge));
                });
                m.updateMatrixWorld(true);
                const box = new THREE.Box3().setFromObject(m);
                const size = box.getSize(new THREE.Vector3());
                const ctr = box.getCenter(new THREE.Vector3());
                const k = 3.0 / Math.max(size.x, size.y, size.z);
                m.scale.setScalar(k);
                m.position.copy(ctr).multiplyScalar(-k);
                return m;
            };
            loadModel('vtol', '../3dmodels/vtol/VTOL5M.glb', (g) => {
                models.vtol = prepare(g.scene, MODEL_BASE,
                    new THREE.MeshBasicMaterial({ color: 0x0c3552, transparent: true, opacity: 0.7, side: THREE.DoubleSide }),
                    new THREE.LineBasicMaterial({ color: 0x8fe6ff }), 24);
                swap(three.want);
            }, undefined, (e) => { console.warn('VTOL model failed to load', e); failed.add('vtol'); });
            loadModel('drizzle', '../3dmodels/drizzle/drizzle.glb', (g) => {
                models.drizzle = prepare(g.scene, DRIZZLE_BASE,
                    new THREE.MeshStandardMaterial({ color: 0x5b7690, metalness: 0.25, roughness: 0.45, emissive: 0x0b1a2a, flatShading: true, side: THREE.DoubleSide }),
                    new THREE.LineBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.55 }), 35);
                swap(three.want);
            }, undefined, (e) => { console.warn('Drizzle model failed to load', e); failed.add('drizzle'); swap(three.want); });
            three.swap = swap;
        }

        const resize = () => {
            const w = wrap.clientWidth, h = wrap.clientHeight;
            if (!w || !h) return;
            renderer.setSize(w, h, false);
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
        };
        if ('ResizeObserver' in window) new ResizeObserver(resize).observe(wrap);
        resize();

        three.ready = true;
        three.render = () => {
            const want = COPTER_TYPES.has(T.type) ? 'drizzle' : 'vtol';
            if (want !== three.want) { three.want = want; if (three.swap) three.swap(want); }
            pivot.rotation.set(disp.pitch / R2D, 0, -disp.roll / R2D);
            world.rotation.y = disp.yaw / R2D;
            renderer.render(scene, camera);
        };
    }

    // ----------------------------------------------------------------------
    // PFD (same instrument as the mission replay)
    // ----------------------------------------------------------------------
    function drawPFD(roll, pitch) {
        const canvas = $('pfdCanvas');
        if (!canvas) return;
        const dpr = Math.min(devicePixelRatio || 1, 2);
        const w = Math.max(200, canvas.clientWidth || 232), h = 196;
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
            canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); canvas.style.height = h + 'px';
        }
        const g = canvas.getContext('2d');
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, w, h);
        const cx = w / 2, cy = (h - 22) / 2, ppd = (h - 22) / 34;   // 34 degrees of pitch on screen

        g.save();
        g.beginPath(); g.roundRect ? g.roundRect(0, 0, w, h, 16) : g.rect(0, 0, w, h); g.clip();

        // Sky + terrain + ground rotate with roll and slide with pitch
        g.save();
        g.translate(cx, cy); g.rotate(-roll * Math.PI / 180);
        const off = pitch * ppd, R = Math.max(w, h) * 2, X = Math.hypot(w, h) / 2 + 12, hdg0 = ((disp.yaw % 360) + 360) % 360, pan = hdg0 * 3.2;
        const sky = g.createLinearGradient(0, off - R, 0, off);
        sky.addColorStop(0, '#04122e'); sky.addColorStop(0.55, '#0d3f8f'); sky.addColorStop(1, '#7fc8ff');
        g.fillStyle = sky; g.fillRect(-R, off - R, R * 2, R);

        // Ridged noise: deterministic, pans with heading so the terrain slides like the real horizon
        const ridge = (x, s) => {
            const a = 1 - Math.abs(Math.sin(x * 0.021 * s + 1.3)), b = 1 - Math.abs(Math.sin(x * 0.047 * s + 4.1));
            return 0.62 * a * a + 0.38 * b * b * b;
        };
        const mountains = (amp, scale, seed, fill, edge) => {
            g.beginPath(); g.moveTo(-X, off + 2);
            for (let x = -X; x <= X; x += 3) g.lineTo(x, off - amp * ridge(x + pan * seed + seed * 311, scale));
            g.lineTo(X, off + 2); g.closePath();
            const mg = g.createLinearGradient(0, off - amp, 0, off);
            mg.addColorStop(0, fill[0]); mg.addColorStop(1, fill[1]);
            g.fillStyle = mg; g.fill();
            g.strokeStyle = edge; g.lineWidth = 0.8; g.stroke();
        };
        mountains(30, 0.7, 0.55, ['rgba(120,150,205,0.38)', 'rgba(190,220,255,0.12)'], 'rgba(220,235,255,0.35)');   // far, hazy
        mountains(22, 1.1, 0.8, ['rgba(55,78,120,0.55)', 'rgba(95,130,180,0.2)'], 'rgba(200,225,255,0.3)');          // mid
        mountains(13, 1.9, 1.0, ['rgba(26,40,66,0.62)', 'rgba(60,85,120,0.25)'], 'rgba(190,215,250,0.25)');          // near

        const gnd = g.createLinearGradient(0, off, 0, off + R);
        gnd.addColorStop(0, '#a8793f'); gnd.addColorStop(0.16, '#6a4a25'); gnd.addColorStop(0.55, '#33220f'); gnd.addColorStop(1, '#120a04');
        g.fillStyle = gnd; g.fillRect(-R, off, R * 2, R);

        // Terrain relief on the ground: perspective ridge bands that widen toward the viewer
        let prev = null;
        for (let k = 0; k <= 8; k++) {
            const y0 = off + 2 + k * k * 1.9, a = 0.8 + k * 0.75, pts = [];
            for (let x = -X; x <= X; x += 4) pts.push([x, y0 + a * (ridge(x * (1.6 - k * 0.1) + pan * (0.5 + k * 0.12) + k * 97, 1.4) - 0.5) * 2]);
            if (prev) {
                g.beginPath(); g.moveTo(prev[0][0], prev[0][1]);
                prev.forEach((p) => g.lineTo(p[0], p[1]));
                for (let i = pts.length - 1; i >= 0; i--) g.lineTo(pts[i][0], pts[i][1]);
                g.closePath();
                g.fillStyle = k % 2 ? 'rgba(20,12,4,0.22)' : 'rgba(255,214,150,0.07)'; g.fill();
            }
            g.strokeStyle = `rgba(255,225,170,${0.14 - k * 0.012})`; g.lineWidth = 0.7;
            g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke();
            prev = pts;
        }
        const glow = g.createLinearGradient(0, off - 14, 0, off + 14);
        glow.addColorStop(0, 'rgba(255,255,255,0)'); glow.addColorStop(0.5, 'rgba(255,255,255,0.5)'); glow.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = glow; g.fillRect(-R, off - 14, R * 2, 28);
        g.strokeStyle = '#fff'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(-R, off); g.lineTo(R, off); g.stroke();

        // Pitch ladder: tick every 2.5 deg, bar every 5, long bar + number every 10
        g.fillStyle = '#fff'; g.strokeStyle = 'rgba(255,255,255,0.92)'; g.font = '700 9px SFMono-Regular, Consolas, monospace';
        g.textAlign = 'center'; g.textBaseline = 'middle'; g.shadowColor = 'rgba(0,0,0,0.65)'; g.shadowBlur = 3;
        for (let i = -40; i <= 40; i += 2.5) {
            if (!i) continue;
            const y = off - i * ppd, major = i % 10 === 0, mid = i % 5 === 0, half = major ? 32 : mid ? 18 : 8;
            if (y < -cy - 10 || y > h) continue;
            g.lineWidth = major ? 1.7 : mid ? 1.2 : 0.8;
            g.beginPath(); g.moveTo(-half, y); g.lineTo(-7, y); g.moveTo(7, y); g.lineTo(half, y); g.stroke();
            if (major) { g.fillText(String(Math.abs(i)), -half - 11, y); g.fillText(String(Math.abs(i)), half + 11, y); }
        }
        g.restore();

        // Top and bottom shading (cockpit glass)
        const top = g.createLinearGradient(0, 0, 0, h * 0.42);
        top.addColorStop(0, 'rgba(0,0,0,0.78)'); top.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = top; g.fillRect(0, 0, w, h * 0.42);
        const bot = g.createLinearGradient(0, h, 0, h * 0.5);
        bot.addColorStop(0, 'rgba(0,0,0,0.85)'); bot.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = bot; g.fillRect(0, h * 0.5, w, h * 0.5);

        // Roll scale (fixed ticks, rotating pointer)
        g.save(); g.translate(cx, cy);
        const ra = (h - 22) * 0.46;
        g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 1.4; g.shadowColor = 'rgba(0,0,0,0.7)'; g.shadowBlur = 3;
        g.beginPath(); g.arc(0, 0, ra, -150 * Math.PI / 180, -30 * Math.PI / 180); g.stroke();
        Array.from({ length: 25 }, (_, i) => (i - 12) * 5).forEach((a) => {
            const r = (a - 90) * Math.PI / 180, tl = Math.abs(a) % 30 === 0 ? 10 : a % 10 === 0 ? 7 : 4;
            g.beginPath(); g.moveTo(Math.cos(r) * ra, Math.sin(r) * ra); g.lineTo(Math.cos(r) * (ra - tl), Math.sin(r) * (ra - tl)); g.stroke();
        });
        g.rotate(-roll * Math.PI / 180);
        g.fillStyle = '#fbbf24';
        g.beginPath(); g.moveTo(0, -ra + 1); g.lineTo(-6, -ra + 12); g.lineTo(6, -ra + 12); g.closePath(); g.fill();
        g.restore();

        // Aircraft symbol
        g.shadowColor = 'rgba(0,0,0,0.8)'; g.shadowBlur = 4;
        g.strokeStyle = '#fbbf24'; g.lineWidth = 3; g.lineCap = 'round'; g.lineJoin = 'round';
        g.beginPath(); g.moveTo(cx - 46, cy); g.lineTo(cx - 16, cy); g.lineTo(cx - 16, cy + 7); g.moveTo(cx + 46, cy); g.lineTo(cx + 16, cy); g.lineTo(cx + 16, cy + 7); g.stroke();
        g.fillStyle = '#fbbf24'; g.beginPath(); g.arc(cx, cy, 2.4, 0, 7); g.fill();

        // Speed tape (left) and altitude tape (right): each in its own colour, label and value above the box
        const tape = (side, value, ppu, step, label, color, extra) => {
            const tw = 44, x0 = side === 'l' ? 0 : w - tw, yTop = 22, yBot = h - 30, mid = (yTop + yBot) / 2;
            g.shadowBlur = 0;
            const bg = g.createLinearGradient(0, yTop, 0, yBot);
            bg.addColorStop(0, 'rgba(0,0,0,0)'); bg.addColorStop(0.2, 'rgba(0,0,0,0.5)'); bg.addColorStop(0.8, 'rgba(0,0,0,0.5)'); bg.addColorStop(1, 'rgba(0,0,0,0)');
            g.fillStyle = bg; g.fillRect(x0, yTop, tw, yBot - yTop);
            g.fillStyle = color; g.globalAlpha = 0.55; g.fillRect(side === 'l' ? x0 + tw - 1.5 : x0, yTop + 6, 1.5, yBot - yTop - 12); g.globalAlpha = 1;
            g.save(); g.beginPath(); g.rect(x0, yTop, tw, yBot - yTop); g.clip();
            g.strokeStyle = color; g.fillStyle = color; g.lineWidth = 1; g.font = '700 8px SFMono-Regular, Consolas, monospace';
            g.textAlign = side === 'l' ? 'left' : 'right'; g.textBaseline = 'middle';
            const span = (yBot - yTop) / 2 / ppu, v0 = Math.floor((value - span) / step) * step;
            for (let v = v0; v <= value + span + step; v += step) {
                const y = mid - (v - value) * ppu, major = Math.round(v / step) % 5 === 0;
                const xa = side === 'l' ? x0 + tw : x0, xb = side === 'l' ? xa - (major ? 9 : 5) : xa + (major ? 9 : 5);
                g.beginPath(); g.moveTo(xa, y); g.lineTo(xb, y); g.stroke();
                if (major) g.fillText(String(Math.round(v)), side === 'l' ? x0 + 4 : x0 + tw - 4, y);
            }
            g.restore();
            // Value box with pointer
            const bh = 20, bw = tw + 4, bx = side === 'l' ? x0 : x0 - 4;
            g.fillStyle = 'rgba(3,8,18,0.96)'; g.strokeStyle = color; g.lineWidth = 1.5;
            g.beginPath();
            if (side === 'l') { g.moveTo(bx, mid - bh / 2); g.lineTo(bx + bw - 6, mid - bh / 2); g.lineTo(bx + bw, mid); g.lineTo(bx + bw - 6, mid + bh / 2); g.lineTo(bx, mid + bh / 2); }
            else { g.moveTo(bx + bw, mid - bh / 2); g.lineTo(bx + 6, mid - bh / 2); g.lineTo(bx, mid); g.lineTo(bx + 6, mid + bh / 2); g.lineTo(bx + bw, mid + bh / 2); }
            g.closePath(); g.fill(); g.stroke();
            g.fillStyle = color; g.font = '800 13px SFMono-Regular, Consolas, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
            g.fillText(value >= 100 ? String(Math.round(value)) : value.toFixed(1), bx + bw / 2 + (side === 'l' ? -2 : 2), mid + 0.5);
            // Label chip above the box, climb chip below it (dark backing so they never mix with the scale)
            const chip = (txt, y, col, font) => {
                g.font = font; const cw = Math.min(tw - 2, g.measureText(txt).width + 8);
                g.fillStyle = 'rgba(3,8,18,0.88)'; g.beginPath(); g.roundRect ? g.roundRect(x0 + tw / 2 - cw / 2, y - 6, cw, 12, 6) : g.rect(x0 + tw / 2 - cw / 2, y - 6, cw, 12); g.fill();
                g.fillStyle = col; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, x0 + tw / 2, y + 0.5);
            };
            chip(label, mid - bh / 2 - 11, color, '800 8px system-ui, sans-serif');
            if (extra) chip(extra.text, mid + bh / 2 + 11, extra.color, '800 8px SFMono-Regular, Consolas, monospace');
        };
        const spd = T.as > 0.5 ? T.as : T.gs;
        tape('l', spd || 0, 7, 1, T.as > 0.5 ? 'IAS m/s' : 'GS m/s', '#4ade80');
        tape('r', T.altRel || 0, 3.4, 5, 'ALT m', '#f0abfc', { text: (T.climb >= 0 ? '▲ ' : '▼ ') + Math.abs(T.climb || 0).toFixed(1) + ' m/s', color: T.climb >= 0 ? '#34d399' : '#fb923c' });

        // Heading strip
        const hy = h - 22, hd = ((disp.yaw % 360) + 360) % 360, pxd = 3.2;
        g.shadowBlur = 0; g.fillStyle = 'rgba(2,6,16,0.82)'; g.fillRect(0, hy, w, 22);
        g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, hy); g.lineTo(w, hy); g.stroke();
        g.save(); g.beginPath(); g.rect(0, hy, w, 22); g.clip();
        g.font = '700 8px SFMono-Regular, Consolas, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
        for (let a = Math.floor((hd - w / 2 / pxd) / 5) * 5; a <= hd + w / 2 / pxd + 5; a += 5) {
            const x = cx + (a - hd) * pxd, n = ((a % 360) + 360) % 360, card = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[n];
            g.strokeStyle = 'rgba(255,255,255,0.7)';
            g.beginPath(); g.moveTo(x, hy + 1); g.lineTo(x, hy + (n % 10 === 0 ? 7 : 4)); g.stroke();
            if (card) { g.fillStyle = card === 'N' ? '#f87171' : '#fff'; g.font = '800 9px system-ui, sans-serif'; g.fillText(card, x, hy + 15); }
            else if (n % 30 === 0) { g.fillStyle = '#c3cddc'; g.font = '700 8px SFMono-Regular, Consolas, monospace'; g.fillText(String(n), x, hy + 15); }
        }
        g.restore();
        g.fillStyle = 'rgba(4,10,22,0.95)'; g.strokeStyle = '#fbbf24'; g.lineWidth = 1.2;
        g.beginPath(); g.rect(cx - 17, hy + 2, 34, 15); g.fill(); g.stroke();
        g.fillStyle = '#fbbf24'; g.font = '800 10px SFMono-Regular, Consolas, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(Math.round(hd) % 360).padStart(3, '0') + '°', cx, hy + 10);
        g.restore();

        g.strokeStyle = 'rgba(255,255,255,0.28)'; g.lineWidth = 1;
        g.beginPath(); g.roundRect ? g.roundRect(0.5, 0.5, w - 1, h - 1, 16) : g.rect(0.5, 0.5, w - 1, h - 1); g.stroke();
    }

    // ----------------------------------------------------------------------
    // Static panel builders
    // ----------------------------------------------------------------------
    function buildServoGrid() {
        $('servoGrid').innerHTML = Array.from({ length: 8 }, (_, i) => `
            <div class="servo-card idle" id="svc${i}">
                <div class="servo-dial"><div class="servo-needle" id="svn${i}"></div></div>
                <div class="servo-info">
                    <span class="servo-name">OUT ${i + 1}</span>
                    <div class="servo-metrics"><span><b id="svv${i}">—</b></span></div>
                </div>
            </div>`).join('');
    }
    function buildRcList() {
        $('rcList').innerHTML = Array.from({ length: 8 }, (_, i) => `
            <div class="rc-row"><span>CH${i + 1}</span><div class="rc-track"><div class="rc-fill" id="rcf${i}"></div></div><b id="rcv${i}">—</b></div>`).join('');
    }

    let buildBatteryKey = '';
    function renderBatteries() {
        const ids = Object.keys(T.bats).filter((k) => k !== 'sys' || !Object.keys(T.bats).some((x) => x !== 'sys'));
        const key = ids.join(',');
        if (key !== buildBatteryKey) {
            buildBatteryKey = key;
            const grid = $('batteryGrid');
            if (!ids.length) { grid.innerHTML = '<div class="empty-note">Waiting for battery data…</div>'; return; }
            grid.innerHTML = ids.map((id) => `
                <div class="battery-card ${id === ids[0] ? 'tail-node' : ''}">
                    <div class="battery-card-head"><span class="battery-name">${id === 'sys' ? 'MAIN BATTERY' : 'BATTERY ' + (Number(id) + 1)}</span><span class="battery-dot" id="bd-${id}"></span></div>
                    <div class="battery-metrics">
                        <div class="metric"><span class="metric-lbl">VOLT</span><span class="metric-val" id="bv-${id}">—</span></div>
                        <div class="metric"><span class="metric-lbl">CURR</span><span class="metric-val" id="bi-${id}">—</span></div>
                        <div class="metric"><span class="metric-lbl">USED</span><span class="metric-val" id="bu-${id}">—</span></div>
                        <div class="metric"><span class="metric-lbl">TEMP</span><span class="metric-val" id="bt-${id}">—</span></div>
                    </div>
                    <div class="battery-bar-track"><div class="battery-bar-fill" id="bf-${id}"></div></div>
                </div>`).join('');
        }
        ids.forEach((id) => {
            const b = T.bats[id];
            setText('bv-' + id, b.v != null ? b.v.toFixed(2) + ' V' : '—');
            setText('bi-' + id, b.i != null ? b.i.toFixed(1) + ' A' : '—');
            setText('bu-' + id, b.used != null ? Math.round(b.used) + ' mAh' : '—');
            setText('bt-' + id, b.temp != null ? b.temp.toFixed(0) + '°C' : '—');
            const fill = $('bf-' + id);
            if (fill && b.rem != null) fill.style.width = Math.max(0, Math.min(100, b.rem)) + '%';
            const dot = $('bd-' + id);
            if (dot) dot.classList.toggle('warn', b.rem != null && b.rem < 25);
        });
    }

    let logDirty = true;
    function renderLog() {
        if (!logDirty) return;
        logDirty = false;
        const el = $('statusLog');
        if (!T.texts.length) { el.innerHTML = '<div class="empty-note">No messages yet.</div>'; return; }
        el.innerHTML = T.texts.map((m) => {
            const cls = m.sev <= 3 ? 'err' : m.sev === 4 ? 'warn' : '';
            const t = `${pad2(m.t.getHours())}:${pad2(m.t.getMinutes())}:${pad2(m.t.getSeconds())}`;
            return `<div class="log-line ${cls}"><time>${t}</time><span>${m.text.replace(/</g, '&lt;')}</span></div>`;
        }).join('');
    }

    // ----------------------------------------------------------------------
    // Render loop
    // ----------------------------------------------------------------------
    let lastUi = 0;
    function updateUi(now) {
        const ok = session && T.lastHB && now - T.lastHB < 3000;
        const dot = $('signalDot');
        dot.classList.toggle('off', !session);
        dot.classList.toggle('wait', !!session && !T.lastHB);
        dot.classList.toggle('signal-lost', !!session && !!T.lastHB && !ok);
        let txt = 'OFFLINE';
        if (session && !T.lastHB) txt = session.kind === 'demo' ? 'STARTING DEMO' : 'WAITING FOR HEARTBEAT';
        else if (session && ok) txt = (session.kind === 'demo' ? 'DEMO · ' : 'LIVE · ') + link.mps + ' MSG/S';
        else if (session) txt = 'LINK LOST';
        else if (T.lastHB) txt = 'DISCONNECTED';
        setText('signalText', txt);

        const veh = T.sys == null ? 'NO VEHICLE' : `${Mav.AUTOPILOTS[T.autopilot] || 'AP ' + T.autopilot} · ${Mav.VEHICLE_TYPES[T.type] || 'TYPE ' + T.type} · SYS ${T.sys}`;
        setText('chipVehicle', veh.toUpperCase());
        setText('chipMode', T.mode);
        setText('chipArm', T.armed ? 'ARMED' : 'DISARMED');
        $('chipArm').classList.toggle('armed', T.armed);

        // Flight clock counts while armed
        if (T.armed && T.armedSince != null) T.flightSecs = (now - T.armedSince) / 1000;
        setText('stClock', clock(T.flightSecs));

        const lk = $('stLink');
        setText('stLink', session ? (ok ? 'OK' : T.lastHB ? 'LOST' : '…') : '—');
        lk.classList.toggle('ok', !!ok);
        lk.classList.toggle('bad', !!session && !!T.lastHB && !ok);

        setText('stGps', T.sats == null && !T.fix ? '—' : `${GPS_FIX[T.fix] || T.fix} · ${T.sats ?? '?'} SAT${T.hdop != null ? ' · ' + T.hdop.toFixed(1) : ''}`);
        setHtml('stAlt', `${num(T.altRel)} <small>m</small>`);
        setHtml('stAltMsl', `${num(T.altMsl)} <small>m</small>`);
        setHtml('stGs', `${num(T.gs)} <small>m/s</small>`);
        setHtml('stAs', `${num(T.as)} <small>m/s</small>`);
        setHtml('stVs', `${(T.climb >= 0 ? '+' : '') + num(T.climb)} <small>m/s</small>`);
        setHtml('stThr', `${Math.round(T.thr)} <small>%</small>`);
        const home = T.home && T.lat != null ? haversine(T.home.lat, T.home.lon, T.lat, T.lon) : null;
        setHtml('stHome', home == null ? '—' : `${Math.round(home)} <small>m</small>`);
        setText('stPos', T.lat == null ? '—' : `${T.lat.toFixed(6)}, ${T.lon.toFixed(6)}`);

        setText('rdRoll', num(disp.roll) + '°');
        setText('rdPitch', num(disp.pitch) + '°');
        setText('rdYaw', Math.round(wrap360(disp.yaw)) + '°');
        const hdgShow = T.hdg || T.hdgGpi || wrap360(T.yaw);
        setText('pfd-alt', num(T.altRel));
        setText('pfd-hdg', String(Math.round(hdgShow)).padStart(3, '0'));

        for (let i = 0; i < 8; i++) {
            const v = T.servos[i];
            setText('svv' + i, v ? String(v) : '—');
            const n = $('svn' + i);
            if (n) n.style.transform = `translateX(-50%) rotate(${v ? Math.max(-60, Math.min(60, (v - 1500) / 500 * 60)) : 0}deg)`;
            $('svc' + i).classList.toggle('idle', !v);
            const r = T.rc[i];
            setText('rcv' + i, r ? String(r) : '—');
            const f = $('rcf' + i);
            if (f) f.style.width = r ? Math.max(0, Math.min(100, (r - 1000) / 10)) + '%' : '50%';
        }
        setText('rcRssi', T.rssi != null ? `RSSI ${Math.round(T.rssi / 2.54)}%` : '');

        renderBatteries();
        renderLog();

        setText('tbRate', link.bps > 1024 ? (link.bps / 1024).toFixed(1) + ' kB/s' : link.bps + ' B/s');
        setText('tbMsgs', String(link.mps));
        setText('tbBad', String(parser ? parser.stats.bad : 0));
        if (rec.on) setText('btnRecLbl', 'STOP · ' + clock((now - rec.t0) / 1000));

        if (marker && markerRot) markerRot.style.transform = `rotate(${hdgShow}deg)`;
    }

    function frame(now) {
        requestAnimationFrame(frame);
        disp.roll += (T.roll - disp.roll) * 0.4;
        disp.pitch += (T.pitch - disp.pitch) * 0.4;
        disp.yaw += wrap180(T.yaw - disp.yaw) * 0.4;
        drawPFD(disp.roll, disp.pitch);
        if (three.ready) three.render();
        Studio.frame(now);
        syncFrame();
        Esc.frame(now);
        Health.frame(now);
        if (now - lastUi > 90) { lastUi = now; updateUi(now); }
    }

    // Crystal bezel around the map: the frame is cut by a rounded hole that follows the columns, top bar and toolbar
    let frameKey = '';
    function syncFrame() {
        const box = document.querySelector('.flight-sim-container');
        const fr = $('mapFrame'), win = $('mapWindow');
        if (!box || !fr || !win) return;
        const c = box.getBoundingClientRect();
        const colEdge = (side) => {
            const col = document.querySelector('.' + side + '-column');
            if (!col || col.classList.contains('off')) return 14;
            const r = col.getBoundingClientRect();
            return Math.max(14, side === 'left' ? r.right - c.left + 12 : c.right - r.left + 12);
        };
        const tb = $('toolbar').getBoundingClientRect(), top = document.querySelector('.top-status-bar').getBoundingClientRect();
        const x = Math.round(colEdge('left')), y = Math.round(Math.max(44, top.bottom - c.top + 8));
        const w = Math.round(c.width - x - colEdge('right')), h = Math.round(Math.max(120, tb.top - c.top - 8 - y));
        const key = [c.width, c.height, x, y, w, h].join(',');
        if (key === frameKey) return;
        frameKey = key;
        const rad = 30, W = Math.round(c.width), H = Math.round(c.height);
        const d = `M0 0H${W}V${H}H0Z M${x + rad} ${y}H${x + w - rad}A${rad} ${rad} 0 0 1 ${x + w} ${y + rad}V${y + h - rad}A${rad} ${rad} 0 0 1 ${x + w - rad} ${y + h}H${x + rad}A${rad} ${rad} 0 0 1 ${x} ${y + h - rad}V${y + rad}A${rad} ${rad} 0 0 1 ${x + rad} ${y}Z`;
        const url = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${H}'><path fill-rule='evenodd' d='${d}'/></svg>`)}")`;
        fr.style.webkitMaskImage = fr.style.maskImage = url;
        fr.style.webkitMaskSize = fr.style.maskSize = `${W}px ${H}px`;
        fr.style.webkitMaskRepeat = fr.style.maskRepeat = 'no-repeat';
        Object.assign(win.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
    }

    // 1 Hz bookkeeping: rates, retries
    setInterval(() => {
        link.bps = link.bytes - link.lastBytes; link.lastBytes = link.bytes;
        link.mps = link.count - link.lastCount; link.lastCount = link.count;
        // If the stream never started, ask again a few times
        if (session && session.kind !== 'demo' && T.lastHB) {
            if (performance.now() - T.lastHB > 8000) Logger.linkLost(); else Logger.linkBack();
        }
        if (session && session.kind !== 'demo' && T.sys != null && !T.hasAtt && T.retries < 4 && performance.now() - T.lastHB < 3000) {
            T.retries++;
            requestStreams();
        }
    }, 1000);

    // ----------------------------------------------------------------------
    // Wiring
    // ----------------------------------------------------------------------
    function init() {
        buildServoGrid();
        buildRcList();
        setupMap();
        init3D();
        syncButtons();

        const hasSerial = 'serial' in navigator;
        const setLink = (v) => {
            const udp = v === 'udp';
            $('linkSelect').value = v;
            document.querySelectorAll('#linkTabs button').forEach((b) => b.classList.toggle('on', b.dataset.link === v));
            $('serialFields').hidden = udp; $('udpFields').hidden = !udp;
            $('baudSelect').hidden = udp; $('udpPort').hidden = !udp;
            $('connectBtnStart').textContent = udp ? 'Connect via UDP' : 'Connect via USB / Serial';
            $('connectBtnStart').disabled = !udp && !hasSerial;
            $('serialWarn').hidden = udp || hasSerial;
        };
        setLink('serial');
        document.querySelectorAll('#linkTabs button').forEach((b) => b.addEventListener('click', () => setLink(b.dataset.link)));
        $('linkSelect').addEventListener('change', (e) => setLink(e.target.value));
        $('udpPortStart').addEventListener('input', (e) => { $('udpPort').value = e.target.value; });
        $('udpPort').addEventListener('input', (e) => { $('udpPortStart').value = e.target.value; });

        $('connectBtnStart').addEventListener('click', () => onConnectClick('start'));
        $('demoBtnStart').addEventListener('click', startDemo);
        $('btnConnect').addEventListener('click', () => onConnectClick('bar'));
        $('btnDemo').addEventListener('click', () => (session && session.kind === 'demo' ? disconnect() : startDemo()));
        $('baudSelectStart').addEventListener('change', (e) => { $('baudSelect').value = e.target.value; });
        $('baudSelect').addEventListener('change', (e) => { $('baudSelectStart').value = e.target.value; });
        $('btnRec').addEventListener('click', toggleRec);
        $('btnTlog').addEventListener('click', () => download(`flight-${stamp()}.tlog`, rec.tlog, 'application/octet-stream'));
        $('btnCsv').addEventListener('click', () => download(`flight-${stamp()}.csv`,
            ['t_s,lat,lon,alt_rel_m,alt_msl_m,roll_deg,pitch_deg,yaw_deg,groundspeed,airspeed,climb,throttle_pct,batt_v,batt_a,mode,armed\n' + rec.rows.join('\n')], 'text/csv'));
        $('btnRecenter').addEventListener('click', () => {
            if (map && T.lat != null) { map.easeTo({ center: [T.lon, T.lat], zoom: Math.max(map.getZoom(), 15), duration: 700 }); setFollow(true); }
        });
        $('btnFollow').addEventListener('click', () => setFollow(!follow));
        $('btnInspect').addEventListener('click', () => Studio.toggle());
        $('btnStudio').addEventListener('click', () => Studio.toggle());
        Params.init({
            send,
            target: () => ({ target_system: T.sys, target_component: T.comp || 1 }),
            connected: () => !!session && session.kind !== 'demo' && T.sys != null,
            armed: () => !!T.armed
        });
        $('btnParams').addEventListener('click', () => Params.toggle());
        Logger.init();
        const setCol = (side, on) => {
            document.querySelector('.' + side + '-column').classList.toggle('off', !on);
            $(side === 'left' ? 'toggleLeft' : 'toggleRight').classList.toggle('off', !on);
            try { localStorage.setItem('mav.col.' + side, on ? '1' : '0'); } catch (e) { /* private mode */ }
        };
        ['left', 'right'].forEach((side) => {
            let on = true;
            try { on = localStorage.getItem('mav.col.' + side) !== '0'; } catch (e) { /* ignore */ }
            setCol(side, on);
            $(side === 'left' ? 'toggleLeft' : 'toggleRight').addEventListener('click', () => setCol(side, document.querySelector('.' + side + '-column').classList.contains('off')));
        });
        document.querySelectorAll('.side-column .panel-title').forEach((t) => t.addEventListener('click', () => t.parentElement.classList.toggle('collapsed')));
        const ICONS = {
            'LINK': 'M4 20v-3M9 20v-7M14 20v-11M19 20V4', 'FLIGHT TIME': 'M12 7v5l3 2M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0', 'GPS': 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M12 2v3M12 19v3M2 12h3M19 12h3',
            'ALT (REL)': 'M12 19V5M6 11l6-6 6 6M4 21h16', 'ALT (MSL)': 'M3 20l6-10 4 6 3-4 5 8z', 'GROUND SPD': 'M4 12h13M13 7l5 5-5 5M4 6h6M4 18h6',
            'AIRSPEED': 'M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8', 'CLIMB': 'M8 20V4M4 8l4-4 4 4M16 4v16M12 16l4 4 4-4',
            'THROTTLE': 'M4 18a8 8 0 1 1 16 0M12 18l4-6', 'HOME DIST': 'M3 11l9-8 9 8M5 10v10h14V10', 'POSITION': 'M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12zM12 6.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5'
        };
        document.querySelectorAll('.stat-row-lbl').forEach((l) => {
            const d = ICONS[l.textContent.trim()];
            if (d) l.insertAdjacentHTML('afterbegin', `<svg class="st-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`);
        });
        const bindSection = (btnId, mod, panelId, side) => $(btnId).addEventListener('click', () => {
            const on = mod.toggle();
            $(btnId).classList.toggle('active', on);
            if (on) { setCol(side, true); $(panelId).scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
        });
        bindSection('btnEsc', Esc, 'escPanel', 'left');
        bindSection('btnHealth', Health, 'healthPanel', 'right');

        if (hasSerial) {
            navigator.serial.addEventListener('disconnect', () => { if (session && session.kind === 'serial') disconnect(); });
        }
        window.addEventListener('beforeunload', () => {
            if (!session) return;
            if (session.kind === 'demo') clearInterval(session.timer);
            else if (session.kind === 'udp') { session.closing = true; session.ws.close(); }
        });

        requestAnimationFrame(frame);
    }

    init();
})();
