import { useState } from "react";
import {
  BookOpen,
  Headphones,
  IdCard,
  KeyRound,
  Package,
  PackageOpen,
  PlugZap,
  SlidersHorizontal,
  WalletCards,
  type LucideIcon,
} from "lucide-react";
import type { ItemCategory, ItemReport } from "@/lib/types";

export const categories: { label: ItemCategory | "All"; icon: LucideIcon }[] = [
  { label: "All", icon: SlidersHorizontal },
  { label: "Identity card", icon: IdCard },
  { label: "Wallet", icon: WalletCards },
  { label: "Electronics", icon: Headphones },
  { label: "Bag", icon: PackageOpen },
  { label: "Keys", icon: KeyRound },
  { label: "Books", icon: BookOpen },
  { label: "Other", icon: Package },
];

export function ReportKind({ report }: { report: ItemReport }) {
  return <span className={`report-kind ${report.type}`}>{report.type}{report.isSample && " · sample"}</span>;
}

const categoryArt: Record<ItemCategory, string> = {
  "Identity card": "identity-card", Wallet: "wallet", Electronics: "electronics",
  Bag: "bag", Keys: "keys", Books: "books", Other: "other",
};

export function ReportImage({ report, alt = report.title, illustrate = false, omitPhotos = false, lazy = false }: {
  report: ItemReport; alt?: string; illustrate?: boolean; omitPhotos?: boolean; lazy?: boolean;
}) {
  const [failedImage, setFailedImage] = useState<string>();
  if (!omitPhotos && report.image && report.image !== failedImage) {
    const index = report.images?.indexOf(report.image) ?? 0;
    if (report.photoKinds?.[Math.max(0, index)] === "reference") {
      return <span className="reference-photo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={report.image} alt={alt} loading={lazy ? "lazy" : "eager"} decoding="async" onError={() => setFailedImage(report.image)} />
        <small>Reference image</small>
      </span>;
    }
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={report.image} alt={alt} loading={lazy ? "lazy" : "eager"} decoding="async" onError={() => setFailedImage(report.image)} />;
  }
  const charger = report.category === "Electronics" && /\b(?:chargers?|power adapt[eo]rs?)\b/i.test(report.title);
  if (illustrate && !omitPhotos) return <span className="report-category-illustration">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={charger ? "/report-categories/charger.svg" : `/report-categories/${categoryArt[report.category] ?? categoryArt.Other}.webp`} alt="" loading="lazy" />
    <span>Illustration</span>
  </span>;
  const Icon = charger ? PlugZap : categories.find(category => category.label === report.category)?.icon ?? Package;
  return <span className="report-placeholder" aria-hidden="true"><Icon strokeWidth={1.5} /></span>;
}

const statusLabels: Record<ItemReport["status"], string> = {
  open: "Open",
  matched: "Match suggested",
  claimed: "Claim active",
  returned: "Returned",
  archived: "Archived",
  rejected: "Removed by reviewer",
};

export function ReportStatusBadge({ status }: { status: ItemReport["status"] }) {
  return <span className={`report-status ${status}`}>{statusLabels[status]}</span>;
}

export function LocationMapPreview({ latitude, longitude, label }: { latitude: number; longitude: number; label: string }) {
  const padding = 0.004;
  const mapUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${longitude - padding}%2C${latitude - padding}%2C${longitude + padding}%2C${latitude + padding}&layer=mapnik&marker=${latitude}%2C${longitude}`;
  return <div className="location-map-preview"><iframe title={`Map preview for ${label}`} loading="lazy" src={mapUrl} /><small>© OpenStreetMap contributors</small></div>;
}
