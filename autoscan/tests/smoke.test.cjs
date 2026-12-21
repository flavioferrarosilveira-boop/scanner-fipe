// Testes de regressão para os controles do AutoScan AI e a lógica de contagem.
// Simula câmera e detecções, sem alegar teste com a câmera real do iPhone.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const html=fs.readFileSync(require("node:path").join(__dirname,"..","index.html"),"utf8");
const m=html.match(/<script>\s*([\s\S]*?)<\/script>/);
assert(m,"Script principal não encontrado");
new Function(m[1]); // Garantia de sintaxe
function el(id){
 return {id,style:{},hidden:false,disabled:false,clientWidth:360,clientHeight:270,
  videoWidth:640,videoHeight:480,readyState:4,value:"",textContent:"",children:[],
  classList:{add(){},remove(){},toggle(){}},listeners:{},
  addEventListener(t,f){(this.listeners[t]??=[]).push(f)},
  fire(t){return Promise.all((this.listeners[t]||[]).map(f=>f({target:this})))},
  replaceChildren(...x){this.children=x},append(...x){this.children.push(...x)},
  add(o){this.children.push(o)},setAttribute(){},removeAttribute(){},remove(){},click(){},pause(){},
  play(){return Promise.resolve()},getContext(){return ctx}};
}
const ctx={setTransform(){},clearRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},
 setLineDash(){},fillRect(){},fillText(){},strokeRect(){},measureText(s){return{width:s.length*8}}};
const ids=["video","photo","frame","drawing","state","status","total","events","start","stop","flip",
 "live","placeholder","inference","detectedNow","countMode","sensitivity","lineOptions","countExplanation",
 "guidance","line","lineValue","manual","diagnostic","check","imageInput","photoResult","export","reset",
 "vehicleType","brand","model","year","price","fipeButton","ncar","nmotorcycle","nbus","ntruck"];
const els={};ids.forEach(id=>els[id]=el(id));
els.countMode.value="appear";els.sensitivity.value=".28";els.vehicleType.value="cars";
let detectionNum=0,sequence=[],manualStopAt=5;
const model={detect:async()=>{const p=sequence[Math.min(detectionNum++,sequence.length-1)];if(detectionNum>=manualStopAt)await els.stop.fire("click");return [p]}};
const ml={load:async()=>model};
const tf={ready:async()=>{},getBackend:()=>"webgl",setBackend:async()=>{}};
const fakeWin={cocoSsd:ml,tf,isSecureContext:true,addEventListener(){}};
const document={getElementById(id){return els[id]??(els[id]=el(id))},
 createElement:el,head:el("head"),body:el("body")};
const storage={};
const sandbox={
 document,window:fakeWin,
 navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop(){}}]})},userAgent:"Fake Safari iOS"},
 localStorage:{getItem:k=>storage[k]??null,setItem:(k,v)=>storage[k]=v},
 performance:{now:(()=>{let t=0;return()=>t+=100})()},devicePixelRatio:1,
 setTimeout:fn=>{queueMicrotask(fn);return 1},clearTimeout(){},confirm:()=>true,
 URL:{createObjectURL:()=> "blob:mock",revokeObjectURL(){}},Blob:function(){},
 cocoSsd:ml,tf,fetch:async()=>({ok:true,json:async()=>[{name:"Teste",code:"1"}]}),
 Option:function(a,b){return{text:a,value:b}},console
};
vm.runInNewContext(m[1],sandbox);
async function untilCount(n){for(let i=0;i<200;i++){if(detectionNum>=n)return;await new Promise(r=>setImmediate(r))}throw Error("Detector não processou os quadros")}
async function test(){
 sequence=[
  {bbox:[100,100,120,70],class:"car",score:.93},
  {bbox:[108,100,120,70],class:"car",score:.93},
  {bbox:[115,100,120,70],class:"car",score:.93},
  {bbox:[122,100,120,70],class:"car",score:.93},
  {bbox:[124,100,120,70],class:"car",score:.93}
 ];
 await els.start.fire("click");await untilCount(5);
 assert.equal(els.total.textContent,1,"Um carro presente em vários quadros deve contar somente uma vez");
 assert.equal(els.ncar.textContent,1);
 assert.equal(els.stop.disabled,true,"Parar precisa desativar o stream");
 assert.match(els.state.textContent,/PRONTO/);
 await els.manual.fire("click");
 assert.equal(els.total.textContent,2,"Correção manual deve funcionar");
 await els.check.fire("click");
 assert.match(els.diagnostic.textContent,/Versão: 2.1/);
 await els.export.fire("click");
 await els.reset.fire("click");
 assert.equal(els.total.textContent,0,"Zerar precisa limpar contadores");
 els.countMode.value="crossing";await els.countMode.fire("change");
 assert.match(els.countExplanation.textContent,/linha verde/);
 detectionNum=0;manualStopAt=5;
 sequence=[
 {bbox:[200,95,100,80],class:"car",score:.94},
 {bbox:[235,95,100,80],class:"car",score:.94},
 {bbox:[275,95,100,80],class:"car",score:.94},
 {bbox:[310,95,100,80],class:"car",score:.94},
 {bbox:[320,95,100,80],class:"car",score:.94}
 ];
 await els.start.fire("click");await untilCount(5);
 assert.equal(els.total.textContent,1,"Cruzamento da linha deve gerar uma passagem");
 console.log("OK: sintaxe, câmera simulada, contagem por aparição, cruzamento, parar, correção manual, diagnóstico, CSV e zerar.");
}
test().catch(e=>{console.error(e);process.exitCode=1});
