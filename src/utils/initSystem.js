const Permission = require("../models/Permission.model");
const Role = require("../models/Role.model");
const Subject = require("../models/Subject.model");
const User = require("../models/User.model");
const Week = require("../models/Week.model");
const Schedule = require("../models/Schedule.model");
const TimetableTemplate = require("../models/TimetableTemplate.model");
const SchoolSettings = require("../models/SchoolSettings.model");
const Feedback = require("../models/Feedback.model");
const Notification = require("../models/Notification.model");
const AuditLog = require("../models/AuditLog.model");
const { SCHOOL_SECTIONS, SECTION_META } = require("../constants/sections");
const { runWithSection } = require("./sectionContext");

const DEFAULT_PERMISSIONS = [
  // Schedules
  {
    name: "schedules.view",
    description: "مشاهدة الجداول الأسبوعية",
    module: "schedules",
    action: "view",
  },
  {
    name: "schedules.create",
    description: "إنشاء حصة أو جدول جديد",
    module: "schedules",
    action: "create",
  },
  {
    name: "schedules.edit",
    description: "تعديل كامل بيانات الحصة والجدول",
    module: "schedules",
    action: "edit",
  },
  {
    name: "schedules.edit_title",
    description: "تعديل عنوان الدرس فقط",
    module: "schedules",
    action: "edit_title",
  },
  {
    name: "schedules.edit_homework",
    description: "تعديل الواجبات فقط",
    module: "schedules",
    action: "edit_homework",
  },
  {
    name: "schedules.edit_activities",
    description: "تعديل الأنشطة فقط",
    module: "schedules",
    action: "edit_activities",
  },
  {
    name: "schedules.edit_notes",
    description: "تعديل الملاحظات فقط",
    module: "schedules",
    action: "edit_notes",
  },
  {
    name: "schedules.delete",
    description: "حذف حصة من الجدول",
    module: "schedules",
    action: "delete",
  },
  {
    name: "schedules.copy_week",
    description: "نسخ جدول أسبوع كامل إلى أسبوع آخر",
    module: "schedules",
    action: "copy_week",
  },
  {
    name: "schedules.export",
    description: "تصدير الجدول كصورة PNG أو مستند PDF",
    module: "schedules",
    action: "export",
  },

  // Users
  {
    name: "users.view",
    description: "عرض قائمة المستخدمين والمعلمين",
    module: "users",
    action: "view",
  },
  {
    name: "users.create",
    description: "إضافة مستخدم أو معلم جديد",
    module: "users",
    action: "create",
  },
  {
    name: "users.edit",
    description: "تعديل بيانات المستخدم أو المعلم",
    module: "users",
    action: "edit",
  },
  {
    name: "users.delete",
    description: "حذف مستخدم أو معلم من النظام",
    module: "users",
    action: "delete",
  },

  // Roles
  {
    name: "roles.view",
    description: "عرض الأدوار والصلاحيات",
    module: "roles",
    action: "view",
  },
  {
    name: "roles.create",
    description: "إنشاء دور جديد",
    module: "roles",
    action: "create",
  },
  {
    name: "roles.edit",
    description: "تعديل الأدوار والصلاحيات المسندة",
    module: "roles",
    action: "edit",
  },
  {
    name: "roles.delete",
    description: "حذف دور من النظام",
    module: "roles",
    action: "delete",
  },

  // Subjects
  {
    name: "subjects.view",
    description: "عرض المواد الدراسية",
    module: "subjects",
    action: "view",
  },
  {
    name: "subjects.create",
    description: "إضافة مادة دراسية جديدة",
    module: "subjects",
    action: "create",
  },
  {
    name: "subjects.edit",
    description: "تعديل مادة دراسية",
    module: "subjects",
    action: "edit",
  },
  {
    name: "subjects.delete",
    description: "حذف مادة دراسية",
    module: "subjects",
    action: "delete",
  },

  // Settings
  {
    name: "settings.view",
    description: "عرض إعدادات وبيانات المدرسة",
    module: "settings",
    action: "view",
  },
  {
    name: "settings.edit",
    description: "تعديل إعدادات وشعار المدرسة",
    module: "settings",
    action: "edit",
  },

  // Audit logs
  {
    name: "audit-logs.view",
    description: "عرض سجل العمليات وتدقيق النظام",
    module: "audit-logs",
    action: "view",
  },

  // Feedback
  {
    name: "feedback.view",
    description: "عرض الملاحظات والشكاوى والاقتراحات",
    module: "feedback",
    action: "view",
  },
  {
    name: "feedback.reply",
    description: "الرد على الملاحظات والشكاوى",
    module: "feedback",
    action: "reply",
  },
];

