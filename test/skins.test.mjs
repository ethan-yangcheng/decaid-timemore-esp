/* SPDX-License-Identifier: GPL-3.0-or-later
 * Consumer callbacks excerpted from the two skins, not rewritten imitations.
 * Source identity and hashes are recorded alongside the excerpts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const consumers=JSON.parse(readFileSync(new URL('./fixtures/skin-consumers.json',import.meta.url)));

// This is the public WeightSnapshot shape produced by Decaid's ScaleController.
const sample={timestamp:'2026-12-14T14:23:22.467911Z',weight:63.2,weightFlow:0,
  controlWeightFlow:0,battery:83,timerValue:12000,connectionGeneration:1};

test('maintained Chinese Liquid Aqua consumes normal connected/weight/disconnected frames',()=>{
  let callback;
  const state={connected:true,scaleConnected:false,machine:{state:'idle'},shotRunning:false};
  const noop=()=>{};
  const sandbox={state,Date,noteDoseReading:noop,updateScaleUI:noop,updateConnUI:noop,syncWaterRoom:noop,
    openWs:(id,path,cb)=>{assert.equal(id,'scale');assert.equal(path,'/ws/v1/scale/snapshot');callback=cb;}};
  vm.createContext(sandbox);vm.runInContext(consumers.liquid.callbackRegistration,sandbox);
  callback({status:'connected'});assert.equal(state.scaleConnected,true);
  callback(sample);assert.equal(state.scaleWeight,63.2);assert.equal(state.scaleFlow,0);
  callback({status:'disconnected'});assert.equal(state.scaleConnected,false);
});

test('Chinese Liquid Aqua real shot graph receives ESP weight and flow in sequence',()=>{
  let callback;
  const noop=()=>{};
  const chart={weight:[],wt:[],wflow:[],max:100};
  const sandbox={Date,chart,state:{connected:true,machine:{state:'espresso'},shotRunning:true},
    noteDoseReading:noop,updateScaleUI:noop,updateConnUI:noop,syncWaterRoom:noop,
    openWs:(_id,_path,cb)=>{callback=cb;}};
  vm.createContext(sandbox);vm.runInContext(consumers.liquid.callbackRegistration,sandbox);
  callback({...sample,weight:8.7,weightFlow:8.1});callback(sample);
  assert.deepEqual(chart.weight,[8.7,63.2]);assert.deepEqual(chart.wflow,[8.1,0]);
});

test('official Streamline actual WebSocket handler forwards the same ESP snapshot and connection statuses',()=>{
  let socket;
  const noop=()=>{};
  const sandbox={WS_PROTOCOL:'ws:',reaHostname:'tablet',REA_PORT:8080,
    RECONNECT_POLICY:{standard:{}},calibratedSteamSamplingEnabled:false,
    calibratedSteamSamples:{clear:noop,push:noop},logger:{info:noop,error:noop},
    scaleSocketSlot:{replace(factory){socket=factory();return socket;}},
    ReconnectingWebSocket:function(url){this.url=url;}};
  vm.createContext(sandbox);vm.runInContext(consumers.streamline.function+'\nthis.connect = connectScaleWebSocket;',sandbox);
  const received=[];let connected=0,disconnected=0;
  sandbox.connect(value=>received.push(value),()=>connected++,()=>disconnected++);
  assert.equal(socket.url,'ws://tablet:8080/ws/v1/scale/snapshot');
  socket.onmessage({data:JSON.stringify({status:'connected'})});
  socket.onmessage({data:JSON.stringify(sample)});
  socket.onmessage({data:JSON.stringify({status:'disconnected'})});
  assert.equal(connected,1);assert.equal(disconnected,1);
  assert.equal(received.length,1);assert.equal(received[0].weight,63.2);
  assert.equal(received[0].timerValue,12000);assert.equal(received[0].weightFlow,0);
});

test('Chinese skin selects a plugin-prefixed primary scale without a brand whitelist',()=>{
  const sandbox={prefs:{},gwSettings:{},scaleFamilyId:()=>false};
  vm.createContext(sandbox);
  vm.runInContext(consumers.liquid.deviceSelector+'\nthis.choose=brewScaleOf;',sandbox);
  const esp={id:'plugin:timemore-esp.reaplugin:esp:AA:BB',name:'BM-ESP',type:'scale',state:'connected',connectionRole:'primary'};
  const auxiliary={id:'other',type:'scale',connectionRole:'auxiliary',state:'connected'};
  assert.equal(sandbox.choose([auxiliary,esp]),esp);
});

test('official Streamline sends connect for plugin identity and tare through the native Scale API',async()=>{
  const requests=[],noop=()=>{};
  const sandbox={API_BASE_URL:'http://tablet:8080/api/v1',logger:{info:noop,warn:noop,error:noop},
    fetch:async(url,options)=>{requests.push({url,options});return {ok:true};}};
  vm.createContext(sandbox);
  vm.runInContext(consumers.streamline.reconnectDevice+consumers.streamline.tareScale+'\nthis.connect=reconnectDevice;this.tare=tareScale;',sandbox);
  const id='plugin:timemore-esp.reaplugin:esp:AA:BB';
  await sandbox.connect(id);await sandbox.tare();
  assert.equal(new URL(requests[0].url).searchParams.get('deviceId'),id);
  assert.equal(requests[1].url,'http://tablet:8080/api/v1/scale/tare');
  assert.ok(requests.every(x=>x.options.method==='PUT'));
});
