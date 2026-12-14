'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../controllers/purchaseController.js'),'utf8');
function fixture(){
 const calls=[];const header={id:'invoice-1',location_id:'branch-1',total_amount:1000,amount_paid:0,status:'posted',payment_term:'sales70'};
 const results={purchase_invoices:{data:[header],count:1},invoice_monitoring:{data:[{id:header.id,item_count:4,sales_percent:70,eligibility:'due'}]}};
 const db={from(table){calls.push(['table',table]);assert.ok(results[table],`Unexpected hydration of ${table}`);let query={then:(resolve,reject)=>Promise.resolve(results[table]).then(resolve,reject)};for(const m of ['select','in','eq','or','gte','lte','order','range'])query[m]=(...args)=>{calls.push([table,m,...args]);return query};return query;},rpc(name,args){calls.push(['rpc',name,args]);return Promise.resolve({data:{totalInvoices:10001,draftCount:5,postedPurchases:100000,unpaidBalance:80000}});}};
 const module={exports:{}};
 vm.runInNewContext(source,{module,require(name){if(name==='node:crypto')return require(name);if(name.includes('productLookup'))return {};if(name.includes('config/supabase'))return {getSupabaseAdmin:()=>db,throwIfSupabaseError:e=>{if(e)throw e;}};if(name.includes('supabaseData'))return {num:v=>Number(v)||0,mapLocation:r=>r,locationScope:async()=>({locationIds:['branch-1'],locations:[{id:'branch-1',name:'Branch 1'}]}),paginate:()=>({from:0,to:19}),paginationPayload:(p,count)=>({count})};throw Error(name);}});
 return {controller:module.exports,calls};
}
test('compact invoice register fetches only header, summary and monitoring; preserves item count and due status',async()=>{
 const {controller,calls}=fixture();let payload;
 await controller.listPurchaseInvoices({query:{compact:'1',dateFrom:'2026-12-01',dateTo:'2026-12-14'},user:{}},{json:r=>{payload=r;}},e=>{throw e;});
 assert.equal(payload.data.invoices[0].itemCount,4);assert.equal(payload.data.invoices[0].monitoring.eligibility,'due');assert.equal(payload.data.invoices[0].items.length,0);
 assert.equal(payload.data.summary.totalInvoices,10001);assert.equal(payload.data.invoices[0].location.name,'Branch 1');
 const rpc=calls.find(c=>c[0]==='rpc');assert.equal(rpc[1],'invoice_register_summary');assert.equal(rpc[2].p_locations[0],'branch-1');assert.equal(rpc[2].p_from,'2026-12-01T00:00:00+01:00');assert.equal(rpc[2].p_to,'2026-12-14T23:59:59.999+01:00');
 const tables=calls.filter(c=>c[0]==='table').map(c=>c[1]);assert.deepEqual(tables,['purchase_invoices','invoice_monitoring']);
});
