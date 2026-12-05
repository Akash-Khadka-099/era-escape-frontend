import React, {
  forwardRef,
  useRef,
  useCallback,
  useEffect,
  useState,
} from "react";
import { Cache, Viewer } from "@photo-sphere-viewer/core";
import { AutorotatePlugin } from "@photo-sphere-viewer/autorotate-plugin";
import { ReloadOutlined, WarningOutlined, GlobalOutlined } from "@ant-design/icons";
import "@photo-sphere-viewer/core/index.css";
import { buildCorsSafeUploadUrls, buildImageUrl } from "@/utils/helper";

interface Spherical360ViewerProps {
  src: string;
  title?: string;
  defaultYaw?: number;
  defaultPitch?: number;
  onReady?: (instance: Viewer) => void;
}

type ViewerStatus = "loading" | "ready" | "fallback2d" | "error";

const NON_IMAGE_CONTENT_TYPES = [
  "text/html",
  "application/json",
  "text/plain",
  "application/xml",
  "text/xml",
];

const DESKTOP_MAX_TEXTURE_WIDTH = 8192;
const MOBILE_MAX_TEXTURE_WIDTH = 4096;
const AUTOROTATE_START_DELAY_MS = 500;
const AUTOROTATE_SPEED = "1.2rpm";

function toFiniteAngle(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function assignForwardedRef(
  ref: React.ForwardedRef<any>,
  value: Viewer | null,
) {
  if (typeof ref === "function") {
    ref(value);
  } else if (ref && "current" in ref) {
    (ref as React.MutableRefObject<any>).current = value;
  }
}

function detectWebGL2MaxTextureSize(): number {
  if (typeof document === "undefined") return 0;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) return 0;
    const maxSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.width = 0;
    canvas.height = 0;
    return maxSize;
  } catch {
    return 0;
  }
}

function getSafeMaxTextureWidth(gpuMaxSize: number): number {
  const isCompactOrTouch =
    typeof window !== "undefined" &&
    (window.innerWidth <= 768 ||
      Boolean(window.matchMedia?.("(pointer: coarse)").matches));
  const cap = isCompactOrTouch
    ? MOBILE_MAX_TEXTURE_WIDTH
    : DESKTOP_MAX_TEXTURE_WIDTH;
  return Math.min(gpuMaxSize, cap);
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (typeof error === "object" &&
      error !== null &&
      "name" in error &&
      (error as { name?: string }).name === "AbortError")
  );
}

