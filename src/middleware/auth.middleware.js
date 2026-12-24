const jwt = require('jsonwebtoken');
const User = require('../models/User.model');
const { error } = require('../utils/apiResponse');
const catchAsync = require('../utils/catchAsync');
const { SECTION_META } = require('../constants/sections');

const protect = catchAsync(async (req, res, next) => {
  let token;

  // 1) Read token from Authorization header, unsigned cookie, or signed cookie
  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    token = req.headers.authorization.split(' ')[1];
  } else if (req.cookies && req.cookies.token) {
    token = req.cookies.token;
  } else if (req.signedCookies && req.signedCookies.token) {
    token = req.signedCookies.token;
  }

  if (!token) {
    return error(res, 'غير مصرح لك بالوصول. يرجى تسجيل الدخول أولاً.', 401);
  }

  // 2) Verify token
  try {
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || 'school_schedule_super_secret_jwt_key_2024_change_me'
    );

    // 3) Check if user still exists (bypass section filter so Platform Admins can inspect any section)
    const currentUser = await User.findById(decoded.id)
      .setOptions({ skipSectionScope: true })
      .populate({
        path: 'role',
        options: { skipSectionScope: true },
        populate: {
          path: 'permissions',
          select: 'name module action',
        },
      })
      .populate({
        path: 'subjects',
        select: 'name code color',
        options: { skipSectionScope: true },
      })
      .lean();

    if (!currentUser) {
      return error(res, 'المستخدم صاحب هذه الجلسة لم يعد موجوداً.', 401);
    }

    // 4) Check if user is active
    if (!currentUser.isActive) {
      return error(res, 'تم تعطيل هذا الحساب. يرجى التواصل مع الإدارة.', 403);
    }

    // 5) Enforce strict section isolation for non-platform users
    if (!currentUser.isPlatformAdmin) {
      const userSection = currentUser.section || 'middle';
      if (req.section === 'platform') {
        return error(res, 'هذه اللوحة مخصصة لمدير المنصة فقط.', 403);
      }
      if (req.section && req.section !== userSection) {
        const label = SECTION_META[userSection]?.label || userSection;
        return error(
          res,
          `غير مصرح: هذا الحساب تابع لـ (${label}) ولا يمكنه الوصول إلى قسم آخر.`,
          403
        );
      }
    }

    req.user = currentUser;
    req.tokenIat = decoded.iat || null;
    next();
  } catch (err) {
    return error(res, 'جلسة العمل غير صالحة أو منتهية الصلاحية. يرجى تسجيل الدخول مجدداً.', 401);
  }
});

const requirePlatformAdmin = (req, res, next) => {
  if (!req.user?.isPlatformAdmin) {
    return error(res, 'غير مصرح: هذه الصفحة مخصصة لمدير المنصة فقط.', 403);
  }
  next();
};

module.exports = {
  protect,
  requirePlatformAdmin,
};
