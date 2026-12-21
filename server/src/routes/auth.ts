import { Router } from "express";
import * as limits from "../middleware/auth-limits.js";
import { requireAuth } from "../middleware/auth.js";
import { assertClientOrigin, isCookieAuthenticated } from "../services/auth-session.js";
import * as actions from "../controllers/auth.js";
import * as oauth from "../controllers/oauth.js";

const router = Router();

router.use(["/register", "/verify-email", "/resend-verification", "/login", "/password-reset"], (request, _response, next) => {
  assertClientOrigin(request);
  next();
});

router.post("/register", limits.registrationLimiter, actions.register);
router.post("/verify-email", limits.codeAttemptLimiter, actions.verifyEmail);
router.post("/resend-verification", limits.resendLimiter, actions.resendVerification);
router.post("/login", limits.loginLimiter, actions.login);
router.post("/appeal", limits.loginLimiter, actions.submitAppeal);
router.post("/password-reset/request", limits.resetLimiter, actions.requestPasswordReset);
router.post("/password-reset/confirm", limits.resetLimiter, limits.codeAttemptLimiter, actions.confirmPasswordReset);
router.post("/password/change", requireAuth, limits.passwordChangeLimiter, actions.changePassword);
router.post("/refresh", actions.refreshSession);
router.post("/logout", actions.logout);
router.post("/logout-all", requireAuth, actions.logoutAll);
router.post("/oauth/:provider/start", limits.oauthLimiter, oauth.startOAuth);
router.post("/oauth/:provider/link", requireAuth, limits.oauthLimiter, oauth.linkOAuth);
router.get("/oauth/:provider/callback", oauth.oauthCallback);
router.post("/oauth/:provider/callback", oauth.oauthCallback);
router.get(
  "/me",
  (request, response, next) => {
    if (request.query.optional === "true" && !request.header("authorization") && !isCookieAuthenticated(request)) {
      response.status(204).end();
      return;
    }
    next();
  },
  requireAuth,
  actions.getCurrentAccount,
);

router.get("/me/activity", requireAuth, actions.getAccountActivity);
router.patch("/me", requireAuth, actions.updateAccount);

export default router;
