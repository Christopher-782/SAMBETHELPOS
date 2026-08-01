"use strict";

const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const { ROLE_VALUES } = require("../constants/roles");
const { canManageAdministration, canSendPopupAnnouncement } = require("../middleware/adminAccess");
const { userCanAccessLocation, hasAllLocationAccess } = require("../utils/locationAccess");
const {
  apiError, text, requireUuid, mapUser, mapLocation, fetchUsersByIds,
  fetchLocationsByIds,
} = require("../utils/supabaseData");

const SCOPES = ["general", "location", "direct"];
const TARGETS = ["all", "location", "role", "user"];
const PRIORITIES = ["normal", "important", "urgent"];

function publicUser(user) {
  if (!user) return null;
  return { _id:user._id||user.id,id:user.id||user._id,username:user.username,firstName:user.firstName,lastName:user.lastName,email:user.email,role:user.role,isActive:user.isActive!==false };
}

async function messageContext(rows) {
  const [users, locations] = await Promise.all([
    fetchUsersByIds(rows.flatMap((row) => [row.sender_id, row.recipient_user_id])),
    fetchLocationsByIds(rows.map((row) => row.location_id)),
  ]);
  const supabase = getSupabaseAdmin();
  const ids = rows.map((row) => row.id);
  const { data: receipts, error } = ids.length
    ? await supabase.from("chat_read_receipts").select("message_id,user_id,read_at").in("message_id", ids)
    : { data: [], error: null };
  throwIfSupabaseError(error, "Load chat read receipts");
  const readMap = new Map();
  for (const receipt of receipts || []) {
    if (!readMap.has(receipt.message_id)) readMap.set(receipt.message_id, []);
    readMap.get(receipt.message_id).push({ user: receipt.user_id, readAt: receipt.read_at });
  }
  return { users, locations, readMap };
}

