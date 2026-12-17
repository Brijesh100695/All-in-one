import crypto from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
const MAX_FILE_BYTES = Math.max(1_000_000, Number(process.env.BOARD_MAX_FILE_BYTES || 15 * 1024 * 1024));
const pdfType = 'application/pdf';
const clean = (value: unknown, max = 4000) => String(value || '').trim().slice(0, max);
const hmac = (key: crypto.BinaryLike, value: string) => crypto.createHmac('sha256', key).update(value).digest();
const hash = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

type Provider = 's3' | 'cloudinary';
type S3StorageConfig = { provider: 's3'; endpoint: string; bucket: string; accessKey: string; secret: string; region: string };
type CloudinaryStorageConfig = { provider: 'cloudinary'; cloudName: string; apiKey: string; apiSecret: string; region: 'auto' };
type StorageConfig = S3StorageConfig | CloudinaryStorageConfig;

function provider(): Provider {
  const configured = clean(process.env.BOARD_STORAGE_PROVIDER).toLowerCase();
  if (configured === 'cloudinary') return 'cloudinary';
  if (configured === 's3') return 's3';
  // Older UP Board deployments supplied only the Cloudinary credentials.
  // Detect that valid legacy configuration instead of silently selecting S3
  // and returning a misleading "upload failed" response.
  if (cloudinaryConfig() && !s3Config()) return 'cloudinary';
  return 's3';
}
function s3Config() {
  const endpoint = clean(process.env.BOARD_STORAGE_ENDPOINT).replace(/\/$/, '');
  const bucket = clean(process.env.BOARD_STORAGE_BUCKET);
  const accessKey = clean(process.env.BOARD_STORAGE_ACCESS_KEY_ID);
  const secret = clean(process.env.BOARD_STORAGE_SECRET_ACCESS_KEY);
  const region = clean(process.env.BOARD_STORAGE_REGION || 'auto');
  return endpoint && bucket && accessKey && secret ? { endpoint, bucket, accessKey, secret, region } : null;
}
function cloudinaryConfig() {
  const cloudName = clean(process.env.CLOUDINARY_CLOUD_NAME);
  const apiKey = clean(process.env.CLOUDINARY_API_KEY);
  const apiSecret = clean(process.env.CLOUDINARY_API_SECRET);
  return cloudName && apiKey && apiSecret ? { cloudName, apiKey, apiSecret } : null;
}

export function storageStatus(useCloudinary = provider() === 'cloudinary') {
  if (useCloudinary) {
    const config = cloudinaryConfig();
    return { provider: 'cloudinary' as const, configured: Boolean(config), missing: ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'].filter((key) => !clean(process.env[key])) };
  }
  const keys = ['BOARD_STORAGE_ENDPOINT', 'BOARD_STORAGE_BUCKET', 'BOARD_STORAGE_ACCESS_KEY_ID', 'BOARD_STORAGE_SECRET_ACCESS_KEY'];
  return { provider: 's3' as const, configured: Boolean(s3Config()), missing: keys.filter((key) => !clean(process.env[key])) };
}

export function requireStorageConfig(requestedProvider: Provider = provider()): StorageConfig {
  const status = storageStatus(requestedProvider === 'cloudinary');
  if (status.configured) {
    if (status.provider === 'cloudinary') return { provider: 'cloudinary', ...cloudinaryConfig()!, region: 'auto' };
    return { provider: 's3', ...s3Config()! };
  }
  const error: any = new Error(status.provider === 'cloudinary'
    ? `Cloudinary storage is not configured on the server. Add Render environment variables: ${status.missing.join(', ')}.`
    : `Private object storage is not configured on the server. Add the missing Render environment variables: ${status.missing.join(', ')}.`);
  error.code = 'STORAGE_NOT_CONFIGURED'; error.statusCode = 503; throw error;
}

function cloudinaryRefParts(value: string) {
  const match = /^cloudinary:(raw|image):([a-z0-9]+):(.+)$/i.exec(value);
  return match ? { resourceType: match[1].toLowerCase(), format: match[2].toLowerCase(), publicId: match[3] } : null;
}
function formatFor(contentType: string) {
  if (contentType === 'application/pdf') return 'pdf';
  if (contentType === 'image/png') return 'png';
  if (contentType === 'image/webp') return 'webp';
  if (contentType === 'image/heic' || contentType === 'image/heif') return 'heic';
  return 'jpg';
}
function resourceTypeFor(contentType: string) { return contentType === pdfType ? 'raw' : 'image'; }
function withoutExtension(key: string) { return key.replace(/\.[a-z0-9]+$/i, ''); }
export function storageKeyForUpload(logicalKey: string, contentType: string, useCloudinary = provider() === 'cloudinary') {
  if (!useCloudinary) return logicalKey;
  return `cloudinary:${resourceTypeFor(contentType)}:${formatFor(contentType)}:${withoutExtension(logicalKey)}`;
}
export function storageKeyMatchesPrefix(storageKey: string, logicalPrefix: string) {
  if (storageKey.startsWith('cloudinary:')) {
    const ref = cloudinaryRefParts(storageKey);
    return Boolean(ref && ref.publicId.startsWith(withoutExtension(logicalPrefix)));
  }
  return storageKey.startsWith(logicalPrefix);
}

function s3Presign(method: 'GET' | 'PUT' | 'HEAD', key: string, contentType?: string, expires = 900) {
  const config = requireStorageConfig('s3');
  if (config.provider !== 's3') throw new Error('Cloudinary uploads use the authenticated server upload endpoint.');
  const url = new URL(config.endpoint!); const host = url.host; const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, ''); const date = amzDate.slice(0, 8);
  const scope = `${date}/${config.region}/s3/aws4_request`; const uri = `/${encodeURIComponent(config.bucket!)}/${key.split('/').map(encodeURIComponent).join('/')}`;
  const params = new URLSearchParams({ 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${config.accessKey}/${scope}`, 'X-Amz-Date': amzDate, 'X-Amz-Expires': String(expires), 'X-Amz-SignedHeaders': contentType ? 'content-type;host' : 'host' });
  const sorted = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const headers = contentType ? `content-type:${contentType}\nhost:${host}\n` : `host:${host}\n`;
  const canonical = `${method}\n${uri}\n${sorted}\n${headers}\n${contentType ? 'content-type;host' : 'host'}\nUNSIGNED-PAYLOAD`;
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${config.secret}`, date), config.region), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', signingKey).update(`AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${hash(canonical)}`).digest('hex');
  return `${config.endpoint}${uri}?${sorted}&X-Amz-Signature=${signature}`;
}

