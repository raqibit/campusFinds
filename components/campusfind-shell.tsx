import { campusName } from "@/lib/campus";
import Image from "next/image";
import { useEffect, useRef } from "react";
import {
  BellIcon,
  ChatBubbleLeftRightIcon,
  ClipboardDocumentListIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  ShieldCheckIcon,
  UserCircleIcon,
} from "@heroicons/react/24/outline";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type { Screen } from "@/lib/types";
import { CampusEmblem } from "@/components/campusfind-ui";

const onboardingSlides = [
  { label: "Find", title: "Lost something? Start here.", copy: "Search by item or the place you last saw it.", image: "/tour-find.webp", alt: "Brass keys on a green cord beside a notebook on a campus bench" },
  { label: "Match", title: "Recognize your keys?", copy: "Compare the reports, then describe a detail only you would know.", image: "/tour-match.webp", alt: "The same green-cord keyring seen up close in a finder’s hand" },
  { label: "Return", title: "Meet and confirm the return.", copy: "Check the handover details and confirm when you have your item.", image: "/tour-return.webp", alt: "A finder handing the green-cord keys back across a campus desk" },
];

export function SplashScreen() {
  return (
    <div className="entry-stage splash-stage">
      <div className="entry-phone splash-screen">
        <div className="splash-orbit"><CampusEmblem /></div>
        <div><h1>CampusFind</h1><p>{campusName}</p></div>
        <span className="splash-loader"><i /></span>
      </div>
    </div>
  );
}

export function WelcomeScreen({ onNext }: { onNext: () => void }) {
  return <main className="arrival"><div className="arrival-photo"><Image src="/welcome-essentials.webp" alt="Everyday campus belongings" fill priority sizes="(min-width: 760px) 54vw, 100vw" /></div>
    <div className="arrival-copy"><CampusEmblem /><p>{campusName}</p><h1>Welcome to CampusFind</h1>
      <p>Find what you lost. Help someone get their belongings back.</p>
      <button className="primary-app-button" onClick={onNext}>Next <ArrowRight size={18} /></button></div></main>;
}

export function OnboardingScreen({
  slide,
  setSlide,
  onFinish,
}: {
  slide: number;
  setSlide: (slide: number) => void;
  onFinish: () => void;
}) {
  const pointerStart = useRef<{ id: number; x: number; y: number } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const item = onboardingSlides[slide];
  const isLast = slide === onboardingSlides.length - 1;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [slide]);

  function endSwipe(id: number, x: number, y: number) {
    const start = pointerStart.current;
    pointerStart.current = null;
    if (start?.id !== id) return;
    const distance = x - start.x;
    if (Math.abs(distance) <= Math.abs(y - start.y) * 1.25) return;
    if (distance < -45 && slide < onboardingSlides.length - 1) setSlide(slide + 1);
    if (distance > 45 && slide > 0) setSlide(slide - 1);
  }

  return (
    <div className="entry-stage tour-stage">
      <main
        className="onboarding-screen"
        aria-labelledby="tour-heading"
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.key === "ArrowRight" && !isLast) { event.preventDefault(); setSlide(slide + 1); }
          if (event.key === "ArrowLeft" && slide > 0) { event.preventDefault(); setSlide(slide - 1); }
        }}
      >
        <header className="tour-topbar">
          <div className="onboarding-brand">
            <CampusEmblem />
            <span><strong>CampusFind</strong><small>{campusName}</small></span>
          </div>
          <button type="button" className="skip-button" onClick={onFinish}>Skip</button>
        </header>
        <div
          className="onboarding-image"
          data-step={item.label.toLowerCase()}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.pointerType === "mouse" || (event.target instanceof Element && event.target.closest("a"))) return;
            pointerStart.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
          }}
          onPointerUp={(event) => endSwipe(event.pointerId, event.clientX, event.clientY)}
          onPointerCancel={() => { pointerStart.current = null; }}
        >
          <Image key={item.image} src={item.image} alt={item.alt} fill sizes="(min-width: 760px) 510px, 100vw" unoptimized />
          {slide === 1 && <figure className="tour-comparison"><Image src="/tour-find.webp" width={128} height={128} alt="The same keys on the campus bench" /><figcaption>Found report</figcaption></figure>}
        </div>
        <div className="onboarding-message">
          <nav className="tour-steps" aria-label="Welcome tour steps">
            {onboardingSlides.map((step, index) => (
              <button
                key={step.label}
                type="button"
                aria-current={index === slide ? "step" : undefined}
                onClick={() => setSlide(index)}
              >
                {index + 1}. {step.label}
              </button>
            ))}
          </nav>
          <h1 id="tour-heading" ref={heading} tabIndex={-1}>{item.title}</h1>
          <p>{item.copy}</p>
        </div>
        <footer className="onboarding-controls">
          {slide > 0 && (
            <button type="button" className="tour-back" onClick={() => setSlide(slide - 1)}>
              <ArrowLeft size={17} aria-hidden="true" />Back
            </button>
          )}
          <button type="button" className="tour-next" onClick={() => (isLast ? onFinish() : setSlide(slide + 1))}>
            {isLast ? "Continue to account" : "Continue"}<ArrowRight size={18} aria-hidden="true" />
          </button>
        </footer>
      </main>
    </div>
  );
}

