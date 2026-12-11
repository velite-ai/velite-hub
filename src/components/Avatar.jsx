// Round photo of a person, or their initials when there is no photo yet.
const COLORS = ["#2563eb", "#0d9488", "#9333ea", "#ea580c", "#db2777", "#16a34a", "#ca8a04"];
export default function Avatar({ p, size = 28 }) {
  const name = p?.full_name || "?";
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const c = COLORS[[...name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % COLORS.length];
  return p?.photo_data
    ? <img className="avatar" src={p.photo_data} alt={name} style={{ width: size, height: size }} />
    : <span className="avatar avatar-ini" style={{ width: size, height: size, background: c, fontSize: size * 0.4 }}>{ini}</span>;
}

// Crop to a centred square, shrink to 256 px and return a JPEG data URL (about 15-30 KB).
export function photoToData(file, px = 256) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(img.width, img.height), cv = document.createElement("canvas"); cv.width = cv.height = px;
      cv.getContext("2d").drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, px, px);
      URL.revokeObjectURL(url); resolve(cv.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("This file is not a picture.")); };
    img.src = url;
  });
}

// Find a person's profile from the name stored beside a record ("entered by Gurmeet Kaur") or from their id.
import { useMemo } from "react";
import { useData } from "../lib/data";
export function useProfileLookup() {
  const { profiles } = useData();
  return useMemo(() => {
    const byName = new Map(profiles.rows.map((p) => [String(p.full_name || "").trim().toLowerCase(), p])), byId = new Map(profiles.rows.map((p) => [p.id, p]));
    return (name, id) => (id && byId.get(id)) || byName.get(String(name || "").trim().toLowerCase()) || null;
  }, [profiles.rows]);
}

// "Photo + name" for any "by" line. Falls back to initials when the person has no photo or is not found.
export function Who({ name, id, size = 20, bold = true }) {
  const find = useProfileLookup();
  if (!name && !id) return <>—</>;
  const p = find(name, id) || { full_name: name };
  return <span className="who" title={p.full_name || name}><Avatar p={p} size={size} />{bold ? <b>{p.full_name || name}</b> : <span>{p.full_name || name}</span>}</span>;
}
