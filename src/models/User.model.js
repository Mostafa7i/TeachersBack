const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const { sectionScopePlugin } = require("../utils/sectionContext");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "اسم المستخدم مطلوب"],
      trim: true,
    },
    username: {
      type: String,
      lowercase: true,
      trim: true,
      index: true,
    },
    email: {
      type: String,
      required: [true, "البريد الإلكتروني مطلوب"],
      lowercase: true,
      trim: true,
      index: true,
    },
    password: {
      type: String,
      minlength: [6, "يجب ألا تقل كلمة المرور عن 6 أحرف"],
      select: false,
      required: function () {
        return !this.googleId;
      },
    },
    googleId: {
      type: String,
      default: null,
      sparse: true,
      index: true,
    },
    avatar: {
      type: String,
      default: "",
    },
    phone: {
      type: String,
      trim: true,
      default: "",
    },
    isProfileComplete: {
      type: Boolean,
      default: true,
      index: true,
    },
    role: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Role",
      required: [true, "الدور مطلوب"],
      index: true,
    },
    subjects: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Subject",
      },
    ],
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    lastLogin: {
      type: Date,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    isClaimed: {
      type: Boolean,
      default: false,
      index: true,
    },
    claimedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    isPlatformAdmin: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(doc, ret) {
        delete ret.password;
        return ret;
      },
    },
  },
);

userSchema.plugin(sectionScopePlugin);
userSchema.index({ section: 1, email: 1 }, { unique: true });
userSchema.index(
  { section: 1, username: 1 },
  { unique: true, partialFilterExpression: { username: { $type: "string" } } },
);
userSchema.index({ role: 1, isActive: 1 });
userSchema.index({ isClaimed: 1, role: 1 });

// Hash password before saving
userSchema.pre("save", async function (next) {
  if (!this.isModified("password")) return next();
  const salt = await bcrypt.genSalt(12);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

// Compare password method (strict bcrypt comparison only)
userSchema.methods.comparePassword = async function (candidatePassword) {
  if (!this.password || !candidatePassword) return false;
  if (typeof this.password !== "string") return false;

  const isBcryptHash =
    this.password.startsWith("$2a$") ||
    this.password.startsWith("$2b$") ||
    this.password.startsWith("$2y$");

  if (!isBcryptHash) {
    return false;
  }

  try {
    return await bcrypt.compare(candidatePassword, this.password);
  } catch {
    return false;
  }
};

module.exports = mongoose.model("User", userSchema);
