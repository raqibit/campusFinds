import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ChevronUp, Images, SwitchCamera, X } from "lucide-react";
import styles from "./found-report.module.css";

interface CameraProps {
  onCapture: (photo: File) => void;
  onSkip?: () => void;
  onCancel: () => void;
  onGallery?: () => void;
  onError: (message: string) => void;
}

const unavailable = "Camera unavailable. Choose a photo or continue without one.";

// Only mounted after an explicit camera action, never by a link or draft restore.
export function FoundCamera({ onCapture, onCancel, onError, onGallery, onSkip }: CameraProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const video = useRef<HTMLVideoElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const failed = useEffectEvent(onError);

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  useEffect(() => {
    const preview = video.current!;
    let closed = false;
    let stream: MediaStream | undefined;
    const deadline = window.setTimeout(() => fail("The camera took too long to open. Try again or choose a photo."), 20000);

    function stop() {
      closed = true;
      window.clearTimeout(deadline);
      stream?.getTracks().forEach(track => track.stop());
      preview.srcObject = null;
    }
    function fail(message: string) {
      if (closed) return;
      stop();
      failed(message);
    }
    function leave() {
      fail("Camera paused. Open it again when you’re ready.");
    }
    function visibilityChanged() {
      if (document.hidden) leave();
    }
    function playing() {
      if (closed) return;
      window.clearTimeout(deadline);
      setReady(true);
    }
    async function start() {
      if (closed) return;
      if (document.hidden) return leave();
      if (!navigator.mediaDevices?.getUserMedia) return fail(unavailable);
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: facing }, width: { ideal: 1600 }, height: { ideal: 1200 } },
        });
        // Permission can resolve after the user cancels or backgrounds the app.
        if (closed) {
          media.getTracks().forEach(track => track.stop());
          return;
        }
        stream = media;
        stream.getVideoTracks()[0]?.addEventListener("ended", leave, { once: true });
        preview.srcObject = stream;
        await preview.play();
      } catch (error) {
        fail(error instanceof DOMException && error.name === "NotAllowedError"
          ? "Camera access is off. Allow camera access in your browser or choose a photo."
          : unavailable);
      }
    }
    preview.addEventListener("playing", playing);
    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("pagehide", leave);
    // Defer one microtask so a discarded Strict Mode mount never requests a stream.
    queueMicrotask(start);
    return () => {
      preview.removeEventListener("playing", playing);
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("pagehide", leave);
      stream?.getVideoTracks()[0]?.removeEventListener("ended", leave);
      stop();
    };
  }, [facing]);

  function capture() {
    const view = video.current;
    if (!view || !ready || saving) return;
    setSaving(true);
    const error = "Couldn’t capture a clear photo. Try again or choose a photo.";
    try {
      // Capture exactly the visible crop. Do not expose content beyond the preview.
      const aspect = view.clientWidth / view.clientHeight;
      const width = Math.min(view.videoWidth, view.videoHeight * aspect);
      const height = Math.min(view.videoHeight, view.videoWidth / aspect);
      const scale = Math.min(1, 1800 / Math.max(width, height));
      const frame = document.createElement("canvas");
      frame.width = Math.round(width * scale);
      frame.height = Math.round(height * scale);
      const context = frame.getContext("2d", { alpha: false });
      if (!context || !frame.width || !frame.height) return onError(error);
      context.drawImage(view, (view.videoWidth - width) / 2, (view.videoHeight - height) / 2,
        width, height, 0, 0, frame.width, frame.height);
      frame.toBlob(blob => {
        if (video.current !== view || !view.srcObject) return;
        if (!blob?.size) return onError(error);
        onCapture(new File([blob], "found-" + Date.now() + ".jpg", { type: blob.type }));
      }, "image/jpeg", 0.88);
    } catch {
      onError(error);
    }
  }

  return <dialog ref={dialog} className={styles.camera} aria-label="Item camera"
    onCancel={event => { event.preventDefault(); onCancel(); }}
    onTouchStart={event => {
      const point = event.touches[0];
      touch.current = event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null;
    }}
    onTouchCancel={() => { touch.current = null; }}
    onTouchEnd={event => {
      const start = touch.current;
      touch.current = null;
      const point = event.changedTouches[0];
      if (!saving && start && start.y - point.clientY > 65 && Math.abs(start.x - point.clientX) < 90) {
        event.preventDefault();
        onGallery?.();
      }
    }}>
    <div className={styles.viewfinder}>
      <video ref={video} muted playsInline autoPlay aria-label="Live camera preview" />
      {!ready && <p role="status">Opening camera…</p>}
    </div>
    <div className={styles.cameraTop}>
      <button type="button" aria-label="Cancel" onClick={onCancel}><X size={23} aria-hidden /></button>
      {onSkip && <button type="button" onClick={onSkip}>Skip photo</button>}
    </div>
    <div className={styles.controls}>
      {onGallery && <button type="button" aria-label="Gallery" disabled={saving} onClick={onGallery}><Images size={25} aria-hidden /></button>}
      <button type="button" className={styles.shutter} aria-label="Take photo" disabled={!ready || saving} onClick={capture} />
      <button type="button" aria-label="Switch camera" disabled={!ready || saving}
        onClick={() => { setReady(false); setFacing(value => value === "environment" ? "user" : "environment"); }}>
        <SwitchCamera size={26} aria-hidden />
      </button>
      {onGallery && <small className={styles.cameraHint}><ChevronUp size={16} aria-hidden />Swipe up for gallery</small>}
    </div>
  </dialog>;
}
