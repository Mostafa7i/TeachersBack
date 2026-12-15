const User = require("../models/User.model");
const Role = require("../models/Role.model");
const Subject = require("../models/Subject.model");
const Week = require("../models/Week.model");
const Schedule = require("../models/Schedule.model");
const TimetableTemplate = require("../models/TimetableTemplate.model");
const SchoolSettings = require("../models/SchoolSettings.model");
const Feedback = require("../models/Feedback.model");
const catchAsync = require("../utils/catchAsync");
const { success, error } = require("../utils/apiResponse");
const { SCHOOL_SECTIONS, SECTION_META } = require("../constants/sections");
const { runWithSection } = require("../utils/sectionContext");
const { createAuditLog } = require("../middleware/auditLog.middleware");

const isBlank = (v) => !v || String(v).trim() === "";

async function getSectionSnapshot(sectionKey) {
  const meta = SECTION_META[sectionKey];
  return runWithSection(sectionKey, async () => {
    const now = new Date();

    const [
      settings,
      roles,
      subjectsCount,
      weeksCount,
      vacantTemplatesCount,
      pendingFeedbackCount,
      currentWeekByDate,
    ] = await Promise.all([
      SchoolSettings.findOne().lean(),
      Role.find().select("_id name isSystem").lean(),
      Subject.countDocuments({ isActive: true }),
      Week.countDocuments(),
      TimetableTemplate.countDocuments({ isClaimed: false, isActive: true }),
      Feedback.countDocuments({ status: { $in: ["PENDING", "IN_REVIEW"] } }),
      Week.findOne({
        startDate: { $lte: now },
        endDate: { $gte: now },
        isActive: true,
      }).lean(),
    ]);

    const currentWeek =
      currentWeekByDate ||
      (await Week.findOne({ isActive: true }).sort({ startDate: -1 }).lean()) ||
      (await Week.findOne().sort({ startDate: -1 }).lean());

    const systemRoleIds = new Set(
      roles.filter((r) => r.isSystem).map((r) => r._id.toString()),
    );

    const allUsers = await User.find({
      isPlatformAdmin: { $ne: true },
      email: { $not: /^slot_/i },
    })
      .select("name username email role isActive lastLogin createdAt")
      .populate("role", "name isSystem")
      .sort({ createdAt: -1 })
      .lean();

    const admins = [];
    const teachers = [];
    for (const u of allUsers) {
      const roleId = u.role?._id?.toString() || "";
      if (u.role?.isSystem || systemRoleIds.has(roleId)) {
        admins.push(u);
      } else {
        teachers.push(u);
      }
    }

    let schedulesCount = 0;
    let completedSlots = 0;
    let completionPercentage = 0;

    if (currentWeek) {
      const effectiveDays =
        currentWeek.activeDays?.length > 0
          ? currentWeek.activeDays
          : settings?.workDays || [
              "الأحد",
              "الإثنين",
              "الثلاثاء",
              "الأربعاء",
              "الخميس",
            ];
      const periodsCount = settings?.periodsCount || 6;

      const weekSchedules = await Schedule.find({
        week: currentWeek._id,
        day: { $in: effectiveDays },
        period: { $gte: 1, $lte: periodsCount },
      })
        .select("lessonTitle homework subject")
        .populate("subject", "name")
        .lean();

      schedulesCount = weekSchedules.length;
      for (const s of weekSchedules) {
        const subName = s.subject?.name || "";
        const isExemptHw = /بدنية|رياضة|حياتية/.test(subName);
        if (!isBlank(s.lessonTitle) && (isExemptHw || !isBlank(s.homework))) {
          completedSlots += 1;
        }
      }

      completionPercentage =
        schedulesCount > 0
          ? Math.round((completedSlots / schedulesCount) * 100)
          : 0;
    }

    return {
      section: sectionKey,
      label: meta.label,
      shortLabel: meta.shortLabel,
      routePrefix: meta.routePrefix,
      schoolName: settings?.schoolName || meta.defaultSchoolName,
      academicYear: settings?.academicYear || "",
      term: settings?.term || "",
      principalName: settings?.principalName || "",
      currentWeek: currentWeek
        ? {
            _id: currentWeek._id,
            label: currentWeek.label,
            weekNumber: currentWeek.weekNumber,
          }
        : null,
      adminsCount: admins.length,
      admins: admins.map((a) => ({
        _id: a._id,
        name: a.name,
        username: a.username || "",
        email: a.email,
        isActive: a.isActive,
        lastLogin: a.lastLogin || null,
        roleName: a.role?.name || "super_admin",
      })),
      teachersCount: teachers.length,
      activeTeachersCount: teachers.filter((t) => t.isActive).length,
      subjectsCount,
      weeksCount,
      vacantTemplatesCount,
      pendingFeedbackCount,
      schedulesCount,
      completedSlots,
      completionPercentage,
    };
  });
}

