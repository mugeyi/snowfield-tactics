// 无头加载器：用 DOM/THREE 桩在 Node vm 中运行网页版游戏逻辑（sim/game.js），
// 渲染/UI 代码无害空转，模拟与协议校验与网页版完全一致。零依赖，Node >= 18。
import fs from 'node:fs';
import vm from 'node:vm';

import { fileURLToPath } from 'node:url';
import path from 'node:path';
const HERE = path.dirname(fileURLToPath(import.meta.url));

class Vector3 {
  constructor(x=0,y=0,z=0){this.x=x;this.y=y;this.z=z;}
  clone(){return new Vector3(this.x,this.y,this.z);}
  copy(v){this.x=v.x;this.y=v.y;this.z=v.z;return this;}
  set(x,y,z){this.x=x;this.y=y;this.z=z;return this;}
  add(v){this.x+=v.x;this.y+=v.y;this.z+=v.z;return this;}
  sub(v){this.x-=v.x;this.y-=v.y;this.z-=v.z;return this;}
  addScaledVector(v,s){this.x+=v.x*s;this.y+=v.y*s;this.z+=v.z*s;return this;}
  multiplyScalar(s){this.x*=s;this.y*=s;this.z*=s;return this;}
  length(){return Math.hypot(this.x,this.y,this.z);}
  lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z;}
  normalize(){const l=this.length()||1;this.x/=l;this.y/=l;this.z/=l;return this;}
  distanceTo(v){return Math.hypot(this.x-v.x,this.y-v.y,this.z-v.z);}
  dot(v){return this.x*v.x+this.y*v.y+this.z*v.z;}
  cross(v){const x=this.y*v.z-this.z*v.y,y=this.z*v.x-this.x*v.z,z=this.x*v.y-this.y*v.x;this.x=x;this.y=y;this.z=z;return this;}
  lerp(v,t){this.x+=(v.x-this.x)*t;this.y+=(v.y-this.y)*t;this.z+=(v.z-this.z)*t;return this;}
  applyQuaternion(){return this;}
  applyAxisAngle(){return this;}
  applyEuler(){return this;}
  applyMatrix4(){return this;}
  project(){return this;}
  setLength(l){return this.normalize().multiplyScalar(l);}
  clampLength(){return this;}
  angleTo(){return 0;}
  crossVectors(a,b){this.x=a.y*b.z-a.z*b.y;this.y=a.z*b.x-a.x*b.z;this.z=a.x*b.y-a.y*b.x;return this;}
  subVectors(a,b){this.x=a.x-b.x;this.y=a.y-b.y;this.z=a.z-b.z;return this;}
  addVectors(a,b){this.x=a.x+b.x;this.y=a.y+b.y;this.z=a.z+b.z;return this;}
  setScalar(s){this.x=this.y=this.z=s;return this;}
  setX(x){this.x=x;return this;} setY(y){this.y=y;return this;} setZ(z){this.z=z;return this;}
  negate(){this.x*=-1;this.y*=-1;this.z*=-1;return this;}
  divideScalar(s){return this.multiplyScalar(1/s);}
  manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)+Math.abs(this.z);}
  toArray(){return [this.x,this.y,this.z];}
}

// Universal stub object: callable, any prop access returns itself-ish, numeric coercion 0.
function makeStub(name='stub'){
  const fn = function(){ return stub; };
  const stub = new Proxy(fn, {
    get(t, prop){
      if(prop===Symbol.toPrimitive) return ()=>0;
      if(prop===Symbol.iterator) return function*(){};
      if(prop==='length') return 0;
      if(prop==='position'||prop==='rotation'||prop==='scale') return vecStub();
      if(prop==='array') return new Float32Array(3);
      if(prop==='attributes') return {position:{array:new Float32Array(3),needsUpdate:false}};
      if(prop==='children') return [];
      if(prop==='material') return makeStub('material');
      if(prop==='geometry') return makeStub('geometry');
      if(prop==='classList') return {add(){},remove(){},toggle(){},contains:()=>false};
      if(prop==='style') return {};
      if(prop==='dataset') return {};
      if(prop==='value') return '';
      if(prop==='textContent'||prop==='innerHTML') return '';
      if(prop==='hidden'||prop==='disabled'||prop==='checked') return false;
      if(prop==='querySelector') return ()=>makeElement();
      if(prop==='querySelectorAll') return ()=>[];
      if(prop==='getContext') return ()=>makeStub('ctx');
      if(prop==='getBoundingClientRect') return ()=>({left:0,top:0,width:1280,height:800,right:1280,bottom:800});
      if(prop==='clone') return ()=>makeStub(name);
      return stub;
    },
    set(){ return true; },
    apply(){ return stub; },
    construct(){ return stub; },
  });
  return stub;
}
function vecStub(){
  const v = new Vector3();
  return new Proxy(v, {
    get(t,prop){
      if(prop in t) { const val=t[prop]; return typeof val==='function'?val.bind(t):val; }
      return makeStub('vecprop');
    },
    set(t,prop,val){ t[prop]=val; return true; }
  });
}
function makeElement(){
  const el = {
    children:[], style:{}, dataset:{}, classList:{add(){},remove(){},toggle(){},contains:()=>false},
    value:'', textContent:'', innerHTML:'', hidden:false, disabled:false, checked:false,
    width:1280, height:800, clientWidth:1280, clientHeight:800,
    addEventListener(){}, removeEventListener(){}, appendChild(c){return c;}, removeChild(c){return c;},
    querySelector:()=>makeElement(), querySelectorAll:()=>[],
    getContext:()=>makeStub('ctx'),
    getBoundingClientRect:()=>({left:0,top:0,width:1280,height:800,right:1280,bottom:800}),
    setAttribute(){}, getAttribute:()=>null, focus(){}, blur(){}, click(){}, remove(){},
    closest:()=>null, matches:()=>false,
  };
  return new Proxy(el, {
    get(t,prop){ if(prop in t) return t[prop]; return makeStub('elprop'); },
    set(t,prop,val){ t[prop]=val; return true; }
  });
}

