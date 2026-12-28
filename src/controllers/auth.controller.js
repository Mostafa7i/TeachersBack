const jwt = require("jsonwebtoken");
const User = require("../models/User.model");
const Role = require("../models/Role.model");
const Subject = require("../models/Subject.model");
const catchAsync = require("../utils/catchAsync");
const { success, error } = require("../utils/apiResponse");
const { createAuditLog } = require("../middleware/auditLog.middleware");
const { SCHOOL_SECTIONS, SECTION_META } = require("../constants/sections");

const SESSION_DAYS = 90;

const signToken = (id) => {
  return jwt.sign(
    { id },
    process.env.JWT_SECRET ||
      "school_schedule_super_secret_jwt_key_2024_change_me",
    {
      expiresIn: process.env.JWT_EXPIRES_IN || `${SESSION_DAYS}d`,
    },
  );
};

const getSessionCookieOptions = () => {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? "none" : "lax",
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000, // 90 days
    path: "/",
  };
};

const sendTokenResponse = (
  user,
  statusCode,
  res,
  message = "تم تسجيل الدخول بنجاح",
) => {
  const token = signToken(user._id);

  res.cookie("token", token, getSessionCookieOptions());

  return success(
    res,
    {
      user,
      token,
    },
    message,
    statusCode,
  );
};

exports.login = catchAsync(async (req, res) => {
  const { identifier, email, username, password } = req.body;
  const rawIdentifier = String(identifier || email || username || "")
    .toLowerCase()
    .trim();

  if (!rawIdentifier || !password) {
    return error(
      res,
      "يرجى تقديم اسم المستخدم أو البريد الإلكتروني وكلمة المرور.",
      400,
    );
  }

  const activeSection = req.section || "middle";
  const identifierQuery = { $or: [{ email: rawIdentifier }, { username: rawIdentifier }] };

  let user = null;
  if (activeSection === "platform") {
    user = await User.findOne({ isPlatformAdmin: true, ...identifierQuery })
      .setOptions({ skipSectionScope: true })
      .select("+password")
      .populate({
        path: "role",
        options: { skipSectionScope: true },
        populate: { path: "permissions", select: "name module action" },
      })
      .populate("subjects", "name nameEn code color");
  } else {
    user = await User.findOne({ section: activeSection, ...identifierQuery })
      .setOptions({ skipSectionScope: true })
      .select("+password")
      .populate({
        path: "role",
        options: { skipSectionScope: true },
        populate: { path: "permissions", select: "name module action" },
      })
      .populate("subjects", "name nameEn code color");

    // Also allow Platform Manager to log in cleanly from root /login or any section login
    if (!user) {
      user = await User.findOne({ isPlatformAdmin: true, ...identifierQuery })
        .setOptions({ skipSectionScope: true })
        .select("+password")
        .populate({
          path: "role",
          options: { skipSectionScope: true },
          populate: { path: "permissions", select: "name module action" },
        })
        .populate("subjects", "name nameEn code color");
    }
  }

  if (!user) {
    // Check if account exists in another school section to guide the user to the right URL
    const otherSectionUser = await User.findOne({
      section: { $in: SCHOOL_SECTIONS },
      ...identifierQuery,
    })
      .setOptions({ skipSectionScope: true })
      .select("section")
      .lean();

    if (otherSectionUser && otherSectionUser.section !== activeSection) {
      const targetMeta = SECTION_META[otherSectionUser.section];
      return res.status(403).json({
        success: false,
        message: `هذا الحساب مسجل في (${targetMeta.label}). يرجى تسجيل الدخول من بوابة القسم الصحيح.`,
        wrongSection: otherSectionUser.section,
        wrongSectionLabel: targetMeta.label,
        redirectLoginPath: `${targetMeta.routePrefix}/login`,
      });
    }

    return error(
      res,
      "اسم المستخدم / البريد الإلكتروني أو كلمة المرور غير صحيحة.",
      401,
    );
  }

  if (!(await user.comparePassword(password))) {
    return error(
      res,
      "اسم المستخدم / البريد الإلكتروني أو كلمة المرور غير صحيحة.",
      401,
    );
  }

  if (!user.isActive) {
    return error(
      res,
      "تم تعطيل هذا الحساب. يرجى التواصل مع مسؤول النظام.",
      403,
    );
  }

  // Update last login
  user.lastLogin = new Date();
  await user.save({ validateBeforeSave: false });

  // Log action
  await createAuditLog({
    req: { ...req, user },
    action: "LOGIN",
    module: "auth",
    description: `تسجيل دخول ناجح للمستخدم: ${user.name} (${user.email})`,
    targetId: user._id,
    targetModel: "User",
  });

  sendTokenResponse(user, 200, res);
});

