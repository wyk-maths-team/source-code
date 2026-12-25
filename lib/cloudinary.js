// lib/cloudinary.js
import { v2 as cloudinary } from 'cloudinary';

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

/**
 * Cloudinary 的 uploader.upload() 不只知道 data: URL —— 給它本機路徑（/etc/passwd、
 * C:\\...\\config）或遠端 URL，它會照樣把那個檔案/回應當成圖片上傳並回傳可讀的
 * secure_url。所以「使用者可控字串」絕不能直接傳進去。
 *
 * 這裡只接受光柵圖片的 base64 data URL：嚴格比對格式、解碼、限制大小，
 * 再用 magic bytes 核對實際內容，最後由我們自己重建一份乾淨的 data URL 才上傳。
 * 任何純量路徑、URL、SVG/HTML data URL 都會被拒絕（err.code = 'INVALID_IMAGE'）。
 */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_DATA_URL_RE = /^data:image\/(png|jpe?g|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/i;

function sniffImageMime(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
    && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 6) {
    const gif = buf.subarray(0, 6).toString('latin1');
    if (gif === 'GIF87a' || gif === 'GIF89a') return 'gif';
  }
  if (buf.length >= 12
    && buf.subarray(0, 4).toString('latin1') === 'RIFF'
    && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return '';
}

function invalidImage(reason) {
  const err = new Error('Invalid image data' + (reason ? ': ' + reason : ''));
  err.code = 'INVALID_IMAGE';
  return err;
}

/** 驗證並規範化圖片 data URL；成功回傳 { mime, buffer, dataUrl }，否則丟 INVALID_IMAGE。 */
export function validateImageDataUrl(input, { maxBytes = MAX_IMAGE_BYTES } = {}) {
  if (typeof input !== 'string') throw invalidImage('not a string');
  // 先做便宜的長度閘門，避免對超大字串跑 regex / 解碼。
  if (input.length > Math.ceil(maxBytes / 3) * 4 + 128) throw invalidImage('too large');
  const m = IMAGE_DATA_URL_RE.exec(input);
  if (!m) throw invalidImage('only png/jpeg/gif/webp base64 data URLs are accepted');
  const declared = m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase();
  const b64 = m[2];
  if (b64.length % 4 !== 0) throw invalidImage('malformed base64');
  const buffer = Buffer.from(b64, 'base64');
  if (!buffer.length) throw invalidImage('empty image');
  if (buffer.length > maxBytes) throw invalidImage('too large');
  if (sniffImageMime(buffer) !== declared) throw invalidImage('file signature does not match declared type');
  return { mime: declared, buffer, dataUrl: `data:image/${declared};base64,${buffer.toString('base64')}` };
}

export async function uploadImage(base64Data, options = {}) {
  const img = validateImageDataUrl(base64Data);
  try {
    const result = await cloudinary.uploader.upload(img.dataUrl, {
      folder: 'submissions',
      resource_type: 'image',
      ...options,
    });
    return result.secure_url;
  } catch (err) {
    console.error('Cloudinary upload error:', err);
    throw new Error('Image upload failed');
  }
}
