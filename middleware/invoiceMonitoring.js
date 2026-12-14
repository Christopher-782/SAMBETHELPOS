"use strict";
// Invalidation only, no invoice IDs, supplier names, quantities or branch data.
// Each client re-fetches its authorized, location-scoped data after commit.
function notifyInvoiceMonitoring(req,res,next){
  if (["POST","PATCH","PUT","DELETE"].includes(req.method)) {
    res.once("finish",()=>{
      if(res.statusCode>=200&&res.statusCode<300){
        req.app.get("io")?.to(["role:director","role:manager","role:supervisor"]).emit("invoice-monitoring:changed");
      }
    });
  }
  next();
}
module.exports={notifyInvoiceMonitoring};
