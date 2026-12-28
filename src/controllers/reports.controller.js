const TeacherReport = require("../models/TeacherReport.model");
const ReportRequest = require("../models/ReportRequest.model");
const Notification = require("../models/Notification.model");
const User = require("../models/User.model");
const Role = require("../models/Role.model");
const catchAsync = require("../utils/catchAsync");
const { success, error } = require("../utils/apiResponse");
const { createAuditLog } = require("../middleware/auditLog.middleware");
const { escapeRegex } = require("../utils/securityHelpers");

const ALLOWED_ATTACHMENT_HOSTS = new Set(["res.cloudinary.com"]);
const MAX_COMBINED_DB_BYTES = 12 * 1024 * 1024; // Safe under MongoDB 16MB document cap

function isAllowedAttachmentUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === "https:" &&
      ALLOWED_ATTACHMENT_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

const STATUS_LABELS = {
  PENDING: "بانتظار المراجعة",
  REVIEWED: "تم الاطلاع",
  APPROVED: "تم الاعتماد",
  NEEDS_REVISION: "يحتاج تعديل وإعادة رفع",
};

function sanitizeReport(doc) {
  const obj = doc.toObject ? doc.toObject() : { ...doc };
  if (Array.isArray(obj.attachments)) {
    obj.attachments = obj.attachments.map(({ fileData, ...rest }) => rest);
  }
  return obj;
}

