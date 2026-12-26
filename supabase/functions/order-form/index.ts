// Third-Party Orders, "Ask the party": the page a party opens from its private link (no login).
//   GET ?code=            -> the questions that are still open (never a rate, price or order value)
//   POST ?code= + file    -> keeps one file (affidavit or payment slip) in the private bucket, returns its path
//   POST {code, answers}  -> saves the answers; the database fills only blank boxes of the order
// The code is a long random value; only its SHA-256 is stored.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { checkAnswers, fileKind } from "./check.js";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Content-Type": "application/json" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: CORS });
const sha = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))).map((b) => b.toString(16).padStart(2, "0")).join("");
const MAX_FILE = 8 * 1024 * 1024;
const problem = (state: string) => state === "expired" ? reply(410, { error: "This link has expired. Please ask Velite for a new one." }) : reply(404, { error: "This link is not valid. Please ask Velite for a new one." });
const oops = () => reply(500, { error: "Something went wrong. Please try again." });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
    const isFile = (req.headers.get("content-type") ?? "").includes("multipart/form-data");
    // deno-lint-ignore no-explicit-any
    let code = new URL(req.url).searchParams.get("code") ?? "", body: any = {};
    if (req.method === "POST" && !isFile) {
      const raw = await req.text(); if (raw.length > 60000) return reply(413, { error: "That is too much text." });
      try { body = JSON.parse(raw); } catch { return reply(400, { error: "Bad request." }); } code = String(body?.code ?? "");
    } else if (req.method !== "GET" && req.method !== "POST") return reply(405, { error: "Not allowed." });
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(code)) return reply(404, { error: "This link is not valid." });
    const hash = await sha(code);

    if (isFile) {
      if (Number(req.headers.get("content-length") ?? 0) > MAX_FILE + 20000) return reply(413, { error: "The file is bigger than 8 MB." });
      const { data: link, error } = await admin.rpc("tpo_ask_upload", { p_hash: hash });
      if (error) { console.error("order-form upload:", error.message); return oops(); }
      if (!link) return reply(409, { error: "No more files can be added on this link. Please ask Velite for a new one." });
      const f = (await req.formData()).get("file");
      if (!(f instanceof File) || !f.size) return reply(400, { error: "Please choose a file." });
      if (f.size > MAX_FILE) return reply(413, { error: "The file is bigger than 8 MB." });
      const bytes = new Uint8Array(await f.arrayBuffer()), kind = fileKind(bytes);
      if (!kind) return reply(415, { error: "Please send a photo (JPG or PNG) or a PDF." });
      const path = `ask/${link}/${crypto.randomUUID()}.${kind[0]}`;
      const up = await admin.storage.from("tpo-proofs").upload(path, bytes, { contentType: kind[1] });
      if (up.error) { console.error("order-form upload:", up.error.message); return reply(500, { error: "The file could not be saved. Please try again." }); }
      return reply(200, { ok: true, path });
    }

    const { data: form, error } = await admin.rpc("tpo_ask_open", { p_hash: hash });
    if (error) { console.error("order-form open:", error.message); return oops(); }
    if (form.state !== "open" && form.state !== "done") return problem(form.state);
    if (req.method === "GET") return reply(200, form);

    if (String(body.website ?? "").trim()) return reply(200, { ok: true, left: 0 }); // hidden trap field: a person leaves it empty
    if (form.state === "done") return reply(200, { ok: true, left: 0 });
    const { answers, errors } = checkAnswers(form, body.answers && typeof body.answers === "object" ? body.answers : {});
    if (Object.keys(errors).length) return reply(422, { error: "Please check the marked answers.", errors });
    const { data: done, error: e2 } = await admin.rpc("tpo_ask_submit", { p_hash: hash, p_answers: answers });
    if (e2) { console.error("order-form submit:", e2.message); return reply(500, { error: "Could not save. Please try again." }); }
    if (done.state !== "ok") return problem(done.state);
    console.log("order-form: saved", done.saved, "left", done.left);
    return reply(200, { ok: true, left: done.left });
  } catch (e) { console.error("order-form:", String((e as Error)?.message ?? e)); return oops(); }
});
