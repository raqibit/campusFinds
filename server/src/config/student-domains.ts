// Shared by the UI registration form and the API. Match whole domains only.
export const regularStudentDomains = ["stu.ui.edu.ng", "ui.edu.ng"] as const;
export const dlcStudentDomain = "dlc.ui.edu.ng";
export const studentEmailGuidance = `Use @${regularStudentDomains.join(", @")} or @${dlcStudentDomain}.`;