const REQUIRED_SUBJECTS = [
  { name: "فنية", nameEn: "Art Education", code: "ART", color: "#ec4899" },
  { name: "رياضيات", nameEn: "Mathematics", code: "MATH", color: "#2563eb" },
  {
    name: "رقمية",
    nameEn: "Digital Skills",
    code: "DIGITAL",
    color: "#0284c7",
  },
  { name: "توحيد", nameEn: "Tawhid", code: "TAWHID", color: "#059669" },
  {
    name: "English",
    nameEn: "English Language",
    code: "ENG",
    color: "#7c3aed",
  },
  {
    name: "لغتي",
    nameEn: "Arabic (Lughati)",
    code: "LUGHATI",
    color: "#10b981",
  },
  { name: "بدنية", nameEn: "Physical Education", code: "PE", color: "#f59e0b" },
  { name: "تفسير", nameEn: "Tafsir", code: "TAFSIR", color: "#0d9488" },
  {
    name: "اجتماعيات",
    nameEn: "Social Studies",
    code: "SOCIAL",
    color: "#d97706",
  },
  { name: "حديث", nameEn: "Hadith", code: "HADITH", color: "#84cc16" },
  { name: "علوم", nameEn: "Science", code: "SCI", color: "#06b6d4" },
];

/**
 * Safely drops legacy single-tenant unique indexes and backfills `section: "middle"`
 * for existing documents without deleting or overwriting any existing data.
 */
const migrateLegacyToMultiSection = async () => {
  const dropIfExists = async (model, indexName) => {
    try {
      await model.collection.dropIndex(indexName);
    } catch {
      // Index doesn't exist or already dropped
    }
  };

  await Promise.all([
    dropIfExists(User, "email_1"),
    dropIfExists(User, "username_1"),
    dropIfExists(Role, "name_1"),
    dropIfExists(Subject, "code_1"),
    dropIfExists(Week, "academicYear_1_weekNumber_1"),
  ]);

  const modelsToBackfill = [
    User,
    Role,
    Subject,
    Week,
    Schedule,
    TimetableTemplate,
    SchoolSettings,
    Feedback,
    Notification,
    AuditLog,
  ];

  await Promise.all(
    modelsToBackfill.map((Model) =>
      Model.updateMany(
        { section: { $exists: false } },
        { $set: { section: "middle" } },
      ).setOptions({ skipSectionScope: true }),
    ),
  );

  await Promise.all([
    User.syncIndexes(),
    Role.syncIndexes(),
    Subject.syncIndexes(),
    Week.syncIndexes(),
  ]);
};

/**
 * Ensures all fundamental database collections (Permissions, Roles, Admin Users,
 * Subjects, Settings) are populated per section and for the Platform Manager.
 */
