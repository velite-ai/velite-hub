// Proof-of-delivery files live in the private tpo-proofs bucket; open them through a short-lived signed link.
import { supabase } from "../supabase";
export const PROOF_BUCKET = "tpo-proofs";
export async function proofUrl(path) {
  if (!path) return null;
  const { data } = await supabase.storage.from(PROOF_BUCKET).createSignedUrl(path, 600);
  return data?.signedUrl || null;
}
const safe = (n) => String(n || "proof").replace(/[^A-Za-z0-9._-]+/g, "_").slice(-60);
export async function uploadProof(orderId, file) {
  if (file.size > 8 * 1024 * 1024) return { error: "The file is bigger than 8 MB." };
  if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(file.type)) return { error: "Use a JPG, PNG, WebP or PDF file." };
  const path = `${orderId}/${Date.now()}-${safe(file.name)}`;
  const { error } = await supabase.storage.from(PROOF_BUCKET).upload(path, file, { contentType: file.type });
  return error ? { error: error.message } : { path };
}
