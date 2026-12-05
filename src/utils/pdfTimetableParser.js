/**
 * PDF Timetable Parser for aSc Timetables and Arabic School Timetables
 * Uses coordinate-based text extraction via pdfjs-dist
 */

// ── DOMMatrix polyfill ────────────────────────────────────────────────────────
// pdfjs-dist/legacy still references DOMMatrix (a browser API) at module-load
// time even in Node.js. We shim it on the global object so the import doesn't
// throw "ReferenceError: DOMMatrix is not defined".
if (typeof globalThis.DOMMatrix === "undefined") {
  globalThis.DOMMatrix = class DOMMatrix {
    constructor(init) {
      // Identity matrix fields (CSS 2D / 3D)
      this.a = 1; this.b = 0; this.c = 0; this.d = 1; this.e = 0; this.f = 0;
      this.m11 = 1; this.m12 = 0; this.m13 = 0; this.m14 = 0;
      this.m21 = 0; this.m22 = 1; this.m23 = 0; this.m24 = 0;
      this.m31 = 0; this.m32 = 0; this.m33 = 1; this.m34 = 0;
      this.m41 = 0; this.m42 = 0; this.m43 = 0; this.m44 = 1;
      this.is2D = true; this.isIdentity = true;
      if (Array.isArray(init)) {
        if (init.length === 6) {
          [this.a, this.b, this.c, this.d, this.e, this.f] = init;
        }
      }
    }
    multiply(other) { return new globalThis.DOMMatrix(); }
    translate(x = 0, y = 0, z = 0) { return new globalThis.DOMMatrix(); }
    scale(sx = 1, sy = sx) { return new globalThis.DOMMatrix(); }
    inverse() { return new globalThis.DOMMatrix(); }
    transformPoint(p) { return { x: p?.x ?? 0, y: p?.y ?? 0, z: 0, w: 1 }; }
    toFloat32Array() { return new Float32Array([this.a, this.b, this.c, this.d, this.e, this.f]); }
    toFloat64Array() { return new Float64Array([this.a, this.b, this.c, this.d, this.e, this.f]); }
    toString() { return `matrix(${this.a},${this.b},${this.c},${this.d},${this.e},${this.f})`; }
    static fromMatrix(other) { return new globalThis.DOMMatrix(); }
    static fromFloat32Array(arr) { return new globalThis.DOMMatrix(Array.from(arr)); }
    static fromFloat64Array(arr) { return new globalThis.DOMMatrix(Array.from(arr)); }
  };
}
// ─────────────────────────────────────────────────────────────────────────────


const CANONICAL_DAYS = {
  الأحد: "الأحد",
  الاحد: "الأحد",
  الإثنين: "الإثنين",
  الاثنين: "الإثنين",
  الثلاثاء: "الثلاثاء",
  "الث hisاء": "الثلاثاء",
  الأربعاء: "الأربعاء",
  الاربعاء: "الأربعاء",
  الخميس: "الخميس",
};

const DAY_DEFS = [
  { name: "الأحد", aliases: ["الاحد", "الأحد"] },
  { name: "الإثنين", aliases: ["الاثنين", "الإثنين"] },
  { name: "الثلاثاء", aliases: ["الثلاثاء"] },
  { name: "الأربعاء", aliases: ["الاربعاء", "الأربعاء"] },
  { name: "الخميس", aliases: ["الخميس"] },
];

// Common Arabic name dictionary for matching Arabic names with English/Transliterated accounts
const COMMON_NAME_PAIRS = {
  علي: ["ali", "aly"],
  على: ["ali", "aly"],
  زغلول: ["zaghloul", "zaghlul"],
  احمد: ["ahmed", "ahmad"],
  هشام: ["hesham", "hisham"],
  مصطفى: ["mustafa", "mostafa"],
  محمود: ["mahmoud", "mahmud"],
  محمد: ["mohamed", "mohammed", "muhammad", "mohd"],
  سعيد: ["saeid", "saeed", "said"],
  اسامة: ["osama", "ousama"],
  حسن: ["hassan", "hasan"],
  عبدالرحمن: ["abdelrahman", "abdulrahman", "abdurrahman"],
  "عبد الرحمن": ["abdelrahman", "abdulrahman", "abdurrahman"],
  بهاء: ["bahaa", "baha", "abomoomen"],
  صالح: ["saleh", "salih"],
  صالحي: ["salehi", "salhy", "al351961"],
  برقوقي: ["barqouqi", "albarqouqi"],
};

