declare global {
  namespace Express {
    interface Request {
      id?: string;
      auth?: {
        sessionId: string;
        userId: string;
        universityId: string;
        role: "student" | "finder" | "security" | "admin";
        membership?: "student" | "staff";
        staff?: { role: "owner" | "admin" | "security"; until: Date };
      };
    }
  }
}

export {};
