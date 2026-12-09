// Signed links for the private packing-photos bucket, fetched in batches and kept for 50 minutes.
import { supabase } from "../supabase";
const BUCKET = "packing-photos", cache = new Map();
let queue = new Map(), timer = null;
export function photoUrl(path) {
  if (!path) return Promise.resolve(null);
  const hit = cache.get(path);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.url);
  return new Promise((resolve) => {
    (queue.get(path) || queue.set(path, []).get(path)).push(resolve);
    if (timer) return;
    timer = setTimeout(async () => {
      const batch = queue; queue = new Map(); timer = null;
      const paths = [...batch.keys()];
      for (let i = 0; i < paths.length; i += 100) {
        const part = paths.slice(i, i + 100);
        const { data } = await supabase.storage.from(BUCKET).createSignedUrls(part, 3600);
        const got = new Map((data || []).filter((r) => r.signedUrl).map((r) => [r.path, r.signedUrl]));
        part.forEach((p) => { const u = got.get(p) || null; if (u) cache.set(p, { url: u, exp: Date.now() + 50 * 60 * 1000 }); batch.get(p).forEach((f) => f(u)); });
      }
    }, 30);
  });
}