// Known common subject aliases and normalizations
const SUBJECT_ALIASES = [
  { canon: "رياضيات", aliases: ["رياضيات", "math", "maths"] },
  { canon: "علوم", aliases: ["العلوم", "علوم", "science"] },
  {
    canon: "لغة عربية",
    aliases: ["لغة عربية", "لغتي", "عربي", "اللغة العربية"],
  },
  {
    canon: "درسات اجتماعية",
    aliases: ["درسات اجتماعية", "دراسات اجتماعية", "اجتماعيات"],
  },
  {
    canon: "لغة انجليزية",
    aliases: ["لغة انجليزية", "لغة إنجليزية", "إنجليزي", "انجليزي", "english"],
  },
  {
    canon: "تربية اسلامية",
    aliases: ["تربية اسلامية", "تربية إسلامية", "إسلاميات", "اسلاميات", "دين"],
  },
  { canon: "رقمية", aliases: ["رقمية", "مهارات رقمية", "حاسب", "حاسوب"] },
  { canon: "بدنية", aliases: ["بدنية", "تربية بدنية", "رياضة"] },
  { canon: "فنية", aliases: ["فنية", "تربية فنية", "رسم"] },
  { canon: "قدرات كمي", aliases: ["قدرات كمي", "كمي"] },
  { canon: "قدرات لفظي", aliases: ["قدرات لفظي", "لفظي"] },
  { canon: "تفكير ناقد", aliases: ["تفكير ناقد"] },
  { canon: "رياحين", aliases: ["رياحين"] },
  { canon: "قرآن كريم", aliases: ["قرآن كريم", "قران", "قرآن"] },
  { canon: "توحيد", aliases: ["توحيد"] },
  { canon: "فقه", aliases: ["فقه", "فقة"] },
  { canon: "حديث", aliases: ["حديث"] },
  { canon: "تفسير", aliases: ["تفسير"] },
];

/**
 * Normalize Arabic text: strips diacritics, tatweel, prefixes, and standardizes characters
 */
