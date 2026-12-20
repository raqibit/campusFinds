import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { attempts, deliveries, ownerOnly, limitReportScan } from "../middleware/staff-access.js";
import studentReview from "./student-review.js";
import * as actions from "../controllers/staff.js";

const router = Router();

router.use(requireAuth);
router.use("/students", studentReview);

router.get("/me", actions.getAccess);
router.post("/owner-invite", attempts, deliveries, actions.inviteOwner);
router.post("/setup", attempts, actions.prepareSetup);
router.post("/activate", attempts, actions.confirmSetup);
router.post("/unlock", attempts, actions.unlockWorkspace);
router.post("/lock", actions.lockWorkspace);
router.get("/report-health", ownerOnly, limitReportScan, actions.getReportHealth);

router.get("/operations", ownerOnly, actions.getOperations);
router.get("/team", ownerOnly, actions.listTeam);
router.post("/invitations", ownerOnly, deliveries, actions.inviteStaff);
router.patch("/team/:id", ownerOnly, actions.updateGrant);

export default router;