function cloudinaryDownload(storageKey: string, expires = 300) {
  const ref = cloudinaryRefParts(storageKey); if (!ref) throw new Error('Invalid Cloudinary storage reference.');
  const config = requireStorageConfig('cloudinary') as CloudinaryStorageConfig;
  cloudinary.config({ cloud_name: config.cloudName, api_key: config.apiKey, api_secret: config.apiSecret, secure: true });
  // Keep the same raw/image public-id triplet used during upload.  In
  // particular, do not append `.pdf` to a raw public ID: Cloudinary treats
  // the format as a separate value and doing both produces a signed URL for a
  // different object, which previously surfaced only as a generic download
  // validation failure.
  return cloudinary.utils.private_download_url(ref.publicId, ref.format, { resource_type: ref.resourceType as any, type: 'authenticated', attachment: false, expires_at: Math.floor(Date.now() / 1000) + expires });
}

export function presignObject(method: 'GET' | 'PUT' | 'HEAD', key: string, contentType?: string, expires = 900) {
  if (cloudinaryRefParts(key)) {
    if (method !== 'GET') throw new Error('Cloudinary uploads use the authenticated server upload endpoint.');
    return cloudinaryDownload(key, expires);
  }
  return s3Presign(method, key, contentType, expires);
}

export async function uploadBuffer(storageKey: string, body: Buffer, contentType: string) {
  const config = requireStorageConfig(cloudinaryRefParts(storageKey) ? 'cloudinary' : 's3');
  if (config.provider === 's3') {
    const response = await fetch(s3Presign('PUT', storageKey, contentType, 900), { method: 'PUT', headers: { 'Content-Type': contentType }, body: body as any });
    if (!response.ok) throw new Error(`Private storage upload failed (${response.status}).`);
    return body.length;
  }
  const ref = cloudinaryRefParts(storageKey); if (!ref) throw new Error('Invalid Cloudinary storage reference.');
  cloudinary.config({ cloud_name: config.cloudName, api_key: config.apiKey, api_secret: config.apiSecret, secure: true });
  await new Promise<void>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ resource_type: ref.resourceType as 'raw' | 'image', type: 'authenticated', public_id: ref.publicId, format: ref.format, overwrite: true, invalidate: true }, (error) => error ? reject(error) : resolve());
    stream.end(body);
  });
  return body.length;
}

export async function downloadBuffer(storageKey: string) {
  const response = await fetch(presignObject('GET', storageKey, undefined, 120));
  if (!response.ok) {
    const provider = cloudinaryRefParts(storageKey) ? 'Cloudinary' : 'S3-compatible storage';
    const detail = response.headers.get('x-cld-error') || response.statusText || 'no provider error was returned';
    const error: any = new Error(`${provider} could not return the private file for validation (${response.status}: ${detail}). Verify the resource type, authenticated delivery configuration, object key and bucket/provider permissions.`);
    error.code = 'STORAGE_DOWNLOAD_FAILED'; error.statusCode = response.status === 401 || response.status === 403 ? 503 : 400;
    throw error;
  }
  return Buffer.from(await response.arrayBuffer());
}

export async function inspectObject(storageKey: string, contentType: string, expectedBytes = 0) {
  const body = await downloadBuffer(storageKey);
  if (!body.length || body.length > MAX_FILE_BYTES || (expectedBytes && Math.abs(body.length - expectedBytes) > 1024)) throw new Error('Uploaded file could not be verified.');
  const signature = body.subarray(0, 16);
  const valid = contentType === pdfType ? signature.subarray(0, 4).toString() === '%PDF'
    : (contentType === 'image/jpeg' && signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff)
      || (contentType === 'image/png' && signature.subarray(0, 4).toString('hex') === '89504e47')
      || (contentType === 'image/webp' && signature.subarray(0, 4).toString() === 'RIFF' && signature.subarray(8, 12).toString() === 'WEBP')
      || (contentType === 'image/heic' || contentType === 'image/heif') && signature.subarray(4, 8).toString() === 'ftyp';
  if (!valid) throw new Error('File signature does not match its declared type.');
  return body.length;
}

export { MAX_FILE_BYTES, pdfType };