function normalizeArabic(str) {
  if (!str) return "";
  return String(str)
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640\u200B-\u200F\uFEFF]/g, "") // remove tashkeel, tatweel & zero-width marks
    .replace(/[إأآا]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/عبد\s+/g, "عبد")
    .replace(/ابو\s+/g, "ابو")
    .replace(/[^a-z0-9\u0600-\u06FF\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Strip template or title prefixes before matching/comparing teacher names
 */
function cleanTeacherTitle(name) {
  return String(name || "")
    .normalize("NFKC")
    .replace(/^جدول\s+(?:المعلم|المعلمه|المعلمة|الأستاذ|الاستاذ)?\s*[:\-]?\s*/i, "")
    .replace(/^(الأستاذ|الاستاذ|المعلم|المعلمة|المعلمه|أستاذ|استاذ|د\.|م\.|أ\.|أ\/|م\/)\s*/i, "")
    .trim();
}

/**
 * Calculate Levenshtein similarity (0 to 1)
 */
function stringSimilarity(s1, s2) {
  const norm1 = normalizeArabic(s1);
  const norm2 = normalizeArabic(s2);
  if (!norm1 || !norm2) return 0;
  if (norm1 === norm2) return 1;
  if (norm1.includes(norm2) || norm2.includes(norm1)) return 0.88;

  const len1 = norm1.length;
  const len2 = norm2.length;
  const maxLen = Math.max(len1, len2);
  if (maxLen === 0) return 1;

  const matrix = [];
  for (let i = 0; i <= len1; i++) matrix[i] = [i];
  for (let j = 0; j <= len2; j++) matrix[0][j] = j;

  for (let i = 1; i <= len1; i++) {
    for (let j = 1; j <= len2; j++) {
      const cost = norm1[i - 1] === norm2[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost,
      );
    }
  }

  const distance = matrix[len1][len2];
  return Math.max(0, (maxLen - distance) / maxLen);
}

/**
 * Match an extracted teacher name to the best real user in the database
 */
function matchTeacherToUser(extractedName, existingTeachers = []) {
  if (!extractedName || !existingTeachers.length) return null;

  // Never match against fake placeholder slot_* accounts
  const realTeachers = existingTeachers.filter(
    (t) => t && !/^slot_/i.test(t.email || ""),
  );
  if (!realTeachers.length) return null;

  const cleanedExtracted = cleanTeacherTitle(extractedName);
  const normExtracted = normalizeArabic(cleanedExtracted);
  if (!normExtracted) return null;

  const extractedTokens = normExtracted
    .split(/\s+/)
    .filter((t) => t.length > 1);

  let bestTeacher = null;
  let highestScore = 0;

  for (const teacher of realTeachers) {
    const teacherName = cleanTeacherTitle(teacher.name || "");
    const teacherEmail = (teacher.email || "").toLowerCase();
    const emailLocal = teacherEmail.split("@")[0] || "";
    const normTeacher = normalizeArabic(teacherName);
    const teacherTokens = normTeacher.split(/\s+/).filter((t) => t.length > 1);

    // 1. Direct normalized match
    if (normTeacher && normExtracted === normTeacher) {
      return { teacher, score: 1.0 };
    }

    // 2. Clean substring inclusion (require >= 2 tokens or >= 5 chars on shorter name)
    if (normTeacher) {
      const shorterLen = Math.min(normTeacher.length, normExtracted.length);
      const shorterTokens = Math.min(teacherTokens.length, extractedTokens.length);
      if (
        (shorterTokens >= 2 || shorterLen >= 6) &&
        (normTeacher.includes(normExtracted) || normExtracted.includes(normTeacher))
      ) {
        if (0.95 > highestScore) {
          highestScore = 0.95;
          bestTeacher = teacher;
        }
        continue;
      }
    }

    // 3. Symmetric token overlap + transliteration dictionary match
    const searchableUserText = `${normTeacher} ${emailLocal}`;
    let matchedTokens = 0;

    for (const token of extractedTokens) {
      const tokenNoAl = token.replace(/^ال/, "");
      const hasDirectMatch =
        teacherTokens.some(
          (tt) => tt === token || tt.replace(/^ال/, "") === tokenNoAl,
        ) || emailLocal.includes(token);

      if (hasDirectMatch) {
        matchedTokens++;
        continue;
      }

      const aliases =
        COMMON_NAME_PAIRS[token] ||
        COMMON_NAME_PAIRS[token.replace(/ي$/, "ى")] ||
        COMMON_NAME_PAIRS[tokenNoAl] ||
        [];
      if (aliases.some((a) => searchableUserText.includes(a))) {
        matchedTokens++;
      }
    }

    const minTokens = Math.min(extractedTokens.length, teacherTokens.length || extractedTokens.length);
    const symmetricScore = minTokens > 0 ? matchedTokens / minTokens : 0;

    // Bonus if first and last tokens match (e.g., "أحمد علي" vs "أحمد محمد علي")
    const firstMatch =
      extractedTokens[0] &&
      teacherTokens[0] &&
      extractedTokens[0].replace(/^ال/, "") === teacherTokens[0].replace(/^ال/, "");
    const lastMatch =
      extractedTokens.length > 1 &&
      teacherTokens.length > 1 &&
      extractedTokens[extractedTokens.length - 1].replace(/^ال/, "") ===
        teacherTokens[teacherTokens.length - 1].replace(/^ال/, "");

    let tokenScore = symmetricScore;
    if (firstMatch && lastMatch && matchedTokens >= 2) {
      tokenScore = Math.max(tokenScore, 0.88);
    } else if (extractedTokens.length === 1 && teacherTokens.length >= 2) {
      // Single-word match is risky unless it's exact unique match with length >= 5
      tokenScore = matchedTokens >= 1 && normExtracted.length >= 5 ? 0.65 : 0;
    }

    if (tokenScore > highestScore && tokenScore >= 0.6) {
      highestScore = Math.min(tokenScore, 0.94);
      bestTeacher = teacher;
    }

    // 4. Levenshtein fallback
    const levSim = stringSimilarity(cleanedExtracted, teacherName);
    if (levSim > highestScore && levSim >= 0.72) {
      highestScore = levSim;
      bestTeacher = teacher;
    }
  }

  if (bestTeacher && highestScore >= 0.6) {
    return { teacher: bestTeacher, score: highestScore };
  }
  return null;
}

/**
 * Normalize subject name by matching against DB subjects or canonical list
 */
function normalizeSubject(rawSubject, existingSubjects = []) {
  if (!rawSubject) return "مادة دراسية";
  const cleaned = rawSubject.normalize("NFKC").trim();
  const norm = normalizeArabic(cleaned);

  // 1. Check existing DB subjects
  for (const sub of existingSubjects) {
    const subNorm = normalizeArabic(sub.name);
    if (norm === subNorm || norm.includes(subNorm) || subNorm.includes(norm)) {
      return sub.name;
    }
    if (
      sub.nameEn &&
      cleaned.toLowerCase().includes(sub.nameEn.toLowerCase())
    ) {
      return sub.name;
    }
  }

  // 2. Check aliases
  for (const item of SUBJECT_ALIASES) {
    for (const alias of item.aliases) {
      const aliasNorm = normalizeArabic(alias);
      if (norm === aliasNorm || norm.includes(aliasNorm)) {
        // If the DB has this canonical name, use it
        const dbMatch = existingSubjects.find(
          (s) => normalizeArabic(s.name) === normalizeArabic(item.canon),
        );
        return dbMatch ? dbMatch.name : item.canon;
      }
    }
  }

  return cleaned;
}

/**
 * Initialize pdfjs-dist safely for Node.js / Serverless (Vercel) environments.
 *
 * ROOT-CAUSE FIX:
 * pdfjs-dist v5 defaults workerSrc to the *relative* path "./pdf.worker.mjs".
 * In serverless environments (Vercel /var/task, AWS Lambda) the CWD is never
 * the node_modules folder, so this relative resolution always fails with:
 *   "Setting up fake worker failed: Cannot find module …/pdf.worker.mjs"
 *
 * Fix: resolve the worker file's ABSOLUTE path at runtime using require.resolve()
 * and convert it to a file:// URL — this works in both local dev AND serverless.
 * No dynamic import of the worker is needed; pdfjs spawns its own thread from the URL.
 */
let pdfjsLibPromise = null;
async function initPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = (async () => {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");

      // Resolve the absolute path to the worker file (works at any CWD).
      // require.resolve follows node_modules resolution the same way Node does,
      // so it finds the file whether we are in /app, /var/task, or anywhere else.
      const workerPath = require.resolve(
        "pdfjs-dist/legacy/build/pdf.worker.mjs"
      );

      // Convert Windows back-slashes and build a proper file:// URL.
      const workerUrl =
        "file:///" + workerPath.replace(/\\/g, "/");

      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

      return pdfjs;
    })();
  }
  return pdfjsLibPromise;
}

