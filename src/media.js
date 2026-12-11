// الصور والفويس مع الطلب: الضغط والتسجيل بيحصلوا في المتصفح قبل الرفع.
// السبب: المساحة المجانية 1 جيجا، وصورة موبايل خام بتبقى 3-5 ميجا،
// بعد الضغط بتبقى حوالي 150-250 كيلو، وده اللي بيخلي المخزن يكفي سنين.

export const MEDIA = {
  MAX_IMAGES: 3,            // أقصى عدد صور للطلب (نفس الرقم في قاعدة البيانات)
  MAX_IMAGE_EDGE: 1280,     // أقصى بُعد للصورة بعد الضغط
  JPEG_QUALITY: 0.7,        // جودة الضغط
  MAX_BYTES: 3 * 1024 * 1024, // أقصى حجم للملف الواحد
  MAX_VOICE_MS: 60000,      // أقصى مدة للتسجيل: دقيقة
};

// يقرأ الصورة كـ bitmap (أسرع وأخف من Image في المتصفحات الحديثة)
async function loadBitmap(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file); } catch { /* نكمل بالطريقة القديمة */ }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('الصورة مش مقروءة.'));
      img.src = url;
    });
  } finally { setTimeout(() => URL.revokeObjectURL(url), 2000); }
}

// يضغط صورة ويحوّلها JPEG بحجم صغير. يرجّع { blob, width, height }
export async function compressImage(file) {
  if (!file || !/^image\//.test(String(file.type || ''))) throw new Error('الملف ده مش صورة.');
  const bitmap = await loadBitmap(file);
  const w0 = bitmap.width || bitmap.naturalWidth, h0 = bitmap.height || bitmap.naturalHeight;
  const scale = Math.min(1, MEDIA.MAX_IMAGE_EDGE / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  g.drawImage(bitmap, 0, 0, w, h);
  if (bitmap.close) bitmap.close();
  const blob = await new Promise(res => canvas.toBlob(b => res(b), 'image/jpeg', MEDIA.JPEG_QUALITY));
  if (!blob) throw new Error('تعذّر تجهيز الصورة.');
  if (blob.size > MEDIA.MAX_BYTES) throw new Error('الصورة كبيرة حتى بعد الضغط.');
  return { blob, width: w, height: h };
}

// أنسب صيغة تسجيل صوتي يدعمها المتصفح (آيفون بيدعم mp4، وأندرويد/كروم webm)
export function audioMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  for (const m of list) if (MediaRecorder.isTypeSupported(m)) return m;
  return '';
}

export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
