const express = require("express");
const multer = require("multer");
const reportsController = require("../controllers/reports.controller");
const { protect } = require("../middleware/auth.middleware");
const { requirePermission } = require("../middleware/rbac.middleware");

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 6 * 1024 * 1024, // 6 MB per file
    files: 5,
  },
  fileFilter: (req, file, cb) => {
    const allowed =
      file.mimetype.startsWith("image/") ||
      file.mimetype === "application/pdf" ||
      file.originalname?.toLowerCase().endsWith(".pdf");
    if (allowed) {
      cb(null, true);
    } else {
      cb(new Error("يُسمح برفع الصور (JPG/PNG/WEBP) وملفات PDF فقط"));
    }
  },
});

router.use(protect);

// Teacher routes
router.get("/my", reportsController.getMyReports);
router.post("/", upload.array("files", 5), reportsController.createReport);
router.get("/:id/files/:fileIndex", reportsController.downloadAttachment);
router.delete("/:id", reportsController.deleteMyReport);

// Admin / Principal routes
router.get(
  "/",
  requirePermission(["schedules.view", "users.view", "feedback.view"]),
  reportsController.getAllReports,
);
router.patch(
  "/:id/review",
  requirePermission(["schedules.view", "users.view", "feedback.view"]),
  reportsController.reviewReport,
);
router.post(
  "/requests",
  requirePermission(["schedules.view", "users.view", "feedback.view"]),
  reportsController.createReportRequest,
);
router.delete(
  "/requests/:id",
  requirePermission(["schedules.view", "users.view", "feedback.view"]),
  reportsController.deleteReportRequest,
);

module.exports = router;
