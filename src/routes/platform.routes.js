const express = require("express");
const router = express.Router();
const platformController = require("../controllers/platform.controller");
const { protect, requirePlatformAdmin } = require("../middleware/auth.middleware");

router.use(protect, requirePlatformAdmin);

router.get("/overview", platformController.getOverview);
router.post("/section-admins", platformController.createSectionAdmin);
router.patch(
  "/section-admins/:id/toggle-status",
  platformController.toggleSectionAdminStatus,
);
router.patch(
  "/section-admins/:id/reset-password",
  platformController.resetSectionAdminPassword,
);

module.exports = router;
