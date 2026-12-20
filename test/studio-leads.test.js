const test=require('node:test');
const assert=require('node:assert/strict');
const {createService,defaultSettings,normalizeRequest,calculate,validateSettings}=require('../lib/studio-leads');
function database(seed={}) {
 const data=new Map(Object.entries(structuredClone(seed)));let sequence=0,queue=Promise.resolve();
 const snap=key=>({id:key.split('/')[1],exists:data.has(key),data:()=>structuredClone(data.get(key))});
 function collection(name) {
  return {
   doc(id=`auto-${++sequence}`){const key=`${name}/${id}`;return {key,id,get:async()=>snap(key)};},
   where(field,op,value){
    assert.equal(op,'==');
    const matches=key=>key.startsWith(name+'/') && data.get(key)[field]===value;
    return {limit:n=>({get:async()=>({docs:[...data.keys()].filter(matches).slice(0,n).map(snap)})})};
   }
  };
 }
 return {data,collection,
  runTransaction(fn){
   const work=queue.then(async()=>{
    const writes=[];
    const result=await fn({
     get(ref){assert.equal(writes.length,0,'Firestore reads must precede writes');return ref.get();},
     set(ref,value,options){writes.push(()=>data.set(ref.key,options?.merge?{...data.get(ref.key),...value}:value));},
     update(ref,value){assert.ok(data.has(ref.key),'Cannot update a missing document');this.set(ref,value,{merge:true});}
    });
    writes.forEach(write=>write());
    return result;
   });
   queue=work.catch(()=>{});
   return work;
  },
  batch(){const writes=[];return {set:(ref,value)=>writes.push(()=>data.set(ref.key,value)),commit:async()=>writes.forEach(fn=>fn())};}
 };
}
const message={name:'Example Client',email:'client@example.test',message:'A project brief',status:'new',config:{country:'MT',siteType:'CORPORATE',designType:'CUSTOM',pageCount:3,features:['seo','multilang'],addons:['google_maps'],deliverySpeed:'FAST',maintenanceLevel:'BASIC'}};
const actor={source:'gateway',role:'admin',id:'operator'};
async function review(service,source,choice={newClient:true}) {
 const {preview,version}=await service.prepare(source,actor);
 assert.ok(preview && version);
 return {...source,...choice,version,confirm:true};
}
test('a reviewed configurator lead creates a linked client, draft quote and project without a browser',async()=>{
 const db=database({'messages/message-1':message}),service=createService(db,()=>1);
 const source={messageId:'message-1'};
 const {preview,version}=await service.prepare(source,actor);
 assert.deepEqual(preview.contact,{name:message.name,email:message.email});
 assert.equal(preview.budget,5025);assert.equal(preview.fields.pageCount,3);
 assert.deepEqual(Object.fromEntries(db.data),{'messages/message-1':message});
 const result=await service.prepare({...source,confirm:true,version,newClient:true,name:'Forged',budget:1,fields:{pageCount:50}},actor);
 const project=db.data.get('projects/'+result.projectId),quote=db.data.get('quotes/'+result.quoteId),lead=db.data.get('messages/message-1');
 assert.equal(project.clientName,message.name);assert.equal(project.pageCount,3);assert.equal(project.budget,preview.budget);
 assert.equal(project.sourceMessageId,'message-1');assert.equal(quote.messageId,'message-1');assert.equal(quote.projectId,lead.projectId);
 assert.equal(quote.clientId,project.clientId);assert.equal(project.clientId,lead.clientId);
 assert.equal([...db.data.values()].find(record=>record.action==='lead_prepared').actorId,actor.id);
 assert.equal(lead.pipelineStatus,'prepared');assert.equal(lead.dossierCreated,true);assert.equal(quote.status,'draft');assert.equal(project.finalApproved,false);assert.equal(project.workflowStage,'proposal');
 assert.equal(project.hasSeo,true);assert.equal(project.isMultiLang,true);assert.equal(quote.currency,'EUR');assert.equal(quote.breakdown.finalTotal,5025);assert.ok(db.data.has('clients/'+project.clientId));
});
test('concurrent duplicate preparation never duplicates linked records or overwrites an operator stage',async()=>{
 const db=database({'messages/message-1':message}),service=createService(db,()=>1);
 const input=await review(service,{messageId:'message-1'});
 const [one,two]=await Promise.all([service.prepare(input,actor),service.prepare(input,actor)]);assert.equal(one.projectId,two.projectId);assert.equal(two.idempotent,true);
 const key='projects/'+one.projectId;db.data.get(key).workflowStage='review';
 assert.equal((await createService(db).prepare({messageId:'message-1'},actor)).projectId,one.projectId);
 assert.equal(db.data.get(key).workflowStage,'review');
 for(const name of ['clients','projects','quotes','studio_audit'])assert.equal([...db.data.keys()].filter(key=>key.startsWith(name+'/')).length,1);
});
test('only a Gateway admin can confirm a current preview and one explicit client choice',async()=>{
 const db=database({'messages/m':message}),service=createService(db);
 const input=await review(service,{messageId:'m'});
 for(const user of [null,{...actor,role:'viewer'},{...actor,source:'google'}])
  await assert.rejects(service.prepare(input,user),{code:'authentication_required'});
 for(const choice of [{newClient:false},{clientId:'other'}])
  await assert.rejects(service.prepare({...input,...choice},actor),{code:'invalid_choice'});
 await assert.rejects(service.prepare({...input,newClient:false,clientId:'missing'},actor),{code:'client_missing'});
 await assert.rejects(service.prepare({...input,newClient:false,clientId:'invalid/id'},actor),{code:'invalid_id'});
 await assert.rejects(service.prepare({...input,version:undefined},actor),{code:'source_changed'});
 assert.deepEqual(Object.fromEntries(db.data),{'messages/m':message});
 db.data.get('messages/m').message='Changed scope';
 const before=structuredClone(db.data);
 await assert.rejects(service.prepare(input,actor),{code:'source_changed'});
 assert.deepEqual(db.data,before);assert.equal(db.data.size,1);
});
test('shared email does not merge clients and explicit selection preserves the existing record and history',async()=>{
 const db=database({'messages/a':message,'messages/b':message,'messages/c':message}),service=createService(db);
 const first=await service.prepare(await review(service,{messageId:'a'}),actor);
 const second=await service.prepare(await review(service,{messageId:'b'}),actor);
 assert.notEqual(first.clientId,second.clientId);
 const key='clients/'+first.clientId;
 Object.assign(db.data.get(key),{name:'Existing agency',email:'office@example.test',notes:'Preserve'});
 const third=await service.prepare(await review(service,{messageId:'c'},{clientId:first.clientId}),actor);
 const client=db.data.get(key);
 assert.equal(db.data.get('projects/'+third.projectId).clientName,'Existing agency');
 assert.equal(db.data.get('quotes/'+third.quoteId).clientEmail,'office@example.test');assert.equal(client.notes,'Preserve');
 assert.equal(client.email,'office@example.test');assert.equal(client.name,'Existing agency');
 assert.deepEqual(client.messageIds,['a','c']);assert.deepEqual(client.projectIds,[first.projectId,third.projectId]);
 assert.deepEqual(client.quoteIds,[first.quoteId,third.quoteId]);assert.equal(client.totalProjects,2);
});
test('legacy reverse links reopen the original project and ambiguous matches stop without writes',async()=>{
 const db=database({'messages/m':message,'projects/old':{sourceMessageId:'m',finalApproved:true}}),service=createService(db);
 assert.equal((await service.prepare({messageId:'m'},actor)).projectId,'old');
 db.data.set('projects/other',{sourceMessageId:'m'});
 await assert.rejects(service.prepare({messageId:'m'},actor),{code:'link_conflict'});
 db.data.delete('projects/other');db.data.get('messages/m').projectId='deleted';db.data.delete('projects/old');
 await assert.rejects(service.prepare({messageId:'m'},actor),{code:'missing_record'});
 assert.equal(db.data.size,1);
});
test('accepted proposal and message share one project even with a one-way legacy link',async()=>{
 const quote={status:'accepted',clientId:'old',quoteNumber:'Q-1',totalPrice:1200,currency:'EUR'};
 const db=database({'clients/old':{name:'Owner',quoteIds:['q'],totalQuotes:1},'quotes/q':quote,
  'messages/m':{...message,quoteId:'q'}}),service=createService(db);
 const input=await review(service,{quoteId:'q'},{clientId:'old'});
 await assert.rejects(service.prepare({...input,clientId:'other'},actor),{code:'invalid_choice'});
 const result=await service.prepare(input,actor);
 assert.equal(db.data.get('messages/m').projectId,result.projectId);
 assert.equal(db.data.get('projects/'+result.projectId).budget,1200);
 assert.equal(db.data.get('projects/'+result.projectId).quoteId,'q');
 const proposal=db.data.get('quotes/q');
 assert.equal(proposal.projectId,result.projectId);
 for(const [key,value] of Object.entries(quote))assert.equal(proposal[key],value);
 assert.equal(db.data.get('clients/old').totalQuotes,1);
 assert.equal((await service.prepare({messageId:'m'},actor)).projectId,result.projectId);
});
test('incomplete enquiries do not invent contact, scope or pricing and later pricing preserves the chosen links',async()=>{
 const db=database({'messages/m':{name:'Company',message:'Details later',source:'contact-form',country:'TR'},
  'messages/empty':{email:'invalid'}}),service=createService(db);
 await assert.rejects(service.prepare(await review(service,{messageId:'empty'}),actor),{code:'missing_contact'});
 const price={requestId:'price-unconfigured',request:{customerName:'Company',customerEmail:'billing@example.test'}};
 await assert.rejects(service.save({...price,messageId:'m'},actor),{code:'client_required'});
 const {projectId,clientId,quoteId}=await service.prepare(await review(service,{messageId:'m'}),actor);
 const project=db.data.get('projects/'+projectId);
 assert.equal(quoteId,null);assert.equal(project.source,'contact-form');assert.equal(project.description,'Details later');
 assert.equal(db.data.get('clients/'+clientId).email,'');
 for(const key of ['budget','country','pageCount','siteType','currency'])assert.equal(project[key],undefined);
 const priced=await service.save({...price,projectId},actor);
 assert.equal(db.data.get('quotes/'+priced.quoteId).clientId,clientId);
 assert.equal(db.data.get('quotes/'+priced.quoteId).messageId,'m');
 assert.equal(db.data.get('messages/m').quoteId,priced.quoteId);
 assert.equal(db.data.get('projects/'+projectId).sourceMessageId,'m');
 assert.equal(db.data.get('clients/'+clientId).email,'');assert.equal(db.data.get('clients/'+clientId).totalProjects,1);
});
test('pricing a project cannot reassign a message that already points to a different project',async()=>{
 const seed={'projects/p':{sourceMessageId:'m',clientId:'c'},'clients/c':{name:'Owner'},'messages/m':{...message,projectId:'other'}};
 const db=database(seed),service=createService(db);
 await assert.rejects(service.save({requestId:'price-stale',projectId:'p',request:{customerName:'Owner'}},actor),{code:'link_conflict'});
 assert.deepEqual(Object.fromEntries(db.data),seed);
});
test('manual pricing saves recompute totals and ignore a forged browser breakdown',async()=>{
 const db=database(),service=createService(db,()=>1);const input={requestId:'manual-example',request:{customerName:'Example',customerEmail:'example@example.test',country:'MT',siteType:'LANDING',pageCount:2,discountValue:100},breakdown:{finalTotal:0}};
 const one=await service.save(input,{id:'admin'}),two=await service.save(input,{id:'admin'});assert.equal(one.projectId,two.projectId);assert.equal(one.breakdown.finalTotal,900);assert.equal(db.data.get('quotes/'+one.quoteId).totalPrice,900);
});
test('finalized projects and non-lead system records cannot be modified by pricing',async()=>{
 const db=database({'messages/system-record':{...message,type:'report'}}),service=createService(db,()=>1);
 await assert.rejects(service.prepare({messageId:'system-record'},actor),{code:'not_a_lead'});
 const one=await service.save({requestId:'manual-example',request:{customerName:'Example'}},{id:'admin'});db.data.get('projects/'+one.projectId).finalApproved=true;
 await assert.rejects(service.save({requestId:'manual-example',request:{customerName:'Example',projectId:one.projectId}},{id:'admin'}),{code:'project_finalized'});
});
test('pricing settings validate factors and never accept secret-bearing extra fields',()=>{
 const input={...defaultSettings(),apiKey:'test-only-value'},value=validateSettings(input);assert.equal(value.apiKey,undefined);
 input.config.TR.pageRate=-1;assert.throws(()=>validateSettings(input),{code:'invalid_pricing'});
});
test('country is independent of English UI language and all requested features affect server pricing',()=>{
 const settings=defaultSettings(),tr=normalizeRequest({country:'TR',features:['seo','multilang'],pageCount:3});
 assert.equal(tr.country,'TR');assert.ok(calculate(tr,settings).seo>0);assert.ok(calculate(tr,settings).multiLang>0);
 assert.throws(()=>normalizeRequest({discountValue:Infinity}),{code:'invalid_pricing'});
});

