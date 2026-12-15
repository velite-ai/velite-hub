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

// The invoice (PDF only) and the bilty / LR copy (PDF or photo) that Accounts shares with the party. Same private bucket; the mail function attaches them.
export async function uploadOrderDoc(orderId, file, kind) {
  if (file.size > 8 * 1024 * 1024) return { error: "The file is bigger than 8 MB." };
  const okType = kind === "invoice" ? /^application\/pdf$/ : /^(image\/(jpeg|png|webp)|application\/pdf)$/;
  if (!okType.test(file.type)) return { error: kind === "invoice" ? "The invoice must be a PDF file." : "Use a PDF, JPG, PNG or WebP file for the bilty." };
  // a photo of the bilty is turned into a one-page PDF, so every file can go as the header document of the WhatsApp template
  let body = file, name = file.name;
  if (kind === "bilty" && file.type.startsWith("image/")) {
    try { body = await imageToPdf(file); name = String(file.name || "bilty").replace(/\.[A-Za-z0-9]+$/, "") + ".pdf"; } catch { return { error: "Could not read that photo. Try a PDF or another photo." }; }
  }
  const path = `${orderId}/${kind}-${Date.now()}-${safe(name)}`;
  const { error } = await supabase.storage.from(PROOF_BUCKET).upload(path, body, { contentType: body.type || file.type });
  return error ? { error: error.message } : { path };
}

// a photo -> one A4 PDF page (the photo is shrunk to at most 1600 px so the file stays small)
async function imageToPdf(file) {
  const { jsPDF } = await import("jspdf");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    const land = c.width > c.height, pw = land ? 297 : 210, ph = land ? 210 : 297, m = 8;
    const sc = Math.min((pw - 2 * m) / c.width, (ph - 2 * m) / c.height), w = c.width * sc, h = c.height * sc;
    const doc = new jsPDF({ orientation: land ? "landscape" : "portrait", unit: "mm", format: "a4" });
    doc.addImage(c.toDataURL("image/jpeg", 0.85), "JPEG", (pw - w) / 2, (ph - h) / 2, w, h);
    return new Blob([doc.output("arraybuffer")], { type: "application/pdf" });
  } finally { URL.revokeObjectURL(url); }
}