async function fetchBlobWithProgress(
  url: string,
  signal: AbortSignal,
  onProgress: (percent: number | null) => void,
): Promise<Blob> {
  const response = await fetch(url, {
    credentials: "same-origin",
    signal,
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} (${response.statusText || "request failed"})`);
  }

  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  if (NON_IMAGE_CONTENT_TYPES.some((type) => contentType.includes(type))) {
    throw new Error(`Unexpected response content-type "${contentType}"`);
  }

  const contentLengthHeader = response.headers.get("content-length");
  const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;

  if (response.body && Number.isFinite(totalBytes) && totalBytes > 0) {
    try {
      const reader = response.body.getReader();
      const chunks: BlobPart[] = [];
      let receivedBytes = 0;
      let lastReportedPercent = -1;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(new Uint8Array(value));
          receivedBytes += value.byteLength;
          const nextPercent = Math.min(
            99,
            Math.round((receivedBytes / totalBytes) * 100),
          );
          if (nextPercent !== lastReportedPercent) {
            lastReportedPercent = nextPercent;
            onProgress(nextPercent);
          }
        }
      }

      onProgress(100);
      const blob = new Blob(chunks, {
        type: contentType.startsWith("image/") ? contentType : "image/jpeg",
      });
      if (blob.size === 0) {
        throw new Error("Received empty image response");
      }
      return blob;
    } catch (streamErr) {
      if (isAbortError(streamErr)) throw streamErr;
      // Fall through only if stream was not consumed
      if (response.bodyUsed) throw streamErr;
    }
  }

  onProgress(null);
  const blob = await response.blob();
  if (blob.size === 0) {
    throw new Error("Received empty image response");
  }
  return blob;
}

function decodeImageElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const tempUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(tempUrl);
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img);
      } else {
        reject(new Error("Decoded image has zero dimensions"));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(tempUrl);
      reject(new Error("File could not be decoded as a valid image"));
    };
    img.src = tempUrl;
  });
}

async function prepareGpuSafeBlob(
  blob: Blob,
  maxSafeWidth: number,
  onOptimizing: () => void,
): Promise<Blob> {
  let bitmap: ImageBitmap | null = null;
  let fallbackImg: HTMLImageElement | null = null;

  if (typeof createImageBitmap === "function") {
    try {
      bitmap = await createImageBitmap(blob);
    } catch {
      bitmap = null;
    }
  }

  if (!bitmap) {
    fallbackImg = await decodeImageElement(blob);
  }

  const width = bitmap ? bitmap.width : fallbackImg!.naturalWidth;
  const height = bitmap ? bitmap.height : fallbackImg!.naturalHeight;

  if (width <= 0 || height <= 0) {
    bitmap?.close();
    throw new Error("Decoded image has invalid dimensions");
  }

  // Already fits comfortably within safe WebGL texture budget: preserve original untouched.
  if (width <= maxSafeWidth && height <= maxSafeWidth) {
    bitmap?.close();
    return blob;
  }

  onOptimizing();

  const scale = Math.min(maxSafeWidth / width, maxSafeWidth / height);
  const targetWidth = Math.max(2, Math.round(width * scale));
  const aspect = width / height;
  // Normalize near-2:1 equirectangular uploads (CMS accepts 1.95–2.05) to exact 2:1 to avoid seams.
  const targetHeight =
    aspect >= 1.95 && aspect <= 2.05
      ? Math.max(1, Math.round(targetWidth / 2))
      : Math.max(1, Math.round(height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  try {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      bitmap?.close();
      return blob;
    }

    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap ?? fallbackImg!, 0, 0, targetWidth, targetHeight);

    // Release full-resolution decoded bitmap immediately before encoding downscaled output.
    bitmap?.close();
    bitmap = null;

    const resizedBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/jpeg", 0.92);
    });

    return resizedBlob && resizedBlob.size > 0 ? resizedBlob : blob;
  } catch {
    return blob;
  } finally {
    bitmap?.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

function probePlainImage(urls: string[], signal: AbortSignal): Promise<string | null> {
  return new Promise((resolve) => {
    const uniqueUrls = Array.from(new Set(urls.filter(Boolean)));
    if (uniqueUrls.length === 0 || signal.aborted) {
      resolve(null);
      return;
    }

    let settled = false;
    let index = 0;
    let currentImg: HTMLImageElement | null = null;

    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      if (currentImg) {
        currentImg.onload = null;
        currentImg.onerror = null;
      }
      resolve(result);
    };

    const onAbort = () => finish(null);
    signal.addEventListener("abort", onAbort, { once: true });

    const tryNext = () => {
      if (settled || signal.aborted || index >= uniqueUrls.length) {
        finish(null);
        return;
      }
      const candidate = uniqueUrls[index++];
      const img = new Image();
      currentImg = img;
      img.onload = () => {
        if (img.naturalWidth > 0) {
          finish(candidate);
        } else {
          tryNext();
        }
      };
      img.onerror = () => tryNext();
      img.src = candidate;
    };

    tryNext();
  });
}

function releaseManagedBlobUrl(blobUrl: string | null) {
  if (!blobUrl) return;
  try {
    Cache.remove(blobUrl, blobUrl);
  } catch {
    // Ignore cache cleanup failures
  }
  URL.revokeObjectURL(blobUrl);
}

/**
 * 360° Spherical Equirectangular Panorama Viewer built directly on `@photo-sphere-viewer/core`.
 *
 * Key safeguards:
 * - Resolves uploaded assets via same-origin `/uploads/...` first (avoiding cross-origin CORS blocks
 *   when Nginx serves `/uploads` without `Access-Control-Allow-Origin`), then falls back to direct API URL.
 * - Downscales ultra-high-resolution panoramas (e.g. 12000×6000) to safe WebGL texture dimensions
 *   on an HTML `<canvas>` so low-VRAM GPUs, mobile browsers, and browsers without `OffscreenCanvas` do not fail.
 * - Reuses a single `Viewer` instance and cleanly disposes GPU resources, `Cache` entries, blob URLs,
 *   and in-flight fetches on switch/unmount (avoiding WebGL context exhaustion).
 * - Handles `webglcontextlost`, missing WebGL2, and strict cross-origin environments with a Retry control
 *   and an interactive 2D drag-to-pan panorama fallback whenever the image can load via `<img>`.
 */
const Spherical360Viewer = forwardRef<Viewer | null, Spherical360ViewerProps>(
  ({ src, title, defaultYaw = 0, defaultPitch = 0, onReady }, ref) => {
    const stageContainerRef = useRef<HTMLDivElement | null>(null);
    const viewerInstanceRef = useRef<Viewer | null>(null);
    const managedBlobUrlRef = useRef<string | null>(null);
    const autoRotateTimerRef = useRef<number | null>(null);
    const userInteractedRef = useRef(false);
    const isUnmountingRef = useRef(false);
    const onReadyRef = useRef(onReady);
    const forwardedRef = useRef(ref);
    const fallbackScrollRef = useRef<HTMLDivElement | null>(null);
    const dragStateRef = useRef<{
      active: boolean;
      startX: number;
      startScrollLeft: number;
    }>({ active: false, startX: 0, startScrollLeft: 0 });
    const contextCleanupRef = useRef<(() => void) | null>(null);

    const [status, setStatus] = useState<ViewerStatus>("loading");
    const [progress, setProgress] = useState<number | null>(0);
    const [stageText, setStageText] = useState("Loading 360° panorama...");
    const [errorMessage, setErrorMessage] = useState("");
    const [fallbackReason, setFallbackReason] = useState("");
    const [fallbackImgSrc, setFallbackImgSrc] = useState("");
    const [retryToken, setRetryToken] = useState(0);

    onReadyRef.current = onReady;
    forwardedRef.current = ref;

    const clearAutoRotateTimer = useCallback(() => {
      if (autoRotateTimerRef.current !== null) {
        window.clearTimeout(autoRotateTimerRef.current);
        autoRotateTimerRef.current = null;
      }
    }, []);

    // Stop auto-rotation immediately when the user manually interacts (even during initial delay)
    const stopAutoRotate = useCallback(() => {
      userInteractedRef.current = true;
      clearAutoRotateTimer();
      const viewer = viewerInstanceRef.current;
      if (!viewer) return;
      try {
        const autorotate = viewer.getPlugin<AutorotatePlugin>(AutorotatePlugin);
        if (autorotate) {
          autorotate.stop();
          (autorotate as any).disableOnIdle?.();
        }
      } catch {
        // Ignore if already stopped or disposed
      }
    }, [clearAutoRotateTimer]);

    const destroyViewer = useCallback(() => {
      clearAutoRotateTimer();
      contextCleanupRef.current?.();
      contextCleanupRef.current = null;

      const viewer = viewerInstanceRef.current;
      viewerInstanceRef.current = null;
      assignForwardedRef(forwardedRef.current, null);

      if (viewer) {
        const glRenderer = (viewer as any).renderer?.renderer;
        try {
          viewer.destroy();
        } catch {
          // Ignore disposal errors on already-torn-down DOM
        }
        try {
          glRenderer?.forceContextLoss?.();
        } catch {
          // Ignore context loss errors
        }
      }

      releaseManagedBlobUrl(managedBlobUrlRef.current);
      managedBlobUrlRef.current = null;
    }, [clearAutoRotateTimer]);

    // Sync forwarded ref if parent swaps it while viewer is alive
    useEffect(() => {
      if (viewerInstanceRef.current) {
        assignForwardedRef(ref, viewerInstanceRef.current);
      }
    }, [ref]);

    // Destroy WebGL viewer and release resources strictly on unmount
    useEffect(() => {
      isUnmountingRef.current = false;
      return () => {
        isUnmountingRef.current = true;
        destroyViewer();
      };
    }, [destroyViewer]);

    // Load & display panorama whenever `src` or `retryToken` changes
    useEffect(() => {
      const safeYaw = toFiniteAngle(defaultYaw);
      const safePitch = toFiniteAngle(defaultPitch);

      if (!src || !src.trim()) {
        setStatus("error");
        setErrorMessage("No 360° panorama image URL was provided for this stop.");
        setFallbackImgSrc("");
        return;
      }

      const abortController = new AbortController();
      const { signal } = abortController;
      let cancelled = false;

      userInteractedRef.current = false;
      clearAutoRotateTimer();

      // Pause any active autorotation on existing viewer while loading next panorama
      try {
        viewerInstanceRef.current
          ?.getPlugin<AutorotatePlugin>(AutorotatePlugin)
          ?.stop();
      } catch {
        // Ignore
      }

      setStatus("loading");
      setProgress(0);
      setStageText("Loading 360° panorama...");
      setErrorMessage("");
      setFallbackReason("");
      setFallbackImgSrc("");

      const run = async () => {
        const directFallbackUrl = buildImageUrl(src);
        const candidates = buildCorsSafeUploadUrls(src);

        const gpuMaxTextureSize = detectWebGL2MaxTextureSize();
        if (gpuMaxTextureSize <= 0) {
          console.error(
            "[Spherical360Viewer] WebGL 2 is not available; attempting 2D panorama fallback.",
          );
          const reachableImg = await probePlainImage(
            [...candidates, directFallbackUrl, src],
            signal,
          );
          if (cancelled || signal.aborted) return;
          if (reachableImg) {
            setFallbackImgSrc(reachableImg);
            setFallbackReason(
              "2D panorama preview (WebGL 2 is unavailable in this browser)",
            );
            setStatus("fallback2d");
          } else {
            setErrorMessage(
              "WebGL 2 is unavailable in this browser and the panorama image could not be loaded.",
            );
            setStatus("error");
          }
          return;
        }

        const maxSafeWidth = getSafeMaxTextureWidth(gpuMaxTextureSize);
        let preparedBlob: Blob | null = null;
        let sawNetworkOrCorsFailure = false;
        const attemptErrors: string[] = [];

        for (let i = 0; i < candidates.length; i++) {
          const candidateUrl = candidates[i];
          if (cancelled || signal.aborted) return;

          try {
            setProgress(0);
            setStageText("Loading 360° panorama...");
            const fetchedBlob = await fetchBlobWithProgress(
              candidateUrl,
              signal,
              (pct) => {
                if (!cancelled && !signal.aborted) {
                  setProgress(pct);
                }
              },
            );

            if (cancelled || signal.aborted) return;

            setProgress(null);
            setStageText("Preparing spherical view...");
            preparedBlob = await prepareGpuSafeBlob(
              fetchedBlob,
              maxSafeWidth,
              () => {
                if (!cancelled && !signal.aborted) {
                  setStageText("Optimizing high-resolution 360° image...");
                }
              },
            );
            break;
          } catch (err) {
            if (isAbortError(err) || cancelled || signal.aborted) {
              return;
            }
            if (err instanceof TypeError) {
              sawNetworkOrCorsFailure = true;
            }
            const detail = err instanceof Error ? err.message : String(err);
            attemptErrors.push(`${candidateUrl} -> ${detail}`);
          }
        }

        if (cancelled || signal.aborted) return;

        if (!preparedBlob) {
          console.error(
            "[Spherical360Viewer] Failed to load 360° panorama for WebGL rendering.",
            { src, candidates, attempts: attemptErrors },
          );

          // If WebGL fetch failed (commonly missing CORS headers on cross-origin `/uploads`),
          // check if the browser can still display the panorama via a standard `<img>`.
          const reachableImg = await probePlainImage(
            [directFallbackUrl, ...candidates, src],
            signal,
          );
          if (cancelled || signal.aborted) return;

          if (reachableImg) {
            setFallbackImgSrc(reachableImg);
            setFallbackReason(
              sawNetworkOrCorsFailure
                ? "2D panorama preview (server missing CORS header for 3D WebGL view)"
                : "2D panorama preview (interactive 3D view unavailable)",
            );
            setStatus("fallback2d");
          } else {
            setErrorMessage(
              "Unable to load this 360° panorama. Please check your connection and try again.",
            );
            setStatus("error");
          }
          return;
        }

        const nextBlobUrl = URL.createObjectURL(preparedBlob);
        if (cancelled || signal.aborted) {
          URL.revokeObjectURL(nextBlobUrl);
          return;
        }

        const container = stageContainerRef.current;
        if (!container) {
          URL.revokeObjectURL(nextBlobUrl);
          return;
        }

        try {
          setStageText("Rendering spherical view...");
          let viewer = viewerInstanceRef.current;

          if (!viewer) {
            viewer = new Viewer({
              container,
              navbar: false,
              canvasBackground: "#020617",
              defaultYaw: safeYaw,
              defaultPitch: safePitch,
              defaultZoomLvl: 50,
              minFov: 30,
              maxFov: 90,
              moveSpeed: 1,
              zoomSpeed: 1,
              moveInertia: true,
              mousewheel: true,
              mousemove: true,
              keyboard: false,
              plugins: [
                [
                  AutorotatePlugin,
                  {
                    autostartDelay: null,
                    autostartOnIdle: false,
                    autorotateSpeed: AUTOROTATE_SPEED,
                    autorotatePitch: safePitch,
                  },
                ],
              ],
            });

            const domCanvas: HTMLCanvasElement | undefined = (viewer as any)
              .renderer?.renderer?.domElement;

            if (domCanvas) {
              const handleContextLost = (event: Event) => {
                event.preventDefault();
                if (isUnmountingRef.current) return;
                console.error("[Spherical360Viewer] WebGL context lost.");
                setErrorMessage(
                  "Graphics context was interrupted while rendering the 360° view.",
                );
                setStatus("error");
              };
              const handleContextRestored = () => {
                if (isUnmountingRef.current) return;
                setRetryToken((prev) => prev + 1);
              };

              domCanvas.addEventListener("webglcontextlost", handleContextLost);
              domCanvas.addEventListener(
                "webglcontextrestored",
                handleContextRestored,
              );
              contextCleanupRef.current = () => {
                domCanvas.removeEventListener(
                  "webglcontextlost",
                  handleContextLost,
                );
                domCanvas.removeEventListener(
                  "webglcontextrestored",
                  handleContextRestored,
                );
              };
            }

            viewerInstanceRef.current = viewer;
            assignForwardedRef(forwardedRef.current, viewer);
          }

          const autorotate = viewer.getPlugin<AutorotatePlugin>(AutorotatePlugin);
          autorotate?.setOption?.("autorotatePitch", safePitch);

          await viewer.setPanorama(nextBlobUrl, {
            showLoader: false,
            transition: false,
            position: { yaw: safeYaw, pitch: safePitch },
            zoom: 50,
            sphereCorrection: { pan: 0, tilt: 0, roll: 0 },
          });

          if (cancelled || signal.aborted) {
            releaseManagedBlobUrl(nextBlobUrl);
            return;
          }

          const previousBlobUrl = managedBlobUrlRef.current;
          managedBlobUrlRef.current = nextBlobUrl;
          if (previousBlobUrl && previousBlobUrl !== nextBlobUrl) {
            releaseManagedBlobUrl(previousBlobUrl);
          }

          viewer.autoSize();
          setStatus("ready");
          onReadyRef.current?.(viewer);

          if (!userInteractedRef.current && autorotate) {
            autoRotateTimerRef.current = window.setTimeout(() => {
              autoRotateTimerRef.current = null;
              if (
                !cancelled &&
                !isUnmountingRef.current &&
                !userInteractedRef.current
              ) {
                try {
                  autorotate.start();
                } catch {
                  // Ignore if viewer was disposed
                }
              }
            }, AUTOROTATE_START_DELAY_MS);
          }
        } catch (renderErr) {
          releaseManagedBlobUrl(nextBlobUrl);
          if (isAbortError(renderErr) || cancelled || signal.aborted) {
            return;
          }
          console.error(
            "[Spherical360Viewer] WebGL panorama rendering failed:",
            renderErr,
          );
          destroyViewer();

          const reachableImg = await probePlainImage(
            [directFallbackUrl, ...candidates, src],
            signal,
          );
          if (cancelled || signal.aborted) return;

          if (reachableImg) {
            setFallbackImgSrc(reachableImg);
            setFallbackReason(
              "2D panorama preview (WebGL rendering failed on this device)",
            );
            setStatus("fallback2d");
          } else {
            setErrorMessage(
              "Failed to render this 360° panorama. Click Retry to try again.",
            );
            setStatus("error");
          }
        }
      };

      run();

      return () => {
        cancelled = true;
        abortController.abort();
        clearAutoRotateTimer();
      };
    }, [src, defaultYaw, defaultPitch, retryToken, clearAutoRotateTimer, destroyViewer]);

    const handleRetry = useCallback(() => {
      destroyViewer();
      setRetryToken((prev) => prev + 1);
    }, [destroyViewer]);

    const handleFallbackImgLoad = useCallback(() => {
      const scroller = fallbackScrollRef.current;
      if (!scroller) return;
      scroller.scrollLeft = Math.max(
        0,
        (scroller.scrollWidth - scroller.clientWidth) / 2,
      );
    }, []);

    const handleFallbackPointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const scroller = fallbackScrollRef.current;
        if (!scroller) return;
        dragStateRef.current = {
          active: true,
          startX: e.clientX,
          startScrollLeft: scroller.scrollLeft,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      [],
    );

    const handleFallbackPointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (!dragStateRef.current.active || !fallbackScrollRef.current) return;
        const deltaX = e.clientX - dragStateRef.current.startX;
        fallbackScrollRef.current.scrollLeft =
          dragStateRef.current.startScrollLeft - deltaX;
      },
      [],
    );

    const handleFallbackPointerUp = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (!dragStateRef.current.active) return;
        dragStateRef.current.active = false;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      },
      [],
    );

    return (
      <div
        className="vt-psv-wrapper"
        onPointerDown={stopAutoRotate}
        onTouchStart={stopAutoRotate}
        onWheel={stopAutoRotate}
        aria-label={title ? `360 degree view of ${title}` : "360 degree panorama viewer"}
      >
        <div
          ref={stageContainerRef}
          className="vt-psv-stage"
          style={{
            visibility: status === "ready" ? "visible" : "hidden",
          }}
        />

        {status === "loading" && (
          <div className="vt-psv-overlay" role="status" aria-live="polite">
            <div className="vt-psv-loader-ring">
              <GlobalOutlined className="vt-psv-loader-icon" />
            </div>
            <p className="vt-psv-overlay-title">{stageText}</p>
            <div className="vt-psv-progress-track">
              <div
                className={`vt-psv-progress-fill ${
                  progress === null ? "indeterminate" : ""
                }`}
                style={
                  progress !== null ? { width: `${progress}%` } : undefined
                }
              />
            </div>
            {progress !== null && (
              <span className="vt-psv-overlay-subtitle">{progress}%</span>
            )}
          </div>
        )}

        {status === "fallback2d" && fallbackImgSrc && (
          <div className="vt-psv-fallback-wrap">
            <div
              ref={fallbackScrollRef}
              className="vt-psv-fallback-scroller"
              onPointerDown={handleFallbackPointerDown}
              onPointerMove={handleFallbackPointerMove}
              onPointerUp={handleFallbackPointerUp}
              onPointerCancel={handleFallbackPointerUp}
            >
              <img
                src={fallbackImgSrc}
                alt={title || "360 degree panorama preview"}
                className="vt-psv-fallback-img"
                draggable={false}
                onLoad={handleFallbackImgLoad}
                onError={() => {
                  setFallbackImgSrc("");
                  setErrorMessage("Unable to load this 360° panorama image.");
                  setStatus("error");
                }}
              />
            </div>
            <div className="vt-psv-fallback-banner" role="status">
              <WarningOutlined style={{ color: "#fbbf24" }} />
              <span>{fallbackReason} • Drag to pan</span>
              <button
                type="button"
                className="vt-psv-retry-pill"
                onClick={handleRetry}
              >
                <ReloadOutlined /> Retry 3D
              </button>
            </div>
          </div>
        )}

        {status === "error" && (
          <div className="vt-psv-overlay" role="alert">
            <WarningOutlined className="vt-psv-error-icon" />
            <p className="vt-psv-overlay-title">360° Panorama Unavailable</p>
            <span className="vt-psv-overlay-subtitle">{errorMessage}</span>
            <button
              type="button"
              className="vt-psv-retry-btn"
              onClick={handleRetry}
            >
              <ReloadOutlined /> Retry Loading
            </button>
          </div>
        )}
      </div>
    );
  },
);

Spherical360Viewer.displayName = "Spherical360Viewer";

export default React.memo(Spherical360Viewer);
