import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source = readFileSync(new URL('../timemore-esp.reaplugin/plugin.js', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../timemore-esp.reaplugin/manifest.json', import.meta.url)));
const fixture = JSON.parse(readFileSync(new URL('./fixtures/tes015-v1.0.2.json', import.meta.url)));
const SERVICE = '0000fff0-0000-1000-8000-00805f9b34fb';
const NOTIFY = '0000fff1-0000-1000-8000-00805f9b34fb';
const WRITE = '0000fff2-0000-1000-8000-00805f9b34fb';
const ZERO = 'A55A01010009000000000000000000F350';
const tick = () => new Promise(resolve => setImmediate(resolve));

function harness(settings = {}, persisted = []) {
  let plugin, factory, disk = persisted;
  let timerId = 0;
  const timers = new Map();
  const storageWrites = [];
  const host = {
    storageVersion: 2,
    storage(command) {
      queueMicrotask(() => {
        if (command.type === 'write') { disk = JSON.parse(JSON.stringify(command.data)); storageWrites.push(disk); }
        plugin.onEvent({name:'storageResult',payload:{requestId:command.requestId,ok:true,value:command.type==='read'?disk:undefined}});
      });
    },
    devices: {async bindDriver(id, bound) { assert.equal(id, 'esp'); factory = bound; }}
  };
  const sandbox = {host, btoa: value => Buffer.from(value,'binary').toString('base64'),
    setTimeout: (callback, delay) => { const id=++timerId; timers.set(id,{callback,delay}); return id; },
    clearTimeout: id => timers.delete(id)};
  vm.createContext(sandbox);
  vm.runInContext(source + '\nthis.plugin = createPlugin(host);', sandbox);
  plugin = sandbox.plugin;
  const loaded = plugin.onLoad(settings);
  function session(options = {}) {
    let receiver, lost;
    const published=[], writes=[], consumed = new Set();
    let disconnected = 0;
    return {
      published, writes, consumed,
      get disconnected() { return disconnected; },
      gatt: {
        async discoverServices() { return options.missingService ? [] : [SERVICE]; },
        onDisconnect(cb) { lost=cb; },
        async subscribe(service, characteristic, cb) {
          assert.equal(service,SERVICE); assert.equal(characteristic,NOTIFY);
          if(options.subscribeError) throw new Error('subscribe refused');
          receiver=cb;
          if (options.earlyPacket) await cb(Buffer.from(ZERO,'hex').toString('base64'),{early:true});
          return {async unsubscribe(){}};
        },
        async writeWithoutResponse(service, characteristic, b64) {
          assert.equal(service,SERVICE); assert.equal(characteristic,WRITE);
          writes.push(Buffer.from(b64,'base64').toString('hex').toUpperCase());
        }
      },
      async publish(snapshot, token) {
        assert.equal(typeof snapshot.weight,'number');
        assert.ok(Number.isFinite(snapshot.weight));
        assert.deepEqual(Object.keys(snapshot).sort(),['battery','flow','timerMs','weight']);
        assert.ok(snapshot.battery === null || Number.isInteger(snapshot.battery) && snapshot.battery>=0 && snapshot.battery<=100);
        assert.ok(Number.isInteger(snapshot.timerMs) && snapshot.timerMs>=0);
        if (token) { assert.ok(!consumed.has(token),'host sample token must be used once'); consumed.add(token); }
        if (options.staleSample) { const e=new Error('expired'); e.code='stale_sample'; throw e; }
        published.push(JSON.parse(JSON.stringify(snapshot)));
      },
      async reportDisconnected() { disconnected++; },
      emit(hex, token = {}) { assert.ok(receiver,'subscribe first'); return receiver(Buffer.from(hex,'hex').toString('base64'),token); },
      emitBase64(b64) { return receiver(b64,{}); },
      lose() { lost(); }
    };
  }
  async function connect(id = 'scale-A', options = {}) {
    await loaded;
    const driver=factory.create({id,name:'BM-ESP'}), s=session(options);
    const promise=driver.connect(s);
    await tick();
    await s.emit(ZERO);
    await promise;
    return {driver,s};
  }
  function status() {
    const r=plugin.__httpRequestHandler({endpoint:'status',method:'GET',query:{}});
    assert.equal(r.status,200); return JSON.parse(r.body);
  }
  return {plugin,loaded,session,connect,status,timers,storageWrites,
    get factory() { return factory; }};
}

test('manifest owns an exact ESP match and both skins get the standard Scale surface', () => {
  assert.equal(manifest.id,'timemore-esp.reaplugin');
  assert.deepEqual(manifest.drivers[0].ble.match,{name:{exact:'BM-ESP'},serviceUuids:['fff0']});
  for(const capability of ['battery','flow','tare','timerControl','timerTelemetry','disconnectToSleep']) assert.ok(manifest.drivers[0].capabilities.includes(capability));
  assert.equal(manifest.settings.timerControl.default,'decaid');
});

test('replays every captured notification; preserves completed 6s/12s/63.2g through reset and mode changes', async () => {
  const h=harness(); const {driver,s}=await h.connect();
  for(const row of fixture.notifications) await s.emit(row.hex);
  await tick();
  const status=h.status(), d=status.devices[0];
  assert.equal(d.crcErrors,0);
  assert.equal(d.mode,'espresso');
  // Capture continued after the test as the owner moved objects on the scale.
  const finalWeightFrame = fixture.notifications.map(r=>r.hex).reverse().find(hex=>hex.includes('A55A01010009'));
  const offset = finalWeightFrame.lastIndexOf('A55A01010009');
  assert.equal(d.weightGrams,Buffer.from(finalWeightFrame.slice(offset),'hex').readInt32BE(6)/10);
  assert.equal(d.lastCompleted.penetrationSeconds,6);
  assert.equal(d.lastCompleted.brewSeconds,12);
  assert.equal(d.lastCompleted.weightGrams,63.2);
  assert.equal(status.history.length,1);
  assert.ok(h.storageWrites.some(records=>records.some(r=>r.penetrationSeconds===6 && r.brewSeconds===12 && r.weightGrams===63.2)));
  assert.ok(s.published.some(x=>x.weight===63.2 && x.timerMs===12000));
  assert.ok(s.published.some(x=>x.flow>0));
  assert.ok(s.published.some(x=>x.battery===83 || x.battery===84));
  assert.ok(!s.writes.some(hex=>hex.startsWith('A55A0308')),'never change mode');
  driver.disconnect(); h.plugin.onUnload();
  assert.equal(h.timers.size,0);
});

test('persists the prior history across reload without duplicating completed records', async () => {
  const h=harness({},[{id:'previous',penetrationSeconds:4}]);
  await h.loaded; await tick();
  const {s,driver}=await h.connect();
  for(const row of fixture.notifications) await s.emit(row.hex);
  await tick();
  assert.equal(h.status().history.length,2);
  assert.equal(h.status().history[0].id,'previous');
  driver.disconnect(); h.plugin.onUnload();
});

test('same notification can contain multiple weight frames, bad CRC recovers, partial frames reassemble', async () => {
  const h=harness(); const {s,driver}=await h.connect();
  const before=s.published.length;
  await s.emit(ZERO+ZERO, {singleToken:true});
  assert.equal(s.published.length,before+1);
  await s.emit('FEFF'+ZERO.slice(0,10));
  await s.emit(ZERO.slice(10));
  await s.emit('A55A01010009010000000000000000F350'+ZERO);
  await s.emitBase64('%%%bad');
  await s.emit('A55A01010009FFFFFC6C0000000000606F');
  assert.equal(s.published.at(-1).weight,-91.6);
  assert.equal(h.status().devices[0].crcErrors,1);
  driver.disconnect();h.plugin.onUnload();
});

test('Decaid controls use verified commands, no clock operations or tare occur on connection', async () => {
  const h=harness(); const {driver,s}=await h.connect();
  assert.deepEqual(s.writes,['A55A0306000100E8A7','A55A020500005A51']);
  await driver.tare(); await driver.startTimer(); await driver.stopTimer(); await driver.resetTimer();
  assert.deepEqual(s.writes.slice(2),['A55A030D000064D1','A55A03020001011867','A55A03020001021927','A55A0302000103D9E6']);
  driver.disconnect(); await assert.rejects(driver.tare(),{code:'link_lost'}); h.plugin.onUnload();
});

test('scale timer policy refuses all host timer commands while keeping tare and weight working', async () => {
  const h=harness({timerControl:'scale'}); const {driver,s}=await h.connect();
  for (const command of ['startTimer','stopTimer','resetTimer']) await assert.rejects(driver[command](),{code:'unsupported_operation'});
  assert.equal(s.writes.length,2);
  await driver.tare(); assert.equal(s.writes.at(-1),'A55A030D000064D1');
  await s.emit(ZERO); assert.ok(s.published.length>1);
  driver.disconnect(); h.plugin.onUnload();
});

test('four devices stay isolated; old callbacks cannot publish into a reconnected session', async () => {
  const h=harness(); const active=[];
  for(let i=0;i<4;i++) active.push(await h.connect('scale-'+i));
  const a=active[0]; a.driver.disconnect();
  const before=a.s.published.length;
  await a.s.emit(ZERO); assert.equal(a.s.published.length,before);
  const replacement=h.session(), pending=a.driver.connect(replacement);
  await tick(); await replacement.emit(ZERO); await pending;
  a.s.lose(); await a.s.emit(ZERO);
  await replacement.emit(ZERO); assert.equal(replacement.published.length,2);
  for(const x of active.slice(1)) await x.s.emit(ZERO);
  assert.equal(h.status().devices.length,4);
  h.plugin.onUnload(); assert.equal(h.timers.size,0);
  await replacement.emit(ZERO); assert.equal(replacement.published.length,2);
});

test('subscribe failure, link loss during startup, and silence fail cleanly without reconnect loops', async () => {
  for(const scenario of ['subscribe','link','silence']) {
    const h=harness(); await h.loaded;
    const driver=h.factory.create({id:scenario}), s=h.session({subscribeError:scenario==='subscribe'});
    const outcome=driver.connect(s).then(()=>null,error=>error);
    await tick();
    if(scenario==='link') s.lose();
    if(scenario==='silence') for(const t of [...h.timers.values()]) if(t.delay===3000)t.callback();
    assert.ok(await outcome);
    assert.equal(h.status().devices[0].connected,false);
    if(scenario==='silence')assert.equal(s.disconnected,1);
    h.plugin.onUnload();assert.equal(h.timers.size,0);
  }
});

test('callbacks arriving before subscribe resolves cannot publish before gram initialization', async () => {
  const h=harness(); const {s,driver}=await h.connect('early',{earlyPacket:true});
  assert.equal(s.published.length,1);driver.disconnect();h.plugin.onUnload();
});

test('expired sample is dropped without retiring session or inventing timestamps', async () => {
  const h=harness(); await h.loaded;
  const driver=h.factory.create({id:'stale'}), s=h.session({staleSample:true});
  const outcome=driver.connect(s).catch(error=>error);
  await tick(); await s.emit(ZERO);
  assert.equal(h.status().devices[0].connected,true);
  s.lose();assert.ok(await outcome);h.plugin.onUnload();
});

test('HTTP diagnostics are read-only and extras are not exposed as Scale snapshot fields', async () => {
  const h=harness();await h.loaded;await tick();
  const status=h.status();assert.equal(status.timerControl,'decaid');
  const response=h.plugin.__httpRequestHandler({method:'POST',endpoint:'status'});
  assert.equal(response.status,405);
  const ui=h.plugin.__httpRequestHandler({method:'GET',endpoint:'ui'});
  assert.equal(ui.status,200);assert.match(ui.body,/fetch\("\.\/status"\)/);
  h.plugin.onUnload();
});
