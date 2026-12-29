import { useState } from "react";
import { ArrowRight, Camera, PackageOpen } from "lucide-react";
import type { CreatePrefill, ItemCategory, ItemReport, ReportType } from "@/lib/types";
import { CompactHeader } from "./campusfind-ui";
import { FoundReportForm } from "./found-report-form";
import { LostReportWizard } from "./lost-report-wizard";
import styles from "./found-report.module.css";

export type DuplicateReport = Pick<ItemReport, "id" | "title" | "location" | "date">;

export interface CreateViewProps {
  accountId: string;
  waiting: boolean;
  prefill?: CreatePrefill | null;
  onBack: () => void;
  onPublish: (report: ItemReport, happenedAt: string | null, privateDetails: string, photos: File[], consentImageAnalysis: boolean, submissionId: string, onProgress?: (message: string) => void, belongingId?: string) => Promise<void | false>;
  onBrowseSimilar: (type: ReportType) => void;
  onEditExisting?: (id: string) => void;
  onCheckDuplicates?: (category: ItemCategory, title: string, type?: "lost" | "found") => Promise<DuplicateReport[]>;
  publishLabel?: string;
}

export function CreateView(props: CreateViewProps) {
  const [selected, select] = useState<ReportType | null>(props.prefill?.skipTypeStep ? props.prefill.type : null);
  const back = props.prefill?.skipTypeStep ? props.onBack : () => select(null);
  if (selected === "lost") return <LostReportWizard {...props} onBack={back} openCamera={!props.prefill?.skipTypeStep || props.prefill.openCamera === true} />;
  if (selected === "found") return <FoundReportForm {...props} onBack={back}
    openCamera={!props.prefill?.skipTypeStep || props.prefill.openCamera === true} />;

  return <main className="mobile-page create-page report-start">
    <CompactHeader title="New report" onBack={props.onBack} />
    <section className="create-step">
      <h1>What happened?</h1>
      <div className={"report-choice " + styles.choices} role="group" aria-label="Report type">
        <button type="button" className="found" onClick={() => select("found")}>
          <span><Camera size={25} aria-hidden /></span>
          <div><b>I found an item</b><small>Open camera</small></div>
          <ArrowRight size={20} aria-hidden />
        </button>
        <button type="button" onClick={() => select("lost")}>
          <span><PackageOpen size={25} aria-hidden /></span>
          <div><b>I lost an item</b><small>Open camera or choose a photo</small></div>
          <ArrowRight size={20} aria-hidden />
        </button>
      </div>
      <div className={styles.browse} role="group" aria-label="Search before posting">
        <button type="button" onClick={() => props.onBrowseSimilar("lost")}>Check lost reports first</button>
        <button type="button" onClick={() => props.onBrowseSimilar("found")}>Check found items first</button>
      </div>
    </section>
  </main>;
}