/**
 * Main parser function: processes PDF buffer using coordinate-based extraction
 * Supports aSc Timetables and other standard school schedule layouts
 */
async function parseTimetablePdf(
  buffer,
  existingTeachers = [],
  existingSubjects = [],
) {
  const pdfjs = await initPdfJs();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: true,
  });
  const doc = await loadingTask.promise;

  const detectedTimetables = [];

  for (let pNum = 1; pNum <= doc.numPages; pNum++) {
    const page = await doc.getPage(pNum);
    const tc = await page.getTextContent();

    // Map and normalize all items
    const items = tc.items
      .map((it) => ({
        str: it.str.normalize("NFKC").trim(),
        x: Math.round(it.transform[4]),
        y: Math.round(it.transform[5]),
        w: Math.round(it.width),
        h: Math.round(it.height),
      }))
      .filter((it) => it.str);

    if (items.length === 0) continue;

    // 1. Extract Teacher Name
    // In aSc Timetables, teacher name is at the top (y >= 540) centered between x=250 and x=550
    let teacherName = "";
    const topCandidates = items
      .filter(
        (it) =>
          it.y >= 530 &&
          it.x < 700 &&
          !it.str.includes("مدارس") &&
          !it.str.includes("مدرسة") &&
          !it.str.includes("جدول") &&
          !it.str.includes("العام") &&
          !it.str.match(/^\d/),
      )
      .sort((a, b) => b.y - a.y);

    if (topCandidates.length > 0) {
      teacherName = topCandidates[0].str;
    } else {
      // Fallback: look for prefix "المعلم:", "الأستاذ:", "أ/"
      for (const it of items) {
        const m = it.str.match(
          /(?:المعلم|الأستاذ|الاستاذ|أ)\s*[:\/-]?\s*([^\n\r0-9]{3,30})/i,
        );
        if (m && m[1]) {
          teacherName = m[1].trim();
          break;
        }
      }
    }

    if (!teacherName) {
      teacherName = `معلم صفحة ${pNum}`;
    }

    // Clean teacher name
    teacherName = cleanTeacherTitle(teacherName);

    // 2. Detect Days and their Y positions
    const detectedDays = [];
    for (const d of DAY_DEFS) {
      const match = items.find(
        (it) => it.x > 680 && d.aliases.some((a) => it.str.includes(a)),
      );
      if (match) {
        let yMin = match.y - 25;
        let yMax = Math.min(match.y + 55, 482);
        if (d.name === "الخميس") {
          yMin = 35; // above bottom footer
        }
        detectedDays.push({
          day: d.name,
          labelY: match.y,
          yMin,
          yMax,
        });
      }
    }

    // Sort days top to bottom
    detectedDays.sort((a, b) => b.labelY - a.labelY);

    // If days were not found in right column, this page is not a timetable
    if (detectedDays.length < 3) {
      continue;
    }

    // 3. Detect Period Columns
    // Look for period header numbers 1-8 around y between 495 and 525
    const periodHeaderItems = items
      .filter((it) => it.y >= 495 && it.y <= 525 && /^[1-8]$/.test(it.str))
      .sort((a, b) => b.x - a.x); // RTL: highest x is period 1

    let periodCols = [];

    if (periodHeaderItems.length >= 4) {
      // Dynamic period calculation based on header coordinates
      for (let i = 0; i < periodHeaderItems.length; i++) {
        const pVal = Number(periodHeaderItems[i].str);
        const currX = periodHeaderItems[i].x;
        let xMin, xMax;

        if (i === 0) {
          // Rightmost column (period 1)
          const nextX = periodHeaderItems[i + 1]?.x ?? currX - 105;
          const halfWidth = (currX - nextX) / 2;
          xMax = currX + halfWidth;
          xMin = currX - halfWidth;
        } else {
          const prevX = periodHeaderItems[i - 1].x;
          // Check for break gap
          if (prevX - currX > 160) {
            xMax = currX + 55;
          } else {
            xMax = (currX + prevX) / 2;
          }

          if (i < periodHeaderItems.length - 1) {
            const nextX = periodHeaderItems[i + 1].x;
            if (currX - nextX > 160) {
              xMin = currX - 55;
            } else {
              xMin = (currX + nextX) / 2;
            }
          } else {
            xMin = Math.max(5, currX - 55);
          }
        }

        periodCols.push({ period: pVal, xMin, xMax });
      }
    } else {
      // Calibrated standard fallback for aSc Timetables (6 periods RTL)
      periodCols = [
        { period: 1, xMin: 640, xMax: 745 },
        { period: 2, xMin: 535, xMax: 640 },
        { period: 3, xMin: 425, xMax: 535 },
        { period: 4, xMin: 215, xMax: 320 },
        { period: 5, xMin: 110, xMax: 215 },
        { period: 6, xMin: 10, xMax: 110 },
      ];
    }

    // 4. Extract Lessons in Cells
    const entries = [];

    for (const day of detectedDays) {
      for (const col of periodCols) {
        // Collect text items belonging to this cell
        const cellItems = items.filter(
          (it) =>
            it.x >= col.xMin &&
            it.x <= col.xMax &&
            it.y >= day.yMin &&
            it.y <= day.yMax &&
            !it.str.match(/^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/) && // filter time intervals
            !it.str.match(/^(break|استراحة|فسحة)$/i) &&
            !it.str.includes("aSc Timetables") &&
            !it.str.includes("تم إنشاء الجدول"),
        );

        if (cellItems.length === 0) continue;

        // Sort items by Y descending (higher Y is subject, lower Y is class)
        cellItems.sort((a, b) => b.y - a.y);

        let subjectName = "";
        let className = "";

        if (cellItems.length === 1) {
          const str = cellItems[0].str;
          const classMatch = str.match(
            /(أول|ثاني|ثالث|رابع|خامس|سادس)\s+(أول|ثاني|ثالث|رابع|خامس|أ|ب|ج|د|1|2|3|4)/i,
          );
          if (classMatch) {
            className = classMatch[0];
            subjectName =
              str.replace(classMatch[0], "").trim() || "مادة دراسية";
          } else {
            subjectName = str;
            className = "عام";
          }
        } else {
          // Top item is Subject, subsequent items are Class Name
          subjectName = cellItems[0].str;
          className = cellItems
            .slice(1)
            .map((it) => it.str)
            .join(" ");
        }

        subjectName = normalizeSubject(subjectName, existingSubjects);

        entries.push({
          day: day.day,
          period: col.period,
          subjectName,
          className: className || "عام",
          room: "",
        });
      }
    }

    // 5. Match teacher against existing real users in DB
    const matchResult = matchTeacherToUser(teacherName, existingTeachers);
    const matchedTeacher = matchResult ? matchResult.teacher : null;
    const matchConfidence = matchResult
      ? Math.round(matchResult.score * 100)
      : 0;
    const isHighConfidence = Boolean(matchResult && matchResult.score >= 0.7);

    // Distinct subjects and classes
    const distinctSubjects = [
      ...new Set(entries.map((e) => e.subjectName).filter(Boolean)),
    ];
    const distinctClasses = [
      ...new Set(entries.map((e) => e.className).filter(Boolean)),
    ];

    const dedupeKey = matchedTeacher
      ? `teacher:${matchedTeacher._id.toString()}`
      : `name:${normalizeArabic(cleanTeacherTitle(teacherName))}`;

    const existingDetected = detectedTimetables.find(
      (d) => d._dedupeKey === dedupeKey,
    );

    if (existingDetected) {
      // Merge unique entries instead of producing duplicate teacher/vacant cards
      const existingSlotKeys = new Set(
        existingDetected.entries.map((e) => `${e.day}_${e.period}`),
      );
      for (const entry of entries) {
        const slotKey = `${entry.day}_${entry.period}`;
        if (!existingSlotKeys.has(slotKey)) {
          existingSlotKeys.add(slotKey);
          existingDetected.entries.push(entry);
        }
      }
      existingDetected.entriesCount = existingDetected.entries.length;
      existingDetected.subjects = [
        ...new Set([...existingDetected.subjects, ...distinctSubjects]),
      ];
      existingDetected.classes = [
        ...new Set([...existingDetected.classes, ...distinctClasses]),
      ];
      existingDetected.mergedPages = existingDetected.mergedPages || [
        existingDetected.pageNumber,
      ];
      existingDetected.mergedPages.push(pNum);
      continue;
    }

    detectedTimetables.push({
      _dedupeKey: dedupeKey,
      pageNumber: pNum,
      extractedName: teacherName,
      matchedTeacherId: matchedTeacher ? matchedTeacher._id : null,
      matchedTeacherName: matchedTeacher ? matchedTeacher.name : null,
      matchConfidence,
      action: isHighConfidence ? "assign" : "vacant",
      entriesCount: entries.length,
      subjects: distinctSubjects.length > 0 ? distinctSubjects : ["مادة عامة"],
      classes: distinctClasses,
      entries,
    });
  }

  return detectedTimetables.map(({ _dedupeKey, ...rest }) => rest);
}

module.exports = {
  parseTimetablePdf,
  normalizeArabic,
  cleanTeacherTitle,
  stringSimilarity,
  normalizeSubject,
  matchTeacherToUser,
};