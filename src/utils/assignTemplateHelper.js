const Schedule = require("../models/Schedule.model");
const Week = require("../models/Week.model");
const TimetableTemplate = require("../models/TimetableTemplate.model");

const DAY_NAMES = [
  "الأحد",
  "الإثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
];

function calculateDayDate(weekStartDate, dayName) {
  const startDate = new Date(weekStartDate);
  const startDayIndex = startDate.getDay();
  const targetDayIndex = DAY_NAMES.indexOf(dayName);
  if (targetDayIndex === -1) return startDate;

  let dayDiff = targetDayIndex - startDayIndex;
  if (dayDiff < 0) dayDiff += 7;

  const result = new Date(startDate);
  result.setDate(startDate.getDate() + dayDiff);
  return result;
}

/**
 * Assigns an unclaimed TimetableTemplate to a target User document for a given week.
 * Converts template entries to Schedule records, merges subjects, and marks template claimed.
 */
async function assignTemplateToUser({
  templateId,
  targetUser,
  weekId,
  actorId,
}) {
  // Atomically claim the template first to prevent TOCTOU race conditions
  const template = await TimetableTemplate.findOneAndUpdate(
    { _id: templateId, isClaimed: false, isActive: true },
    {
      $set: {
        isClaimed: true,
        claimedBy: targetUser._id,
        claimedAt: new Date(),
      },
    },
    { new: true },
  ).populate("entries.subject", "_id");

  if (!template) {
    const exists = await TimetableTemplate.findById(templateId)
      .select("isClaimed isActive")
      .lean();
    if (!exists) {
      const err = new Error("الجدول الشاغر غير موجود");
      err.statusCode = 404;
      throw err;
    }
    if (!exists.isActive) {
      const err = new Error("هذا الجدول غير نشط");
      err.statusCode = 400;
      throw err;
    }
    const err = new Error("تم اختيار هذا الجدول مسبقاً لمعلم آخر");
    err.statusCode = 409;
    throw err;
  }

  let week = null;
  try {
    if (weekId) {
      week = await Week.findById(weekId);
    }
    if (!week) {
      const now = new Date();
      week = await Week.findOne({
        isActive: true,
        startDate: { $lte: now },
        endDate: { $gte: now },
      });
    }
    if (!week) {
      week = await Week.findOne({ isActive: true }).sort({ startDate: -1 });
    }
    if (!week) {
      const err = new Error("لا يوجد أسبوع دراسي نشط لتعيين الحصص عليه");
      err.statusCode = 404;
      throw err;
    }

    const scheduleOps = (template.entries || []).map((entry) => ({
      updateOne: {
        filter: {
          week: week._id,
          day: entry.day,
          period: Number(entry.period),
          teacher: targetUser._id,
        },
        update: {
          $set: {
            week: week._id,
            day: entry.day,
            period: Number(entry.period),
            dayDate: calculateDayDate(week.startDate, entry.day),
            subject: entry.subject?._id || entry.subject,
            teacher: targetUser._id,
            className: entry.className || "",
            room: entry.room || "",
            createdBy: actorId || targetUser._id,
          },
        },
        upsert: true,
      },
    }));

    if (scheduleOps.length > 0) {
      await Schedule.bulkWrite(scheduleOps);
    }

    // Merge subjects and mark profile complete
    const templateSubjects = (template.subjects || []).map((s) => s.toString());
    const existingSubjects = (targetUser.subjects || []).map((s) =>
      s.toString(),
    );
    targetUser.subjects = [
      ...new Set([...existingSubjects, ...templateSubjects]),
    ];
    targetUser.isProfileComplete = true;
    await targetUser.save({ validateBeforeSave: false });

    return {
      template,
      week,
      schedulesCreated: scheduleOps.length,
    };
  } catch (err) {
    // Roll back claim if anything after claiming fails
    await TimetableTemplate.updateOne(
      { _id: templateId, claimedBy: targetUser._id },
      { $set: { isClaimed: false, claimedBy: null, claimedAt: null } },
    ).catch(() => {});
    throw err;
  }
}

module.exports = {
  assignTemplateToUser,
  calculateDayDate,
};
