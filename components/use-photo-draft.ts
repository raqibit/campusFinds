import { useEffect, useEffectEvent, useRef, useState } from "react";
import { detailsFromName, draftDescription, photoFields, photoKeys, suggestPhoto, type PhotoKey, type PhotoSuggestion, type SuggestedFields } from "@/lib/found-photo";
import type { ReportDraft } from "@/lib/report-draft";

type Change = (fields: Partial<ReportDraft>) => void;

export function usePhotoDraft(file: File | undefined, draft: ReportDraft, change: Change, canFill: boolean) {
  const [generated, setGenerated] = useState<SuggestedFields>({});
  const [result, setResult] = useState<{ file: File; hint: PhotoSuggestion | null }>();
  const touched = useRef(new Set<PhotoKey>());
  const enhanced = useRef<File | undefined>(undefined);

  function apply(hint: PhotoSuggestion, cloud = false) {
    if (!file || !canFill || (!cloud && enhanced.current === file)) return false;
    const fields = photoFields(draft, generated, touched.current, hint);
    if (!Object.keys(fields).length) return false;
    if (cloud) enhanced.current = file;
    setGenerated({ ...generated, ...fields });
    change(fields);
    return true;
  }

  const analysed = useEffectEvent((source: File, hint: PhotoSuggestion | null) => {
    if (source !== file || enhanced.current === source) return;
    setResult({ file: source, hint });
    if (hint) apply(hint);
  });

  // File identity is stable while a user navigates the form or adds side photos.
  useEffect(() => {
    if (!file) return;
    let active = true;
    const url = URL.createObjectURL(file);
    void suggestPhoto(url).catch(() => null).then(hint => {
      if (active) analysed(file, hint);
    });
    return () => { active = false; URL.revokeObjectURL(url); };
  }, [file]);

  function edit(input: Partial<ReportDraft>) {
    const fields = { ...input };
    const next = { ...generated };
    for (const key of photoKeys) {
      if (key in input) {
        touched.current.add(key);
        delete next[key];
      }
    }
    const hint = result?.file === file ? result?.hint : undefined;
    if (input.title !== undefined) {
      const inferred = detailsFromName(input.title);
      if (!touched.current.has("category") && !hint?.category && (!draft.category || next.category)) {
        fields.category = inferred.category || "";
        if (inferred.category) next.category = inferred.category;
        else delete next.category;
      }
      if (!touched.current.has("colour") && !hint?.colour && (!draft.colour || next.colour)) {
        fields.colour = inferred.colour || "";
        if (inferred.colour) next.colour = inferred.colour;
        else delete next.colour;
      }
    }
    // Preserve a detailed photo description when only the name changes.
    // A new category invalidates the old guess, but never a user-written field.
    if ("category" in input && next.title) { fields.title = ""; delete next.title; }
    if (input.colour !== undefined && next.title && hint?.title && hint.colour) {
      const corrected = input.colour.trim();
      const name = hint.title.replace(hint.colour, () => corrected).trim();
      fields.title = next.title = name.slice(0, 100);
    }
    const keepPhotoText = next.description && next.description === hint?.description &&
      !("category" in input || "colour" in input || input.detailsUnknown);
    if (!keepPhotoText && !touched.current.has("description") && (!draft.description || next.description)) {
      const description = draftDescription({ ...draft, ...fields });
      if (description || next.description) fields.description = description;
      if (description) next.description = description;
      else delete next.description;
    }
    setGenerated(next);
    change(fields);
  }

  function reset(reason: "undo" | "replace" | "fresh") {
    if (reason !== "undo") {
      enhanced.current = undefined;
      setResult(undefined);
      touched.current.clear();
    }
    const fields: Partial<ReportDraft> = {};
    for (const key of photoKeys) {
      if (generated[key] && draft[key] === generated[key]) {
        fields[key] = "";
        if (reason === "undo") touched.current.add(key);
      }
    }
    setGenerated({});
    return fields;
  }

  const hint = file && result?.file === file ? result.hint : undefined;
  return {
    generated, hint, edit, reset,
    undo: () => change(reset("undo")),
    enhance: (proposal: PhotoSuggestion) => {
      if (!file || !apply(proposal, true)) return false;
      setResult({ file, hint: proposal });
      return true;
    },
  };
}
