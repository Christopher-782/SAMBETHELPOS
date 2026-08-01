"use strict";
const multer = require("multer");
const express = require("express");
const { getHrMeta,listStaff,getStaff,createStaff,updateStaff,archiveStaff,servePassport } = require("../controllers/hrController");
const { requireAdminDirector } = require("../middleware/adminAccess");
const { requireSingleAssignedLocation, enforceLocationBoundary } = require("../middleware/authorization");
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter(req,file,callback){
    const allowed=new Set(["image/jpeg","image/png","image/webp"]);
    if(!allowed.has(file.mimetype)){const error=new Error("Passport image must be JPEG, PNG or WebP.");error.status=400;return callback(error);}
    return callback(null,true);
  },
});
const router=express.Router();
router.use(requireAdminDirector,requireSingleAssignedLocation,enforceLocationBoundary);
router.get("/meta",getHrMeta);
router.get("/staff",listStaff);
router.post("/staff",upload.single("passport"),createStaff);
router.get("/staff/:staffId/passport",servePassport);
router.get("/staff/:staffId",getStaff);
router.patch("/staff/:staffId",upload.single("passport"),updateStaff);
router.delete("/staff/:staffId",archiveStaff);
module.exports=router;
