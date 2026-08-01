"use strict";
const express = require("express");
const {
  getAdminMeta,listUsers,getUser,createUser,updateUser,resetUserPassword,
  deactivateUser,activateUser,listLocations,getLocation,createLocation,
  updateLocation,deactivateLocation,activateLocation,
} = require("../controllers/adminController");
const { requireAdminDirector, requireDirector } = require("../middleware/adminAccess");
const { requireSingleAssignedLocation } = require("../middleware/authorization");
const router = express.Router();
router.use(requireAdminDirector);
router.use(requireSingleAssignedLocation);
router.get("/meta", getAdminMeta);
router.get("/users", listUsers);
router.post("/users", createUser);
router.get("/users/:userId", getUser);
router.patch("/users/:userId", updateUser);
router.delete("/users/:userId", deactivateUser);
router.post("/users/:userId/activate", activateUser);
router.post("/users/:userId/reset-password", resetUserPassword);
router.get("/locations", requireDirector, listLocations);
router.post("/locations", requireDirector, createLocation);
router.get("/locations/:locationId", requireDirector, getLocation);
router.patch("/locations/:locationId", requireDirector, updateLocation);
router.delete("/locations/:locationId", requireDirector, deactivateLocation);
router.post("/locations/:locationId/activate", requireDirector, activateLocation);
module.exports = router;