const ensureSystemInit = async () => {
  try {
    // 0) Safe idempotent backfill & index upgrade (zero data loss)
    await migrateLegacyToMultiSection();

    // 1) Ensure Global Permissions
    const permMap = {};
    for (const perm of DEFAULT_PERMISSIONS) {
      let p = await Permission.findOne({ name: perm.name });
      if (!p) {
        p = await Permission.create(perm);
      }
      permMap[perm.name] = p._id;
    }

    const allPermIds = Object.values(permMap);

    // 2) Ensure each school section (middle, ebtday, thanawy) has its own independent setup
    for (const sectionKey of SCHOOL_SECTIONS) {
      const meta = SECTION_META[sectionKey];
      await runWithSection(sectionKey, async () => {
        // 2a) Super Admin Role for this section
        let superAdminRole =
          (await Role.findOne({ section: sectionKey, isSystem: true })) ||
          (await Role.findOne({ section: sectionKey, name: "super_admin" }));

        if (!superAdminRole) {
          superAdminRole = await Role.create({
            section: sectionKey,
            name: "super_admin",
            description: `مدير ${meta.label} بصلاحيات كاملة داخل القسم`,
            permissions: allPermIds,
            isSystem: true,
          });
          console.log(`🛡️ [${sectionKey}] تم إنشاء دور مدير القسم (super_admin)`);
        }

        // 2b) Teacher Role for this section
        let teacherRole = await Role.findOne({
          section: sectionKey,
          $or: [{ name: { $regex: /معلم|teacher/i } }, { isSystem: false }],
        });
        if (!teacherRole) {
          const teacherPerms = [
            permMap["schedules.view"],
            permMap["schedules.edit_title"],
            permMap["schedules.edit_homework"],
            permMap["schedules.edit_activities"],
            permMap["schedules.edit_notes"],
            permMap["schedules.export"],
            permMap["subjects.view"],
          ].filter(Boolean);

          teacherRole = await Role.create({
            section: sectionKey,
            name: "معلم (Teacher)",
            description:
              "معلم مادة - صلاحيات تحضير وتعديل الحقول الخاصة بحصصه ومادته وتصدير الجدول",
            permissions: teacherPerms,
            isSystem: false,
          });
        }

        // 2c) Independent Section Admin user (only create if section has no system admin yet)
        const existingSectionAdmin = await User.findOne({
          section: sectionKey,
          role: superAdminRole._id,
          isPlatformAdmin: { $ne: true },
        });
        if (!existingSectionAdmin) {
          await User.create({
            section: sectionKey,
            name: meta.defaultAdminName,
            username: meta.defaultAdminUsername,
            email: meta.defaultAdminEmail,
            password: meta.defaultAdminPassword,
            role: superAdminRole._id,
            isActive: true,
            isProfileComplete: true,
            isPlatformAdmin: false,
            phone: "0500000000",
          });
          console.log(
            `👤 [${sectionKey}] تم إنشاء مدير القسم: ${meta.defaultAdminUsername} (${meta.defaultAdminEmail})`,
          );
        }

        // 2d) Default Subjects per section
        for (const sub of REQUIRED_SUBJECTS) {
          const existing = await Subject.findOne({
            section: sectionKey,
            $or: [
              { code: sub.code },
              { name: sub.name },
              { name: { $regex: new RegExp(`^${sub.name}$`, "i") } },
            ],
          });
          if (!existing) {
            await Subject.create({ ...sub, section: sectionKey });
          }
        }

        // 2e) School Settings per section
        const existingSettings = await SchoolSettings.findOne({
          section: sectionKey,
        });
        if (!existingSettings) {
          await SchoolSettings.create({
            section: sectionKey,
            schoolName: meta.defaultSchoolName,
            schoolNameEn: meta.defaultSchoolNameEn,
            academicYear: "1447-1448هـ / 2026-2027م",
            term: "الفصل الدراسي الأول",
            principalName: "مدير القسم",
            academicAdvisorName: "المرشد الطلابي",
            periodsCount: 6,
            workDays: ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس"],
          });
        }
      });
    }

    // 3) Ensure Platform Manager Role & Account (section = "platform")
    await runWithSection("platform", async () => {
      let platformRole =
        (await Role.findOne({ section: "platform", isSystem: true })) ||
        (await Role.findOne({ section: "platform", name: "platform_admin" }));

      if (!platformRole) {
        platformRole = await Role.create({
          section: "platform",
          name: "platform_admin",
          description: "مدير المنصة — متابعة وإدارة جميع الأقسام (ابتدائي / متوسط / ثانوي)",
          permissions: allPermIds,
          isSystem: true,
        });
      }

      const platformEmail = (
        process.env.PLATFORM_ADMIN_EMAIL || "platform@school.com"
      )
        .toLowerCase()
        .trim();
      const platformPassword =
        process.env.PLATFORM_ADMIN_PASSWORD || "Platform@123456";

      const existingPlatformAdmin = await User.findOne({
        isPlatformAdmin: true,
      }).setOptions({ skipSectionScope: true });

      if (!existingPlatformAdmin) {
        await User.create({
          section: "platform",
          name: "مدير المنصة",
          username: "platform.admin",
          email: platformEmail,
          password: platformPassword,
          role: platformRole._id,
          isActive: true,
          isProfileComplete: true,
          isPlatformAdmin: true,
          phone: "0500000000",
        });
        console.log(
          `🌐 تم إنشاء حساب مدير المنصة: platform.admin (${platformEmail})`,
        );
      }
    });

    return { success: true };
  } catch (err) {
    console.error("❌ خطأ أثناء تهيئة النظام التلقائية:", err.message);
    return { success: false, error: err.message };
  }
};

module.exports = { ensureSystemInit, DEFAULT_PERMISSIONS, REQUIRED_SUBJECTS };
