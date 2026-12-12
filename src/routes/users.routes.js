const express = require("express");
const { body } = require("express-validator");
const usersController = require("../controllers/users.controller");
const { protect } = require("../middleware/auth.middleware");
const { requirePermission } = require("../middleware/rbac.middleware");
const validate = require("../middleware/validate.middleware");

const router = express.Router();

router.use(protect);

const userValidation = [
  body("name").trim().notEmpty().withMessage("الاسم الكامل مطلوب"),
  body("email")
    .optional({ checkFalsy: true })
    .isEmail()
    .withMessage("البريد الإلكتروني غير صحيح"),
  body("username")
    .optional({ checkFalsy: true })
    .trim()
    .isLength({ min: 3, max: 50 })
    .withMessage("اسم المستخدم يجب أن يكون بين 3 و50 حرفاً")
    .matches(/^[a-zA-Z0-9._-]+$/)
    .withMessage("اسم المستخدم يقبل أحرف إنجليزية وأرقام و(. _ -) فقط"),
  body().custom((_, { req }) => {
    const hasEmail = Boolean(req.body?.email?.trim());
    const hasUsername = Boolean(req.body?.username?.trim());
    if (!hasEmail && !hasUsername) {
      throw new Error("يرجى إدخال اسم المستخدم أو البريد الإلكتروني");
    }
    return true;
  }),
  body("password")
    .if(body("password").exists())
    .isLength({ min: 6 })
    .withMessage("كلمة المرور 6 أحرف على الأقل"),
  body("role").notEmpty().withMessage("الدور مطلوب"),
];

router.get(
  "/teachers",
  requirePermission(["users.view", "schedules.view"]),
  usersController.getTeachers,
);
router.get("/", requirePermission("users.view"), usersController.getAll);
router.get("/:id", requirePermission("users.view"), usersController.getById);
router.post(
  "/",
  requirePermission("users.create"),
  validate(userValidation),
  usersController.create,
);
router.put("/:id", requirePermission("users.edit"), usersController.update);
router.delete(
  "/:id",
  requirePermission("users.delete"),
  usersController.remove,
);
router.patch(
  "/:id/toggle-status",
  requirePermission("users.edit"),
  usersController.toggleStatus,
);
router.patch(
  "/:id/reset-password",
  requirePermission("users.edit"),
  usersController.resetPassword,
);

module.exports = router;