exports.logout = catchAsync(async (req, res) => {
  const isProd = process.env.NODE_ENV === "production";
  res.cookie("token", "", {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? "none" : "lax",
    path: "/",
    expires: new Date(0),
  });

  if (req.user) {
    await createAuditLog({
      req,
      action: "LOGOUT",
      module: "auth",
      description: `تسجيل خروج للمستخدم: ${req.user.name}`,
      targetId: req.user._id,
      targetModel: "User",
    });
  }

  return success(res, null, "تم تسجيل الخروج بنجاح.");
});

exports.getMe = catchAsync(async (req, res) => {
  const user = await User.findById(req.user._id)
    .setOptions({ skipSectionScope: true })
    .populate({
      path: "role",
      options: { skipSectionScope: true },
      populate: {
        path: "permissions",
        select: "name module action description",
      },
    })
    .populate({
      path: "subjects",
      select: "name nameEn code color",
      options: { skipSectionScope: true },
    });

  // Sliding session refresh: if token is older than 7 days, silently renew for another 90 days
  let refreshedToken = null;
  if (req.tokenIat) {
    const tokenAgeSeconds = Math.floor(Date.now() / 1000) - req.tokenIat;
    if (tokenAgeSeconds > 7 * 24 * 60 * 60) {
      refreshedToken = signToken(req.user._id);
      res.cookie("token", refreshedToken, getSessionCookieOptions());
    }
  }

  return success(
    res,
    user,
    "تم جلب بيانات المستخدم بنجاح.",
    200,
    refreshedToken ? { refreshedToken } : null,
  );
});

exports.updateProfile = catchAsync(async (req, res) => {
  const name = req.body?.name?.trim();
  if (!name) return error(res, "الاسم مطلوب.", 400);

  const { phone, subjectIds } = req.body;

  const user = await User.findById(req.user._id).setOptions({ skipSectionScope: true });
  if (!user) return error(res, "المستخدم غير موجود.", 404);

  const previousName = user.name;
  user.name = name;

  if (phone !== undefined) {
    user.phone = typeof phone === "string" ? phone.trim() : "";
  }

  if (Array.isArray(subjectIds)) {
    const validSubjects = await Subject.find({ _id: { $in: subjectIds } }).select("_id");
    user.subjects = validSubjects.map((s) => s._id);
  }

  await user.save({ validateBeforeSave: false });

  const populatedUser = await User.findById(user._id)
    .setOptions({ skipSectionScope: true })
    .populate({
      path: "role",
      options: { skipSectionScope: true },
      populate: {
        path: "permissions",
        select: "name module action description",
      },
    })
    .populate({
      path: "subjects",
      select: "name nameEn code color",
      options: { skipSectionScope: true },
    });

  await createAuditLog({
    req,
    action: "UPDATE",
    module: "users",
    description: `profile updated: ${previousName} -> ${name}`,
    targetId: user._id,
    targetModel: "User",
  });

  return success(res, populatedUser, "تم تحديث الملف الشخصي بنجاح");
});