exports.getMyReports = catchAsync(async (req, res) => {
  const teacherId = req.user._id;

  const [reports, requests] = await Promise.all([
    TeacherReport.find({ teacher: teacherId })
      .populate("reviewedBy", "name")
      .populate("requestRef", "title dueDate")
      .sort({ createdAt: -1 })
      .lean(),
    ReportRequest.find({
      isActive: true,
      $or: [{ targetTeacher: null }, { targetTeacher: teacherId }],
    })
      .populate("createdBy", "name")
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const submittedRequestIds = new Set(
    reports.map((r) => r.requestRef?._id?.toString() || r.requestRef?.toString()).filter(Boolean),
  );

  const enrichedRequests = requests.map((reqItem) => ({
    ...reqItem,
    isSubmitted: submittedRequestIds.has(reqItem._id.toString()),
  }));

  const summary = {
    total: reports.length,
    pending: reports.filter((r) => r.status === "PENDING").length,
    reviewed: reports.filter((r) => r.status === "REVIEWED").length,
    approved: reports.filter((r) => r.status === "APPROVED").length,
    needsRevision: reports.filter((r) => r.status === "NEEDS_REVISION").length,
    pendingRequests: enrichedRequests.filter((r) => !r.isSubmitted).length,
  };

  return success(
    res,
    { reports, requests: enrichedRequests, summary },
    "تم جلب تقاريرك بنجاح",
  );
});

exports.createReport = catchAsync(async (req, res) => {
  const { title, description, category, requestRef } = req.body;

  if (!title || !String(title).trim()) {
    return error(res, "يرجى إدخال عنوان التقرير.", 400);
  }

  let parsedAttachments = [];
  if (req.body.attachments) {
    try {
      const raw =
        typeof req.body.attachments === "string"
          ? JSON.parse(req.body.attachments)
          : req.body.attachments;
      if (Array.isArray(raw)) {
        parsedAttachments = raw
          .filter((a) => a && isAllowedAttachmentUrl(a.url))
          .map((a) => ({
            fileName: String(a.fileName || "ملف مرفق").trim().slice(0, 180),
            fileType: a.fileType === "PDF" ? "PDF" : "IMAGE",
            mimeType:
              a.fileType === "PDF" ? "application/pdf" : String(a.mimeType || "image/jpeg"),
            fileSize: Number(a.fileSize) || 0,
            url: String(a.url).trim(),
          }));
      }
    } catch {
      return error(res, "بيانات المرفقات غير صالحة.", 400);
    }
  }

  // Fallback files uploaded directly via multipart/form-data
  const uploadedFiles = Array.isArray(req.files) ? req.files : [];
  let combinedDbBytes = 0;
  for (const f of uploadedFiles) {
    combinedDbBytes += f.size || 0;
    if (combinedDbBytes > MAX_COMBINED_DB_BYTES) {
      return error(
        res,
        "مجموع أحجام ملفات PDF المرفقة يتجاوز الحد المسموح به للتقرير الواحد (12 ميجابايت).",
        413,
      );
    }
    const isPdf =
      f.mimetype === "application/pdf" ||
      f.originalname?.toLowerCase().endsWith(".pdf");
    parsedAttachments.push({
      fileName: String(f.originalname || (isPdf ? "report.pdf" : "image.png")).slice(0, 180),
      fileType: isPdf ? "PDF" : "IMAGE",
      mimeType: isPdf ? "application/pdf" : f.mimetype || "image/png",
      fileSize: f.size || 0,
      url: "",
      fileData: f.buffer,
    });
  }

  if (parsedAttachments.length === 0) {
    return error(res, "يرجى إرفاق صورة أو ملف PDF واحد على الأقل.", 400);
  }
  if (parsedAttachments.length > 5) {
    return error(res, "الحد الأقصى للمرفقات هو 5 ملفات لكل تقرير.", 400);
  }

  const report = new TeacherReport({
    teacher: req.user._id,
    requestRef: requestRef || null,
    title: String(title).trim(),
    description: description ? String(description).trim() : "",
    category: category || "GENERAL",
    attachments: parsedAttachments,
    status: "PENDING",
  });

  // Set download URLs for any DB-stored fallback attachments
  let updatedUrl = false;
  report.attachments.forEach((att, idx) => {
    if (!att.url && att.fileData) {
      att.url = `/api/reports/${report._id}/files/${idx}`;
      updatedUrl = true;
    }
  });
  if (updatedUrl) {
    report.markModified("attachments");
  }

  await report.save();

  // Notify section admins in background
  try {
    const adminRoles = await Role.find({ isSystem: true }).select("_id").lean();
    const adminRoleIds = adminRoles.map((r) => r._id);
    const admins = await User.find({
      role: { $in: adminRoleIds },
      isActive: true,
      isPlatformAdmin: { $ne: true },
    })
      .select("_id")
      .lean();

    if (admins.length > 0) {
      await Notification.insertMany(
        admins.map((adm) => ({
          recipient: adm._id,
          sender: req.user._id,
          title: `تقرير جديد من أ. ${req.user.name}`,
          message: `رفع المعلم "${report.title}" (${report.attachments.length} مرفق) بانتظار المراجعة.`,
          type: "INFO",
          meta: { reportId: report._id },
        })),
      );
    }
  } catch (notifyErr) {
    console.error("Failed to notify admins of new report:", notifyErr.message);
  }

  await createAuditLog({
    req,
    action: "CREATE",
    module: "reports",
    description: `رفع تقرير جديد: ${report.title} (${report.attachments.length} مرفق)`,
    targetId: report._id,
    targetModel: "TeacherReport",
  });

  return success(
    res,
    sanitizeReport(report),
    "تم رفع التقرير وإرساله للإدارة بنجاح ✅",
    201,
  );
});

exports.deleteMyReport = catchAsync(async (req, res) => {
  const report = await TeacherReport.findById(req.params.id);
  if (!report) {
    return error(res, "التقرير غير موجود.", 404);
  }

  const isOwner = report.teacher.toString() === req.user._id.toString();
  const isAdmin = req.user.role?.isSystem === true;
  if (!isOwner && !isAdmin) {
    return error(res, "غير مصرح لك بحذف هذا التقرير.", 403);
  }

  if (!isAdmin && report.status === "APPROVED") {
    return error(res, "لا يمكن حذف تقرير تم اعتماده من الإدارة.", 400);
  }

  await TeacherReport.findByIdAndDelete(report._id);
  return success(res, null, "تم حذف التقرير بنجاح");
});

exports.downloadAttachment = catchAsync(async (req, res) => {
  const { id, fileIndex } = req.params;
  const idx = Number(fileIndex);
  if (!Number.isInteger(idx) || idx < 0) {
    return error(res, "معرف المرفق غير صالح.", 400);
  }

  const report = await TeacherReport.findById(id).select("+attachments.fileData");
  if (!report) {
    return error(res, "التقرير غير موجود.", 404);
  }

  const isOwner = report.teacher.toString() === req.user._id.toString();
  const isReviewer =
    req.user.isPlatformAdmin === true ||
    req.user.role?.isSystem === true ||
    (req.user.role?.permissions || []).some((p) =>
      ["users.view", "feedback.view", "reports.view", "reports.manage"].includes(
        p.name || p,
      ),
    );

  if (!isOwner && !isReviewer) {
    return error(res, "غير مصرح لك بعرض هذا الملف.", 403);
  }

  const attachment = report.attachments?.[idx];
  if (!attachment || !attachment.fileData) {
    if (attachment?.url && isAllowedAttachmentUrl(attachment.url)) {
      return res.redirect(attachment.url);
    }
    return error(res, "الملف المرفق غير موجود.", 404);
  }

  const safeContentType =
    attachment.fileType === "PDF"
      ? "application/pdf"
      : ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(
            attachment.mimeType,
          )
        ? attachment.mimeType
        : "application/octet-stream";

  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Type", safeContentType);
  res.setHeader(
    "Content-Disposition",
    `inline; filename="${encodeURIComponent(attachment.fileName || "file")}"`,
  );
  return res.send(attachment.fileData);
});

exports.getAllReports = catchAsync(async (req, res) => {
  const { status, category, teacherId, search } = req.query;
  const query = {};
  if (status) query.status = status;
  if (category) query.category = category;
  if (teacherId) query.teacher = teacherId;
  if (search) {
    query.title = { $regex: escapeRegex(String(search).trim()), $options: "i" };
  }

  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200);
  const skip = (page - 1) * limit;

  const [reports, allStatusCounts, requests] = await Promise.all([
    TeacherReport.find(query)
      .populate("teacher", "name username email")
      .populate("reviewedBy", "name")
      .populate("requestRef", "title dueDate")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    TeacherReport.aggregate([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    ReportRequest.find({ isActive: true })
      .populate("targetTeacher", "name")
      .populate("createdBy", "name")
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const countMap = {};
  allStatusCounts.forEach((row) => {
    countMap[row._id] = row.count;
  });

  const summary = {
    total:
      (countMap.PENDING || 0) +
      (countMap.REVIEWED || 0) +
      (countMap.APPROVED || 0) +
      (countMap.NEEDS_REVISION || 0),
    pending: countMap.PENDING || 0,
    reviewed: countMap.REVIEWED || 0,
    approved: countMap.APPROVED || 0,
    needsRevision: countMap.NEEDS_REVISION || 0,
  };

  return success(
    res,
    { reports, summary, requests },
    "تم جلب تقارير المعلمين بنجاح",
  );
});

exports.reviewReport = catchAsync(async (req, res) => {
  const { status, adminNote } = req.body;
  const allowed = ["PENDING", "REVIEWED", "APPROVED", "NEEDS_REVISION"];
  if (!allowed.includes(status)) {
    return error(res, "حالة المراجعة غير صالحة.", 400);
  }

  const report = await TeacherReport.findById(req.params.id);
  if (!report) {
    return error(res, "التقرير غير موجود.", 404);
  }

  report.status = status;
  if (adminNote !== undefined) {
    report.adminNote = String(adminNote).trim();
  }
  report.reviewedBy = req.user._id;
  report.reviewedAt = new Date();
  await report.save();

  const updated = await TeacherReport.findById(report._id)
    .populate("teacher", "name username email")
    .populate("reviewedBy", "name")
    .populate("requestRef", "title dueDate")
    .lean();

  // Notify teacher of review outcome
  try {
    await Notification.create({
      recipient: report.teacher,
      sender: req.user._id,
      title: `تحديث حالة التقرير: ${report.title}`,
      message: `${STATUS_LABELS[status]}${report.adminNote ? ` — ملاحظة الإدارة: ${report.adminNote}` : ""}`,
      type:
        status === "APPROVED"
          ? "SUCCESS"
          : status === "NEEDS_REVISION"
            ? "WARNING"
            : "INFO",
      meta: { reportId: report._id },
    });
  } catch (notifyErr) {
    console.error("Failed to notify teacher of review:", notifyErr.message);
  }

  await createAuditLog({
    req,
    action: "UPDATE",
    module: "reports",
    description: `مراجعة تقرير "${report.title}" -> ${STATUS_LABELS[status]}`,
    targetId: report._id,
    targetModel: "TeacherReport",
  });

  return success(res, updated, "تم حفظ مراجعة التقرير بنجاح ✅");
});

exports.createReportRequest = catchAsync(async (req, res) => {
  const { title, description, category, targetTeacher, dueDate } = req.body;

  if (!title || !String(title).trim()) {
    return error(res, "يرجى إدخال عنوان التقرير المطلوب.", 400);
  }

  const requestDoc = await ReportRequest.create({
    title: String(title).trim(),
    description: description ? String(description).trim() : "",
    category: category || "GENERAL",
    targetTeacher: targetTeacher || null,
    dueDate: dueDate ? new Date(dueDate) : null,
    createdBy: req.user._id,
  });

  // Notify target teacher or all active teachers in section
  try {
    let recipients = [];
    if (targetTeacher) {
      recipients = [{ _id: targetTeacher }];
    } else {
      const nonSystemRoles = await Role.find({ isSystem: false })
        .select("_id")
        .lean();
      const roleIds = nonSystemRoles.map((r) => r._id);
      recipients = await User.find({
        role: { $in: roleIds },
        isActive: true,
        email: { $not: /^slot_/i },
      })
        .select("_id")
        .lean();
    }

    if (recipients.length > 0) {
      await Notification.insertMany(
        recipients.map((r) => ({
          recipient: r._id,
          sender: req.user._id,
          title: `طلب رفع تقرير: ${requestDoc.title}`,
          message:
            requestDoc.description ||
            "يرجى رفع التقرير المطلوب (صورة أو PDF) من صفحة التقارير والملفات.",
          type: "REMINDER",
          meta: { reportRequestId: requestDoc._id },
        })),
      );
    }
  } catch (notifyErr) {
    console.error("Failed to notify teachers of report request:", notifyErr.message);
  }

  return success(
    res,
    requestDoc,
    "تم إرسال طلب التقرير وإشعار المعلمين بنجاح ✅",
    201,
  );
});

exports.deleteReportRequest = catchAsync(async (req, res) => {
  await ReportRequest.findByIdAndDelete(req.params.id);
  return success(res, null, "تم حذف طلب التقرير بنجاح");
});
