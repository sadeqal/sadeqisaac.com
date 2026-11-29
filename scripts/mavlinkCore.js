// ==========================================================================
// MAVLink core: v1/v2 framing, X.25 CRC check, generic decode/encode driven by
// the generated message table (mavlinkDefs.js). No dependencies, no backend.
// ==========================================================================
(function (root) {
    'use strict';

    const SIZES = { uint8_t: 1, int8_t: 1, char: 1, uint16_t: 2, int16_t: 2, uint32_t: 4, int32_t: 4, uint64_t: 8, int64_t: 8, float: 4, double: 8 };

    const BY_ID = new Map();
    const BY_NAME = new Map();
    for (const [id, name, crc, fields] of root.MAVLINK_DEFS) {
        let size = 0;
        const fs = fields.map(([fname, type, arr, unit]) => {
            const f = { name: fname, type, count: arr || 0, off: size, unit: unit || '' };
            size += SIZES[type] * (arr || 1);
            return f;
        });
        const def = { id, name, crc, fields: fs, size };
        BY_ID.set(id, def);
        BY_NAME.set(name, def);
    }

    // X.25 / MCRF4XX checksum used by MAVLink
    function crcAccumulate(crc, byte) {
        let tmp = byte ^ (crc & 0xFF);
        tmp = (tmp ^ (tmp << 4)) & 0xFF;
        return ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xFFFF;
    }
    function crcOf(buf, start, end, extra) {
        let crc = 0xFFFF;
        for (let i = start; i < end; i++) crc = crcAccumulate(crc, buf[i]);
        return crcAccumulate(crc, extra);
    }

    function readField(view, f, base) {
        const read = (off) => {
            switch (f.type) {
                case 'uint8_t': case 'char': return view.getUint8(off);
                case 'int8_t': return view.getInt8(off);
                case 'uint16_t': return view.getUint16(off, true);
                case 'int16_t': return view.getInt16(off, true);
                case 'uint32_t': return view.getUint32(off, true);
                case 'int32_t': return view.getInt32(off, true);
                case 'uint64_t': return Number(view.getBigUint64(off, true));
                case 'int64_t': return Number(view.getBigInt64(off, true));
                case 'float': return view.getFloat32(off, true);
                case 'double': return view.getFloat64(off, true);
            }
            return 0;
        };
        const sz = SIZES[f.type];
        if (!f.count) return read(base + f.off);
        if (f.type === 'char') {
            let s = '';
            for (let i = 0; i < f.count; i++) {
                const c = view.getUint8(base + f.off + i);
                if (c === 0) break;
                s += String.fromCharCode(c);
            }
            return s;
        }
        const arr = new Array(f.count);
        for (let i = 0; i < f.count; i++) arr[i] = read(base + f.off + i * sz);
        return arr;
    }

    function decode(def, payload) {
        // v2 drops trailing zero bytes: pad back to the full size
        const full = new Uint8Array(def.size);
        full.set(payload.subarray(0, Math.min(payload.length, def.size)));
        const view = new DataView(full.buffer);
        const out = {};
        for (const f of def.fields) out[f.name] = readField(view, f, 0);
        return out;
    }

    class Parser {
        constructor(onMessage) {
            this.onMessage = onMessage;
            this.buf = new Uint8Array(0);
            this.stats = { good: 0, bad: 0, unknown: 0, bytes: 0 };
        }

        push(chunk) {
            this.stats.bytes += chunk.length;
            const b = new Uint8Array(this.buf.length + chunk.length);
            b.set(this.buf);
            b.set(chunk, this.buf.length);

            let i = 0;
            while (i < b.length) {
                const stx = b[i];
                if (stx !== 0xFD && stx !== 0xFE) { i++; continue; }
                const v2 = stx === 0xFD;
                const hdr = v2 ? 10 : 6;
                if (b.length - i < hdr) break;
                const len = b[i + 1];
                const signed = v2 && (b[i + 2] & 1);
                const total = hdr + len + 2 + (signed ? 13 : 0);
                if (b.length - i < total) break;

                const msgId = v2 ? (b[i + 7] | (b[i + 8] << 8) | (b[i + 9] << 16)) : b[i + 5];
                const def = BY_ID.get(msgId);
                const crcPos = i + hdr + len;
                const rxCrc = b[crcPos] | (b[crcPos + 1] << 8);

                if (!def) {
                    // Unknown id: cannot verify, skip the byte and resync
                    this.stats.unknown++;
                    i++;
                    continue;
                }
                if (crcOf(b, i + 1, crcPos, def.crc) !== rxCrc) {
                    this.stats.bad++;
                    i++;
                    continue;
                }

                const payload = b.subarray(i + hdr, i + hdr + len);
                const msg = {
                    id: msgId,
                    name: def.name,
                    v2,
                    seq: v2 ? b[i + 4] : b[i + 2],
                    sys: v2 ? b[i + 5] : b[i + 3],
                    comp: v2 ? b[i + 6] : b[i + 4],
                    fields: decode(def, payload),
                    raw: b.slice(i, i + total)
                };
                this.stats.good++;
                this.onMessage(msg);
                i += total;
            }
            this.buf = b.slice(i);
            if (this.buf.length > 4096) this.buf = this.buf.slice(-512);
        }
    }

    function writeField(view, f, off, v) {
        switch (f.type) {
            case 'uint8_t': case 'char': view.setUint8(off, v); break;
            case 'int8_t': view.setInt8(off, v); break;
            case 'uint16_t': view.setUint16(off, v, true); break;
            case 'int16_t': view.setInt16(off, v, true); break;
            case 'uint32_t': view.setUint32(off, v >>> 0, true); break;
            case 'int32_t': view.setInt32(off, v, true); break;
            case 'uint64_t': view.setBigUint64(off, BigInt(Math.round(v)), true); break;
            case 'int64_t': view.setBigInt64(off, BigInt(Math.round(v)), true); break;
            case 'float': view.setFloat32(off, v, true); break;
            case 'double': view.setFloat64(off, v, true); break;
        }
    }

    let txSeq = 0;
    // Builds a MAVLink 2 frame (untruncated payload)
    function pack(name, values, opts) {
        const def = BY_NAME.get(name);
        if (!def) throw new Error('Unknown MAVLink message: ' + name);
        const o = Object.assign({ sys: 255, comp: 190 }, opts);
        const out = new Uint8Array(10 + def.size + 2);
        const view = new DataView(out.buffer);
        out[0] = 0xFD;
        out[1] = def.size;
        out[4] = txSeq++ & 0xFF;
        out[5] = o.sys;
        out[6] = o.comp;
        out[7] = def.id & 0xFF;
        out[8] = (def.id >> 8) & 0xFF;
        out[9] = (def.id >> 16) & 0xFF;
        for (const f of def.fields) {
            const v = values[f.name];
            if (v === undefined) continue;
            if (f.count) {
                if (f.type === 'char') {
                    for (let i = 0; i < f.count; i++) view.setUint8(10 + f.off + i, i < v.length ? v.charCodeAt(i) : 0);
                } else {
                    for (let i = 0; i < f.count && i < v.length; i++) writeField(view, f, 10 + f.off + i * SIZES[f.type], v[i]);
                }
            } else {
                writeField(view, f, 10 + f.off, v);
            }
        }
        const crc = crcOf(out, 1, 10 + def.size, def.crc);
        out[10 + def.size] = crc & 0xFF;
        out[11 + def.size] = crc >> 8;
        return out;
    }

    // ----- Vehicle metadata -----------------------------------------------------------------
    const PLANE_MODES = { 0: 'MANUAL', 1: 'CIRCLE', 2: 'STABILIZE', 3: 'TRAINING', 4: 'ACRO', 5: 'FBWA', 6: 'FBWB', 7: 'CRUISE', 8: 'AUTOTUNE', 10: 'AUTO', 11: 'RTL', 12: 'LOITER', 13: 'TAKEOFF', 14: 'AVOID_ADSB', 15: 'GUIDED', 17: 'QSTABILIZE', 18: 'QHOVER', 19: 'QLOITER', 20: 'QLAND', 21: 'QRTL', 22: 'QAUTOTUNE', 23: 'QACRO', 24: 'THERMAL', 25: 'LOITER→QLAND' };
    const COPTER_MODES = { 0: 'STABILIZE', 1: 'ACRO', 2: 'ALT_HOLD', 3: 'AUTO', 4: 'GUIDED', 5: 'LOITER', 6: 'RTL', 7: 'CIRCLE', 9: 'LAND', 11: 'DRIFT', 13: 'SPORT', 14: 'FLIP', 15: 'AUTOTUNE', 16: 'POSHOLD', 17: 'BRAKE', 18: 'THROW', 19: 'AVOID_ADSB', 20: 'GUIDED_NOGPS', 21: 'SMART_RTL', 22: 'FLOWHOLD', 23: 'FOLLOW', 24: 'ZIGZAG', 25: 'SYSTEMID', 26: 'AUTOROTATE', 27: 'AUTO_RTL' };
    const ROVER_MODES = { 0: 'MANUAL', 1: 'ACRO', 3: 'STEERING', 4: 'HOLD', 5: 'LOITER', 6: 'FOLLOW', 7: 'SIMPLE', 10: 'AUTO', 11: 'RTL', 12: 'SMART_RTL', 15: 'GUIDED' };
    const PX4_MAIN = { 1: 'MANUAL', 2: 'ALTCTL', 3: 'POSCTL', 5: 'ACRO', 6: 'OFFBOARD', 7: 'STABILIZED', 8: 'RATTITUDE' };
    const PX4_AUTO = { 2: 'READY', 3: 'TAKEOFF', 4: 'LOITER', 5: 'MISSION', 6: 'RTL', 7: 'LAND' };

    const VEHICLE_TYPES = { 0: 'Generic', 1: 'Fixed wing', 2: 'Quadrotor', 3: 'Coaxial', 4: 'Helicopter', 10: 'Rover', 11: 'Boat', 12: 'Submarine', 13: 'Hexarotor', 14: 'Octorotor', 15: 'Tricopter', 19: 'VTOL duo', 20: 'VTOL quad', 21: 'VTOL tilt', 22: 'VTOL fixed-rotor' };
    const AUTOPILOTS = { 0: 'Generic', 3: 'ArduPilot', 4: 'OpenPilot', 12: 'PX4' };

    function modeName(type, autopilot, custom) {
        if (autopilot === 12) {
            const main = (custom >> 16) & 0xFF, sub = (custom >> 24) & 0xFF;
            if (main === 4) return 'AUTO · ' + (PX4_AUTO[sub] || sub);
            return PX4_MAIN[main] || 'MODE ' + main;
        }
        const plane = type === 1 || (type >= 19 && type <= 22);
        const rover = type === 10 || type === 11;
        const table = plane ? PLANE_MODES : rover ? ROVER_MODES : COPTER_MODES;
        return table[custom] || 'MODE ' + custom;
    }

    root.Mav = { Parser, pack, decode, defByName: (n) => BY_NAME.get(n), defById: (i) => BY_ID.get(i), modeName, VEHICLE_TYPES, AUTOPILOTS };
})(typeof window !== 'undefined' ? window : globalThis);