exports.changePassword = catchAsync(async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword) {
    return error(
      res,
      "يرجى إدخال كلمة المرور الحالية وكلمة المرور الجديدة.",
      400,
    );
  }

  if (newPassword.length < 6) {
    return error(res, "يجب ألا تقل كلمة المرور الجديدة عن 6 أحرف.", 400);
  }

  const user = await User.findById(req.user._id)
    .setOptions({ skipSectionScope: true })
    .select("+password");

  if (!(await user.comparePassword(currentPassword))) {
    return error(res, "كلمة المرور الحالية غير صحيحة.", 400);
  }

  user.password = newPassword;
  await user.save();

  await createAuditLog({
    req,
    action: "UPDATE",
    module: "auth",
    description: `قام المستخدم ${user.name} بتغيير كلمة المرور الخاصة به.`,
    targetId: user._id,
    targetModel: "User",
  });

  sendTokenResponse(user, 200, res, "تم تغيير كلمة المرور بنجاح.");
});

// Verify Google access token or ID token server-side against Google's official endpoints
const verifyGoogleCredential = async ({ accessToken, credential }) => {
  if (accessToken && typeof accessToken === "string") {
    const resp = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data?.email || !data?.sub) return null;
    return {
      email: String(data.email).toLowerCase().trim(),
      name: data.name || data.given_name || "معلم",
      googleId: String(data.sub),
      avatar: data.picture || "",
    };
  }

  if (credential && typeof credential === "string") {
    const resp = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`,
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    const expectedAud = process.env.GOOGLE_CLIENT_ID || "";
    if (expectedAud && data.aud && data.aud !== expectedAud) {
      return null;
    }
    if (!data?.email || !data?.sub) return null;
    return {
      email: String(data.email).toLowerCase().trim(),
      name: data.name || data.given_name || "معلم",
      googleId: String(data.sub),
      avatar: data.picture || "",
    };
  }

  return null;
};

/**
 * Handle Google OAuth login and registration (strict server-side verification)
 */
exports.googleAuth = catchAsync(async (req, res) => {
  const { credential, accessToken } = req.body;

  if (!credential && !accessToken) {
    return error(
      res,
      "رمز التحقق من Google مفقود. يرجى تسجيل الدخول مجدداً عبر زر Google.",
      400,
    );
  }

  let verifiedProfile = null;
  try {
    verifiedProfile = await verifyGoogleCredential({ accessToken, credential });
  } catch {
    return error(res, "تعذر الاتصال بخدمة التحقق من Google حالياً.", 502);
  }

  if (!verifiedProfile?.email) {
    return error(
      res,
      "رمز التحقق من Google غير صالح أو منتهي الصلاحية. يرجى المحاولة مجدداً.",
      401,
    );
  }

  const { email, name, googleId, avatar } = verifiedProfile;
  const activeSection = req.section || "middle";

  // Find existing user in the active section (or platform admin on /platform)
  let user = await User.findOne({
    ...(activeSection === "platform"
      ? { isPlatformAdmin: true }
      : { section: activeSection }),
    $or: [{ email }, ...(googleId ? [{ googleId }] : [])],
  })
    .setOptions({ skipSectionScope: true })
    .populate({
      path: "role",
      options: { skipSectionScope: true },
      populate: {
        path: "permissions",
        select: "name module action description",
      },
    })
    .populate({
      path: "subjects",
      select: "name nameEn code color",
      options: { skipSectionScope: true },
    });

  let isNewUser = false;

  if (!user) {
    if (activeSection === "platform") {
      return error(
        res,
        "لا يوجد حساب مدير منصة مسجل بهذا البريد الإلكتروني.",
        403,
      );
    }

    // Prevent accidental duplicate registration in the wrong school section
    if (!req.body?.confirmNewSection) {
      const otherSectionUser = await User.findOne({
        section: { $in: SCHOOL_SECTIONS, $ne: activeSection },
        $or: [{ email }, ...(googleId ? [{ googleId }] : [])],
      })
        .setOptions({ skipSectionScope: true })
        .select("section")
        .lean();

      if (otherSectionUser) {
        const targetMeta = SECTION_META[otherSectionUser.section];
        return res.status(409).json({
          success: false,
          message: `بريدك الإلكتروني (${email}) مسجل مسبقاً في (${targetMeta.label}). هل فتحت رابط قسم خاطئ؟`,
          wrongSection: otherSectionUser.section,
          wrongSectionLabel: targetMeta.label,
          redirectLoginPath: `${targetMeta.routePrefix}/login`,
          canCreateInNewSection: true,
        });
      }
    }

    isNewUser = true;

    // Find default teacher role for this section
    let teacherRole = await Role.findOne({
      section: activeSection,
      $or: [{ name: { $regex: /معلم|teacher/i } }, { isSystem: false }],
    });

    if (!teacherRole) {
      const { ensureSystemInit } = require("../utils/initSystem");
      await ensureSystemInit();
      teacherRole =
        (await Role.findOne({
          section: activeSection,
          $or: [{ name: { $regex: /معلم|teacher/i } }, { isSystem: false }],
        })) || (await Role.findOne({ section: activeSection }));
    }

    if (!teacherRole) {
      teacherRole = await Role.create({
        section: activeSection,
        name: "معلم (Teacher)",
        description: "معلم مادة - صلاحيات تلقائية",
        permissions: [],
        isSystem: false,
      });
    }

    // Create new Teacher user scoped to this section
    user = await User.create({
      section: activeSection,
      name: name || "معلم جديد",
      email,
      googleId: googleId || `google_${Date.now()}`,
      avatar,
      role: teacherRole._id,
      isActive: true,
      isProfileComplete: false,
      subjects: [],
      phone: "",
      lastLogin: new Date(),
    });

    user = await User.findById(user._id)
      .setOptions({ skipSectionScope: true })
      .populate({
        path: "role",
        options: { skipSectionScope: true },
        populate: {
          path: "permissions",
          select: "name module action description",
        },
      })
      .populate({
        path: "subjects",
        select: "name nameEn code color",
        options: { skipSectionScope: true },
      });

    await createAuditLog({
      req: { ...req, user },
      action: "CREATE",
      module: "auth",
      description: `تسجيل حساب معلم جديد عبر Google: ${user.name} (${user.email})`,
      targetId: user._id,
      targetModel: "User",
    });
  } else {
    // Existing user
    let needsSave = false;
    if (googleId && !user.googleId) {
      user.googleId = googleId;
      needsSave = true;
    }
    if (avatar && !user.avatar) {
      user.avatar = avatar;
      needsSave = true;
    }

    // Preserve isProfileComplete: admins are always complete; if already completed, preserve true;
    // otherwise check if user has subjects assigned.
    if (user.role?.isSystem) {
      user.isProfileComplete = true;
      needsSave = true;
    } else if (user.isProfileComplete === true) {
      // Already completed previously — keep it true permanently!
    } else {
      const hasSubject =
        Array.isArray(user.subjects) && user.subjects.length > 0;
      if (hasSubject) {
        user.isProfileComplete = true;
        needsSave = true;
      }
    }

    // Always persist the login timestamp, even when no other profile field changed.
    user.lastLogin = new Date();
    await user.save({ validateBeforeSave: false });

    await createAuditLog({
      req: { ...req, user },
      action: "LOGIN",
      module: "auth",
      description: `تسجيل دخول عبر Google: ${user.name} (${user.email})`,
      targetId: user._id,
      targetModel: "User",
    });
  }

  if (!user.isActive) {
    return error(res, "تم تعطيل هذا الحساب. يرجى مراجعة إدارة المدرسة.", 403);
  }

  const message = user.isProfileComplete
    ? "تم تسجيل الدخول عبر Google بنجاح 🎉"
    : "مرحباً بك! يرجى استكمال بياناتك الإلزامية لتفعيل الحساب 📝";

  sendTokenResponse(user, 200, res, message);
});

/**
 * Complete profile for new or incomplete teacher account
 * Requires: name, subjectIds (array of subject ObjectIds)
 * Optional: templateId, weekId to claim a vacant timetable in the same step
 */
exports.completeProfile = catchAsync(async (req, res) => {
  const { name, phone, subjectId, subjectIds, templateId, weekId } = req.body;
  const user = req.user;

  if (!name || !name.trim()) {
    return error(res, "الاسم الكامل مطلوب لاستخدامه في النظام.", 400);
  }

  // Collect all selected subject IDs (array or single)
  let selectedIds = [];
  if (Array.isArray(subjectIds) && subjectIds.length > 0) {
    selectedIds = subjectIds.filter(Boolean);
  } else if (subjectId) {
    selectedIds = [subjectId];
  }

  if (selectedIds.length === 0 && !templateId) {
    return error(
      res,
      "يرجى اختيار مادة دراسية واحدة على الأقل من المواد التي تدرسها.",
      400,
    );
  }

  const userDoc = await User.findById(user._id).setOptions({
    skipSectionScope: true,
  });
  if (!userDoc) {
    return error(res, "المستخدم غير موجود.", 404);
  }

  const targetSection = userDoc.section || req.section || "middle";
  const { runWithSection } = require("../utils/sectionContext");
  const { assignTemplateToUser } = require("../utils/assignTemplateHelper");

  // Validate subject existence within the user's section
  let validSubjects = [];
  if (selectedIds.length > 0) {
    validSubjects = await runWithSection(targetSection, () =>
      Subject.find({ _id: { $in: selectedIds } }),
    );
    if (validSubjects.length === 0 && !templateId) {
      return error(res, "المواد الدراسية المختارة غير صالحة.", 400);
    }
  }

  // Claim template FIRST so failure never leaves user marked complete without a schedule
  let assignedTemplateInfo = null;
  if (templateId) {
    try {
      const assigned = await runWithSection(targetSection, () =>
        assignTemplateToUser({
          templateId,
          targetUser: userDoc,
          weekId,
          actorId: userDoc._id,
        }),
      );
      assignedTemplateInfo = {
        templateName: assigned.template?.name || "",
        schedulesCreated: assigned.schedulesCreated || 0,
        weekLabel: assigned.week?.label || "",
      };
    } catch (tplErr) {
      return error(
        res,
        tplErr.message || "تعذر ربط الجدول المختار، يرجى اختيار جدول آخر أو تخطيه",
        tplErr.statusCode || 400,
      );
    }
  }

  userDoc.name = name.trim();
  if (phone !== undefined) {
    userDoc.phone = phone ? phone.trim() : "";
  }
  if (validSubjects.length > 0) {
    const existingIds = (userDoc.subjects || []).map((id) => id.toString());
    userDoc.subjects = [
      ...new Set([...existingIds, ...validSubjects.map((s) => s._id.toString())]),
    ];
  }
  userDoc.isProfileComplete = true;

  await userDoc.save({ validateBeforeSave: false });

  const populatedUser = await User.findById(userDoc._id)
    .setOptions({ skipSectionScope: true })
    .populate({
      path: "role",
      options: { skipSectionScope: true },
      populate: {
        path: "permissions",
        select: "name module action description",
      },
    })
    .populate({
      path: "subjects",
      select: "name nameEn code color",
      options: { skipSectionScope: true },
    });

  const finalSubjectNames = (populatedUser?.subjects || [])
    .map((s) => s.name)
    .filter(Boolean)
    .join(" و ");

  await createAuditLog({
    req,
    action: "UPDATE",
    module: "users",
    description: `استكمال بيانات المعلم: ${populatedUser.name} - المواد: ${finalSubjectNames}${assignedTemplateInfo ? ` - الجدول: ${assignedTemplateInfo.templateName}` : ""}`,
    targetId: populatedUser._id,
    targetModel: "User",
  });

  const userPayload = populatedUser.toObject
    ? populatedUser.toObject()
    : populatedUser;
  if (assignedTemplateInfo) {
    userPayload.assignedTemplateInfo = assignedTemplateInfo;
  }

  return success(
    res,
    userPayload,
    assignedTemplateInfo
      ? `مرحباً بك أ. ${populatedUser.name}! تم تفعيل حسابك وربط جدولك (${assignedTemplateInfo.schedulesCreated} حصة) بنجاح ✅`
      : `مرحباً بك أ. ${populatedUser.name}! تم حفظ موادك الدراسية (${finalSubjectNames}) بنجاح ✅`,
  );
});
