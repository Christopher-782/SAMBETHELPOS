const express = require("express");
const {
  getChatMeta,
  listMessages,
  sendMessage,
  sendAnnouncement,
  listUnreadAnnouncements,
  markMessageRead,
} = require("../controllers/chatController");

const router = express.Router();

router.get("/meta", getChatMeta);
router.get("/messages", listMessages);
router.post("/messages", sendMessage);
router.get("/announcements/unread", listUnreadAnnouncements);
router.post("/announcements", sendAnnouncement);
router.post("/messages/:messageId/read", markMessageRead);

module.exports = router;