exports.getOverview = catchAsync(async (req, res) => {
  const sections = await Promise.all(
    ["ebtday", "middle", "thanawy"].map((sec) => getSectionSnapshot(sec)),
  );

  const totalTeachers = sections.reduce((acc, s) => acc + s.teachersCount, 0);
  const activeTeachers = sections.reduce(
    (acc, s) => acc + s.activeTeachersCount,
    0,
  );
  const totalAdmins = sections.reduce((acc, s) => acc + s.adminsCount, 0);
  const totalSchedules = sections.reduce((acc, s) => acc + s.schedulesCount, 0);
  const totalCompleted = sections.reduce((acc, s) => acc + s.completedSlots, 0);
  const totalPendingFeedback = sections.reduce(
    (acc, s) => acc + s.pendingFeedbackCount,
    0,
  );
  const totalVacantTemplates = sections.reduce(
    (acc, s) => acc + s.vacantTemplatesCount,
    0,
  );

  const overallCompletionPercentage =
    totalSchedules > 0 ? Math.round((totalCompleted / totalSchedules) * 100) : 0;

  return success(
    res,
    {
      totals: {
        sectionsCount: sections.length,
        totalTeachers,
        activeTeachers,
        totalAdmins,
        totalSchedules,
        totalCompleted,
        overallCompletionPercentage,
        totalPendingFeedback,
        totalVacantTemplates,
      },
      sections,
    },
    "تم جلب إحصائيات المنصة وجميع الأقسام بنجاح",
  );
});

exports.createSectionAdmin = catchAsync(async (req, res) => {
  const { section, name, username, email, password, phone } = req.body;

  if (!SCHOOL_SECTIONS.includes(section)) {
    return error(res, "القسم المحدد غير صالح.", 400);
  }
  if (!name || !String(name).trim()) {
    return error(res, "اسم مدير القسم مطلوب.", 400);
  }
  if (!password || String(password).length < 6) {
    return error(res, "كلمة المرور يجب أن تكون 6 أحرف على الأقل.", 400);
  }

  const normalizedUsername = username
    ? String(username).trim().toLowerCase()
    : "";
  let normalizedEmail = email ? String(email).trim().toLowerCase() : "";

  if (!normalizedUsername && !normalizedEmail) {
    return error(res, "يرجى إدخال اسم المستخدم أو البريد الإلكتروني.", 400);
  }
  if (!normalizedEmail && normalizedUsername) {
    normalizedEmail = `${normalizedUsername}@${section}.local`;
  }

  const createdAdmin = await runWithSection(section, async () => {
    const duplicateConditions = [{ email: normalizedEmail }];
    if (normalizedUsername) {
      duplicateConditions.push({ username: normalizedUsername });
    }

    const existing = await User.findOne({
      section,
      $or: duplicateConditions,
    });
    if (existing) {
      throw Object.assign(
        new Error("اسم المستخدم أو البريد الإلكتروني مسجل مسبقاً في هذا القسم."),
        { statusCode: 400 },
      );
    }

    let adminRole = await Role.findOne({ section, isSystem: true });
    if (!adminRole) {
      adminRole = await Role.create({
        section,
        name: "super_admin",
        description: `مدير ${SECTION_META[section].label}`,
        isSystem: true,
      });
    }

    const adminUser = await User.create({
      section,
      name: String(name).trim(),
      username: normalizedUsername || undefined,
      email: normalizedEmail,
      password: String(password),
      phone: phone ? String(phone).trim() : "",
      role: adminRole._id,
      isActive: true,
      isProfileComplete: true,
      isPlatformAdmin: false,
      createdBy: req.user._id,
    });

    return User.findById(adminUser._id).populate("role", "name isSystem");
  });

  await createAuditLog({
    req,
    action: "CREATE",
    module: "platform",
    description: `إنشاء مدير قسم (${SECTION_META[section].label}): ${createdAdmin.name}`,
    targetId: createdAdmin._id,
    targetModel: "User",
  });

  return success(
    res,
    createdAdmin,
    `تم إنشاء حساب مدير ${SECTION_META[section].label} بنجاح`,
    201,
  );
});

exports.toggleSectionAdminStatus = catchAsync(async (req, res) => {
  const adminUser = await User.findOne({
    _id: req.params.id,
    isPlatformAdmin: { $ne: true },
  }).setOptions({ skipSectionScope: true });

  if (!adminUser) {
    return error(res, "حساب مدير القسم غير موجود.", 404);
  }

  adminUser.isActive = !adminUser.isActive;
  await adminUser.save({ validateBeforeSave: false });

  await createAuditLog({
    req,
    action: "TOGGLE_STATUS",
    module: "platform",
    description: `${adminUser.isActive ? "تفعيل" : "تعطيل"} مدير القسم: ${adminUser.name} (${adminUser.section})`,
    targetId: adminUser._id,
    targetModel: "User",
  });

  return success(
    res,
    { _id: adminUser._id, isActive: adminUser.isActive },
    `تم ${adminUser.isActive ? "تفعيل" : "تعطيل"} الحساب بنجاح`,
  );
});

exports.resetSectionAdminPassword = catchAsync(async (req, res) => {
  const { newPassword } = req.body;
  if (!newPassword || String(newPassword).length < 6) {
    return error(res, "كلمة المرور يجب أن تكون 6 أحرف على الأقل.", 400);
  }

  const adminUser = await User.findOne({
    _id: req.params.id,
    isPlatformAdmin: { $ne: true },
  }).setOptions({ skipSectionScope: true });

  if (!adminUser) {
    return error(res, "حساب مدير القسم غير موجود.", 404);
  }

  adminUser.password = String(newPassword);
  await adminUser.save();

  await createAuditLog({
    req,
    action: "RESET_PASSWORD",
    module: "platform",
    description: `إعادة تعيين كلمة مرور مدير القسم: ${adminUser.name} (${adminUser.section})`,
    targetId: adminUser._id,
    targetModel: "User",
  });

  return success(res, { _id: adminUser._id }, "تم تعيين كلمة المرور الجديدة بنجاح");
});
