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
    let instance: any = null;
    setStatus("loading");
    setError(null);
    setTorchOn(false);
    setTorchSupported(false);
    setZoom(null);
    consensusRef.current.reset();

    (async () => {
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

        // Camera list (labels are only available after permission is granted).
        let list: CameraDevice[] = [];
        try {
          list = (await Html5Qrcode.getCameras()) as CameraDevice[];
        } catch (err: any) {
          if (cancelled) return;
          const name = String(err?.name ?? err ?? "");
          setError(/NotAllowed|Permission|denied/i.test(name) ? "permission" : "start");
          setStatus("error");
          return;
        }
        if (cancelled) return;
        if (!list.length) {
          setError("no_camera");
          setStatus("error");
          return;
        }
        setCameras(list);

        const stored = list.find((c) => c.id === cameraId);
        const videoConstraints: MediaTrackConstraints = {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          ...(stored
            ? { deviceId: { exact: stored.id } }
            : { facingMode: { ideal: "environment" } }),
          // Continuous autofocus is critical for close-range linear codes.
          advanced: [{ focusMode: "continuous" } as any],
        };

        const scanner = new Html5Qrcode(elementId, {
          formatsToSupport: formats,
          verbose: false,
          experimentalFeatures: { useBarCodeDetectorIfSupported: true },
        });
        instance = scanner;
        scannerRef.current = scanner;

        await scanner.start(
          stored ? stored.id : { facingMode: "environment" },
          { fps: 15, disableFlip: true, videoConstraints },
          (decoded: string, result: any) => {
            const formatName: string | undefined = result?.result?.format?.formatName;
            const verdict = judgeDecode(decoded, formatName, mode);
            if (!verdict.accept) {
              const now = Date.now();
              if (
                verdict.code !== lastRejectRef.current.code ||
                now - lastRejectRef.current.at > 2500
              ) {
                lastRejectRef.current = { code: verdict.code, at: now };
                onRejectedRef.current?.(verdict);
              }
              return;
            }
            if (consensusRef.current.offer(verdict.code, formatName)) {
              onCodeRef.current(verdict.code, formatName);
            }
          },
          () => undefined,
        );
        if (cancelled) {
          await scanner.stop().catch(() => undefined);
          return;
        }
        setStatus("scanning");

        try {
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
        const name = String(err?.name ?? err ?? "");
        setError(/NotAllowed|Permission|denied/i.test(name) ? "permission" : "start");
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      capabilitiesRef.current = null;
      const s = instance;
      if (scannerRef.current === s) scannerRef.current = null;
      if (s) {
        Promise.resolve()
          .then(() => (s.isScanning ? s.stop() : undefined))
          .catch(() => undefined)
          .finally(() => {
            try {
              s.clear();
            } catch {
              /* container may be gone */
            }
          });
      }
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
