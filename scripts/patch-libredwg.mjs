// LibreDWG's Emscripten glue builds two of its helpers with `new Function`, which Cloudflare
// Workers forbid. This swaps them for plain closures that do the same work (what Emscripten emits
// with DYNAMIC_EXECUTION=0). Runs after `npm install`; safe to run again.
import fs from 'node:fs';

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
