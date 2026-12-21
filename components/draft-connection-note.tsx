import { useEffect } from "react";

// Keep volatile data in the live form until the reporter chooses to submit.
// Browsers may ignore beforeunload, especially if a phone is low on memory.
export function DraftConnectionNote({ waiting, saved, volatile }: {
  waiting: boolean; saved: boolean; volatile: boolean;
}) {
  useEffect(() => {
    if (!waiting || !volatile) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [waiting, volatile]);

  if (!waiting || !saved) return null;
  return <p className="workflow-note" role="status">
    Public draft saved on this device. {volatile && "Keep this tab open for photos, map pins and private clues. "}
    Publish when connected.
  </p>;
}
