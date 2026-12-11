import assert from "node:assert/strict";
import test from "node:test";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET ||= "campusfind-unit-test-secret-with-more-than-32-chars";
const { classifyStudentEmail, validateRegularMatricNumber } = await import("../src/config/identity.js");

test("student identity domains require exact UI or DLC matches", () => {
  assert.deepEqual(classifyStudentEmail("Student@UI.EDU.NG"), { email: "student@ui.edu.ng", studentType: "regular" });
  assert.deepEqual(classifyStudentEmail("E000000.surname@dlc.ui.edu.ng"), { email: "e000000.surname@dlc.ui.edu.ng", studentType: "dlc", matricNumber: "E000000" });
  assert.throws(() => classifyStudentEmail("student@evilui.edu.ng"), { code: "SCHOOL_EMAIL_REQUIRED" });
  assert.throws(() => classifyStudentEmail("student@sub.ui.edu.ng"), { code: "SCHOOL_EMAIL_REQUIRED" });
  assert.throws(() => classifyStudentEmail("surname@dlc.ui.edu.ng"), { code: "DLC_MATRIC_REQUIRED" });
});

test("regular student matric numbers are normalized and bounded", () => {
  assert.equal(validateRegularMatricNumber(" ui/2020/123 "), "UI/2020/123");
  assert.throws(() => validateRegularMatricNumber("bad value!"), { code: "MATRIC_NUMBER_INVALID" });
});
