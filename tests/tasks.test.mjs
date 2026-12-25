import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

test('parent and child reconcile ticks and undos across conflicts and reconnects', async () => {
  const rows=new Map();
  let online=true;
  const fetch=async (_,opts)=>{
    if(!online) throw Error('offline');
    const {token,payload,revision}=JSON.parse(opts.body);
    let row=rows.get(token)||{revision:0,payload:null};
    if(payload && revision!==row.revision) return Response.json(row,{status:409});
    if(payload) rows.set(token,row={revision:revision+1,payload});
    return Response.json(row);
  };
  const start=new Function('fetch',readFileSync('public/tasks.js','utf8')+';return startTaskSync')(fetch);
  const access=()=>({token:randomBytes(32).toString('hex'),key:randomBytes(32).toString('base64')});
  const a=access(),b=access();
  function device(creds,storage=Object.create({getItem(k){return this[k]},setItem(k,v){this[k]=v},removeItem(k){delete this[k]}})){
    const d={storage};
    return Object.assign(d,start({access:creds,kid:creds===a?'a':'b',storage,legacy:{},valid:()=>true,apply:s=>d.state=s,status:s=>d.status=s}));
  }
  async function settled(...clients){
    for(let i=0;i<200;i++){
      if(clients.every(c=>c.status==='ok'))return;
      await new Promise(r=>setTimeout(r,5));
    }
    assert.fail('did not sync');
  }
  const child=device(a),parent=device(a),other=device(b);
  child.change('homework',true);await settled(child);await parent.sync();
  assert(parent.state.homework.done);
  await other.sync();assert(!other.state.homework);
  parent.change('homework',false);await settled(parent);await child.sync();
  assert.equal(child.state.homework.done,false);
  online=false;child.change('offline',true);await new Promise(r=>setTimeout(r,10));assert.equal(child.status,'pending');
  online=true;const reopened=device(a,child.storage);await reopened.sync();await parent.sync();assert(parent.state.offline.done);
  parent.change('A',true);reopened.change('B',true);await settled(parent,reopened);
  await parent.sync();assert(parent.state.A.done&&parent.state.B.done);
  assert(!rows.get(a.token).payload.includes('homework'));
});
