const AuditLog = require("../models/AuditLog.model");
const catchAsync = require("../utils/catchAsync");
const { success } = require("../utils/apiResponse");
const { escapeRegex } = require("../utils/securityHelpers");

exports.getAll = catchAsync(async (req, res) => {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 15, 1), 100);
  const skip = (page - 1) * limit;

  const query = {};

  if (req.query.module) {
    query.module = req.query.module;
  }

  if (req.query.action) {
    query.action = req.query.action;
  }

  if (req.query.userId) {
    query.user = req.query.userId;
  }

  if (req.query.search) {
    const searchRegex = new RegExp(escapeRegex(req.query.search), "i");
    query.$or = [
      { description: searchRegex },
      { userName: searchRegex },
      { userEmail: searchRegex },
    ];
  }

  if (req.query.startDate && req.query.endDate) {
    query.createdAt = {
      $gte: new Date(req.query.startDate),
      $lte: new Date(req.query.endDate),
    };
  }

  const [logs, total] = await Promise.all([
    AuditLog.find(query)
      .populate("user", "name email role")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    AuditLog.countDocuments(query),
  ]);

  return success(res, logs, "تم جلب سجل العمليات بنجاح", 200, {
    page,
    limit,
    total,
    pages: Math.ceil(total / limit),
  });
});
