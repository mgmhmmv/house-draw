// LibreDWG's Emscripten glue builds two of its helpers with `new Function`, which Cloudflare
// Workers forbid. This swaps them for plain closures that do the same work (what Emscripten emits
// with DYNAMIC_EXECUTION=0). Runs after `npm install`; safe to run again.
import fs from 'node:fs';

// The module also asks for 1 GB of memory up front (16384 pages), far over a Worker's 128 MB, so it
// could not even start there. Its data and stack need under 8 MB and it grows its memory as it
// reads, so it now starts at 16 MB.
const wasmFile = new URL('../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm', import.meta.url);
if (fs.existsSync(wasmFile)) {
  const b = fs.readFileSync(wasmFile);
  let i = 8;
  const leb = () => {
    let r = 0, sh = 0, x;
    do { x = b[i++]; r += (x & 127) * 2 ** sh; sh += 7; } while (x & 128);
    return r;
  };
  while (i < b.length) {
    const id = b[i++];
    const end = leb() + i;
    if (id === 5) {
      leb(); // count
      const flags = leb();
      const at = i;
      const min = leb();
      const len = i - at;
      const PAGES = 256;
      if (min > PAGES) {
        if (len < 2) throw new Error('libredwg wasm: initial memory field too short to rewrite');
        // Same byte length, padded LEB128, so nothing after it moves.
        for (let k = 0; k < len; k++) b[at + k] = ((PAGES >> (7 * k)) & 127) | (k < len - 1 ? 128 : 0);
        fs.writeFileSync(wasmFile, b);
        console.log(`Patched libredwg-web memory: ${min} → ${PAGES} initial pages${flags & 1 ? ' (grows as needed)' : ''}.`);
      }
      break;
    }
    i = end;
  }
}

const file = new URL('../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.js', import.meta.url);
if (!fs.existsSync(file)) process.exit(0);
let s = fs.readFileSync(file, 'utf8');
if (s.includes('/*patched:no-eval*/')) process.exit(0);

const inv0 = s.indexOf('function createJsInvoker(');
const inv1 = s.indexOf('function craftInvokerFunction(');
if (inv0 < 0 || inv1 < inv0) throw new Error('libredwg glue: createJsInvoker not found');
const invoker = `/*patched:no-eval*/function createJsInvoker(argTypes,isClassMethodFunc,returns,isAsync){var needsDestructorStack=usesDestructorStack(argTypes);var argCount=argTypes.length-2;var dtorIdx=[];if(!needsDestructorStack){for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i){if(argTypes[i].destructorFunction!==null)dtorIdx.push(i)}}return function(humanName,throwBindingError,invoker,fn,runDestructors,fromRetWire,toClassParamWire,...rest){var toArg=rest.slice(0,argCount),dtors=rest.slice(argCount);return function(...args){var destructors=needsDestructorStack?[]:null;var wired=[fn];var thisWired;if(isClassMethodFunc){thisWired=toClassParamWire(destructors,this);wired.push(thisWired)}var argW=[];for(var i=0;i<argCount;++i){argW.push(toArg[i](destructors,args[i]));wired.push(argW[i])}var rv=invoker(...wired);if(needsDestructorStack){runDestructors(destructors)}else{for(var k=0;k<dtorIdx.length;k++){var idx=dtorIdx[k];dtors[k](idx===1?thisWired:argW[idx-2])}}if(returns)return fromRetWire(rv)}}}`;
s = s.slice(0, inv0) + invoker + s.slice(inv1);

const em = 'var invokerFunction=new Function(Object.keys(captures),functionBody)(...Object.values(captures));';
if (!s.includes(em)) throw new Error('libredwg glue: emval invoker not found');
s = s.replace(
  em,
  'var invokerFunction=function(handle,methodName,destructorsRef,args){var a=argFromPtr.map((f,i)=>f(args+i*GenericWireTypeSize));var v;switch(kind){case 0:v=Emval.toValue(handle)(...a);break;case 2:v=new(Emval.toValue(handle))(...a);break;case 3:v=a[a.length-1];break;case 1:{var o=Emval.toValue(handle);v=o[getStringOrSymbol(methodName)](...a);break}}if(!retType.isVoid)return emval_returnValue(toReturnWire,destructorsRef,v)};'
);
if (/new Function\(/.test(s)) throw new Error('libredwg glue: new Function still present');
fs.writeFileSync(file, s);
console.log('Patched libredwg-web for Cloudflare Workers.');
