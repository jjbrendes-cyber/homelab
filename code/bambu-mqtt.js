// From 0ne1, my private home hub. Published on its own as an example.
// A tiny MQTT 3.1.1 client for Bambu Lab printers on the home network
// (MQTT over TLS, port 8883). Status only: it never sends print commands.

import tls from 'node:tls';
import { readFileSync } from 'node:fs';

// Bambu Lab printers (P1S, X1, A1) on your home network. The printer runs a
// small MQTT server on port 8883: we sign in as "bblp" with the printer's
// access code and listen to its status reports. Read-only: 0ne1 never sends
// print, stop or move commands, only "send me everything" (pushall).
//
// The access code is read at run time from Bambu Studio's own settings on
// this PC, so it isn't copied anywhere and never goes to an AI.

// ---------- tiny MQTT 3.1.1 ----------
function remLen(n) {
  const out = [];
  do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 128; out.push(b); } while (n > 0);
  return Buffer.from(out);
}
const mstr = (s) => { const b = Buffer.from(s, 'utf8'); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]); };
const packet = (type, body) => Buffer.concat([Buffer.from([type]), remLen(body.length), body]);

export function mqttConnect(clientId, user, pass, keepAlive = 60) {
  const ka = Buffer.alloc(2); ka.writeUInt16BE(keepAlive);
  return packet(0x10, Buffer.concat([mstr('MQTT'), Buffer.from([4, 0xc2]), ka, mstr(clientId), mstr(user), mstr(pass)]));
}
export function mqttSubscribe(id, topic) {
  const pid = Buffer.alloc(2); pid.writeUInt16BE(id);
  return packet(0x82, Buffer.concat([pid, mstr(topic), Buffer.from([0])]));
}
export const mqttPublish = (topic, payload) => packet(0x30, Buffer.concat([mstr(topic), Buffer.from(payload)]));
export const mqttPing = () => Buffer.from([0xc0, 0]);

// Splits a byte stream into whole packets. Returns { packets, rest }.
export function mqttRead(buf) {
  const packets = [];
  let i = 0;
  while (i + 2 <= buf.length) {
    let len = 0, mult = 1, j = i + 1, b;
    do { if (j >= buf.length) return { packets, rest: buf.subarray(i) }; b = buf[j++]; len += (b & 127) * mult; mult *= 128; } while (b & 128);
    if (j + len > buf.length) break;
    const type = buf[i] >> 4;
    const body = buf.subarray(j, j + len);
    if (type === 3) {
      const tl = body.readUInt16BE(0);
      const qos = (buf[i] >> 1) & 3;
      const start = 2 + tl + (qos ? 2 : 0);
      packets.push({ type: 'publish', topic: body.toString('utf8', 2, 2 + tl), payload: body.subarray(start) });
    } else if (type === 2) packets.push({ type: 'connack', code: body[1] });
    else packets.push({ type: ['', '', '', '', 'puback', '', '', '', '', 'suback', '', '', '', 'pingresp'][type] || `t${type}` });
    i = j + len;
  }
  return { packets, rest: buf.subarray(i) };
}

// ---------- what the printer says ----------
const STATES = { IDLE: 'Idle', PREPARE: 'Getting ready', RUNNING: 'Printing', PAUSE: 'Paused', FINISH: 'Finished', FAILED: 'Failed', SLICING: 'Slicing' };

export function fromBambu(p = {}) {
  const raw = p.gcode_state || 'IDLE';
  const printing = raw === 'RUNNING' || raw === 'PREPARE' || raw === 'PAUSE';
  return {
    state: STATES[raw] || raw,
    printing,
    file: p.subtask_name || p.gcode_file || null,
    progressPct: printing || raw === 'FINISH' ? (p.mc_percent ?? null) : null,
    minutesLeft: printing ? (p.mc_remaining_time ?? null) : null,
    layer: p.total_layer_num ? `${p.layer_num ?? 0} of ${p.total_layer_num}` : null,
    nozzleC: p.nozzle_temper ?? null,
    bedC: p.bed_temper ?? null,
    error: p.print_error ? `Printer error ${Number(p.print_error).toString(16).toUpperCase()}` : null,
  };
}

