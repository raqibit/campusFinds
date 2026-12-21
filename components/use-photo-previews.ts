import { useEffect, useState } from "react";

export function usePhotoPreviews(files: File[]) {
  const [previews, setPreviews] = useState(() => new Map<File, string>());

  useEffect(() => {
    // Allocate and release in the same effect so a Strict Mode remount cannot
    // reuse revoked URLs. File identity also prevents stale images after a swap.
    const next = new Map<File, string>();
    for (const file of files) {
      if (!next.has(file)) next.set(file, URL.createObjectURL(file));
    }
    let current = true;
    queueMicrotask(() => { if (current) setPreviews(next); });
    return () => {
      current = false;
      next.forEach(url => URL.revokeObjectURL(url));
    };
  }, [files]);

  return files.map(file => previews.get(file));
}