export function loadGame(){
  // sim/game.js 是网页版内联脚本的逐字抽取（表现调用已删），逻辑与线上一致。
  const mainScript = fs.readFileSync(path.join(HERE,'game.js'),'utf8');

  const elements = new Map();
  const documentStub = new Proxy({
    getElementById(id){ if(!elements.has(id)) elements.set(id, makeElement()); return elements.get(id); },
    querySelector:()=>makeElement(), querySelectorAll:()=>[],
    createElement:()=>makeElement(), createElementNS:()=>makeElement(),
    createTextNode:(t)=>({textContent:t}),
    body:makeElement(), documentElement:makeElement(), head:makeElement(),
    addEventListener(){}, removeEventListener(){}, hidden:false, visibilityState:'visible',
  },{get(t,p){ if(p in t) return t[p]; return (...a)=>makeElement(); }});
  let rafCallback = null;
  function geoStub(){
    const base={index:null,
      attributes:{position:{array:new Float32Array(9)},normal:{array:new Float32Array(9)},uv:{array:new Float32Array(6)}}};
    const g=new Proxy(base,{get(t,p){
      if(p in t) return t[p];
      if(p==='clone'||p==='toNonIndexed') return ()=>geoStub();
      return (...a)=>g;
    },set(t,p,v){t[p]=v;return true;}});
    return g;
  }
  function chainStub(){
    const o={};
    return new Proxy(o,{get(t,p){
      if(p===Symbol.toPrimitive) return ()=>0;
      if(p==='x'||p==='y'||p==='z'||p==='w') return 0;
      return (...a)=>chainStub();
    },set(){return true;}});
  }
  const GEO_CLASSES=new Set(['BoxGeometry','SphereGeometry','CylinderGeometry','ConeGeometry','TorusGeometry','RingGeometry','CircleGeometry','PlaneGeometry','BufferGeometry','CapsuleGeometry','LatheGeometry','TubeGeometry','ShapeGeometry','EdgesGeometry']);
  const THREE = new Proxy({Vector3}, {
    get(t,prop){
      if(prop in t) return t[prop];
      if(prop==='DoubleSide'||prop==='BackSide'||prop==='FrontSide') return 2;
      if(GEO_CLASSES.has(prop)) return class { constructor(){ return geoStub(); } };
      if(prop==='Float32BufferAttribute'||prop==='BufferAttribute') return class { constructor(arr){ this.array=arr; } };
      if(prop==='Matrix4'||prop==='Quaternion'||prop==='Euler'||prop==='Color'||prop==='Vector2'||prop==='Vector4')
        return class { constructor(){ return chainStub(); } };
      return class extends Object { constructor(){ super(); return makeStub(String(prop)); } };
    }
  });
  const sandbox = {
    console, Math, JSON, Object, Array, Map, Set, WeakMap, Promise, Error, TypeError, RangeError,
    Number, String, Boolean, Symbol, Date, RegExp, parseInt, parseFloat, isFinite, isNaN,
    setTimeout:(fn)=>0, clearTimeout(){}, setInterval:()=>0, clearInterval(){},
    performance:{now:()=>0},
    document:documentStub,
    THREE,
    requestAnimationFrame:(cb)=>{ rafCallback=cb; return 1; },
    cancelAnimationFrame(){},
    innerWidth:1280, innerHeight:800, devicePixelRatio:1,
    addEventListener(){}, removeEventListener(){},
    HTMLInputElement:class{}, HTMLSelectElement:class{}, HTMLElement:class{},
    Blob:class{}, URL:{createObjectURL:()=>'blob:stub',revokeObjectURL(){}},
    FileReader:class{},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  sandbox.SnowfieldStrategies = { list: [] };
  vm.runInContext(mainScript, sandbox, {filename:'index-inline.js'});
  const api = sandbox.__snowfield;
  if(!api) throw new Error('__snowfield not exposed');
  let ts = 0;
  // advance one rendered frame = 1/30s sim step (speed multiplier applied inside)
  function stepFrame(){
    ts += 1000/30;
    const cb = rafCallback; rafCallback = null;
    if(cb) cb(ts);
  }
  return {api, game:api.game, sandbox, stepFrame};
}
