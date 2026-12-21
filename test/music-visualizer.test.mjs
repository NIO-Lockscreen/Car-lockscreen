import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const source = html.split('(function setupMusicVisualizer() {')[1].split('                })();')[0];
function setup() {
 let resolve, stops=0, closes=0, micCalls=0;
 const paint={clearRect(){}};
 function element() {
   const classes=new Set(),handlers={};
   return {value:0,textContent:'',hidden:true,disabled:false,handlers,focus(){},
     getContext:()=>paint, setAttribute(){},contains:()=>false, addEventListener:(key,fn)=>handlers[key]=fn,
     classList:{contains:key=>classes.has(key),remove:key=>classes.delete(key),toggle(key,v){if(v)classes.add(key);else classes.delete(key);}}};
 }
 const els={};const document=Object.assign(element(),{hidden:false,getElementById:id=>els[id]??=element()});
 const window=Object.assign(element(),{matchMedia:()=>({matches:false}),
   AudioContext:class {
    sampleRate=48000; resume(){return Promise.resolve()} close(){closes++;return Promise.resolve()}
    createAnalyser(){return {frequencyBinCount:512}} createMediaStreamSource(){return {connect(){}}}
   }});
 const navigator={mediaDevices:{getUserMedia:()=>{micCalls++;return new Promise(r=>resolve=r)}}};
 const localStorage={getItem:()=>null,setItem(){}};
 function grant(){resolve({getTracks:()=>[{stop:()=>stops++,addEventListener(){}}]});}
 runInNewContext('(function(){'+source+';window.testDSP={bandLevel,inCutout};})()', {
    document,window,navigator,localStorage,setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1,cancelAnimationFrame(){}
 });
 return {window,document,els,grant,counts:()=>({stops,closes,micCalls})};
}
test('no automatic microphone permission, stops on page hide', async()=>{
 const s=setup(); assert.equal(s.counts().micCalls,0);
 const p=s.els['visualizer-power'].handlers.click();assert.equal(s.counts().micCalls,1);
 s.grant(); await p; assert.equal(s.els['visualizer-power'].textContent,'Stop mic');
 s.document.hidden=true;s.document.handlers.visibilitychange();
 assert.deepEqual(s.counts(),{stops:1,closes:1,micCalls:1});
});
test('disabling while permission is pending stops a late stream',async()=>{
 const s=setup();const p=s.els['visualizer-power'].handlers.click();s.window.musicVisualizer.stop();
 s.grant();await p;
 assert.deepEqual(s.counts(),{stops:1,closes:1,micCalls:1});
});
test('bass and treble produce distinct responses; the circle cutout wraps',()=>{
 const {window}=setup();const {bandLevel,inCutout}=window.testDSP;const bins=new Uint8Array(512);
 bins.fill(220,1,6);
 assert.ok(bandLevel(bins,48000,1024,0,36)>.5);
 assert.equal(bandLevel(bins,48000,1024,35,36),0);
 assert.equal(inCutout(5,350,30),true);
 assert.equal(inCutout(25,350,30),false);
 assert.equal(inCutout(5,350,0),false);
});
