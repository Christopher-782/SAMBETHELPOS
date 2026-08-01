"use strict";
require("dotenv").config();
const fs = require("node:fs");
const path = require("node:path");
const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");

async function main(){
  const required=[
    "constants/permissions.js","middleware/authorization.js","middleware/security.js",
    "middleware/audit.js","services/auditService.js","controllers/securityController.js",
    "routes/securityRouter.js","Public/security-access.js",
  ];
  const files=Object.fromEntries(required.map((file)=>[file,fs.existsSync(path.join(__dirname,"..",file))]));
  const missing=Object.entries(files).filter(([,exists])=>!exists).map(([file])=>file);
  if(missing.length)throw new Error(`Missing Phase 1 files: ${missing.join(", ")}`);
  const supabase=getSupabaseAdmin();
  const {data,error}=await supabase.rpc("phase1_security_capabilities");
  throwIfSupabaseError(error,"Validate Phase 1 security");
  const {data:users,error:userError}=await supabase.from("app_users").select("id,role,is_active,has_all_location_access");
  throwIfSupabaseError(userError,"Validate final roles");
  const {data:access,error:accessError}=await supabase.from("user_location_access").select("user_id,location_id");
  throwIfSupabaseError(accessError,"Validate location assignments");
  const counts=new Map();for(const row of access||[])counts.set(row.user_id,(counts.get(row.user_id)||0)+1);
  const invalid=(users||[]).filter((user)=>!["director","manager","supervisor","cashier"].includes(user.role)||(user.has_all_location_access!==(user.role==="director"))||(user.role==="director"?(counts.get(user.id)||0)!==0:(counts.get(user.id)||0)!==1));
  const result={ok:Boolean(data?.ok)&&!invalid.length,capability:data,files,users:{count:(users||[]).length,invalid:invalid.length},locationAssignments:{count:(access||[]).length}};
  console.log(JSON.stringify(result,null,2));
  if(!result.ok)process.exitCode=1;
}
main().catch((error)=>{console.error(JSON.stringify({ok:false,error:error.message,code:error.code||null},null,2));process.exit(1);});
