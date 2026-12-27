(() => {
  'use strict';

  const unreadable = 'Could not read this image. Try another JPEG, PNG or WebP file.';
  const animated = 'Choose a still image. Animated images are not supported.';

  function checkSize(w, h) {
    if (!w || !h) throw new Error(unreadable);
    if (w > 8192 || h > 8192 || w * h > 16000000) {
      throw new Error('Choose an image up to 16 megapixels and 8,192 pixels on each side.');
    }
  }

  // Reject large images before the browser allocates a full decoded bitmap.
  // File extensions and the file picker's MIME type are only hints.
  function inspect(buffer) {
    const view = new DataView(buffer);
    const end = view.byteLength;
    const byte = i => view.getUint8(i);
    function tag(i, s) {
      if (i + s.length > end) return false;
      for (let j = 0; j < s.length; j++) {
        if (byte(i + j) !== s.charCodeAt(j)) return false;
      }
      return true;
    }

    if (end >= 33 && tag(0, '\x89PNG\r\n\x1a\n') && tag(12, 'IHDR')) {
      checkSize(view.getUint32(16), view.getUint32(20));
      for (let i = 8; i + 12 <= end; i += 12 + view.getUint32(i)) {
        if (tag(i + 4, 'acTL')) throw new Error(animated);
        if (tag(i + 4, 'IDAT')) return 'image/png';
      }
    } else if (tag(0, '\xff\xd8')) {
      // Skip EXIF and other length-prefixed metadata to the JPEG frame header.
      let i = 2;
      while (i + 4 <= end && byte(i) === 0xff) {
        while (i < end && byte(i) === 0xff) i++;
        if (i + 3 > end) break;
        const marker = byte(i++);
        const length = view.getUint16(i);
        if (length < 2 || i + length > end || marker === 0xda || marker === 0xd9) break;
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          if (length < 8) break;
          checkSize(view.getUint16(i + 5), view.getUint16(i + 3));
          return 'image/jpeg';
        }
        i += length;
      }
    } else if (tag(0, 'RIFF') && tag(8, 'WEBP')) {
      const uint24 = i => view.getUint16(i, true) + byte(i + 2) * 65536;
      for (let i = 12; i + 8 <= end;) {
        const n = view.getUint32(i + 4, true);
        const p = i + 8;
        if (p + n > end) break;
        if (tag(i, 'ANIM') || tag(i, 'ANMF')) throw new Error(animated);
        if (tag(i, 'VP8X') && n >= 10) {
          if (byte(p) & 2) throw new Error(animated);
          checkSize(1 + uint24(p + 4), 1 + uint24(p + 7));
        } else if (tag(i, 'VP8 ') && n >= 10) {
          checkSize(view.getUint16(p + 6, true) & 0x3fff, view.getUint16(p + 8, true) & 0x3fff);
          return 'image/webp';
        } else if (tag(i, 'VP8L') && n >= 5) {
          const bits = view.getUint32(p + 1, true);
          checkSize(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff));
          return 'image/webp';
        }
        i = p + n + (n & 1);
      }
    }
    throw new Error(unreadable);
  }

  async function decode(blob) {
    if (typeof createImageBitmap === 'function') {
      return createImageBitmap(blob, { imageOrientation: 'from-image' });
    }
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function photoPdf(jpeg, width, height) {
    // A full-bleed page matching the image, normally up to 11 inches long.
    const scale = Math.max(1 / Math.min(width, height), Math.min(0.75, 792 / Math.max(width, height)));
    const w = (width * scale).toFixed(4);
    const h = (height * scale).toFixed(4);
    const encoder = new TextEncoder();
    const parts = [];
    const offsets = [];
    let position = 0;
    function append(data) {
      const part = typeof data === 'string' ? encoder.encode(data) : data;
      parts.push(part);
      position += part.size ?? part.byteLength;
    }
    function object(body, stream) {
      const id = offsets.push(position);
      append(`${id} 0 obj\n<< ${body}`);
      if (stream) {
        append(` /Length ${stream.size ?? stream.byteLength} >>\nstream\n`);
        append(stream);
        append('\nendstream');
      } else {
        append(' >>');
      }
      append('\nendobj\n');
    }

    append('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
    object('/Type /Catalog /Pages 2 0 R');
    object('/Type /Pages /Kids [3 0 R] /Count 1');
    object(`/Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Photo 4 0 R >> >> /Contents 5 0 R`);
    object(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jpeg);
    object('', encoder.encode(`q\n${w} 0 0 ${h} 0 0 cm\n/Photo Do\nQ`));
    const xref = position;
    const count = offsets.length + 1;
    append(`xref\n0 ${count}\n0000000000 65535 f \n`);
    for (const offset of offsets) append(`${String(offset).padStart(10, '0')} 00000 n \n`);
    append(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  window.convertPhoto = async function convertPhoto(file, format) {
    if (!['pdf', 'jpg', 'png'].includes(format)) throw new Error('Choose PDF, JPG or PNG.');
    if (!(file instanceof Blob) || !file.size) throw new Error('Choose a JPEG, PNG or WebP image.');
    if (file.size > 16 * 1024 * 1024) throw new Error('Choose an image up to 16 MB.');
    const mime = inspect(await file.arrayBuffer().catch(() => { throw new Error(unreadable); }));
    let photo;
    try {
      photo = await decode(file.slice(0, file.size, mime));
    } catch {
      throw new Error(unreadable);
    }
    const canvas = document.createElement('canvas');
    const { width, height } = photo;
    const png = format === 'png';
    const outputType = png ? 'image/png' : 'image/jpeg';
    const failed = 'Could not export this photo. Try a smaller image or another browser.';
    try {
      checkSize(width, height);
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { alpha: png });
      if (!ctx) throw new Error(failed);
      if (!png) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, width, height);
      }
      ctx.drawImage(photo, 0, 0);
      photo.close?.();
      photo = null;
      const image = await new Promise(resolve => canvas.toBlob(resolve, outputType, 0.93));
      if (!image?.size || image.type !== outputType) throw new Error(failed);
      return format === 'pdf' ? photoPdf(image, width, height) : image;
    } finally {
      photo?.close?.();
      canvas.width = canvas.height = 0;
    }
  };
})();
