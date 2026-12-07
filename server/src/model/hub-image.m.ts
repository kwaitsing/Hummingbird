export const imageLimit = 1024 * 1024;

export class ImageUploadError extends Error {
  constructor(public readonly status: 413 | 415) {
    super(status === 413 ? "Image too large" : "Unsupported image");
  }
}

export const validImage = (contentType: string, bytes: Uint8Array) => {
  if (contentType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (contentType === "image/png") {
    return bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  if (contentType === "image/webp") {
    return bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  }
  return false;
};

// Read the stream incrementally instead of using Request.arrayBuffer(), which
// would allocate an attacker-controlled amount before the limit can be checked.
export const readImage = async (request: Request) => {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() ?? "";
  if (!["image/jpeg", "image/png", "image/webp"].includes(contentType)) throw new ImageUploadError(415);
  const length = request.headers.get("content-length");
  if (length !== null && /^\d+$/.test(length) && Number(length) > imageLimit) throw new ImageUploadError(413);

  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > imageLimit) {
          await reader.cancel().catch(() => {});
          throw new ImageUploadError(413);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (!validImage(contentType, bytes)) throw new ImageUploadError(415);
  return { contentType, bytes };
};
