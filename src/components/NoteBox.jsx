// "Anything else?" in the daily reports: several lines, up to 1,000 letters; says how many are left only near the end.
export const NOTE_MAX = 1000;
export default function NoteBox({ value, onChange }) {
  const left = NOTE_MAX - (value || "").length;
  return <><textarea className="form-inp" aria-label="Anything else?" rows={4} maxLength={NOTE_MAX} value={value || ""} onChange={(e) => onChange(e.target.value)} />
    {left <= 150 && <small className="small-muted">{left} letters left</small>}</>;
}
