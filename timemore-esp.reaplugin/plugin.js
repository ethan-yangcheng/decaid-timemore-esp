/* SPDX-License-Identifier: GPL-3.0-or-later
 * TES015 implementation from public TIMEMORE protocol and owner-approved captures.
 * No Dot consumer-plugin source is used. Extra ESP fields never enter Scale.publish.
 */
function createPlugin(host) {
  const ID = "timemore-esp.reaplugin";
  const SERVICE = "0000fff0-0000-1000-8000-00805f9b34fb";
  const NOTIFY = "0000fff1-0000-1000-8000-00805f9b34fb";
  const WRITE = "0000fff2-0000-1000-8000-00805f9b34fb";
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const devices = new Map();
  const pending = new Map();
  let requestId = 0, recordId = 0, history = [], loaded = false, dirty = false;
  let policy = "decaid", storageError = null, unloaded = false;

  function crc(bytes) {
    let value = 65535;
    for (const byte of bytes) {
      value ^= byte;
      for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xa001 : value >>> 1;
    }
    return value;
  }
  function encode(bytes) { return btoa(bytes.map(x => String.fromCharCode(x)).join("")); }
  function decode(value) {
    if (typeof value !== "string" || value.length % 4 || value.length > 24000 ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return [];
    const bytes = [];
    for (let i = 0; i < value.length; i += 4) {
      const a = alphabet.indexOf(value[i]), b = alphabet.indexOf(value[i + 1]);
      const c = alphabet.indexOf(value[i + 2]), d = alphabet.indexOf(value[i + 3]);
      bytes.push((a << 2) | (b >> 4));
      if (c >= 0) bytes.push(((b & 15) << 4) | (c >> 2));
      if (d >= 0) bytes.push(((c & 3) << 6) | d);
    }
    return bytes;
  }
  function packet(opcode, command, payload) {
    payload = payload || [];
    const bytes = [165, 90, opcode, command, payload.length >>> 8, payload.length & 255].concat(payload);
    const tail = crc(bytes);
    return encode(bytes.concat([tail >>> 8, tail & 255]));
  }
  function u16(a, i) { return a[i] * 256 + a[i + 1]; }
  function i32(a, i) { return (a[i] << 24) | (a[i + 1] << 16) | (a[i + 2] << 8) | a[i + 3]; }
  function now() { return new Date().toISOString(); }
  function fault(code, message) { const error = new Error(message); error.code = code; return error; }
  function serializable(value) { return JSON.parse(JSON.stringify(value)); }

  function store(type, data) {
    if (host.storageVersion !== 2) {
      return Promise.reject(new Error("Confirmed history persistence needs Decaid storage protocol 2"));
    }
    const id = requestId++;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { pending.delete(id); reject(new Error("Storage response timeout")); }, 5500);
      pending.set(id, {resolve, reject, timeout});
      try { host.storage({type, key: "history", version: 2, requestId: id, ...(type === "write" ? {data} : {})}); }
      catch (error) { clearTimeout(timeout); pending.delete(id); reject(error); }
    });
  }
  let saving = false;
  async function persist() {
    if (!loaded || saving || unloaded || !dirty) return;
    saving = true;
    try {
      while (dirty && !unloaded) {
        dirty = false;
        await store("write", serializable(history));
        storageError = null;
      }
    } catch (error) { storageError = String(error.message || error); }
    finally { saving = false; }
  }
  function finish(state) {
    if (!state.cycle || state.cycle.saved || state.cycle.penetrationSeconds === null) return;
    const item = {id: state.id + ":" + state.cycle.startedAt + ":" + recordId++,
      deviceId: state.id, startedAt: state.cycle.startedAt, endedAt: now(),
      penetrationSeconds: state.cycle.penetrationSeconds,
      brewSeconds: state.brewSeconds, weightGrams: state.weight,
      timerControl: policy, source: "scale", shotId: null};
    state.cycle.saved = true;
    state.lastCompleted = item;
    history.push(item);
    history = history.slice(-100);
    dirty = true;
    persist();
  }
  function makeState(id, session) {
    return {id, session, connected: true, retired: false, buffer: [], timer: null,
      mode: null, phase: null, penetrationState: null, penetrationSeconds: null,
      weight: null, flow: null, brewSeconds: 0, battery: null, unit: null, unitReady: false,
      notifications: 0, crcErrors: 0, overload: false, lastDataAt: null,
      cycle: null, lastCompleted: null, finalPending: false, rejectReady: null};
  }
  function retire(state) {
    if (!state || state.retired) return;
    state.retired = true; state.connected = false; clearTimeout(state.timer);
    state.buffer = [];
    if (state.rejectReady) state.rejectReady(fault("link_lost", "ESP disconnected before valid weight"));
  }
  function frames(state, incoming) {
    state.buffer = state.buffer.concat(incoming);
    const result = [];
    while (state.buffer.length >= 2) {
      let start = -1;
      for (let i = 0; i < state.buffer.length - 1; i++) {
        if (state.buffer[i] === 165 && state.buffer[i + 1] === 90) { start = i; break; }
      }
      if (start < 0) { state.buffer = state.buffer.slice(-1)[0] === 165 ? [165] : []; break; }
      if (start) state.buffer.splice(0, start);
      if (state.buffer.length < 6) break;
      const size = u16(state.buffer, 4);
      if (size > 256) { state.buffer.shift(); continue; }
      if (state.buffer.length < size + 8) break;
      const bytes = state.buffer.slice(0, size + 8);
      if (crc(bytes.slice(0, -2)) !== u16(bytes, bytes.length - 2)) {
        state.crcErrors++; state.buffer.shift(); continue;
      }
      state.buffer.splice(0, size + 8);
      result.push({opcode: bytes[2], command: bytes[3], payload: bytes.slice(6, -2)});
    }
    return result;
  }
  function modeName(value) { return value === 1 ? "standard" : value === 3 ? "espresso" : "unknown"; }
  function snapshot(state) {
    return {deviceId: state.id, connected: state.connected, mode: modeName(state.mode),
      modeRaw: state.mode, phaseRaw: state.phase, weightGrams: state.weight,
      flowGramsPerSecond: state.flow, brewSeconds: state.brewSeconds, battery: state.battery,
      penetrationStateRaw: state.penetrationState, penetrationSeconds: state.penetrationSeconds,
      lastCompleted: state.lastCompleted, lastDataAt: state.lastDataAt,
      notificationCount: state.notifications, crcErrors: state.crcErrors, overload: state.overload};
  }
  function apply(state, frame) {
    const a = frame.payload, command = frame.command;
    if (frame.opcode !== 1 && frame.opcode !== 2) return false;
    if (command === 5 && a.length === 2 && a[1] <= 100) state.battery = a[1];
    if (command === 6 && a.length === 1) state.unit = a[0];
    if (command === 8 && a.length === 6) {
      state.mode = a[0]; state.phase = a[1];
      if (a[0] === 3 && a[1] === 5) state.finalPending = true;
      if (a[0] === 3 && a[1] === 0) {
        finish(state);
        state.penetrationSeconds = null; state.penetrationState = null;
      }
    }
    if (command === 9 && a.length === 3) {
      state.penetrationState = a[0]; state.penetrationSeconds = u16(a, 1);
      if (a[0] === 1) {
        state.cycle = null;
      } else if (a[0] === 2) {
        if (!state.cycle || state.cycle.saved) state.cycle = {startedAt: now(), penetrationSeconds: null, saved: false};
      } else if (a[0] === 3) {
        if (!state.cycle || state.cycle.saved) state.cycle = {startedAt: now(), saved: false};
        state.cycle.penetrationSeconds = u16(a, 1);
      }
    }
    if (command !== 1 || a.length !== 9) return false;
    state.weight = i32(a, 0) / 10;
    const rawFlow = u16(a, 4);
    state.flow = (rawFlow >= 32768 ? rawFlow - 65536 : rawFlow) / 10;
    state.brewSeconds = u16(a, 6);
    state.overload = a[8] !== 0;
    state.lastDataAt = now();
    if (state.finalPending) { finish(state); state.finalPending = false; }
    return true;
  }

  const plugin = {
    id: ID,
    onLoad(settings) {
      policy = settings && settings.timerControl === "scale" ? "scale" : "decaid";
      store("read").then(value => {
        const previous = Array.isArray(value) ? value.filter(x => x && typeof x.id === "string") : [];
        const seen = new Set();
        history = previous.concat(history).filter(x => !seen.has(x.id) && seen.add(x.id)).slice(-100);
        loaded = true; persist();
      }).catch(error => {
        // Never overwrite existing history if its initial read failed.
        storageError = String(error.message || error);
      });
      return host.devices.bindDriver("esp", {
        create(device) {
          let active = null;
          async function control(command, payload, isTimer) {
            const state = active;
            if (!state || state.retired) throw fault("link_lost", "ESP is not connected");
            if (isTimer && policy === "scale") throw fault("unsupported_operation", "Timer is controlled on the scale to preserve penetration timing");
            return state.session.gatt.writeWithoutResponse(SERVICE, WRITE, packet(3, command, payload));
          }
          return {
            async connect(session) {
              if (active) retire(active);
              const state = makeState(device.id, session);
              active = state; devices.set(device.id, state);
              let settled = false, resolveReady, rejectReady;
              const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
              ready.catch(() => {});
              state.rejectReady = error => { if (!settled) { settled = true; rejectReady(error); } };
              function watch() {
                clearTimeout(state.timer);
                state.timer = setTimeout(() => {
                  retire(state);
                  session.reportDisconnected().catch(() => {});
                }, 3000);
              }
              try {
                const services = await session.gatt.discoverServices();
                if (!services.includes(SERVICE)) throw fault("attribute_unavailable", "TES015 FFF0 service missing");
                session.gatt.onDisconnect(() => retire(state));
                await session.gatt.subscribe(SERVICE, NOTIFY, async (base64, sample) => {
                  if (state.retired) return;
                  state.notifications++;
                  let weight = false;
                  for (const frame of frames(state, decode(base64))) weight = apply(state, frame) || weight;
                  if (!weight || state.retired || !state.unitReady) return;
                  if (state.overload) {
                    retire(state); await session.reportDisconnected(); return;
                  }
                  if (state.unit !== null && state.unit !== 0) {
                    retire(state); await session.reportDisconnected(); return;
                  }
                  watch();
                  // At most one publication per notification: sample tokens are single-use.
                  try {
                    await session.publish({weight: state.weight, flow: state.flow,
                      timerMs: state.brewSeconds * 1000, battery: state.battery}, sample);
                  } catch (error) {
                    if (error && error.code === "stale_sample") return;
                    throw error;
                  }
                  if (!state.retired && !settled) { settled = true; resolveReady(); }
                });
                if (state.retired) throw fault("link_lost", "ESP disconnected during subscription");
                // Set grams only. Never set mode, tare, reset timers, or power off on connect.
                await session.gatt.writeWithoutResponse(SERVICE, WRITE, packet(3, 6, [0]));
                state.unitReady = true;
                await session.gatt.writeWithoutResponse(SERVICE, WRITE, packet(2, 5, []));
                if (!state.retired && state.timer === null) watch();
                await ready;
              } catch (error) {
                retire(state); throw error;
              }
            },
            disconnect() { retire(active); },
            tare() { return control(13, [], false); },
            startTimer() { return control(2, [1], true); },
            stopTimer() { return control(2, [2], true); },
            resetTimer() { return control(2, [3], true); }
          };
        }
      });
    },
    onEvent(event) {
      if (event.name !== "storageResult" || !event.payload) return;
      const item = pending.get(event.payload.requestId);
      if (!item) return;
      pending.delete(event.payload.requestId); clearTimeout(item.timeout);
      if (event.payload.ok) item.resolve(event.payload.value);
      else item.reject(new Error(event.payload.error && event.payload.error.message || "Storage failed"));
    },
    onUnload() {
      unloaded = true;
      devices.forEach(retire);
      pending.forEach(item => { clearTimeout(item.timeout); item.reject(new Error("Plugin unloaded")); });
      pending.clear();
    },
    __httpRequestHandler(request) {
      const headers = {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"};
      if (request.method !== "GET") return {status: 405, headers, body: JSON.stringify({error: "GET only"})};
      if (request.endpoint === "status") return {status: 200, headers, body: JSON.stringify({
        version: "0.1.0", timerControl: policy, storageError,
        storageReady: loaded, storageSaving: saving,
        devices: Array.from(devices.values()).map(snapshot), history})};
      if (request.endpoint === "ui") return {status: 200, headers: {...headers, "Content-Type": "text/html; charset=utf-8"},
        body: '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ESP 秤诊断</title><style>body{font:18px system-ui;margin:24px;background:#f7f7fa;color:#20202c}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:15px}button{font:inherit;padding:10px}</style><h1>泰摩 ESP 双计时</h1><p>重量和去皮使用 Decaid 标准秤接口，两套皮肤均可使用。这里显示 ESP 扩展数据。</p><p>decaid：机器控制左侧计时。scale：在秤上启动穿透计时；Decaid 的计时命令会返回不支持。计时方式在插件设置中选择。</p><p>历史是秤端独立记录，尚未绑定 Decaid 萃取记录。自动清零不删除已保存的历史。</p><button onclick="load()">刷新</button><pre id="output">读取中…</pre><script>async function load(){try{let r=await fetch("./status");if(!r.ok)throw Error(r.status);document.getElementById("output").textContent=JSON.stringify(await r.json(),null,2)}catch(e){document.getElementById("output").textContent="读取失败："+e.message}}load();setInterval(load,1000)</script></html>'};
      return {status: 404, headers, body: "{}"};
    }
  };
  return plugin;
}
