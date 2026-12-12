import type { Metadata } from "next";
import { RecoveryTagView } from "@/components/recovery-tag-view";

export const metadata: Metadata = {
  title: "CampusFind recovery tag",
  robots: { index: false, follow: false },
};

export default function RecoveryTagPage() {
  return <RecoveryTagView />;
}
