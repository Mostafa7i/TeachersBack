const express = require("express");
const multer = require("multer");
const reportsController = require("../controllers/reports.controller");
const { protect } = require("../middleware/auth.middleware");
const { requirePermission } = require("../middleware/rbac.middleware");

const router = express.Router();

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 6 * 1024 * 1024, // 6 MB per file
    files: 5,
  },
  fileFilter: (req, file, cb) => {
    const isAllowedImage = ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype);
    const isPdf =
      file.mimetype === "application/pdf" ||
      (file.mimetype === "application/octet-stream" &&
        file.originalname?.toLowerCase().endsWith(".pdf"));
    if (isAllowedImage || isPdf) {
      cb(null, true);
    } else {
      cb(new Error("يُسمح برفع الصور (JPG/PNG/WEBP/GIF) وملفات PDF فقط"));
    }
  },
});

router.use(protect);

// Teacher routes
router.get("/my", reportsController.getMyReports);
router.post("/", upload.array("files", 5), reportsController.createReport);
router.get("/:id/files/:fileIndex", reportsController.downloadAttachment);
router.delete("/:id", reportsController.deleteMyReport);

// Admin / Principal routes (strictly exclude teacher's schedules.view!)
router.get(
  "/",
  requirePermission(["users.view", "feedback.view", "reports.view"]),
  reportsController.getAllReports,
);
router.patch(
  "/:id/review",
  requirePermission(["users.view", "feedback.view", "reports.manage"]),
  reportsController.reviewReport,
);
router.post(
  "/requests",
  requirePermission(["users.view", "feedback.view", "reports.manage"]),
  reportsController.createReportRequest,
);
router.delete(
  "/requests/:id",
  requirePermission(["users.view", "feedback.view", "reports.manage"]),
  reportsController.deleteReportRequest,
);

module.exports = router;
