// lib/pdf-cache.js —— 把渲染好的试卷 PDF 存到 Cloudinary，之后重定向过去
//
// 为什么不用 Vercel 的 CDN 直接缓存下载接口：下载要扣 token，扣费必须在函数里跑。
// 所以顺序是 扣费 → 302 到 Cloudinary。函数每次只做一次计数，渲染只发生一次。

import crypto from 'node:crypto';

const CLOUD = process.env.CLOUDINARY_CLOUD_NAME;
const KEY = process.env.CLOUDINARY_API_KEY;
const SECRET = process.env.CLOUDINARY_API_SECRET;

export function pdfCacheEnabled() {
  return !!(CLOUD && KEY && SECRET);
}

/** public_id：卷子 id + 内容指纹，改了卷子就换一个 id，不会读到旧 PDF */
export function pdfPublicId(paperId, paper) {
  const fingerprint = crypto.createHash('sha1')
    .update(JSON.stringify(paper && paper.questions ? paper.questions : paper))
    .digest('hex').slice(0, 12);
  return 'mock-papers/' + String(paperId) + '-' + fingerprint;
}

function sign(params) {
  const toSign = Object.keys(params).sort().map((k) => k + '=' + params[k]).join('&') + SECRET;
  return crypto.createHash('sha1').update(toSign).digest('hex');
}

export async function uploadPdf(buffer, publicId) {
  if (!pdfCacheEnabled()) throw new Error('Cloudinary not configured');
  const timestamp = Math.floor(Date.now() / 1000);
  const signed = { public_id: publicId, timestamp, overwrite: 'true' };
  const signature = sign(signed);

  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'application/pdf' }), publicId + '.pdf');
  form.append('public_id', publicId);
  form.append('timestamp', String(timestamp));
  form.append('overwrite', 'true');
  form.append('api_key', KEY);
  form.append('signature', signature);

  const r = await fetch('https://api.cloudinary.com/v1_1/' + CLOUD + '/raw/upload', {
    method: 'POST', body: form, signal: AbortSignal.timeout(120_000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.secure_url) {
    throw new Error('cloudinary upload failed: ' + (j.error && j.error.message || r.status));
  }
  return j.secure_url;
}

/** 强制浏览器下载（Cloudinary 默认 inline 显示 PDF） */
export function attachmentUrl(url, name) {
  if (!url) return url;
  const safe = String(name || 'paper').replace(/[^\w\- ]+/g, '').trim() || 'paper';
  const marker = '/raw/upload/';
  if (url.indexOf(marker) < 0) return url;
  return url.replace(marker, marker + 'fl_attachment:' + encodeURIComponent(safe) + '/');
}


/**
 * Cloudinary 的 raw 交付默认要求签名；账号若关掉了 PDF 交付，连签名也没用。
 * 返回一个可直接 302 的签名 URL，签名覆盖 fl_attachment，否则 Cloudinary 会拒。
 */
export function signedDownloadUrl(publicId, name) {
  if (!pdfCacheEnabled() || !publicId) return null;
  // raw 资源的 public_id 带扩展名，库里存的是不带 .pdf 的前缀，这里补上
  const pid = /\.pdf$/i.test(publicId) ? publicId : publicId + '.pdf';
  const safe = String(name || 'paper').replace(/[^\w\- ]+/g, '').trim() || 'paper';
  const transformation = 'fl_attachment:' + safe;
  const toSign = transformation + '/' + pid + SECRET;
  const sig = crypto.createHash('sha1').update(toSign).digest('base64url').slice(0, 8);
  return 'https://res.cloudinary.com/' + CLOUD + '/raw/upload/s--' + sig + '--/' + transformation + '/' + pid;
}

export async function deletePdf(publicId) {
  if (!pdfCacheEnabled()) return false;
  const timestamp = Math.floor(Date.now() / 1000);
  const signed = { public_id: publicId, timestamp };
  const form = new URLSearchParams();
  form.append('public_id', publicId);
  form.append('timestamp', String(timestamp));
  form.append('api_key', KEY);
  form.append('signature', sign(signed));
  const r = await fetch('https://api.cloudinary.com/v1_1/' + CLOUD + '/raw/destroy', { method: 'POST', body: form });
  return r.ok;
}