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
        if (firstTime) requestStreams();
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
        if (!session || session.kind !== 'serial') return;
        try { session.writer.write(Mav.pack(name, values)).catch(() => {}); } catch (e) { /* port closing */ }
    }
    function sendGcsHeartbeat() {
        send('HEARTBEAT', { type: 6, autopilot: 8, base_mode: 0, custom_mode: 0, system_status: 4, mavlink_version: 3 });
    }
    function requestStreams() {
        if (!session || session.kind !== 'serial' || T.sys == null) return;
        T.requested++;
        const tgt = { target_system: T.sys, target_component: T.comp || 1 };
        [[10, 20], [6, 5], [2, 3], [3, 5], [11, 5], [12, 2], [1, 2]].forEach(([id, rate]) =>
            send('REQUEST_DATA_STREAM', { ...tgt, req_stream_id: id, req_message_rate: rate, start_stop: 1 }));
        // MAV_CMD_SET_MESSAGE_INTERVAL: only changes telemetry rates
        [[30, 50000], [33, 200000], [74, 200000], [1, 500000], [24, 500000], [36, 200000], [65, 200000], [147, 1000000], [242, 5000000]].forEach(([mid, us]) =>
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
            if (session === s) { session = null; syncButtons(); }
        }
    }

    async function disconnect() {
        const s = session;
        if (!s) return;
        if (s.kind === 'demo') { clearInterval(s.timer); session = null; syncButtons(); return; }
        s.closing = true;
        try { await s.reader.cancel(); } catch (e) { /* ignore */ }
    }

    function showError(text) {
        const el = $('connectError');
        el.textContent = text;
        el.hidden = false;
        $('connectLayer').classList.remove('fade-out');
    }

    async function onConnectClick(baudSelectId) {
        if (session) { await disconnect(); return; }
        try {
            await connectSerial(parseInt($(baudSelectId).value, 10) || 115200);
        } catch (e) {
            if (e && e.name === 'NotFoundError') return; // user dismissed the port picker
            showError(e.message || String(e));
        }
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
        $('btnConnect').classList.toggle('live', live && session.kind === 'serial');
        $('btnConnectLbl').textContent = live && session.kind === 'serial' ? 'Disconnect' : 'Connect';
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
    const three = { ready: false };
    // VTOL5M.glb is Z-up with its long axis on +Y: tip Z-up onto Y-up and the long axis onto forward (-Z)
    const MODEL_BASE = [-Math.PI / 2, 0, 0, 'XYZ'];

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
        if (!window.THREE) { $('att3dFallback').style.display = 'grid'; return; }
        let renderer;
        try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
        catch (e) { $('att3dFallback').style.display = 'grid'; return; }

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
            new THREE.GLTFLoader().load('../3dmodels/vtol/VTOL5M.glb', (g) => {
                const m = g.scene;
                m.rotation.set(MODEL_BASE[0], MODEL_BASE[1], MODEL_BASE[2], MODEL_BASE[3]);
                m.traverse((c) => {
                    if (!c.isMesh) return;
                    c.material = new THREE.MeshBasicMaterial({ color: 0x0c3552, transparent: true, opacity: 0.7, side: THREE.DoubleSide });
                    c.add(new THREE.LineSegments(new THREE.EdgesGeometry(c.geometry, 24), new THREE.LineBasicMaterial({ color: 0x8fe6ff })));
                });
                m.updateMatrixWorld(true);
                const box = new THREE.Box3().setFromObject(m);
                const size = box.getSize(new THREE.Vector3());
                const ctr = box.getCenter(new THREE.Vector3());
                const k = 3.0 / Math.max(size.x, size.y, size.z);
                m.scale.setScalar(k);
                m.position.copy(ctr).multiplyScalar(-k);
                pivot.remove(fb);
                pivot.add(m);
            }, undefined, () => { /* keep the primitive aircraft */ });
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
        const ctx = canvas.getContext('2d');
        const w = canvas.width, h = canvas.height, s = w / 180;
        ctx.clearRect(0, 0, w, h);
        ctx.save();
        const radius = Math.min(w, h) * 0.48;
        ctx.beginPath(); ctx.arc(w / 2, h / 2, radius, 0, Math.PI * 2); ctx.clip();

        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.rotate(-roll * Math.PI / 180);
        const ppd = 4 * s, off = pitch * ppd;
        ctx.fillStyle = '#1e40af'; ctx.fillRect(-w * 2, -h * 4 + off, w * 4, h * 4);
        ctx.fillStyle = '#451a03'; ctx.fillRect(-w * 2, off, w * 4, h * 4);
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * s;
        ctx.beginPath(); ctx.moveTo(-w, off); ctx.lineTo(w, off); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.font = `bold ${Math.max(8, 11 * s)}px Arial, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        for (let i = -30; i <= 30; i += 5) {
            if (i === 0) continue;
            const y = off - i * ppd;
            if (y < -h / 2 || y > h / 2) continue;
            const bw = (i % 10 === 0 ? 50 : 25) * s;
            ctx.lineWidth = (i % 10 === 0 ? 2 : 1) * s;
            ctx.beginPath();
            ctx.moveTo(-bw, y); ctx.lineTo(-10 * s, y); ctx.moveTo(10 * s, y); ctx.lineTo(bw, y);
            ctx.stroke();
            if (i % 10 === 0) {
                ctx.fillText(String(Math.abs(i)), -bw - 14 * s, y);
                ctx.fillText(String(Math.abs(i)), bw + 14 * s, y);
            }
        }
        ctx.restore();

        ctx.save();
        ctx.translate(w / 2, h / 2);
        const ra = radius * 0.85;
        ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 2 * s;
        ctx.beginPath(); ctx.arc(0, 0, ra, -150 * Math.PI / 180, -30 * Math.PI / 180); ctx.stroke();
        [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60].forEach((a) => {
            const r = (a - 90) * Math.PI / 180;
            const tl = (Math.abs(a) % 30 === 0 || a === 0 ? 10 : 6) * s;
            ctx.beginPath();
            ctx.moveTo(Math.cos(r) * ra, Math.sin(r) * ra);
            ctx.lineTo(Math.cos(r) * (ra - tl), Math.sin(r) * (ra - tl));
            ctx.stroke();
        });
        ctx.rotate(-roll * Math.PI / 180);
        ctx.fillStyle = '#e11d48';
        ctx.beginPath(); ctx.moveTo(0, -ra + 2 * s); ctx.lineTo(-7 * s, -ra + 14 * s); ctx.lineTo(7 * s, -ra + 14 * s); ctx.closePath(); ctx.fill();
        ctx.restore();

        ctx.strokeStyle = '#f43f5e'; ctx.lineWidth = 3.5 * s;
        ctx.beginPath();
        ctx.moveTo(w / 2 - 40 * s, h / 2); ctx.lineTo(w / 2 - 15 * s, h / 2); ctx.lineTo(w / 2 - 15 * s, h / 2 + 8 * s);
        ctx.moveTo(w / 2 + 40 * s, h / 2); ctx.lineTo(w / 2 + 15 * s, h / 2); ctx.lineTo(w / 2 + 15 * s, h / 2 + 8 * s);
        ctx.moveTo(w / 2 - 2 * s, h / 2); ctx.lineTo(w / 2 + 2 * s, h / 2);
        ctx.moveTo(w / 2, h / 2 - 2 * s); ctx.lineTo(w / 2, h / 2 + 2 * s);
        ctx.stroke();
        ctx.restore();

        ctx.strokeStyle = '#475569'; ctx.lineWidth = 4 * s;
        ctx.beginPath(); ctx.arc(w / 2, h / 2, radius, 0, Math.PI * 2); ctx.stroke();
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
        if (now - lastUi > 90) { lastUi = now; updateUi(now); }
    }

    // 1 Hz bookkeeping: rates, retries
    setInterval(() => {
        link.bps = link.bytes - link.lastBytes; link.lastBytes = link.bytes;
        link.mps = link.count - link.lastCount; link.lastCount = link.count;
        // If the stream never started, ask again a few times
        if (session && session.kind === 'serial' && T.sys != null && !T.hasAtt && T.retries < 4 && performance.now() - T.lastHB < 3000) {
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
        if (!hasSerial) { $('serialWarn').hidden = false; $('connectBtnStart').disabled = true; }

        $('connectBtnStart').addEventListener('click', () => onConnectClick('baudSelectStart'));
        $('demoBtnStart').addEventListener('click', startDemo);
        $('btnConnect').addEventListener('click', () => onConnectClick('baudSelect'));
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
            connected: () => !!session && session.kind === 'serial' && T.sys != null,
            armed: () => !!T.armed
        });
        $('btnParams').addEventListener('click', () => Params.toggle());

        if (hasSerial) {
            navigator.serial.addEventListener('disconnect', () => { if (session && session.kind === 'serial') disconnect(); });
        }
        window.addEventListener('beforeunload', () => { if (session && session.kind === 'demo') clearInterval(session.timer); });

        requestAnimationFrame(frame);
    }

    init();
})();
