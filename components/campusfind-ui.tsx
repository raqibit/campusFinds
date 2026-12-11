import { ArrowLeft, Search } from "lucide-react";
import Image from "next/image";
import { isIbadanCampus } from "@/lib/campus";

export function CampusEmblem() {
  return isIbadanCampus
    ? <span className="campus-emblem"><Image src="/ui-crest.jpg" alt="" width={523} height={585} unoptimized /></span>
    : <Mark compact />;
}

export function Mark({ compact = false }: { compact?: boolean }) {
  return (
    <span className={compact ? "app-mark compact" : "app-mark"} aria-hidden="true">
      <Search size={compact ? 17 : 23} strokeWidth={2.8} />
      <i />
    </span>
  );
}

export function CompactHeader({ title, onBack, action, backDisabled }: { title: string; onBack: () => void; action?: React.ReactNode; backDisabled?: boolean }) {
  return <header className="compact-header"><button className="round-icon" type="button" onClick={onBack} disabled={backDisabled} aria-label="Go back"><ArrowLeft size={19} /></button><h1>{title}</h1>{action || <span className="header-spacer" />}</header>;
}

export function SimpleTitle({ title }: { title: string }) {
  return <header className="simple-title"><Mark compact /><h1>{title}</h1><span /></header>;
}

export function Pagination({ label, page, pageCount, disabled, onPage }: {
  label: string;
  page: number;
  pageCount: number;
  disabled?: boolean;
  onPage: (page: number) => void;
}) {
  if (pageCount <= 1 && page <= 1) return null;
  return (
    <nav className="list-pagination" aria-label={label}>
      <button type="button" className="secondary-app-button" disabled={disabled || page <= 1} onClick={() => onPage(page - 1)}>Previous page</button>
      <span>Page {page} of {Math.max(pageCount, page)}</span>
      <button type="button" className="secondary-app-button" disabled={disabled || page >= pageCount} onClick={() => onPage(page + 1)}>Next page</button>
    </nav>
  );
}
