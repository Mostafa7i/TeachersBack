const User = require("../models/User.model");
const Role = require("../models/Role.model");
const catchAsync = require("../utils/catchAsync");
const { success, error } = require("../utils/apiResponse");
const { createAuditLog } = require("../middleware/auditLog.middleware");
const { assignTemplateToUser } = require("../utils/assignTemplateHelper");
const { escapeRegex } = require("../utils/securityHelpers");

exports.getAll = catchAsync(async (req, res) => {
  const isAll =
    req.query.all === "true" ||
    req.query.limit === "0" ||
    req.query.limit === "all";
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const rawLimit = parseInt(req.query.limit, 10);
  const limit = isAll ? 0 : (!isNaN(rawLimit) ? Math.max(rawLimit, 1) : 50);
  const skip = isAll ? 0 : (page - 1) * limit;

  const query = {};

  if (req.query.includeSlots !== "true") {
    query.email = { $not: /^slot_/i };
  }

  if (req.query.search) {
    const searchRegex = new RegExp(escapeRegex(req.query.search), "i");
    query.$or = [
      { name: searchRegex },
      { email: searchRegex },
      { username: searchRegex },
    ];
  }

  if (req.query.role) {
    query.role = req.query.role;
  }

  if (req.query.subject) {
    query.subjects = req.query.subject;
  }

  if (req.query.isActive !== undefined && req.query.isActive !== "") {
    query.isActive = req.query.isActive === "true";
  }

  let usersQuery = User.find(query)
    .populate("role", "name description isSystem")
    .populate("subjects", "name code color")
    .sort({ createdAt: -1 });

  if (!isAll && limit > 0) {
    usersQuery = usersQuery.skip(skip).limit(limit);
  }

  const [users, total] = await Promise.all([
    usersQuery,
    User.countDocuments(query),
  ]);

  return success(res, users, "تم جلب قائمة المستخدمين بنجاح", 200, {
    page: isAll ? 1 : page,
    limit: isAll ? total : limit,
    total,
    pages: isAll || limit === 0 ? 1 : Math.ceil(total / limit) || 1,
  });
});

exports.getTeachers = catchAsync(async (req, res) => {
  // Find roles that might be teacher roles or list all active users with subjects assigned
  const teacherRoles = await Role.find({
    name: { $regex: /معلم|teacher/i },
  }).select("_id");

  const roleIds = teacherRoles.map((r) => r._id);

  const query = {
    isActive: true,
    ...(req.query.includeSlots === "true" ? {} : { email: { $not: /^slot_/i } }),
  };
  if (roleIds.length > 0) {
    query.role = { $in: roleIds };
  }

  const teachers = await User.find(query)
    .populate("role", "name description")
    .populate("subjects", "name code color")
    .sort({ name: 1 });

  return success(res, teachers, "تم جلب قائمة المعلمين بنجاح");
});

exports.getById = catchAsync(async (req, res) => {
  const user = await User.findById(req.params.id)
    .populate({
      path: "role",
      populate: {
        path: "permissions",
        select: "name module action",
      },
    })
    .populate("subjects", "name code color");

  if (!user) {
    return error(res, "المستخدم غير موجود", 404);
  }

  return success(res, user, "تم جلب بيانات المستخدم بنجاح");
});

