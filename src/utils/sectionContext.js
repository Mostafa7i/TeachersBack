const { AsyncLocalStorage } = require("async_hooks");
const {
  ALL_SECTIONS,
  DEFAULT_SECTION,
  isValidSection,
} = require("../constants/sections");

const sectionStorage = new AsyncLocalStorage();

function getCurrentSection() {
  return sectionStorage.getStore()?.section || null;
}

function runWithSection(section, fn) {
  const normalized = isValidSection(section) ? section : DEFAULT_SECTION;
  return sectionStorage.run({ section: normalized }, fn);
}

function sectionContextMiddleware(req, res, next) {
  const rawSection = String(
    req.headers["x-school-section"] || req.query.section || DEFAULT_SECTION,
  )
    .trim()
    .toLowerCase();

  const section = isValidSection(rawSection) ? rawSection : DEFAULT_SECTION;
  req.section = section;
  return runWithSection(section, () => next());
}

/**
 * Mongoose plugin that enforces automatic section isolation on queries,
 * aggregations, validations, and bulk inserts when a request is scoped to a
 * school section (ebtday / middle / thanawy).
 */
function sectionScopePlugin(schema) {
  if (!schema.path("section")) {
    schema.add({
      section: {
        type: String,
        enum: ALL_SECTIONS,
        default: () => getCurrentSection() || DEFAULT_SECTION,
        index: true,
      },
    });
  }

  const queryHooks = [
    "find",
    "findOne",
    "countDocuments",
    "updateOne",
    "updateMany",
    "deleteOne",
    "deleteMany",
    "findOneAndUpdate",
    "findOneAndDelete",
    "findOneAndReplace",
  ];

  schema.pre(queryHooks, function (next) {
    const opts = this.getOptions ? this.getOptions() : this.options;
    if (opts?.skipSectionScope) return next();

    const activeSection = getCurrentSection();
    if (!activeSection || activeSection === "platform") return next();

    const filter = this.getFilter ? this.getFilter() : {};
    if (filter && Object.prototype.hasOwnProperty.call(filter, "section")) {
      return next();
    }

    this.where({ section: activeSection });
    next();
  });

  schema.pre("aggregate", function (next) {
    if (this.options?.skipSectionScope) return next();

    const activeSection = getCurrentSection();
    if (!activeSection || activeSection === "platform") return next();

    const pipeline = this.pipeline();
    const firstStage = pipeline[0];
    if (firstStage && firstStage.$match && firstStage.$match.section !== undefined) {
      return next();
    }

    pipeline.unshift({ $match: { section: activeSection } });
    next();
  });

  schema.pre("validate", function (next) {
    if (!this.section) {
      const activeSection = getCurrentSection();
      this.section =
        activeSection && activeSection !== "platform"
          ? activeSection
          : DEFAULT_SECTION;
    }
    next();
  });

  schema.pre("insertMany", function (next, docs) {
    const activeSection = getCurrentSection();
    const fallback =
      activeSection && activeSection !== "platform"
        ? activeSection
        : DEFAULT_SECTION;

    if (Array.isArray(docs)) {
      for (const doc of docs) {
        if (doc && !doc.section) {
          doc.section = fallback;
        }
      }
    }
    next();
  });
}

module.exports = {
  getCurrentSection,
  runWithSection,
  sectionContextMiddleware,
  sectionScopePlugin,
};
