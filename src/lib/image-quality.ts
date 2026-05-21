// Client-side image quality validation for AI analysis input.
// Checks brightness, blur (Laplacian variance), and face presence/framing.
// Falls back gracefully if FaceDetector API is unavailable.

export type QualityRating = "good" | "acceptable" | "poor";

export interface QualityIssue {
  code:
    | "too_dark"
    | "too_bright"
    | "blurry"
    | "no_face"
    | "face_too_small"
    | "face_off_center";
  severity: "warn" | "fail";
}

export interface QualityReport {
  rating: QualityRating;
  brightness: number; // 0..255
  sharpness: number; // laplacian variance
  faceDetected: boolean;
  faceCoverage: number; // 0..1 face area / image area
  faceCentered: boolean;
  issues: QualityIssue[];
  faceDetectionAvailable: boolean;
}

const TARGET_SIZE = 320; // downscale for fast analysis

export async function analyzeImageQuality(file: Blob): Promise<QualityReport> {
  const bitmap = await loadBitmap(file);
  const { canvas, ctx, scale } = drawScaled(bitmap, TARGET_SIZE);
  const w = canvas.width;
  const h = canvas.height;
  const img = ctx.getImageData(0, 0, w, h);

  const brightness = computeBrightness(img.data);
  const sharpness = computeLaplacianVariance(img.data, w, h);

  let faceDetected = false;
  let faceCoverage = 0;
  let faceCentered = false;
  let faceDetectionAvailable = false;

  const FD = (globalThis as unknown as { FaceDetector?: new (o?: unknown) => { detect: (s: unknown) => Promise<Array<{ boundingBox: DOMRectReadOnly }>> } }).FaceDetector;
  if (FD) {
    faceDetectionAvailable = true;
    try {
      const detector = new FD({ fastMode: true, maxDetectedFaces: 3 });
      const faces = await detector.detect(bitmap);
      if (faces.length > 0) {
        // Pick largest face
        const f = faces.reduce((a, b) =>
          a.boundingBox.width * a.boundingBox.height >
          b.boundingBox.width * b.boundingBox.height
            ? a
            : b
        );
        // FaceDetector returns coords in source image space; normalize.
        const srcW = bitmap.width;
        const srcH = bitmap.height;
        const fb = f.boundingBox;
        faceDetected = true;
        faceCoverage = (fb.width * fb.height) / (srcW * srcH);
        const cx = (fb.x + fb.width / 2) / srcW;
        const cy = (fb.y + fb.height / 2) / srcH;
        faceCentered = Math.abs(cx - 0.5) < 0.2 && Math.abs(cy - 0.5) < 0.25;
      }
    } catch {
      faceDetectionAvailable = false;
    }
  }

  void scale;
  bitmap.close?.();

  const issues: QualityIssue[] = [];
  if (brightness < 55) issues.push({ code: "too_dark", severity: "fail" });
  else if (brightness < 75) issues.push({ code: "too_dark", severity: "warn" });
  if (brightness > 220) issues.push({ code: "too_bright", severity: "fail" });
  else if (brightness > 200) issues.push({ code: "too_bright", severity: "warn" });

  if (sharpness < 60) issues.push({ code: "blurry", severity: "fail" });
  else if (sharpness < 120) issues.push({ code: "blurry", severity: "warn" });

  if (faceDetectionAvailable) {
    if (!faceDetected) issues.push({ code: "no_face", severity: "fail" });
    else {
      if (faceCoverage < 0.04) issues.push({ code: "face_too_small", severity: "fail" });
      else if (faceCoverage < 0.08) issues.push({ code: "face_too_small", severity: "warn" });
      if (!faceCentered) issues.push({ code: "face_off_center", severity: "warn" });
    }
  }

  const failCount = issues.filter((i) => i.severity === "fail").length;
  const warnCount = issues.filter((i) => i.severity === "warn").length;
  let rating: QualityRating;
  if (failCount > 0) rating = "poor";
  else if (warnCount > 0) rating = "acceptable";
  else rating = "good";

  return {
    rating,
    brightness,
    sharpness,
    faceDetected,
    faceCoverage,
    faceCentered,
    issues,
    faceDetectionAvailable,
  };
}

async function loadBitmap(file: Blob): Promise<ImageBitmap> {
  if ("createImageBitmap" in globalThis) {
    return await createImageBitmap(file);
  }
  // Fallback via HTMLImageElement
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    return (await createImageBitmap(img)) as ImageBitmap;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function drawScaled(bitmap: ImageBitmap, target: number) {
  const ratio = Math.min(1, target / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * ratio));
  const h = Math.max(1, Math.round(bitmap.height * ratio));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, w, h);
  return { canvas, ctx, scale: ratio };
}

function computeBrightness(data: Uint8ClampedArray): number {
  let sum = 0;
  let count = 0;
  // Sample every 4th pixel for speed
  for (let i = 0; i < data.length; i += 16) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    // Perceived luminance
    sum += 0.299 * r + 0.587 * g + 0.114 * b;
    count++;
  }
  return sum / Math.max(1, count);
}

// Approximate Laplacian variance for sharpness/blur detection.
function computeLaplacianVariance(data: Uint8ClampedArray, w: number, h: number): number {
  // Convert to grayscale buffer
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    gray[i] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  }
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap =
        -4 * gray[i] +
        gray[i - 1] +
        gray[i + 1] +
        gray[i - w] +
        gray[i + w];
      sum += lap;
      sumSq += lap * lap;
      n++;
    }
  }
  const mean = sum / n;
  return sumSq / n - mean * mean;
}
