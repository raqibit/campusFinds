import { useEffect, useId, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, BadgeCheck, BookOpen, Camera, CircleHelp, ClipboardList, Eye, Globe, IdCard, ImagePlus, Link2, LockKeyhole, PackageOpen, Pencil, Settings2, Sparkles, User } from "lucide-react";
import { apiConfigured, getAccountActivity, getNextRecoveryAction, profileBannerUrl, saveMyProfile, type ApiSession, type CampusProfile, type NextRecoveryAction } from "@/lib/api";
import { CompactHeader } from "@/components/campusfind-ui";
import { campusProfileLink } from "@/lib/campus-profile-link";
import { avatarStyles, profileImageMaxBytes, profileImageTypes, type AvatarStyle, type ProfileDetails } from "@/server/src/config/profile-options";

const avatarNames: Record<AvatarStyle, string> = {
  initials: "Initials", "campus-jersey": "Campus jersey", gele: "Gele", "aso-oke": "Aso-oke cap", headphones: "Headphones",
};

function IllustratedAvatar({ style }: { style: Exclude<AvatarStyle, "initials"> }) {
  const uid = useId().replace(/:/g, "");
  const palettes = {
    "campus-jersey": { bg1: "#ffe7aa", bg2: "#e6c47a", skin: "#9f5d38", skinShadow: "#794122", top: "#187354", trim: "#f0d6a3", accent: "#132442" },
    gele: { bg1: "#f9def5", bg2: "#dfb6e4", skin: "#8b4b30", skinShadow: "#68331d", top: "#a53868", trim: "#f0d6a3", accent: "#712877" },
    "aso-oke": { bg1: "#dfeeff", bg2: "#b4d2f6", skin: "#aa6748", skinShadow: "#824930", top: "#1d4685", trim: "#e6c47a", accent: "#233969" },
    headphones: { bg1: "#ffe0d4", bg2: "#f5b8a4", skin: "#7d4830", skinShadow: "#5c3220", top: "#28354f", trim: "#e45c44", accent: "#cf4a37" },
  }[style];

  return (
    <svg className="avatar-svg" viewBox="0 0 96 96" role="presentation" aria-hidden="true">
      <defs>
        <radialGradient id={`bg-${uid}`} cx="32%" cy="24%" r="82%">
          <stop offset="0%" stopColor={palettes.bg1} />
          <stop offset="100%" stopColor={palettes.bg2} />
        </radialGradient>
        <radialGradient id={`skin-${uid}`} cx="38%" cy="32%" r="68%">
          <stop offset="0%" stopColor={palettes.skin} />
          <stop offset="100%" stopColor={palettes.skinShadow} />
        </radialGradient>
      </defs>
      <rect width="96" height="96" fill={`url(#bg-${uid})`} />
      <circle cx="78" cy="20" r="14" fill="#ffffff38" />
      <path d="M16 96 C18 72, 31 64, 48 64 C65 64, 78 72, 80 96 Z" fill={palettes.top} />
      <path d="M35 65 Q48 74 61 65" fill="none" stroke={palettes.trim} strokeWidth="3.5" strokeLinecap="round" />
      <rect x="41" y="54" width="14" height="14" rx="7" fill={palettes.skinShadow} />
      <ellipse cx="48" cy="43" rx="18" ry="20" fill={`url(#skin-${uid})`} />
      <circle cx="41" cy="43" r="2.4" fill="#1b1820" />
      <circle cx="55" cy="43" r="2.4" fill="#1b1820" />
      <path d="M42 52 Q48 56 54 52" fill="none" stroke="#3c1b12" strokeWidth="2.4" strokeLinecap="round" />
      {style === "campus-jersey" && (
        <>
          <path d="M30 37 C30 22, 66 22, 66 37 C61 28, 35 28, 30 37 Z" fill="#1f1b24" />
          <path d="M41 72 L48 79 L55 72" fill="none" stroke={palettes.trim} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {style === "gele" && (
        <>
          <path d="M23 33 C25 14, 71 12, 74 31 C65 25, 31 27, 23 33 Z" fill={palettes.accent} />
          <path d="M26 24 Q49 16 71 23" fill="none" stroke="#ffffff3b" strokeWidth="2.2" />
          <circle cx="29" cy="48" r="3" fill={palettes.trim} />
          <circle cx="67" cy="48" r="3" fill={palettes.trim} />
        </>
      )}
      {style === "aso-oke" && (
        <>
          <path d="M28 32 C30 16, 65 15, 67 30 L64 35 C52 30, 36 30, 28 32 Z" fill={palettes.accent} />
          <path d="M33 23 H62 M31 28 H64" stroke={palettes.trim} strokeWidth="1.8" strokeDasharray="3 2" />
        </>
      )}
      {style === "headphones" && (
        <>
          <path d="M28 38 C28 19, 68 19, 68 38" fill="none" stroke={palettes.accent} strokeWidth="5" strokeLinecap="round" />
          <rect x="23" y="34" width="8" height="16" rx="4" fill={palettes.trim} />
          <rect x="65" y="34" width="8" height="16" rx="4" fill={palettes.trim} />
          <path d="M31 32 C33 23, 63 23, 65 32" fill="#1f1b24" />
        </>
      )}
    </svg>
  );
}

export function ProfileAvatar({ name, style = "initials", photo }: { name: string; style?: AvatarStyle; photo?: string }) {
  const [failedPhoto, setFailedPhoto] = useState<string>();
  const initials = name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  return <span className="student-avatar" data-avatar={style} aria-hidden="true">
    {photo && failedPhoto !== photo
      // The API supplies a small, normalized data URL that needs no image proxy.
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={photo} alt="" onError={() => setFailedPhoto(photo)} />
      : style === "initials" ? initials || <User size={22} /> : <IllustratedAvatar style={style} />}
  </span>;
}

function ProfileBanner({ src }: { src?: string }) {
  const [failed, setFailed] = useState<string>();
  return <div className="student-banner" aria-hidden="true">
    {src && src !== failed && (
      // The API resizes covers and checks who can access the source image.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt="" onError={() => setFailed(src)} />
    )}
  </div>;
}

export function StudentProfileCard({ profile, label, memberId, actions }: {
  profile: CampusProfile; label?: string; memberId?: string; actions?: ReactNode;
}) {
  return <article className="student-card">
    <ProfileBanner src={profileBannerUrl(profile.bannerVersion, memberId)} />
    <div className="student-card-content">
      <div className="student-card-row">
        <ProfileAvatar name={profile.fullName} style={profile.avatar} photo={profile.photo} />
        {actions}
      </div>
      <div className="student-card-identity">
        <h2>{profile.fullName}</h2>
        {label && <p className="student-member-label"><BadgeCheck size={17} aria-hidden="true" /> {label}</p>}
        {profile.status && <p className="student-note">{profile.status}</p>}
      </div>
      {(profile.bio || profile.course || profile.career) && <section className="student-card-about">
        <h3>About</h3>
        {profile.bio && <p className="student-bio">{profile.bio}</p>}
        {(profile.course || profile.career) && <dl className="student-about">
          {profile.course && <div><dt>Course of study</dt><dd>{profile.course}</dd></div>}
          {profile.career && <div><dt>Career interests</dt><dd>{profile.career}</dd></div>}
        </dl>}
      </section>}
    </div>
  </article>;
}

function useProfileImageDraft(saved?: string) {
  const [change, setChange] = useState<{ file: File; url: string } | null>();
  useEffect(() => () => { if (change) URL.revokeObjectURL(change.url); }, [change]);
  return {
    src: change === undefined ? saved : change?.url,
    file: change?.file,
    removed: change === null,
    select: (file: File) => setChange({ file, url: URL.createObjectURL(file) }),
    remove: () => setChange(null),
  };
}

export function ProfileEditor({ profile, session, onBack, onSaved }: {
  profile: ProfileDetails; session: ApiSession; onBack: () => void; onSaved: (profile: ProfileDetails) => void;
}) {
  const [avatar, setAvatar] = useState(profile.avatar);
  const photo = useProfileImageDraft(profile.photo);
  const banner = useProfileImageDraft(profileBannerUrl(profile.bannerVersion));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invalidImage, setInvalidImage] = useState<"photo" | "banner">();

  function pickImage(event: ChangeEvent<HTMLInputElement>, kind: "photo" | "banner") {
    const selected = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!selected) return;
    if (!profileImageTypes.some(type => type === selected.type) || selected.size > profileImageMaxBytes) {
      setInvalidImage(kind);
      return;
    }
    setInvalidImage(undefined);
    (kind === "photo" ? photo : banner).select(selected);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    form.set("avatar", avatar);
    if (photo.file) form.set("photo", photo.file);
    if (photo.removed) form.set("photoAction", "remove");
    if (banner.file) form.set("banner", banner.file);
    if (banner.removed) form.set("bannerAction", "remove");
    setBusy(true);
    setError("");
    try {
      onSaved(await saveMyProfile(session.token, form));
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Your profile could not be saved.");
      setBusy(false);
    }
  }

  return <main className="mobile-page student-profile-page">
    <CompactHeader title="Edit profile" onBack={onBack} backDisabled={busy} />
    <form className="mobile-form student-editor" onSubmit={(event) => void submit(event)}>
      <div className="student-edit-panels">
        <div className="student-edit-panel">
          <fieldset disabled={busy}>
            <legend>Cover photo</legend>
            <ProfileBanner src={banner.src} />
            <div className="student-photo-controls">
              <label className="student-photo-picker"><ImagePlus size={17} aria-hidden="true" /> {banner.src ? "Change cover photo" : "Upload cover photo"}
                <input className="sr-only" type="file" accept={profileImageTypes.join(",")} onChange={event => pickImage(event, "banner")} />
              </label>
              {banner.src && <button type="button" onClick={banner.remove}>Remove cover</button>}
            </div>
            <p className="student-field-hint">Use a wide JPG, PNG, or WebP image up to 4 MB.</p>
            {invalidImage === "banner" && <p className="workflow-error" role="alert">Choose a JPG, PNG, or WebP cover photo up to 4 MB.</p>}
          </fieldset>
          <fieldset disabled={busy}>
            <legend>Profile photo</legend>
            <div className="student-photo-controls">
              <ProfileAvatar name={profile.fullName} style={avatar} photo={photo.src} />
              <label className="student-photo-picker"><Camera size={17} aria-hidden="true" /> {photo.src ? "Change profile photo" : "Upload profile photo"}
                <input className="sr-only" type="file" accept={profileImageTypes.join(",")} onChange={event => pickImage(event, "photo")} />
              </label>
              {photo.src && <button type="button" onClick={photo.remove}>Remove photo</button>}
            </div>
            {invalidImage === "photo" && <p className="workflow-error" role="alert">Choose a JPG, PNG, or WebP profile photo up to 4 MB.</p>}
            <div className="student-avatar-grid" role="group" aria-label="Choose an avatar instead of a photo">
              {avatarStyles.map(style => <button type="button" key={style} aria-pressed={avatar === style && !photo.src}
                onClick={() => { setAvatar(style); photo.remove(); }}><ProfileAvatar name={profile.fullName} style={style} /><span>{avatarNames[style]}</span></button>)}
            </div>
          </fieldset>
        </div>
        <div className="student-edit-panel">
          <fieldset disabled={busy} className="student-inputs">
            <legend>About you</legend>
            <label><span>Full name</span><input name="fullName" defaultValue={profile.fullName} autoComplete="name" minLength={3} maxLength={80} required /></label>
            <label><span>Profile note</span><input name="status" defaultValue={profile.status} maxLength={60} placeholder="What are you up to?" /></label>
            <label><span>About</span><textarea name="bio" defaultValue={profile.bio} maxLength={320} rows={4} placeholder="Introduce yourself to your campus" /></label>
            <label><span>Course of study</span><input name="course" defaultValue={profile.course} maxLength={100} /></label>
            <label><span>Career interests</span><input name="career" defaultValue={profile.career} maxLength={160} /></label>
          </fieldset>
          <fieldset disabled={busy} className="student-inputs">
            <legend>Profile visibility</legend>
            <label><span>Who can see your profile?</span><select name="visibility" defaultValue={profile.visibility}><option value="private">Only me</option><option value="campus">Verified campus members</option></select></label>
            <p className="student-field-hint">Shared profiles appear in Community’s People directory and can be followed by verified campus members.</p>
          </fieldset>
        </div>
      </div>
      {error && <p className="workflow-error" role="alert">{error}</p>}
      <div className="student-editor-actions">
        <button className="secondary-app-button" type="button" disabled={busy} onClick={onBack}>Cancel</button>
        <button className="primary-app-button" type="submit" disabled={busy}>{busy ? "Saving profile…" : "Save profile"}</button>
      </div>
    </form>
  </main>;
}

