import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Camera, Images, X } from "lucide-react";
import styles from "./found-report.module.css";

interface CameraProps {
  onCapture: (photo: File) => void;
  onCancel: () => void;
  onGallery?: () => void;
  onError: (message: string) => void;
}

const unavailable = "Camera unavailable. Choose a photo or continue without one.";

// Only mounted after an explicit camera action, never by a link or draft restore.
export function FoundCamera({ onCapture, onCancel, onError, onGallery }: CameraProps) {
  const video = useRef<HTMLVideoElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const failed = useEffectEvent(onError);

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
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1600 }, height: { ideal: 1200 } },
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
  }, []);

  function capture() {
    const view = video.current;
    if (!view || !ready || saving) return;
    setSaving(true);
    const error = "Couldn’t capture a clear photo. Try again or choose a photo.";
    try {
      const scale = Math.min(1, 1800 / Math.max(view.videoWidth, view.videoHeight));
      const frame = document.createElement("canvas");
      frame.width = Math.round(view.videoWidth * scale);
      frame.height = Math.round(view.videoHeight * scale);
      const context = frame.getContext("2d", { alpha: false });
      if (!context || !frame.width || !frame.height) return onError(error);
      context.drawImage(view, 0, 0, frame.width, frame.height);
      frame.toBlob(blob => {
        if (video.current !== view || !view.srcObject) return;
        if (!blob?.size) return onError(error);
        onCapture(new File([blob], "found-" + Date.now() + ".jpg", { type: blob.type }));
      }, "image/jpeg", 0.88);
    } catch {
      onError(error);
    }
  }

  return <div className={styles.camera}>
    <div className={styles.viewfinder} onTouchStart={event => { const p = event.touches[0]; touch.current = { x: p.clientX, y: p.clientY }; }}
      onTouchEnd={event => { const start = touch.current; touch.current = null; const p = event.changedTouches[0];
        if (start && start.y - p.clientY > 65 && Math.abs(start.x - p.clientX) < 90) onGallery?.(); }}>
      <video ref={video} muted playsInline autoPlay aria-label="Live camera preview" />
      {!ready && <p role="status">Opening camera…</p>}
    </div>
    <div className={styles.controls}>
      <button type="button" onClick={onCancel}><X size={18} aria-hidden /> Cancel</button>
      <button type="button" className={styles.shutter} aria-label="Take photo" disabled={!ready || saving} onClick={capture}>
        <Camera aria-hidden size={26} />
      </button>
      {onGallery && <button type="button" onClick={onGallery}><Images size={19} aria-hidden /> Gallery</button>}
    </div>
    {onGallery && <small className={styles.cameraHint}>Swipe up on the preview to choose from your gallery.</small>}
  </div>;
}
