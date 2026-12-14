'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
function load(file, dependencies){
 const module={exports:{}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{module,require(name){if(name in dependencies)return dependencies[name];throw Error('Unexpected dependency '+name);}});
 return module.exports;
}
const branch='6a0cc4ad-8a8d-4a3d-a123-cc01a22cbbb1';
function fixture({deny=false, error=null}={}){
 const calls=[];
 const rows=[{id:'p1',name:'Rice',sku:'RICE',barcodes:['00123'],exact_code:true,exact_code_count:1,available_quantity:'5',quantity_in_stock:'7',reserved_quantity:'2'}];
 const service=load('utils/productLookup.js',{
  '../config/supabase':{getSupabaseAdmin:()=>({rpc:async(name,args)=>{calls.push({name,args});return {data:rows,error};}}),throwIfSupabaseError:e=>{if(e)throw e;}},
  './supabaseData':{requireUuid:v=>{if(v!==branch)throw Error('Invalid branch');return v;},locationScope:async()=>{if(deny)throw Error('Forbidden');return {selectedLocation:{id:branch}};},apiError:m=>Error(m)},
 });
 return {service,calls,rows};
}
test('lookup uses one RPC, bounded result size, preserves leading zeros and literal punctuation',async()=>{
 const {service,calls,rows}=fixture(); const result=await service.lookupProducts({},branch,'  00123  ');
 assert.equal(result.rows,rows); assert.equal(calls.length,1); assert.equal(calls[0].name,'app_product_lookup'); assert.equal(calls[0].args.p_query,'00123'); assert.equal(calls[0].args.p_limit,40); assert.equal(calls[0].args.p_mode,'available');
 await service.lookupProducts({},branch,'Rice, 5%_(x)','catalog'); assert.equal(calls[1].args.p_query,'Rice, 5%_(x)');assert.equal(calls[1].args.p_mode,'catalog');
});
test('forbidden branch, invalid branch and long searches do not reach database',async()=>{
 const f=fixture({deny:true});await assert.rejects(f.service.lookupProducts({},branch,'rice'),/Forbidden/);assert.equal(f.calls.length,0);
 const g=fixture();await assert.rejects(g.service.lookupProducts({},'bad','rice'),/Invalid branch/);await assert.rejects(g.service.lookupProducts({},branch,'x'.repeat(151)),/150/);assert.equal(g.calls.length,0);
});
test('blank searches return no data and RPC failure propagates',async()=>{
 const f=fixture({error:Error('database offline')});assert.equal((await f.service.lookupProducts({},branch,'  ')).rows.length,0);assert.equal(f.calls.length,0);await assert.rejects(f.service.lookupProducts({},branch,'rice'),/offline/);
});
test('POS response retains branch quantities and exact match ambiguity metadata',async()=>{
 const f=fixture();const c=load('controllers/posController.js',{'../utils/productLookup':f.service});let payload;await c.getPosCatalog({user:{},query:{locationId:branch,q:'00123'}},{status(){return this;},json(v){payload=v;}},e=>{throw e;});const p=payload.data.products[0];assert.equal(p.barcode,'00123');assert.equal(p.physicalQuantity,7);assert.equal(p.quantityInStock,5);assert.equal(p.reservedQuantity,2);assert.equal(p.exactCodeCount,1);assert.equal(p.exactCode,true);assert.equal(f.calls.length,1);
});
