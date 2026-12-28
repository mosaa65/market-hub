import { useCallback, useEffect, useRef, useState } from "react";
import {
  judgeDecode,
  PRODUCT_SYMBOLOGIES,
  ScanConsensus,
  type ScanMode,
  type ScanVerdict,
} from "@/lib/barcode/symbology";

/**
 * Camera barcode engine (html5-qrcode / ZXing, with the native BarcodeDetector
 * when the browser has one).
 *
 * Differences from the old scanner, which caused the reported failures:
 *  - Full-frame decoding (no `qrbox`): the old 230px crop box shaded the view
 *    and cut long EAN codes, so linear barcodes were rarely read.
 *  - Product mode only enables linear retail symbologies, so a marketing QR on
 *    the same pack can no longer return the brand's website.
 *  - EAN/UPC check digits are validated and other codes need two identical reads.
 *  - Asks for HD + continuous autofocus, and exposes torch/zoom when supported.
 */

export type CameraStatus = "idle" | "loading" | "scanning" | "error";

export interface CameraDevice {
  id: string;
  label: string;
}

export interface UseCameraBarcodeOptions {
  /** DOM id of the element html5-qrcode renders the video into. */
  elementId: string;
  active: boolean;
  mode?: ScanMode;
  /** Called once per accepted code (after validation + consensus). */
  onCode: (code: string, format: string | undefined) => void;
  /** Called for reads rejected by validation (URL, checksum…). */
  onRejected?: (verdict: ScanVerdict) => void;
}

const CAMERA_KEY = "barcode_camera_device_id";
/** مهلة بدء الكاميرا: إن لم يصل أول إطار نجرّب قيوداً أبسط بدل التعليق. */
const START_TIMEOUT_MS = 9000;

function isPermissionError(err: unknown): boolean {
  const text = String((err as any)?.name ?? "") + " " + String((err as any)?.message ?? err ?? "");
  return /NotAllowed|Permission|denied|SecurityError/i.test(text);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("StartTimeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function videoOf(elementId: string): HTMLVideoElement | null {
  if (typeof document === "undefined") return null;
  return document.getElementById(elementId)?.querySelector("video") ?? null;
}

/** يوقف أي بث متبقٍ في الحاوية ويفرغها (لا يُترك ضوء الكاميرا مشتعلاً). */
function clearContainer(elementId: string) {
  const el = typeof document === "undefined" ? null : document.getElementById(elementId);
  if (!el) return;
  el.querySelectorAll("video").forEach((video) => {
    const stream = video.srcObject as MediaStream | null;
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  });
  el.replaceChildren();
}

/**
 * html5-qrcode يضع خاصية muted كنص فقط ولا يلتقط رفض play()، فيبقى الفيديو على
 * iOS/بعض متصفحات أندرويد متوقفاً على مستطيل أسود. نثبّت muted/playsInline ونعيد
 * التشغيل، ثم ننتظر أبعاد إطار حقيقية.
 */
async function ensureVideoPlaying(elementId: string): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    const video = videoOf(elementId);
    if (video) {
      video.muted = true;
      video.playsInline = true;
      video.setAttribute("playsinline", "true");
      video.setAttribute("autoplay", "true");
      if (video.paused) await video.play().catch(() => undefined);
      if (video.videoWidth > 0 && video.readyState >= 2) return true;
    }
    await sleep(150);
  }
  return false;
}

async function stopScanner(scanner: any, start: Promise<unknown> | null, elementId: string) {
  if (start) await withTimeout(start, START_TIMEOUT_MS).catch(() => undefined);
  try {
    if (scanner?.isScanning) await scanner.stop();
  } catch {
    /* already stopped */
  }
  try {
    scanner?.clear();
  } catch {
    /* container may be gone */
  }
  clearContainer(elementId);
}

async function hasAnyVideoInput(): Promise<boolean> {
  try {
    if (!navigator.mediaDevices?.enumerateDevices) return true;
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.some((d) => d.kind === "videoinput");
  } catch {
    return true;
  }
}