export function ProfileView({ session, profile, profileError, onRetry, onSignIn, onBrowse, onSettings, onEdit, onCampusCard, onAdmin, onMyReports, onCases, onRecoveryAction, onStudyTracker, onReplay, onBelongings }: {
  session: ApiSession | null;
  profile: ProfileDetails | null;
  profileError: string;
  onRetry: () => void;
  onSignIn: () => void;
  onBrowse: () => void;
  onSettings: () => void;
  onEdit: () => void;
  onCampusCard: () => void;
  onAdmin: () => void;
  onMyReports: () => void;
  onBelongings?: () => void;
  onCases: () => void;
  onRecoveryAction: (action: NextRecoveryAction) => void;
  onStudyTracker: () => void;
  onReplay: () => void;
}) {
  const router = useRouter();
  const [activity, setActivity] = useState<Awaited<ReturnType<typeof getAccountActivity>> | null>(null);
  const [activityUnavailable, setActivityUnavailable] = useState(false);
  const [nextRecovery, setNextRecovery] = useState<NextRecoveryAction | null>(null);
  const [shareResult, setShareResult] = useState<{ copy: string; link?: string }>();
  const [preview, setPreview] = useState(false);
  const canManage = Boolean(apiConfigured && session && session.token !== "campusfind-demo-session");
  const token = session?.token;
  const accountId = session?.user.id;

  useEffect(() => {
    if (!canManage || token === undefined || !accountId) return;
    let active = true;
    void getAccountActivity(token).then((counts) => { if (active) setActivity(counts); })
      .catch(() => { if (active) setActivityUnavailable(true); });
    void getNextRecoveryAction(token).then(action => { if (active) setNextRecovery(action); }).catch(() => undefined);
    return () => { active = false; };
  }, [accountId, canManage, token]);

  async function copyProfileLink() {
    if (!accountId || profile?.visibility !== "campus") return;
    const link = campusProfileLink(accountId);
    try {
      await navigator.clipboard.writeText(link);
      setShareResult({ copy: "Profile link copied." });
    } catch { setShareResult({ copy: "Select the profile link to copy it.", link }); }
  }

  if (!session) return <main className="mobile-page student-profile-page">
    <header className="student-profile-header"><h1>Profile</h1></header>
    <section className="guest-profile">
      <div className="guest-portrait"><User size={30} /></div>
      <h2>{apiConfigured ? "Sign in to your profile" : "CampusFind preview"}</h2>
      <p>{apiConfigured ? "Sign in with your school email to manage your reports and recovery cases." : "Campus accounts are unavailable in this preview."}</p>
      <button type="button" className="primary-app-button" onClick={apiConfigured ? onSignIn : onBrowse}>
        {apiConfigured ? "Sign in or create account" : "Browse reports"}
      </button>
    </section>
    <section className="profile-options student-links">
      <button type="button" onClick={onReplay}><span><Sparkles size={18} /> <b>Replay welcome tour</b></span><ArrowUpRight size={16} /></button>
      <details><summary><CircleHelp size={18} /> Help and safety</summary><p>Keep contact information and passcodes out of posts. Meet at an agreed staffed university location for a handover.</p></details>
    </section>
  </main>;

  const memberLabel = session.user.verified ? "Verified campus member" : undefined;
  const ownerLabel = session.user.role === "admin" ? "Administrator" : session.user.role === "security" ? "Campus security" : memberLabel;
  if (preview && profile) return <main className="mobile-page student-profile-page student-profile-preview">
    <CompactHeader title="Profile preview" onBack={() => setPreview(false)} />
    <p className="student-visibility">
      {profile.visibility === "private" ? <><LockKeyhole size={18} aria-hidden="true" /> Only you can see this preview. Share your profile to make it visible on campus.</>
        : <><Globe size={18} aria-hidden="true" /> Verified campus members can see this profile.</>}
    </p>
    <StudentProfileCard profile={profile} label={memberLabel} />
  </main>;

  return <main className="mobile-page student-profile-page">
    <header className="student-profile-header"><h1>Profile</h1><button type="button" className="student-icon-button" onClick={onSettings} aria-label="Settings"><Settings2 size={20} /></button></header>
    <div className="student-dashboard">
      <div className="student-dashboard-main">
        <StudentProfileCard profile={profile ?? { fullName: session.user.fullName, avatar: "initials", status: "", bio: "", course: "", career: "" }}
          label={ownerLabel} actions={canManage && <button type="button" className="primary-app-button student-edit-button" disabled={!profile} onClick={onEdit}><Pencil size={16} aria-hidden="true" /> Edit profile</button>} />
        {profile && <div className="student-profile-sharing">
          <p>{profile.visibility === "private" ? <><LockKeyhole size={17} aria-hidden="true" /> Private profile</> : <><Globe size={17} aria-hidden="true" /> Shared with campus</>}</p>
          <button type="button" className="secondary-app-button" onClick={event => {
            event.currentTarget.closest(".app-scroll")?.scrollTo({ top: 0, behavior: "instant" });
            setPreview(true);
          }}><Eye size={16} aria-hidden="true" /> Preview</button>
          {profile.visibility === "campus" && <button type="button" className="secondary-app-button" onClick={() => void copyProfileLink()}><Link2 size={16} aria-hidden="true" /> Copy profile link</button>}
          {profile.visibility === "campus" && shareResult && <div className="profile-share-result"><p role="status">{shareResult.copy}</p>
            {shareResult.link && <input aria-label="Campus profile link" readOnly value={shareResult.link} onFocus={event => event.currentTarget.select()} />}</div>}
        </div>}
        {canManage && !profile && (profileError ? <div className="student-status"><p role="alert">{profileError}</p><button type="button" className="secondary-app-button" onClick={onRetry}>Try again</button></div> : <p className="workflow-note" role="status">Loading your profile…</p>)}
      </div>
      <div className="student-dashboard-side">
        {canManage && session.user.verified && <nav className="profile-options student-links" aria-label="Campus identity">
          <button type="button" onClick={onCampusCard}><span><IdCard size={19} aria-hidden="true" /> <b>Campus Card</b></span><ArrowUpRight size={16} aria-hidden="true" /></button>
        </nav>}
        {canManage && <section className="student-section">
          <h2>Recovery activity</h2>
          <div className="profile-metrics" aria-busy={!activity && !activityUnavailable}>
            <div><strong>{activity?.reports ?? "—"}</strong><small>Reports</small></div>
            <div><strong>{activity?.claims ?? "—"}</strong><small>Claims</small></div>
            <div><strong>{activity?.returns ?? "—"}</strong><small>Returns</small></div>
          </div>
          {activityUnavailable && <p className="workflow-note" role="status">Activity counts are temporarily unavailable.</p>}
          {nextRecovery && <div className="profile-recovery-action">
            <h3>Next recovery action</h3><p>{nextRecovery.title}</p>
            <button type="button" className="secondary-app-button" onClick={() => onRecoveryAction(nextRecovery)}>
              {nextRecovery.kind === "evidence" ? "Add evidence" : nextRecovery.kind === "handover" ? "View handover" : "Review possible match"}
            </button>
          </div>}
        </section>}
        <nav className="profile-options student-links" aria-label="Your recovery">
          <button type="button" onClick={onMyReports}><span><PackageOpen size={19} aria-hidden="true" /> <b>My reports</b></span><ArrowUpRight size={16} aria-hidden="true" /></button>
          {onBelongings && <button type="button" onClick={onBelongings}><span><PackageOpen size={19} aria-hidden="true" /> <b>My belongings</b></span><ArrowUpRight size={16} aria-hidden="true" /></button>}
          <button type="button" onClick={onCases}><span><ClipboardList size={19} aria-hidden="true" /> <b>Recovery cases</b></span><ArrowUpRight size={16} aria-hidden="true" /></button>
          {session.user.staffWorkspace && <button type="button" onClick={() => router.push("/admin")}><span><LockKeyhole size={19} aria-hidden="true" /> <b>Staff access</b></span><ArrowUpRight size={16} aria-hidden="true" /></button>}
          {(session.user.role === "admin" || session.user.role === "security") && <button type="button" onClick={onAdmin}><span><BadgeCheck size={19} aria-hidden="true" /> <b>Review centre</b></span><ArrowUpRight size={16} aria-hidden="true" /></button>}
        </nav>
        {canManage && <nav className="profile-options student-links" aria-label="Your study activity">
          <button type="button" onClick={onStudyTracker}><span><BookOpen size={19} aria-hidden="true" /> <b>Study Tracker</b></span><ArrowUpRight size={16} aria-hidden="true" /></button>
        </nav>}
      </div>
    </div>
  </main>;
}