function mapMessage(row, context) {
  return {
    _id: row.id, id: row.id, messageType: row.message_type, scope: row.scope,
    sender: mapUser(context.users.get(row.sender_id)),
    recipientUser: mapUser(context.users.get(row.recipient_user_id)),
    location: mapLocation(context.locations.get(row.location_id)),
    targetType: row.target_type, targetRole: row.target_role,
    title: row.title || "", body: row.body, priority: row.priority,
    popup: row.popup === true, readBy: context.readMap.get(row.id) || [],
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

async function loadMessage(id) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from("chat_messages").select("*").eq("id", id).maybeSingle();
  throwIfSupabaseError(error, "Load chat message");
  if (!data) throw apiError("Message not found.", 404);
  const context = await messageContext([data]);
  return mapMessage(data, context);
}

function emitChat(req, message) {
  const io = req.app.get("io"); if (!io) return;
  if (message.scope === "general") io.to("company").emit("chat:message", message);
  else if (message.scope === "location" && message.location) io.to(`location:${message.location._id}`).emit("chat:message", message);
  else if (message.scope === "direct" && message.recipientUser) {
    io.to(`user:${message.sender._id}`).emit("chat:message", message);
    if (message.recipientUser._id !== message.sender._id) io.to(`user:${message.recipientUser._id}`).emit("chat:message", message);
  }
}
function emitAnnouncement(req, message) {
  const io=req.app.get("io"); if(!io)return;
  if(message.targetType==="all")io.to("company").emit("announcement",message);
  else if(message.targetType==="location"&&message.location)io.to(`location:${message.location._id}`).emit("announcement",message);
  else if(message.targetType==="role"&&message.targetRole)io.to(`role:${message.targetRole}`).emit("announcement",message);
  else if(message.targetType==="user"&&message.recipientUser)io.to(`user:${message.recipientUser._id}`).emit("announcement",message);
}

async function getChatMeta(req,res,next){
  try{const supabase=getSupabaseAdmin();const[{data:users,error},locations]=await Promise.all([
    supabase.from("app_users").select("*").eq("is_active",true).order("first_name").order("last_name"),
    Promise.resolve(req.user.locationAccess||[]),
  ]);throwIfSupabaseError(error,"Load chat users");return res.json({success:true,data:{user:publicUser(req.user),users:(users||[]).map(mapUser),locations,roles:ROLE_VALUES,canBroadcast:canSendPopupAnnouncement(req.user),canManageAdministration:canManageAdministration(req.user)}});}catch(error){next(error);}
}

async function listMessages(req,res,next){
  try{const scope=String(req.query.scope||"general");if(!SCOPES.includes(scope))throw apiError("The selected chat scope is invalid.");const targetId=String(req.query.targetId||"").trim();const limit=Math.min(Math.max(Number(req.query.limit)||60,1),100);const supabase=getSupabaseAdmin();let rows=[];
    if(scope==="general"){
      let q=supabase.from("chat_messages").select("*").eq("message_type","chat").eq("scope","general").eq("is_deleted",false);if(req.query.before)q=q.lt("created_at",req.query.before);const{data,error}=await q.order("created_at",{ascending:false}).limit(limit);throwIfSupabaseError(error,"Load company chat");rows=data||[];
    }else if(scope==="location"){
      const locationId=requireUuid(targetId,"Location ID");if(!userCanAccessLocation(req.user,locationId))throw apiError("You cannot access this location conversation.",403);let q=supabase.from("chat_messages").select("*").eq("message_type","chat").eq("scope","location").eq("location_id",locationId).eq("is_deleted",false);if(req.query.before)q=q.lt("created_at",req.query.before);const{data,error}=await q.order("created_at",{ascending:false}).limit(limit);throwIfSupabaseError(error,"Load location chat");rows=data||[];
    }else{
      const recipient=requireUuid(targetId,"Direct-message user ID");const current=req.user.id||req.user._id;const{data:userRow,error:userError}=await supabase.from("app_users").select("id").eq("id",recipient).eq("is_active",true).maybeSingle();throwIfSupabaseError(userError,"Validate direct-message user");if(!userRow)throw apiError("The selected user is unavailable.",404);
      const base=()=>{let q=supabase.from("chat_messages").select("*").eq("message_type","chat").eq("scope","direct").eq("is_deleted",false);if(req.query.before)q=q.lt("created_at",req.query.before);return q;};
      const[a,b]=await Promise.all([base().eq("sender_id",current).eq("recipient_user_id",recipient).order("created_at",{ascending:false}).limit(limit),base().eq("sender_id",recipient).eq("recipient_user_id",current).order("created_at",{ascending:false}).limit(limit)]);throwIfSupabaseError(a.error,"Load direct chat");throwIfSupabaseError(b.error,"Load direct chat");rows=[...(a.data||[]),...(b.data||[])].sort((x,y)=>Date.parse(y.created_at)-Date.parse(x.created_at)).slice(0,limit);
    }
    const context=await messageContext(rows);return res.json({success:true,data:{messages:rows.reverse().map(row=>mapMessage(row,context)),hasMore:rows.length===limit}});
  }catch(error){next(error);}
}

async function sendMessage(req,res,next){
  try{const scope=String(req.body.scope||"general");if(!SCOPES.includes(scope))throw apiError("The selected chat scope is invalid.");const targetId=String(req.body.targetId||"").trim();const body=text(req.body.body,4000,true,"Message");const actor=req.user.id||req.user._id;const document={message_type:"chat",scope,sender_id:actor,body,title:"",priority:"normal",popup:false};const supabase=getSupabaseAdmin();
    if(scope==="location"){const id=requireUuid(targetId,"Location ID");if(!userCanAccessLocation(req.user,id))throw apiError("You cannot send messages to this location conversation.",403);document.location_id=id;}
    if(scope==="direct"){const id=requireUuid(targetId,"Direct-message user ID");const{data,error}=await supabase.from("app_users").select("id").eq("id",id).eq("is_active",true).maybeSingle();throwIfSupabaseError(error,"Validate direct-message user");if(!data)throw apiError("The selected user is unavailable.",404);document.recipient_user_id=id;}
    const{data,error}=await supabase.from("chat_messages").insert(document).select("id").single();throwIfSupabaseError(error,"Send chat message");const message=await loadMessage(data.id);emitChat(req,message);return res.status(201).json({success:true,data:{message}});
  }catch(error){next(error);}
}

async function sendAnnouncement(req,res,next){
  try{if(!canSendPopupAnnouncement(req.user))throw apiError("Only directors, administrators and managers can send announcements.",403);const targetType=String(req.body.targetType||"all");if(!TARGETS.includes(targetType))throw apiError("The selected announcement target is invalid.");const priority=String(req.body.priority||"important");if(!PRIORITIES.includes(priority))throw apiError("The selected announcement priority is invalid.");const actor=req.user.id||req.user._id;const document={message_type:"announcement",scope:"general",sender_id:actor,target_type:targetType,title:text(req.body.title,200)||"Management announcement",body:text(req.body.body,5000,true,"Announcement"),priority,popup:true};const supabase=getSupabaseAdmin();
    if(targetType==="location"){const id=requireUuid(req.body.targetId,"Location ID");if(!userCanAccessLocation(req.user,id))throw apiError("You cannot send an announcement to this location.",403);document.location_id=id;}
    if(targetType==="user"){const id=requireUuid(req.body.targetId,"User ID");const{data,error}=await supabase.from("app_users").select("id").eq("id",id).eq("is_active",true).maybeSingle();throwIfSupabaseError(error,"Validate announcement user");if(!data)throw apiError("The selected user is unavailable.",404);document.recipient_user_id=id;}
    if(targetType==="role"){const role=String(req.body.targetRole||"");if(!ROLE_VALUES.includes(role))throw apiError("The selected announcement role is invalid.");document.target_role=role;}
    const{data,error}=await supabase.from("chat_messages").insert(document).select("id").single();throwIfSupabaseError(error,"Send announcement");const announcement=await loadMessage(data.id);emitAnnouncement(req,announcement);return res.status(201).json({success:true,message:"Announcement sent immediately.",data:{announcement}});
  }catch(error){next(error);}
}

function visibleAnnouncement(row,user,locationIds){if(row.target_type==="all")return true;if(row.target_type==="user")return row.recipient_user_id===(user.id||user._id);if(row.target_type==="role")return row.target_role===user.role;if(row.target_type==="location")return locationIds.includes(row.location_id);return false;}
async function listUnreadAnnouncements(req,res,next){
  try{const supabase=getSupabaseAdmin();let locationIds=(req.user.locationAccess||[]).map(l=>l._id||l.id);if(hasAllLocationAccess(req.user)){const{data,error}=await supabase.from("locations").select("id").eq("is_active",true);throwIfSupabaseError(error,"Load announcement locations");locationIds=(data||[]).map(r=>r.id);}const{data:rows,error}=await supabase.from("chat_messages").select("*").eq("message_type","announcement").eq("popup",true).eq("is_deleted",false).order("created_at",{ascending:true}).limit(100);throwIfSupabaseError(error,"Load announcements");const visible=(rows||[]).filter(row=>visibleAnnouncement(row,req.user,locationIds));if(!visible.length)return res.json({success:true,data:{announcements:[]}});const{data:receipts,error:readError}=await supabase.from("chat_read_receipts").select("message_id").eq("user_id",req.user.id||req.user._id).in("message_id",visible.map(r=>r.id));throwIfSupabaseError(readError,"Load announcement receipts");const read=new Set((receipts||[]).map(r=>r.message_id));const unread=visible.filter(row=>!read.has(row.id)).slice(0,20);const context=await messageContext(unread);return res.json({success:true,data:{announcements:unread.map(row=>mapMessage(row,context))}});
  }catch(error){next(error);}
}
async function markMessageRead(req,res,next){
  try{
    const id=requireUuid(req.params.messageId,"Message ID");
    const supabase=getSupabaseAdmin();
    const{data:row,error}=await supabase.from("chat_messages").select("*").eq("id",id).eq("is_deleted",false).maybeSingle();
    throwIfSupabaseError(error,"Load message");
    if(!row)throw apiError("Message not found.",404);
    const userId=req.user.id||req.user._id;
    let allowed=false;
    if(row.message_type==="announcement"){
      let locationIds=(req.user.locationAccess||[]).map(location=>location._id||location.id);
      if(hasAllLocationAccess(req.user)){
        const{data:locations,error:locationError}=await supabase.from("locations").select("id").eq("is_active",true);
        throwIfSupabaseError(locationError,"Load announcement locations");
        locationIds=(locations||[]).map(location=>location.id);
      }
      allowed=visibleAnnouncement(row,req.user,locationIds);
    }else if(row.scope==="general")allowed=true;
    else if(row.scope==="location")allowed=userCanAccessLocation(req.user,row.location_id);
    else if(row.scope==="direct")allowed=row.sender_id===userId||row.recipient_user_id===userId;
    if(!allowed)throw apiError("You cannot access this message.",403);
    const{error:upsertError}=await supabase.from("chat_read_receipts").upsert({message_id:id,user_id:userId,read_at:new Date().toISOString()},{onConflict:"message_id,user_id"});
    throwIfSupabaseError(upsertError,"Mark message read");
    return res.json({success:true,message:"Message marked as read."});
  }catch(error){next(error);}
}

module.exports={getChatMeta,listMessages,sendMessage,sendAnnouncement,listUnreadAnnouncements,markMessageRead};
