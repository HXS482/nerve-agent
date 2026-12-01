const WebSocket = require('ws');
const http = require('http');
const PORT = Number(process.env.CDP_PORT || 9333);
function listTargets(port) {
  return new Promise((res, rej) => {
    http.get({host:'127.0.0.1',port,path:'/json/list'}, r => {
      let s=''; r.on('data',d=>s+=d); r.on('end',()=>res(JSON.parse(s)));
    }).on('error',rej);
  });
}
async function session(fn) {
  const targets = await listTargets(PORT);
  const page = targets.find(t => t.type === 'page' && t.title !== 'DevTools');
  const ws = new WebSocket(page.webSocketDebuggerUrl, {perMessageDeflate:false, maxPayload: 200*1024*1024});
  await new Promise((res,rej)=>{ ws.on('open',res); ws.on('error',rej); });
  let nextId = 1;
  const pending = new Map();
  ws.on('message', m => {
    const msg = JSON.parse(m.toString());
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  });
  const send = (method, params={}) => new Promise((res,rej)=>{
    const id = nextId++;
    pending.set(id, msg => msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result));
    ws.send(JSON.stringify({id, method, params}));
    setTimeout(()=>{ if(pending.has(id)){pending.delete(id); rej(new Error('timeout '+method));} }, 30000);
  });
  try { return await fn(send); } finally { ws.close(); }
}
(async()=>{
  const script = require('fs').readFileSync(process.argv[2],'utf8');
  await session(async (send) => {
    await send('Page.enable').catch(()=>{});
    const out = await eval(script)(send);
    if (out !== undefined) console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 2));
  });
})().catch(e=>{console.error('FAIL', e.message); process.exit(1);});
