"use strict";
const { PERMISSIONS, hasPermission } = require("../constants/permissions");
function canAccessFinance(user){return hasPermission(user,PERMISSIONS.REPORTS_VIEW);}
function requireFinancialAccess(req,res,next){
  if(!canAccessFinance(req.user)) return res.status(403).json({success:false,message:"Financial modules are restricted to Directors, Managers and Supervisors."});
  return next();
}
module.exports={canAccessFinance,requireFinancialAccess};