exports.create = catchAsync(async (req, res) => {
  const {
    name,
    username,
    email,
    password,
    role,
    subjects,
    isActive,
    templateId,
    weekId,
  } = req.body;

  const cleanUsername = username ? username.toLowerCase().trim() : "";
  let cleanEmail = email ? email.toLowerCase().trim() : "";

  if (!cleanEmail && cleanUsername) {
    cleanEmail = `${cleanUsername}@teacher.local`;
  }

  if (!cleanEmail && !cleanUsername) {
    return error(res, "يرجى إدخال اسم المستخدم أو البريد الإلكتروني", 400);
  }

  if (cleanUsername) {
    const existingUsername = await User.findOne({ username: cleanUsername });
    if (existingUsername) {
      return error(res, "اسم المستخدم مستخدم بالفعل، اختر اسماً آخر", 400);
    }
  }

  const existingEmail = await User.findOne({ email: cleanEmail });
  if (existingEmail) {
    if (!email && cleanUsername) {
      cleanEmail = `${cleanUsername}.${Date.now().toString().slice(-4)}@teacher.local`;
    } else {
      return error(res, "البريد الإلكتروني مسجل مسبقاً لمستخدم آخر", 400);
    }
  }

  const roleExists = await Role.findById(role);
  if (!roleExists) {
    return error(res, "الدور المحدد غير موجود في النظام", 400);
  }

  const user = await User.create({
    name: name.trim(),
    ...(cleanUsername ? { username: cleanUsername } : {}),
    email: cleanEmail,
    password,
    role,
    subjects: subjects || [],
    isActive: isActive !== undefined ? isActive : true,
    isProfileComplete: true,
    createdBy: req.user._id,
  });

  let assignedTemplateInfo = null;
  if (templateId) {
    try {
      const assignRes = await assignTemplateToUser({
        templateId,
        targetUser: user,
        weekId,
        actorId: req.user._id,
      });
      assignedTemplateInfo = {
        templateId: assignRes.template._id,
        templateName: assignRes.template.name,
        schedulesCreated: assignRes.schedulesCreated,
        weekLabel: assignRes.week.label,
      };
    } catch (assignErr) {
      // Do not fail account creation if template claim fails; report clearly
      console.error("Assign template on user create error:", assignErr.message);
    }
  }

  const createdUser = await User.findById(user._id)
    .populate("role", "name isSystem")
    .populate("subjects", "name code color");

  await createAuditLog({
    req,
    action: "CREATE",
    module: "users",
    description: `إنشاء مستخدم جديد: ${user.name} (${cleanUsername || user.email}) بالدور: ${roleExists.name}${assignedTemplateInfo ? ` وتعيين جدول: ${assignedTemplateInfo.templateName}` : ""}`,
    targetId: user._id,
    targetModel: "User",
    newValue: createdUser,
  });

  return success(
    res,
    {
      ...createdUser.toObject(),
      assignedTemplateInfo,
    },
    assignedTemplateInfo
      ? `تم إنشاء الحساب وتعيين جدول "${assignedTemplateInfo.templateName}" بنجاح ✅`
      : "تم إنشاء المستخدم بنجاح ✅",
    201,
  );
});

exports.update = catchAsync(async (req, res) => {
  const { name, username, email, role, subjects, isActive } = req.body;

  const user = await User.findById(req.params.id);
  if (!user) {
    return error(res, "المستخدم غير موجود", 404);
  }

  // Update username if provided
  if (username !== undefined) {
    const cleanUsername = username.toLowerCase().trim();
    if (cleanUsername && cleanUsername !== user.username) {
      const existingUsername = await User.findOne({ username: cleanUsername });
      if (existingUsername) {
        return error(res, "اسم المستخدم مستخدم بالفعل لمستخدم آخر", 400);
      }
      user.username = cleanUsername;
    } else if (!cleanUsername) {
      user.username = undefined;
    }
  }

  // Prevent changing email to an already existing one
  if (email && email.toLowerCase().trim() !== user.email) {
    const existingEmail = await User.findOne({
      email: email.toLowerCase().trim(),
    });
    if (existingEmail) {
      return error(res, "البريد الإلكتروني مسجل بالفعل لمستخدم آخر", 400);
    }
    user.email = email.toLowerCase().trim();
  }

  const oldValue = {
    name: user.name,
    email: user.email,
    role: user.role,
    subjects: user.subjects,
    isActive: user.isActive,
  };

  if (name) user.name = name.trim();
  if (role) {
    const targetRoleDoc = await Role.findById(role).select("isSystem").lean();
    if (
      targetRoleDoc?.isSystem &&
      !req.user.role?.isSystem &&
      !req.user.isPlatformAdmin
    ) {
      return error(res, "غير مصرح لك بإسناد دور مدير النظام.", 403);
    }
    user.role = role;
  }
  if (subjects !== undefined) user.subjects = subjects;
  if (isActive !== undefined) user.isActive = isActive;

  await user.save();

  const updatedUser = await User.findById(user._id)
    .populate("role", "name isSystem")
    .populate("subjects", "name code color");

  await createAuditLog({
    req,
    action: "UPDATE",
    module: "users",
    description: `تحديث بيانات المستخدم: ${user.name}`,
    targetId: user._id,
    targetModel: "User",
    oldValue,
    newValue: {
      name: updatedUser.name,
      email: updatedUser.email,
      role: updatedUser.role?._id || updatedUser.role,
      subjects: updatedUser.subjects,
      isActive: updatedUser.isActive,
    },
  });

  return success(res, updatedUser, "تم تحديث بيانات المستخدم بنجاح");
});

