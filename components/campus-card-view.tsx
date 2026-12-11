import { useEffect, useState, type PointerEvent } from "react";
import { BadgeCheck, Eye, EyeOff, Link2, LockKeyhole, RotateCcw, ScanLine } from "lucide-react";
import { CampusEmblem, CompactHeader } from "@/components/campusfind-ui";
import { ProfileAvatar } from "@/components/profile-view";
import type { ApiSession } from "@/lib/api";
import { campusProfileLink } from "@/lib/campus-profile-link";
import { profileQrMatrix } from "@/lib/profile-qr";
import type { ProfileDetails } from "@/server/src/config/profile-options";
import styles from "./campus-card.module.css";

const quietZone = 4;
const modulePixels = 6;

function ProfileQr({ matrix }: { matrix: boolean[][] }) {
  const size = (matrix.length + quietZone * 2) * modulePixels;
  return <canvas className={styles.qr} width={size} height={size} role="img" aria-label="QR code for your campus profile" ref={canvas => {
    const context = canvas?.getContext("2d");
    if (!context) return;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, size, size);
    context.fillStyle = "#101526";
    matrix.forEach((row, y) => row.forEach((dark, x) => {
      if (dark) context.fillRect((x + quietZone) * modulePixels, (y + quietZone) * modulePixels, modulePixels, modulePixels);
    }));
  }} />;
}

function CardBrand() {
  return <div className={styles.brand}><CampusEmblem /><strong>CampusFind</strong></div>;
}

export function CampusCardView({ user, profile, profileError, onEdit, onRetry, onBack }: {
  user: ApiSession["user"];
  profile: ProfileDetails | null;
  profileError: string;
  onEdit: () => void;
  onRetry: () => void;
  onBack: () => void;
}) {
  const [back, setBack] = useState(false);
  const [matricVisible, setMatricVisible] = useState(false);
  const [link] = useState(() => campusProfileLink(user.id));
  const [qr] = useState(() => profileQrMatrix(link));
  const [copyState, setCopyState] = useState<"copied" | "select" | null>(null);
  const name = profile?.fullName || user.fullName;
  const matric = user.membership !== "staff" && (user.role === "student" || user.role === "finder") ? user.matricNumber?.trim() : "";
  const matricTail = matric && matric.length > 4 ? matric.slice(-4) : "";
  const shared = profile?.visibility === "campus";

  useEffect(() => {
    const hideMatric = () => setMatricVisible(false);
    document.addEventListener("visibilitychange", hideMatric);
    window.addEventListener("blur", hideMatric);
    return () => {
      document.removeEventListener("visibilitychange", hideMatric);
      window.removeEventListener("blur", hideMatric);
    };
  }, []);

  function flip() {
    setMatricVisible(false);
    setCopyState(null);
    setBack(current => !current);
  }

  function tilt(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const target = event.currentTarget;
    const bounds = target.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - 0.5;
    const y = (event.clientY - bounds.top) / bounds.height - 0.5;
    target.style.setProperty("--card-tilt-x", `${-y * 9}deg`);
    target.style.setProperty("--card-tilt-y", `${x * 11}deg`);
  }

  async function copyLink() {
    if (!shared) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopyState("copied");
    } catch {
      setCopyState("select");
    }
  }

  return <main className={`mobile-page ${styles.page}`}>
    <CompactHeader title="Campus Card" onBack={onBack} />
    <div className={styles.content}>
      <div className={styles.preview} onPointerMove={tilt} onPointerLeave={event => {
        event.currentTarget.style.removeProperty("--card-tilt-x");
        event.currentTarget.style.removeProperty("--card-tilt-y");
      }}>
        <div className={styles.tilt}>
          <div className={styles.card} id="campus-card-faces" data-side={back ? "back" : "front"}>
            <section className={`${styles.face} ${styles.front}`} aria-label="Card front" aria-hidden={back}>
              <div className={styles.cardTop}><CardBrand /><span className={styles.chip} aria-hidden="true" /></div>
              <div className={styles.identity}>
                <ProfileAvatar name={name} style={profile?.avatar} photo={profile?.photo} />
                <div>
                  <h2>{name}</h2>
                  <p>{profile?.course || user.university.name}</p>
                </div>
              </div>
              <div className={styles.cardFoot}>
                <div>
                  <span className={styles.cardCaption}>{matric ? "Matric number" : "Campus"}</span>
                  {matric ? <strong className={styles.number}>
                    {!back && matricVisible ? matric : <><span aria-hidden="true">•••• {matricTail}</span><span className="sr-only">
                      {matricTail ? `Number hidden. Ends in ${matricTail}.` : "Number hidden."}
                    </span></>}
                  </strong> : <strong>{user.university.shortName}</strong>}
                </div>
                <span className={styles.member}><BadgeCheck size={16} aria-hidden="true" /> Verified member</span>
              </div>
            </section>
            <section className={`${styles.face} ${styles.reverse}`} aria-label="Card back" aria-hidden={!back}>
              <CardBrand />
              <div className={styles.reverseBody}>
                <div>
                  <h2>{shared ? "Scan my campus profile" : profile ? "Profile is private" : "Campus profile"}</h2>
                  <p>{shared ? (qr ? "Open my profile with a signed-in campus account." : "Use the profile link below to share.") :
                    profile ? "Choose Verified campus members in Profile visibility to share your QR code." : profileError || "Loading your profile settings…"}</p>
                </div>
                {back && shared && qr ? <ProfileQr matrix={qr} /> : !shared && <span className={styles.privateIcon}><LockKeyhole size={28} aria-hidden="true" /></span>}
              </div>
              <span className={styles.cardCaption}>{user.university.name}</span>
            </section>
          </div>
        </div>
      </div>
      <div className={styles.actions}>
        <button className="primary-app-button" type="button" onClick={flip} aria-controls="campus-card-faces">
          {back ? <><RotateCcw size={18} aria-hidden="true" /> Show front</> : <><ScanLine size={18} aria-hidden="true" /> {shared ? "Show QR code" : "Flip card"}</>}
        </button>
        {!back && matric && <button className="secondary-app-button" type="button" onClick={() => setMatricVisible(visible => !visible)}>
          {matricVisible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
          {matricVisible ? "Hide matric number" : "Reveal matric number"}
        </button>}
        {back && shared && <button className="secondary-app-button" type="button" onClick={() => void copyLink()}><Link2 size={18} aria-hidden="true" /> Copy profile link</button>}
        {back && profile && !shared && <button className="secondary-app-button" type="button" onClick={onEdit}>Edit profile visibility</button>}
        {back && profileError && <button className="secondary-app-button" type="button" onClick={onRetry}>Reload profile</button>}
      </div>
      {back && shared && copyState && <div className="profile-share-result">
        <p role="status">{copyState === "copied" ? "Profile link copied." : "Select the profile link to copy it."}</p>
        {copyState === "select" && <input readOnly aria-label="Campus profile link" value={link} onFocus={event => event.currentTarget.select()} />}
      </div>}
    </div>
  </main>;
}