test('a stale pricing configuration cannot silently save a different total',async()=>{
 const db=database(),service=createService(db,()=>1),before=await service.settings();
 const changed=defaultSettings();changed.config.MT.pageRate=120;await service.saveSettings(changed,{id:'admin'});
 await assert.rejects(service.save({requestId:'manual-version-test',pricingVersion:before.version,request:{customerName:'Example',country:'MT'}},{id:'admin'}),{code:'pricing_changed'});
 assert.equal([...db.data.keys()].filter(key=>key.startsWith('quotes/')).length,0);
});

test('contact-derived names and literal search text are escaped before HTML rendering',()=>{
 const vm=require('node:vm'),fs=require('node:fs'),context={};
 vm.runInNewContext(fs.readFileSync('src/admin/search.js','utf8'),context);
 const value='<img src=x onerror=alert(1)> & \"quoted\"';
 assert.equal(context.highlightMatch(value,''),'&lt;img src=x onerror=alert(1)&gt; &amp; &quot;quoted&quot;');
 assert.equal(context.highlightMatch('A [literal] company','[literal]'),'A <span class="search-highlight">[literal]</span> company');
 assert.ok(!context.highlightMatch(value,'img').includes('<img'));
});

test('plain contact messages retain the existing ten-page default without changing explicit page counts',()=>{
 assert.equal(normalizeRequest({name:'Example'}).pageCount,10);assert.equal(normalizeRequest({name:'Example',pageCount:1}).pageCount,1);
});
