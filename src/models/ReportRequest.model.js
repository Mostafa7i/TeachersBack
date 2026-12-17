const mongoose = require("mongoose");
const { sectionScopePlugin } = require("../utils/sectionContext");

const reportRequestSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, "عنوان الطلب مطلوب"],
      trim: true,
      maxlength: [200, "عنوان الطلب لا يتجاوز 200 حرف"],
    },
    description: {
      type: String,
      trim: true,
      maxlength: [1500, "التفاصيل لا تتجاوز 1500 حرف"],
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
    },
    // null = requested from all active teachers in the section
    targetTeacher: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    dueDate: {
      type: Date,
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

reportRequestSchema.plugin(sectionScopePlugin);
reportRequestSchema.index({ isActive: 1, createdAt: -1 });

module.exports =
  mongoose.models.ReportRequest ||
  mongoose.model("ReportRequest", reportRequestSchema);
