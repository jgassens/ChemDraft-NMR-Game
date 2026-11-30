export interface ModelDownloadProgress {
  downloadedBytes: number;
  totalBytes?: number;
  finished: boolean;
}

/** Count the decoded bytes of both weights and the WASM binary as they arrive. */
export function trackModelDownloads(assetCount: number, report: (progress: ModelDownloadProgress) => void) {
  const assets: { received: number; total?: number; done?: boolean }[] = [];
  let lastUpdate = -Infinity;
  const publish = (force = false) => {
    const now = performance.now();
    if (!force && now - lastUpdate < 100) return;
    lastUpdate = now;
    const sum = (size: (asset: typeof assets[number]) => number) =>
      assets.reduce((total, asset) => total + size(asset), 0);
    report({
      downloadedBytes: sum(asset => asset.received),
      totalBytes: assets.length === assetCount && assets.every(asset => asset.total !== undefined)
        ? sum(asset => asset.total!) : undefined,
      finished: assets.length === assetCount && assets.every(asset => asset.done)
    });
  };

  return async (url: URL): Promise<Uint8Array> => {
    const asset: typeof assets[number] = { received: 0 };
    assets.push(asset);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url.pathname}`);
    const encoding = response.headers.get("content-encoding");
    const length = Number(response.headers.get("content-length"));
    if ((!encoding || encoding === "identity") && Number.isSafeInteger(length) && length > 0) asset.total = length;
    publish(true);
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    if (reader) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          asset.received += value.byteLength;
          if (asset.total !== undefined && asset.received > asset.total) asset.total = undefined;
          publish();
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      const bytes = new Uint8Array(await response.arrayBuffer());
      chunks.push(bytes);
      asset.received = bytes.byteLength;
    }
    asset.done = true;
    asset.total = asset.received;
    publish(true);
    const bytes = new Uint8Array(asset.received);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  };
}
