// Per-child encrypted task state. Neither a task id nor its status travels in plaintext.
function startTaskSync({url, kid, access, storage, legacy, valid, apply, status}) {
  const prefix = 'ourday.queue.' + access.token.slice(0,20) + '.';
  const encode = data => btoa(Array.from(data,c=>String.fromCharCode(c)).join(''));
  const decode = str => Uint8Array.from(atob(str), c=>c.charCodeAt(0));
  const key = crypto.subtle.importKey('raw',decode(access.key),'AES-GCM',false,['encrypt','decrypt']);
  const aad = new TextEncoder().encode('ourday/task/v1/'+kid);
  async function seal(state) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = new TextEncoder().encode(JSON.stringify(state));
    const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},await key,bytes);
    return encode(new Uint8Array([...iv,...new Uint8Array(encrypted)]));
  }
  async function open(payload) {
    if (!payload) return {};
    const bytes = decode(payload);
    const data = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:aad},await key,bytes.slice(12));
    return JSON.parse(new TextDecoder().decode(data));
  }
  async function call(change={}) {
    const response = await fetch(url,{method:'POST',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
      signal:AbortSignal.timeout(12000),body:JSON.stringify({token:access.token,...change})});
    if (!response.ok && response.status!==409) throw Error('Sync unavailable');
    const row = await response.json();
    if (!Number.isSafeInteger(row.revision) || (row.revision && !row.payload)) throw Error('Invalid response');
    return row;
  }
  const pending = () => Object.keys(storage).filter(k=>k.startsWith(prefix)).map(k=>[k.slice(prefix.length),storage.getItem(k)]).filter(([,v])=>v);
  // value: an optional short string carried with the mark (personal look choices use it).
  function enqueue(id,done,time=Date.now(),value){
    if (!valid(id)) return;
    storage.setItem(prefix+id,JSON.stringify({done,time,uid:crypto.randomUUID(),...(typeof value==='string'?{value:value.slice(0,40)}:{})}));
  }
  const migrated = 'ourday.imported.' + access.token.slice(0,20) + '.' + kid;
  if (!storage.getItem(migrated)) {
    for (const [id,v] of Object.entries(legacy)) if (v && !storage.getItem(prefix+id)) enqueue(id,true,Date.parse(v.at)||1);
    storage.setItem(migrated,'1');
  }
  let running=false, again=false, stopped=false;
  async function sync(){
    if(stopped) return;
    if(running){again=true;return;}
    running=true;
    try {
      let row=await call();
      for(let attempt=0;attempt<5 && !stopped;attempt++){
        const state=await open(row.payload);
        const batch=pending();
        let changed=false;
        for(const [id,raw] of batch){
          if(!valid(id)) continue;
          const entry=JSON.parse(raw), prev=state[id];
          if(!prev || entry.time>prev.time || (entry.time===prev.time && entry.uid>prev.uid)){
            state[id]=entry;
            changed=true;
          }
        }
        if(changed){
          for(const id of Object.keys(state)) if(!valid(id) && state[id].time<Date.now()-90*86400000) delete state[id];
          const payload=await seal(state);
          row=await call({revision:row.revision,payload});
          if(row.payload!==payload) continue; // another device committed first
        }
        if(stopped) return;
        for(const [id,raw] of batch) if(storage.getItem(prefix+id)===raw) storage.removeItem(prefix+id);
        for(const [id,raw] of pending()) state[id]=JSON.parse(raw);
        apply(state);
        status(pending().length?'pending':'ok');
        return;
      }
      if(!stopped) status('pending');
    } catch { if(!stopped) status(pending().length?'pending':'offline'); }
    finally {running=false;if(again){again=false;void sync();}}
  }
  return {sync, stop:()=>{stopped=true;}, change(id,done,value){enqueue(id,done,Date.now(),value);status('pending');void sync();}};
}
