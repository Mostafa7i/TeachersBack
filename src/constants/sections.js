const SCHOOL_SECTIONS = ["middle", "ebtday", "thanawy"];
const ALL_SECTIONS = [...SCHOOL_SECTIONS, "platform"];
const DEFAULT_SECTION = "middle";

const SECTION_META = {
  ebtday: {
    key: "ebtday",
    label: "القسم الابتدائي",
    shortLabel: "الابتدائي",
    routePrefix: "/ebtday",
    defaultSchoolName: "المدرسة الابتدائية",
    defaultSchoolNameEn: "Primary School",
    defaultAdminEmail: "admin.ebtday@school.com",
    defaultAdminUsername: "admin.ebtday",
    defaultAdminPassword: process.env.EBTDAY_ADMIN_PASSWORD || "Ebtday@123456",
    defaultAdminName: "مدير القسم الابتدائي",
  },
  middle: {
    key: "middle",
    label: "القسم المتوسط",
    shortLabel: "المتوسط",
    routePrefix: "/middle",
    defaultSchoolName: "مدرسة المستقبل النموذجية (المتوسط)",
    defaultSchoolNameEn: "Intermediate School",
    defaultAdminEmail: "admin@school.com",
    defaultAdminUsername: "admin.middle",
    defaultAdminPassword: process.env.MIDDLE_ADMIN_PASSWORD || "Admin@123456",
    defaultAdminName: "مدير القسم المتوسط",
  },
  thanawy: {
    key: "thanawy",
    label: "القسم الثانوي",
    shortLabel: "الثانوي",
    routePrefix: "/thanawy",
    defaultSchoolName: "المدرسة الثانوية",
    defaultSchoolNameEn: "High School",
    defaultAdminEmail: "admin.thanawy@school.com",
    defaultAdminUsername: "admin.thanawy",
    defaultAdminPassword: process.env.THANAWY_ADMIN_PASSWORD || "Thanawy@123456",
    defaultAdminName: "مدير القسم الثانوي",
  },
  platform: {
    key: "platform",
    label: "إدارة المنصة",
    shortLabel: "المنصة",
    routePrefix: "/platform",
  },
};

function isValidSection(value) {
  return ALL_SECTIONS.includes(value);
}

function isSchoolSection(value) {
  return SCHOOL_SECTIONS.includes(value);
}

module.exports = {
  SCHOOL_SECTIONS,
  ALL_SECTIONS,
  DEFAULT_SECTION,
  SECTION_META,
  isValidSection,
  isSchoolSection,
};