const navigation = [
  { screen: "reports", label: "Browse", icon: MagnifyingGlassIcon },
  { screen: "cases", label: "Activity", icon: ClipboardDocumentListIcon },
  { screen: "forum", label: "Community", icon: ChatBubbleLeftRightIcon },
] as const;

export function CampusHeader({
  desktopOnly,
  screen,
  unread,
  casesNeedAttention,
  isStaff,
  onNavigate,
  onPost,
  onAlerts,
}: {
  desktopOnly: boolean;
  screen: Screen;
  unread: number;
  casesNeedAttention: boolean;
  isStaff?: boolean;
  onNavigate: (screen: Screen) => void;
  onPost: () => void;
  onAlerts: () => void;
}) {
  function tab(item: (typeof navigation)[number]) {
    const selected = screen === item.screen;
    const attention = item.screen === "cases" && casesNeedAttention;
    const Icon = item.icon;
    return (
      <button
        type="button"
        key={item.screen}
        className={selected ? "active" : ""}
        aria-current={selected ? "page" : undefined}
        aria-label={attention ? "Activity, action needed" : undefined}
        onClick={() => onNavigate(item.screen)}
      >
        <span className="nav-icon"><Icon aria-hidden="true" />{attention && <i aria-hidden="true" />}</span>
        <span>{item.label}</span>
      </button>
    );
  }

  return (
    <header className="campus-masthead" data-desktop-only={desktopOnly || undefined}>
      <div className="campus-masthead-inner">
        <button type="button" className="campus-identity" onClick={() => onNavigate("reports")}>
          <CampusEmblem />
          <span><strong>CampusFind</strong><small>{campusName}</small></span>
        </button>

        <nav className="app-bottom-nav" aria-label="Primary navigation">
          {navigation.slice(0, 1).map(tab)}
          <button type="button" className="post-fab" aria-current={screen === "create" ? "page" : undefined} onClick={onPost} aria-label="Post an item">
            <PlusIcon aria-hidden="true" /><span>Post</span>
          </button>
          {navigation.slice(1).map(tab)}
        </nav>

        <div className="masthead-actions">
          <button type="button" className="round-icon" aria-label="Your profile" onClick={() => onNavigate("profile")}><UserCircleIcon width={22} /></button>
          {isStaff && (
            <button
              type="button"
              className="masthead-staff-link"
              aria-current={screen === "admin" ? "page" : undefined}
              aria-label="Staff review console"
              onClick={() => onNavigate("admin")}
            >
              <ShieldCheckIcon width={18} height={18} aria-hidden="true" />
              <span>Staff</span>
            </button>
          )}
          <button
            className="round-icon home-alert-action"
            type="button"
            aria-label={unread > 0 ? `Alerts, ${unread} unread` : "Alerts"}
            onClick={onAlerts}
          >
            <BellIcon aria-hidden="true" />
            {unread > 0 && <span className="alert-badge-dot" aria-hidden="true" />}
          </button>
        </div>
      </div>
    </header>
  );
}
