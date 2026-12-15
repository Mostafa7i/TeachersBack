const mongoose = require('mongoose');
const { sectionScopePlugin } = require('../utils/sectionContext');

const roleSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'اسم الدور مطلوب'],
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
    permissions: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Permission',
      },
    ],
    isSystem: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

roleSchema.plugin(sectionScopePlugin);
roleSchema.index({ section: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('Role', roleSchema);
