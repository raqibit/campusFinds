import type { Metadata } from "next";
import Link from "next/link";
import { siteOrigin } from "@/lib/site-config";

const title = "Help and safe returns | CampusFind";
const description = "How to report a lost or found item, protect ownership details and arrange a CampusFind return.";
export const metadata: Metadata = {
  title,
  description,
  ...(siteOrigin && {
    alternates: { canonical: "/help" },
    openGraph: { title, description, url: "/help", images: ["/og.png"] },
  }),
};

export default function HelpPage() {
  return <div className="phone-stage">
    <main className="mobile-app">
      <div className="app-scroll">
      <article className="mobile-page create-page">
        <h1>Help and safe returns</h1>
        <p>CampusFind is a student-led recovery service for the University of Ibadan community.</p>
        <nav aria-label="Help topics" className="belonging-actions">
          <a href="#reporting">Reporting</a><a href="#privacy">Privacy</a><a href="#handover">Handover</a>
          <a href="#community">Community</a><a href="#accounts">Accounts</a>
        </nav>
        <section id="reporting">
          <h2>Report an item</h2>
          <p>Choose lost or found, add a campus landmark and describe a feature that helps identify the item. You can post without a photo. Cover names, card numbers and contact details before adding any images.</p>
        </section>
        <section id="privacy">
          <h2>Privacy</h2>
          <p>CampusFind uses your school address to verify your account. Verified members control their campus profile visibility. Public reports contain the details you choose to publish. Claim evidence is shared with authorised recovery reviewers.</p>
          <p>Public draft fields can be saved on your device. Use the report form or Account settings to clear your drafts on a shared device.</p>
        </section>
        <section id="handover">
          <h2>Arrange a safe handover</h2>
          <p>Share an identifying clue through the private claim form. Use a staffed campus location for collection and keep pickup codes between the owner and the authorised staff member.</p>
        </section>
        <section id="community">
          <h2>Community guidelines</h2>
          <p>Use CampusFind for genuine reports and respectful campus discussion. Keep other students’ personal details and private messages confidential. Use the report action on a post or discussion to request moderation.</p>
        </section>
        <section id="accounts">
          <h2>Account access and deletion</h2>
          <p>Choose Forgot password on the sign-in screen to reset your password by school email. To close your account, open Profile, then Account settings and Account deletion. An administrator reviews the request. Recovery records that support campus operations may be retained.</p>
        </section>
        <section>
          <h2>Service terms and support</h2>
          <p>Only submit items and claims you have authority to report. Reviewers may ask for evidence or reject a claim. CampusFind helps arrange a return. Its staff and members cannot guarantee a recovery.</p>
          <p>Use the appeal action on a reviewed report or the claim review workflow for a case-specific question. For a technical issue, share the time and error with the project maintainer. Keep passwords, student identifiers and evidence out of public reports.</p>
          <p>The privacy and service terms need institutional and legal review before they are adopted as policy.</p>
        </section>
        <Link href="/" className="secondary-app-button">Back to CampusFind</Link>
      </article>
      </div>
    </main>
  </div>;
}
