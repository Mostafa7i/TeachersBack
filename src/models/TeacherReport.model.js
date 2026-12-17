const mongoose = require("mongoose");
const { sectionScopePlugin } = require("../utils/sectionContext");

const attachmentSchema = new mongoose.Schema(
  {
    fileName: {
      type: String,
      required: true,
      trim: true,
    },
    fileType: {
      type: String,
      enum: ["IMAGE", "PDF"],
      required: true,
    },
    mimeType: {
      type: String,
      default: "",
    },
    fileSize: {
      type: Number,
      default: 0,
    },
    url: {
      type: String,
      default: "",
    },
    // Fallback binary storage when external CDN (Cloudinary) rejects raw PDFs
    fileData: {
      type: Buffer,
      select: false,
    },
  },
  { _id: false },
);

const teacherReportSchema = new mongoose.Schema(
  {
    teacher: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "المعلم مطلوب"],
      index: true,
    },
    requestRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReportRequest",
      default: null,
      index: true,
    },
    title: {
      type: String,
      required: [true, "عنوان التقرير مطلوب"],
      trim: true,
      maxlength: [200, "عنوان التقرير لا يتجاوز 200 حرف"],
    },
    description: {
      type: String,
      trim: true,
      maxlength: [2000, "الملاحظات لا تتجاوز 2000 حرف"],
      default: "",
    },
    category: {
      type: String,
      enum: [
        "WEEKLY_REPORT",
        "STUDENT_GRADES",
        "ATTENDANCE",
        "ACTIVITY",
        "GENERAL",
        "OTHER",
      ],
      default: "GENERAL",
      index: true,
    },
    attachments: {
      type: [attachmentSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: "يرجى إرفاق صورة أو ملف PDF واحد على الأقل",
      },
    },
    status: {
      type: String,
      enum: ["PENDING", "REVIEWED", "APPROVED", "NEEDS_REVISION"],
      default: "PENDING",
      index: true,
    },
    adminNote: {
      type: String,
      trim: true,
      maxlength: [1500, "ملاحظة المدير لا تتجاوز 1500 حرف"],
      default: "",
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

teacherReportSchema.plugin(sectionScopePlugin);
teacherReportSchema.index({ teacher: 1, createdAt: -1 });
teacherReportSchema.index({ status: 1, createdAt: -1 });

module.exports =
  mongoose.models.TeacherReport ||
  mongoose.model("TeacherReport", teacherReportSchema);
