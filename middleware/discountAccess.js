"use strict";
const { PERMISSIONS, hasPermission } = require("../constants/permissions");
function amount(value){const number=Number(value);return Number.isFinite(number)&&number>0?number:0;}
function requireDiscountAccess(req,res,next){
  const sale=amount(req.body?.discountAmount);
  const items=Array.isArray(req.body?.items)?req.body.items.reduce((sum,item)=>sum+amount(item?.discountAmount),0):0;
  if(sale+items<=0)return next();
  if(!hasPermission(req.user,PERMISSIONS.DISCOUNTS_APPLY))return res.status(403).json({success:false,message:"Only Supervisors, Managers and Directors can apply discounts."});
  return next();
}
module.exports={requireDiscountAccess};
