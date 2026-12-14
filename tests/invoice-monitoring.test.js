"use strict";
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {notifyInvoiceMonitoring}=require('../middleware/invoiceMonitoring');
function run(method,status){
 const calls=[];const res=new EventEmitter();res.statusCode=status;
 const req={method,app:{get:()=>({to:rooms=>({emit:(event,...data)=>calls.push({rooms,event,data})})})}};
 let nextCalled=0;notifyInvoiceMonitoring(req,res,()=>nextCalled++);
 assert.equal(nextCalled,1);assert.equal(calls.length,0,'must not notify before response finishes');
 res.emit('finish');return calls;
}
test('successful POST invalidates authorized invoice dashboard without exposing data',()=>{
 const calls=run('POST',201);assert.deepEqual(calls,[{rooms:['role:director','role:manager','role:supervisor'],event:'invoice-monitoring:changed',data:[]}]);
});
test('read requests and failed writes do not invalidate dashboard',()=>{
 for(const [method,status] of [['GET',200],['POST',400],['PATCH',403],['DELETE',500]]) assert.deepEqual(run(method,status),[]);
});
test('successful update and delete notify only after completion',()=>{
 for(const method of ['PATCH','PUT','DELETE'])assert.equal(run(method,200).length,1);
});
