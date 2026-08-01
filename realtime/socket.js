"use strict";
const { Server } = require("socket.io");
const { verifyAccessToken } = require("../utils/jwt");
const { getAppUserById } = require("../services/supabaseUserService");

function parseCookies(header=""){return header.split(";").reduce((out,part)=>{const i=part.indexOf("=");if(i<0)return out;const key=part.slice(0,i).trim();if(key)out[key]=decodeURIComponent(part.slice(i+1).trim());return out;},{});}
function changedAfter(user,iat){if(!user?.passwordChangedAt||!iat)return false;const value=Math.floor(Date.parse(user.passwordChangedAt)/1000);return Number.isFinite(value)&&iat<value;}
async function attachRealtime(httpServer,app){
  const io=new Server(httpServer,{serveClient:true,transports:["websocket","polling"],cors:false});
  io.use(async(socket,next)=>{try{const token=parseCookies(socket.handshake.headers.cookie||"").accessToken;if(!token)return next(new Error("Authentication required."));const payload=verifyAccessToken(token);const user=await getAppUserById(payload.sub);if(!user||!user.isActive||changedAfter(user,payload.iat))return next(new Error("Session user unavailable."));socket.user=user;next();}catch{return next(new Error("Your real-time session has expired."));}});
  io.on("connection",socket=>{try{const user=socket.user;socket.join("company");socket.join(`user:${user.id||user._id}`);socket.join(`role:${user.role}`);for(const location of user.locationAccess||[])socket.join(`location:${location.id||location._id}`);socket.emit("session:ready",{user:{_id:user.id||user._id,username:user.username,firstName:user.firstName,lastName:user.lastName,role:user.role}});}catch{socket.emit("session:error",{message:"Unable to initialise the real-time session."});socket.disconnect(true);}});
  app.set("io",io);return io;
}
module.exports={attachRealtime};
