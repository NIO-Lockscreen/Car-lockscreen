import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const source = html.split('(function setupMusicVisualizer() {')[1].split('                })();')[0];
function setup({ suspend = false } = {}) {
 let resolve, stops=0, closes=0, micCalls=0, resumes=0; const gains=[];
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
    sampleRate=48000; state=suspend?'suspended':'running';
    resume(){resumes++; if(suspend&&resumes===1)return new Promise(()=>{}); this.state='running'; return Promise.resolve();}
    close(){closes++;return Promise.resolve()}
    createGain(){const gain={gain:{value:1},connect(){}};gains.push(gain);return gain;}
    createAnalyser(){return {frequencyBinCount:512,connect(){}}} createMediaStreamSource(){return {connect(){}}}
   }});
 const navigator={mediaDevices:{getUserMedia:()=>{micCalls++;return new Promise(r=>resolve=r)}}};
 const localStorage={getItem:()=>null,setItem(){}};
 function grant(){resolve({getTracks:()=>[{stop:()=>stops++,addEventListener(){}}]});}
 runInNewContext('(function(){'+source+';window.testDSP={bandLevel,inCutout,panelPosition};})()', {
    document,window,navigator,localStorage,performance,setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1,cancelAnimationFrame(){}
 });
 return {window,document,els,grant,gains,counts:()=>({stops,closes,micCalls})};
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

test('permission plus suspended audio offers a resume button, not an infinite wait',async()=>{
 const s=setup({suspend:true});const p=s.els['visualizer-power'].handlers.click();s.grant();await p;
 assert.equal(s.els['visualizer-power'].textContent,'Resume mic');
 assert.equal(s.gains[0].gain.value,0);
 await s.els['visualizer-power'].handlers.click();await Promise.resolve();
 assert.equal(s.els['visualizer-power'].textContent,'Stop mic');
 assert.equal(s.counts().micCalls,1);
});

test('controls open on-screen at both edges and in a small window',()=>{
 const {window}=setup();
 const pos=window.testDSP.panelPosition;
 assert.deepEqual({...pos({right:799,top:480,bottom:515},264,180,800,520)}, {x:528,y:295});
 assert.deepEqual({...pos({right:35,top:0,bottom:29},264,180,800,520)}, {x:8,y:34});
 assert.deepEqual({...pos({right:310,top:95,bottom:125},264,164,320,180)}, {x:46,y:8});
});
