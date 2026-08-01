"use strict";
const { PERMISSIONS, hasPermission } = require("../constants/permissions");
function canManageInventory(user) { return hasPermission(user, PERMISSIONS.INVENTORY_MANAGE); }
function requireInventoryAccess(req,res,next){
  if(!canManageInventory(req.user)) return res.status(403).json({success:false,message:"Inventory management is restricted to Directors, Managers and Supervisors."});
  return next();
}
module.exports={canManageInventory,requireInventoryAccess};