// Reads the access code Bambu Studio saved for this printer.
export function accessCodeFromStudio(file, serial) {
  const raw = readFileSync(file, 'utf8').replace(/^#.*$/gm, '');
  const j = JSON.parse(raw);
  return j.access_code?.[serial] || j.user_access_code?.[serial] || null;
}

// ---------- one live connection per printer ----------
export class BambuLink {
  constructor(cfg, { connect = tls.connect, now = () => Date.now() } = {}) {
    this.cfg = cfg;
    this.connectImpl = connect;
    this.now = now;
    this.state = {};
    this.lastAt = 0;
    this.sock = null;
    this.problem = null;
  }

  code() {
    if (this.cfg.accessCode) return this.cfg.accessCode;
    if (this.cfg.accessCodeFrom) return accessCodeFromStudio(this.cfg.accessCodeFrom, this.cfg.serial);
    return null;
  }

  start() {
    if (this.sock || this.retryTimer) return;
    let pass;
    try { pass = this.code(); } catch { pass = null; }
    if (!this.cfg.ip || !this.cfg.serial || !pass) { this.problem = 'Missing the printer address, serial or access code'; return; }
    const sock = this.connectImpl({ host: this.cfg.ip, port: 8883, rejectUnauthorized: false, servername: this.cfg.serial });
    this.sock = sock;
    let buf = Buffer.alloc(0);
    const report = `device/${this.cfg.serial}/report`;
    sock.on('secureConnect', () => sock.write(mqttConnect(`0ne1-${process.pid}`, 'bblp', pass)));
    sock.on('data', (d) => {
      const r = mqttRead(Buffer.concat([buf, d]));
      buf = r.rest;
      for (const p of r.packets) {
        if (p.type === 'connack') {
          if (p.code !== 0) { this.problem = 'The printer turned down the access code'; sock.destroy(); return; }
          this.problem = null;
          sock.write(mqttSubscribe(1, report));
          sock.write(mqttPublish(`device/${this.cfg.serial}/request`, JSON.stringify({ pushing: { sequence_id: '0', command: 'pushall' } })));
          this.ping = setInterval(() => sock.write(mqttPing()), 30000);
          this.ping.unref?.();
        }
        if (p.type === 'publish' && p.topic === report) {
          try {
            const m = JSON.parse(p.payload.toString('utf8'));
            if (m.print) { this.state = { ...this.state, ...m.print }; this.lastAt = this.now(); }
          } catch { /* not JSON */ }
        }
      }
    });
    const down = (e) => {
      if (e?.message && !this.problem) this.problem = `Can't reach it (${e.code || e.message})`;
      clearInterval(this.ping);
      if (this.sock === sock) this.sock = null;
      if (!this.stopped) { this.retryTimer = setTimeout(() => { this.retryTimer = null; this.start(); }, 15000); this.retryTimer.unref?.(); }
    };
    sock.on('error', down);
    sock.on('close', () => down());
  }

  stop() { this.stopped = true; clearTimeout(this.retryTimer); clearInterval(this.ping); this.sock?.destroy(); }

  status() {
    this.start();
    const fresh = this.lastAt && this.now() - this.lastAt < 5 * 60000;
    if (!fresh) return { name: this.cfg.name, online: false, state: this.problem || 'Connecting to the printer...' };
    return { name: this.cfg.name, online: true, ...fromBambu(this.state) };
  }
}

const links = new Map();
export function bambuStatus(cfg) {
  const key = `${cfg.ip}|${cfg.serial}`;
  if (!links.has(key)) links.set(key, new BambuLink(cfg));
  return links.get(key).status();
}
