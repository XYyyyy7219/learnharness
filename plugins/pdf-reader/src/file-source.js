const chunkSize = 128 * 1024;

export function createRangeTransport(pdf, file, initialBytes, onReadError) {
  return new class FileTransport extends pdf.PDFDataRangeTransport {
    stopped = false;
    requestDataRange(begin, end) {
      if (this.stopped) return;
      void file.slice(begin, end).arrayBuffer().then(buffer => {
        if (!this.stopped) this.onDataRange(begin, new Uint8Array(buffer));
      }).catch(error => {
        if (!this.stopped) onReadError(error);
      });
    }
    abort() {
      this.stopped = true;
    }
  }(file.size, initialBytes, true, file.name);
}

export async function identifyFile(file, fingerprint, firstBytes) {
  const span = Math.min(file.size, 64 * 1024);
  const step = Math.max(0, (file.size - span) / 4);
  const offsets = [...new Set([1, 2, 3, 4].map(index => Math.floor(step * index)))].filter(offset => offset > 0);
  const samples = await Promise.all(offsets.map(offset => file.slice(offset, offset + span).arrayBuffer()));
  const metadata = new TextEncoder().encode(JSON.stringify([file.size, fingerprint ?? "", offsets]));
  const total = metadata.length + span + samples.reduce((size, buffer) => size + buffer.byteLength, 0);
  const identity = new Uint8Array(total);
  let offset = 0;
  for (const sample of [metadata, firstBytes.subarray(0, span), ...samples.map(buffer => new Uint8Array(buffer))]) {
    identity.set(sample, offset);
    offset += sample.length;
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", identity));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function readFirstChunk(file) {
  return new Uint8Array(await file.slice(0, chunkSize).arrayBuffer());
}
