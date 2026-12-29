import CampusFindApp from "@/components/campusfind-app";
import { campusName } from "@/lib/campus";
import { webConfig } from "@/lib/client-config";

export default function Home() {
  if (webConfig.mode === "configuration" || webConfig.mode === "maintenance") {
    const unconfigured = webConfig.mode === "configuration";
    return (
      <main className="phone-stage">
        <div className="mobile-app">
          <section className="mobile-empty" aria-labelledby="service-title">
            <h1 id="service-title">CampusFind is temporarily unavailable</h1>
            <p>{unconfigured
              ? "This build has no API connection configured. Please contact the CampusFind team."
              : `The ${campusName} service is undergoing maintenance. Please try again later.`}</p>
            <form action="/" method="get">
              <button className="secondary-app-button" type="submit">Try again</button>
            </form>
          </section>
        </div>
      </main>
    );
  }
  if (webConfig.mode === "demo" || process.env.VERCEL_ENV === "preview") {
    return (
      <div className="sample-preview">
        <aside>{webConfig.mode === "demo"
          ? "Preview · Sample reports only · Use fictional details"
          : "Preview · Use test data only"}</aside>
        <CampusFindApp />
      </div>
    );
  }
  return <CampusFindApp />;
}