export function useCameraBarcode({
  elementId,
  active,
  mode = "product",
  onCode,
  onRejected,
}: UseCameraBarcodeOptions) {
  const [status, setStatus] = useState<CameraStatus>("idle");
  const [error, setError] = useState<"permission" | "no_camera" | "start" | null>(null);
  const [cameras, setCameras] = useState<CameraDevice[]>([]);
  const [cameraId, setCameraIdState] = useState<string>(() =>
    typeof window === "undefined" ? "" : localStorage.getItem(CAMERA_KEY) || "",
  );
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoom, setZoom] = useState<{
    min: number;
    max: number;
    step: number;
    value: number;
  } | null>(null);
  const [restartKey, setRestartKey] = useState(0);

  const scannerRef = useRef<any>(null);
  const capabilitiesRef = useRef<any>(null);
  const consensusRef = useRef(new ScanConsensus());
  const onCodeRef = useRef(onCode);
  const onRejectedRef = useRef(onRejected);
  onCodeRef.current = onCode;
  onRejectedRef.current = onRejected;
  const lastRejectRef = useRef({ code: "", at: 0 });
  const stopChainRef = useRef<Promise<void>>(Promise.resolve());

  const setCameraId = useCallback((id: string) => {
    setCameraIdState(id);
    if (typeof window !== "undefined") localStorage.setItem(CAMERA_KEY, id);
  }, []);

  const retry = useCallback(() => setRestartKey((k) => k + 1), []);

  useEffect(() => {
    if (!active) {
      setStatus("idle");
      return;
    }
    let cancelled = false;
    /** المحاولة الجارية: تُنتظر قبل الإيقاف حتى لا يبقى بث كاميرا يتيم. */
    let current: { scanner: any; start: Promise<unknown> | null } | null = null;
    setStatus("loading");
    setError(null);
    setTorchOn(false);
    setTorchSupported(false);
    setZoom(null);
    consensusRef.current.reset();

    const onDecoded = (decoded: string, result: any) => {
      const formatName: string | undefined = result?.result?.format?.formatName;
      const verdict = judgeDecode(decoded, formatName, mode);
      if (!verdict.accept) {
        const now = Date.now();
        if (verdict.code !== lastRejectRef.current.code || now - lastRejectRef.current.at > 2500) {
          lastRejectRef.current = { code: verdict.code, at: now };
          onRejectedRef.current?.(verdict);
        }
        return;
      }
      if (consensusRef.current.offer(verdict.code, formatName)) {
        onCodeRef.current(verdict.code, formatName);
      }
    };

    (async () => {
      // تشغيلة سابقة (تبديل كاميرا/إعادة محاولة/إعادة فتح سريعة) يجب أن تُطفأ وتُمسح
      // حاويتها **قبل** أن نُدرج فيديو جديداً؛ وإلا يمسح clear() المتأخر الفيديو
      // الجديد فتبقى الشاشة سوداء.
      await stopChainRef.current;
      if (cancelled) return;
      try {
        const mod = await import("html5-qrcode");
        if (cancelled) return;
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = mod as any;

        const formats =
          mode === "product"
            ? PRODUCT_SYMBOLOGIES.map((name) => Html5QrcodeSupportedFormats[name]).filter(
                (v: unknown) => v !== undefined,
              )
            : Object.values(Html5QrcodeSupportedFormats).filter((v) => typeof v === "number");

        // قائمة الكاميرات (الأسماء لا تظهر إلا بعد الإذن). فشلها لغير الإذن لا يمنع
        // التشغيل بالكاميرا الخلفية الافتراضية.
        let list: CameraDevice[] = [];
        try {
          list = ((await Html5Qrcode.getCameras()) as CameraDevice[]) ?? [];
        } catch (err: any) {
          if (cancelled) return;
          if (isPermissionError(err)) {
            setError("permission");
            setStatus("error");
            return;
          }
        }
        if (cancelled) return;
        if (!list.length && !(await hasAnyVideoInput())) {
          setError("no_camera");
          setStatus("error");
          return;
        }
        setCameras(list);

        const stored = list.find((c) => c.id === cameraId);
        // المحاولات من الأدق إلى الأبسط: كاميرا محفوظة قد تكون فُصلت أو تغيّر معرّفها
        // (سفاري يغيّره بين الجلسات)، وبعض الأجهزة ترفض قيود الدقة/التركيز.
        const attempts: Array<{ source: any; constraints?: MediaTrackConstraints }> = [];
        if (stored) {
          attempts.push({
            source: stored.id,
            constraints: {
              deviceId: { exact: stored.id },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              advanced: [{ focusMode: "continuous" } as any],
            },
          });
        }
        attempts.push({
          source: { facingMode: "environment" },
          constraints: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            advanced: [{ focusMode: "continuous" } as any],
          },
        });
        attempts.push({ source: { facingMode: "environment" } });
        if (list[0]) attempts.push({ source: list[0].id });

        let lastError: unknown = null;
        let started = false;
        for (const attempt of attempts) {
          if (cancelled) return;
          clearContainer(elementId);
          const scanner = new Html5Qrcode(elementId, {
            formatsToSupport: formats,
            verbose: false,
            experimentalFeatures: { useBarCodeDetectorIfSupported: true },
          });
          const start = scanner.start(
            attempt.source,
            {
              fps: 15,
              disableFlip: true,
              ...(attempt.constraints ? { videoConstraints: attempt.constraints } : {}),
            },
            onDecoded,
            () => undefined,
          );
          current = { scanner, start };
          scannerRef.current = scanner;
          try {
            await withTimeout(start, START_TIMEOUT_MS);
            if (cancelled) return;
            // البث بدأ؛ نتأكد أن الفيديو يعرض إطارات فعلاً لا مستطيلاً أسود.
            if (!(await ensureVideoPlaying(elementId))) {
              throw new Error("NoFrames");
            }
            if (cancelled) return;
            started = true;
            break;
          } catch (err) {
            lastError = err;
            await stopScanner(scanner, start, elementId);
            if (scannerRef.current === scanner) scannerRef.current = null;
            current = null;
            if (cancelled) return;
            if (isPermissionError(err)) break;
            if (attempt === attempts[0] && stored) {
              // الكاميرا المحفوظة لم تعد صالحة: ننساها ونعود للخلفية الافتراضية.
              if (typeof window !== "undefined") localStorage.removeItem(CAMERA_KEY);
            }
          }
        }

        if (!started) {
          if (cancelled) return;
          setError(isPermissionError(lastError) ? "permission" : "start");
          setStatus("error");
          return;
        }
        setStatus("scanning");

        try {
          const scanner = current!.scanner;
          const caps = scanner.getRunningTrackCameraCapabilities();
          capabilitiesRef.current = caps;
          const torch = caps.torchFeature();
          setTorchSupported(Boolean(torch?.isSupported()));
          const z = caps.zoomFeature();
          if (z?.isSupported()) {
            const min = Number(z.min()) || 1;
            const max = Number(z.max()) || 1;
            if (max > min) {
              setZoom({ min, max, step: Number(z.step()) || 0.1, value: Number(z.value()) || min });
            }
          }
        } catch {
          /* capabilities are optional */
        }
      } catch (err: any) {
        if (cancelled) return;
        setError(isPermissionError(err) ? "permission" : "start");
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      capabilitiesRef.current = null;
      const run = current;
      current = null;
      if (run && scannerRef.current === run.scanner) scannerRef.current = null;
      // سلسلة إيقاف: التشغيلة التالية تنتظرها قبل أن تبدأ.
      const previous = stopChainRef.current;
      stopChainRef.current = previous.then(() =>
        run ? stopScanner(run.scanner, run.start, elementId) : undefined,
      );
    };
    // cameraId is read at start; switching cameras restarts via restartKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, elementId, mode, restartKey]);

  const switchCamera = useCallback(() => {
    if (cameras.length < 2) return;
    const index = cameras.findIndex((c) => c.id === cameraId);
    const next = cameras[(index + 1) % cameras.length];
    setCameraId(next.id);
    setRestartKey((k) => k + 1);
  }, [cameraId, cameras, setCameraId]);

  const selectCamera = useCallback(
    (id: string) => {
      setCameraId(id);
      setRestartKey((k) => k + 1);
    },
    [setCameraId],
  );

  const toggleTorch = useCallback(async () => {
    const caps = capabilitiesRef.current;
    if (!caps) return;
    try {
      const next = !torchOn;
      await caps.torchFeature().apply(next);
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  }, [torchOn]);

  const applyZoom = useCallback(async (value: number) => {
    const caps = capabilitiesRef.current;
    if (!caps) return;
    try {
      await caps.zoomFeature().apply(value);
      setZoom((z) => (z ? { ...z, value } : z));
    } catch {
      /* ignore */
    }
  }, []);

  /** Pauses decoding without releasing the camera (e.g. while a dialog shows). */
  const pause = useCallback((paused: boolean) => {
    const s = scannerRef.current;
    if (!s) return;
    try {
      if (paused) s.pause(true);
      else s.resume();
    } catch {
      /* ignore */
    }
  }, []);

  return {
    status,
    error,
    cameras,
    cameraId,
    switchCamera,
    selectCamera,
    torchSupported,
    torchOn,
    toggleTorch,
    zoom,
    applyZoom,
    retry,
    pause,
  };
}