exports.remove = catchAsync(async (req, res) => {
  const user = await User.findById(req.params.id).populate("role");
  if (!user) {
    return error(res, "المستخدم غير موجود", 404);
  }

  if (user._id.toString() === req.user._id.toString()) {
    return error(res, "لا يمكنك حذف حسابك الحالي", 400);
  }

  if (user.role && user.role.isSystem && user.role.name === "super_admin") {
    const adminCount = await User.countDocuments({ role: user.role._id });
    if (adminCount <= 1) {
      return error(res, "لا يمكن حذف مدير النظام الوحيد في المنصة", 400);
    }
  }

  // 1. Unclaim any timetable templates claimed by this user
  const TimetableTemplate = require("../models/TimetableTemplate.model");
  await TimetableTemplate.updateMany(
    { claimedBy: req.params.id },
    { $set: { isClaimed: false, claimedBy: null, claimedAt: null } },
  );

  // 2. Remove any schedule entries assigned to this teacher
  const Schedule = require("../models/Schedule.model");
  await Schedule.deleteMany({ teacher: req.params.id });

  // 3. Clean up orphaned reports, requests, notifications, and feedback
  const TeacherReport = require("../models/TeacherReport.model");
  const ReportRequest = require("../models/ReportRequest.model");
  const Notification = require("../models/Notification.model");
  const Feedback = require("../models/Feedback.model");
  await Promise.all([
    TeacherReport.deleteMany({ teacher: req.params.id }),
    ReportRequest.deleteMany({ targetTeacher: req.params.id }),
    Notification.deleteMany({ recipient: req.params.id }),
    Feedback.deleteMany({ user: req.params.id }),
  ]);

  await User.findByIdAndDelete(req.params.id);

  await createAuditLog({
    req,
    action: "DELETE",
    module: "users",
    description: `حذف المستخدم: ${user.name} (${user.email}) وتحرير أي جداول شاغرة كانت مخصصة له`,
    targetId: user._id,
    targetModel: "User",
    oldValue: user,
  });

  return success(
    res,
    null,
    "تم حذف المستخدم بنجاح وإتاحة جداوله الشاغرة مجدداً",
  );
});

exports.toggleStatus = catchAsync(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) {
    return error(res, "المستخدم غير موجود", 404);
  }

  if (user._id.toString() === req.user._id.toString()) {
    return error(res, "لا يمكنك تعطيل حسابك الحالي", 400);
  }

  user.isActive = !user.isActive;
  await user.save();

  await createAuditLog({
    req,
    action: "TOGGLE_STATUS",
    module: "users",
    description: `تغيير حالة المستخدم ${user.name} إلى: ${user.isActive ? "نشط" : "معطل"}`,
    targetId: user._id,
    targetModel: "User",
  });

  return success(
    res,
    user,
    `تم ${user.isActive ? "تفعيل" : "تعطيل"} حساب المستخدم بنجاح`,
  );
});

exports.resetPassword = catchAsync(async (req, res) => {
  const { newPassword } = req.body;

  if (!newPassword || newPassword.length < 6) {
    return error(res, "يجب ألا تقل كلمة المرور الجديدة عن 6 أحرف", 400);
  }

  const user = await User.findById(req.params.id);
  if (!user) {
    return error(res, "المستخدم غير موجود", 404);
  }

  user.password = newPassword;
  await user.save();

  await createAuditLog({
    req,
    action: "RESET_PASSWORD",
    module: "users",
    description: `إعادة تعيين كلمة مرور المستخدم: ${user.name}`,
    targetId: user._id,
    targetModel: "User",
  });

  return success(res, null, "تمت إعادة تعيين كلمة المرور بنجاح");
});
