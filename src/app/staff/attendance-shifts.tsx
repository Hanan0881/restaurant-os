"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase-browser";
import { shiftMinutes, shiftPresets, type AttendanceStatus } from "@/lib/staff-attendance";

type Member = { user_id: string; display_name: string | null; email: string };
type Template = { id: string; name: string; start_time: string; end_time: string; is_active: boolean };
type Shift = { id: string; staff_user_id: string; shift_date: string; shift_template_id: string; start_time: string; end_time: string };
type Attendance = { id: string; staff_user_id: string; attendance_date: string; status: AttendanceStatus; checked_in_at: string | null; checked_out_at: string | null; notes: string | null };
const statuses: AttendanceStatus[] = ["Present", "Absent", "Late", "On leave", "Day off"];
const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (date: string, days: number) => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + days); return localDate(d); };
const localStamp = (value: string | null) => { if (!value) return ""; const d = new Date(value); return `${localDate(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const field = "min-w-0 rounded-xl border border-[#596333]/30 bg-[#FCFAF2] p-3 text-sm text-[#28291F]";
const button = "rounded-xl bg-[#596333] px-4 py-3 text-sm font-bold text-white disabled:opacity-50";
const secondary = "rounded-lg border border-[#596333]/30 px-3 py-2 text-sm font-semibold";
const supabase = createClient();

export default function AttendanceShifts({ members, section }: { members: Member[]; section: "attendance" | "shifts" }) {
  const [restaurant, setRestaurant] = useState("");
  const [templates, setTemplates] = useState<Template[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [date, setDate] = useState(localDate);
  const [historyDate, setHistoryDate] = useState(""); const [showAllAttendance, setShowAllAttendance] = useState(false);
  const [view, setView] = useState<"daily" | "weekly">("daily");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [staff, setStaff] = useState("");
  const [status, setStatus] = useState<AttendanceStatus>("Present");
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [checkInChanged, setCheckInChanged] = useState(false);
  const [checkOutChanged, setCheckOutChanged] = useState(false);
  const [notes, setNotes] = useState("");
  const [editingAttendance, setEditingAttendance] = useState("");
  const [editingTemplate, setEditingTemplate] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [start, setStart] = useState("09:00");
  const [end, setEnd] = useState("17:00");
  const [active, setActive] = useState(true);
  const [shiftStaff, setShiftStaff] = useState("");
  const [shiftTemplate, setShiftTemplate] = useState("");
  const [shiftDate, setShiftDate] = useState(localDate);
  const [editingShift, setEditingShift] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data, error: failure } = await supabase.rpc("current_restaurant_id");
      if (cancelled) return;
      if (failure || !data) { setError(failure?.message || "No restaurant workspace is selected."); setLoading(false); }
      else setRestaurant(String(data));
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!restaurant) return;
    let cancelled = false;
    void (async () => {
      setLoading(true);
      const [t, s, a] = await Promise.all([
        supabase.from("shift_templates").select("id,name,start_time,end_time,is_active").eq("restaurant_id", restaurant).order("name"),
        supabase.from("staff_shifts").select("id,staff_user_id,shift_date,shift_template_id,start_time,end_time").eq("restaurant_id", restaurant).order("shift_date", { ascending: false }),
        supabase.from("staff_attendance").select("id,staff_user_id,attendance_date,status,checked_in_at,checked_out_at,notes").eq("restaurant_id", restaurant).order("attendance_date", { ascending: false }),
      ]);
      if (cancelled) return;
      const failure = t.error || s.error || a.error;
      if (failure) setError(failure.message);
      else { setTemplates(t.data as Template[]); setShifts(s.data as Shift[]); setAttendance(a.data as Attendance[]); }
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [restaurant, notice]);

  async function write(operation: () => PromiseLike<{ error: { message: string } | null }>, success: string, errorPrefix = "") {
    if (!restaurant || savingRef.current) return false;
    savingRef.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await operation();
      if (result.error) { setError(`${errorPrefix}${result.error.message}`); return false; }
      setNotice(`${success} ${new Date().toISOString()}`); return true;
    } catch (e) { setError(`${errorPrefix}${e instanceof Error ? e.message : "Could not save changes."}`); return false; }
    finally { savingRef.current = false; setBusy(false); }
  }
  async function saveAttendance(e: FormEvent) {
    e.preventDefault();
    if (savingRef.current) return;
    if (checkIn && checkOut && new Date(checkOut) <= new Date(checkIn)) { setError("Check-out must follow check-in."); return; }
    const values = { staff_user_id: staff, attendance_date: date, status, notes: notes.trim() || null,
      ...(checkInChanged && checkIn ? { checked_in_at: new Date(checkIn).toISOString() } : {}),
      ...(checkOutChanged && checkOut ? { checked_out_at: new Date(checkOut).toISOString() } : {}),
      updated_at: new Date().toISOString() };
    const ok = await write(() => editingAttendance
      ? supabase.from("staff_attendance").update(values).eq("restaurant_id", restaurant).eq("id", editingAttendance)
      : supabase.from("staff_attendance").upsert({ ...values, restaurant_id: restaurant }, {
        onConflict: "restaurant_id,staff_user_id,attendance_date",
      }), "Attendance saved successfully.", "Could not save attendance. ");
    if (ok) {
      setEditingAttendance(""); setCheckIn(""); setCheckOut(""); setNotes("");
      setCheckInChanged(false); setCheckOutChanged(false);
    }
  }
  async function saveTemplate(e: FormEvent) {
    e.preventDefault();
    if (!templateName.trim() || shiftMinutes(start, end) === null) { setError("Enter a name and different valid shift times."); return; }
    const values = { name: templateName.trim(), start_time: start, end_time: end, is_active: active };
    if (await write(() => editingTemplate ? supabase.from("shift_templates").update(values).eq("restaurant_id", restaurant).eq("id", editingTemplate)
      : supabase.from("shift_templates").insert({ ...values, restaurant_id: restaurant }), "Shift template saved.")) { setEditingTemplate(""); setTemplateName(""); setActive(true); }
  }
  async function saveShift(e: FormEvent) {
    e.preventDefault();
    const template = templates.find((t) => t.id === shiftTemplate);
    if (!template) return;
    const values = { staff_user_id: shiftStaff, shift_date: shiftDate, shift_template_id: template.id, start_time: template.start_time, end_time: template.end_time };
    if (await write(() => editingShift ? supabase.from("staff_shifts").update(values).eq("restaurant_id", restaurant).eq("id", editingShift)
      : supabase.from("staff_shifts").insert({ ...values, restaurant_id: restaurant }), "Shift assignment saved.")) setEditingShift("");
  }
  const memberName = (id: string) => { const m = members.find((v) => v.user_id === id); return m?.display_name || m?.email || "Staff"; };
  const memberSelect = (value: string, change: (v: string) => void) => <select required className={field} value={value} onChange={(e) => change(e.target.value)}><option value="">Select staff</option>{members.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}</select>;
  const visible = attendance.filter((a) => (!historyDate || a.attendance_date === historyDate) && (filter === "All" || a.status === filter) && memberName(a.staff_user_id).toLowerCase().includes(search.toLowerCase()));
  const shownAttendance = (showAllAttendance || historyDate) ? visible : visible.filter((a) => a.attendance_date === localDate()); const schedule = date ? shifts.filter((s) => s.shift_date >= date && s.shift_date <= addDays(date, view === "weekly" ? 6 : 0)) : [];
  const form = "mt-3 grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3";
  const label = "grid min-w-0 gap-1 text-sm font-semibold";
  return <section className="mb-8 space-y-5 rounded-2xl border border-[#596333]/25 bg-[#EEE8D8] p-4 text-[#28291F] sm:p-5">
    {loading && <p role="status">Loading {section === "attendance" ? "attendance" : "shifts"}…</p>}
    {error && <p role="alert" className="rounded-xl bg-red-100 p-3 text-red-900">{error}</p>}
    {notice && <p role="status" className="rounded-xl bg-emerald-100 p-3 text-emerald-900">{notice.split(". ")[0]}.</p>}
    {!loading && restaurant && <>
      {section === "attendance" && <>
      <section className="space-y-3">
        <h2 className="text-lg font-black">Today’s attendance</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{statuses.map((s) => <div key={s} className="rounded-xl bg-[#FCFAF2] p-3"><p className="text-xs">Today · {s}</p><strong className="text-xl">{attendance.filter((a) => a.attendance_date === localDate() && a.status === s).length}</strong></div>)}</div>
      </section>
      <form onSubmit={saveAttendance} className="rounded-xl bg-[#FCFAF2] p-4"><h2 className="text-lg font-black">{editingAttendance ? "Edit attendance" : "Record attendance"}</h2><div className={form}>
        <label className={label}>Staff{memberSelect(staff, setStaff)}</label><label className={label}>Date<input required type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className={label}>Status<select className={field} value={status} onChange={(e) => { const s = e.target.value as AttendanceStatus; setStatus(s); if (s !== "Present" && s !== "Late") { setCheckIn(""); setCheckOut(""); } }}>{statuses.map((s) => <option key={s}>{s}</option>)}</select></label>
        {(status === "Present" || status === "Late") && <><label className={label}>Check-in<input type="datetime-local" className={field} value={checkIn} onChange={(e) => { setCheckIn(e.target.value); setCheckInChanged(true); }} /></label><label className={label}>Check-out<input type="datetime-local" className={field} value={checkOut} onChange={(e) => { setCheckOut(e.target.value); setCheckOutChanged(true); }} /></label></>}
        <label className={label}>Notes<input className={field} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        <button disabled={busy} className={button}>Save attendance</button>{editingAttendance && <button type="button" className={secondary} onClick={() => { setEditingAttendance(""); setCheckIn(""); setCheckOut(""); setCheckInChanged(false); setCheckOutChanged(false); setNotes(""); }}>Cancel edit</button>}
      </div></form>
      <section className="rounded-xl border border-[#596333]/25 p-4"><h2 className="text-lg font-black">Attendance history</h2><p className="mt-1 text-sm">Search and review recorded attendance.</p><div className={form}>
        <input className={field} placeholder="Search staff" aria-label="Search staff" value={search} onChange={(e) => setSearch(e.target.value)} />
        <input type="date" className={field} aria-label="Filter attendance date" value={historyDate} onChange={(e) => setHistoryDate(e.target.value)} />
        <select className={field} aria-label="Filter status" value={filter} onChange={(e) => setFilter(e.target.value)}>{["All", ...statuses].map((s) => <option key={s}>{s}</option>)}</select>
      </div>{shownAttendance.length ? shownAttendance.map((a) => <article key={a.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FCFAF2] p-3 text-sm"><div><strong>{memberName(a.staff_user_id)}</strong> · {a.attendance_date} · {a.status}<p>{a.checked_in_at && new Date(a.checked_in_at).toLocaleString()} {a.checked_out_at && `– ${new Date(a.checked_out_at).toLocaleString()}`} {a.notes}</p></div><div className="flex gap-2"><button className={secondary} onClick={() => { setEditingAttendance(a.id); setCheckInChanged(false); setCheckOutChanged(false); setStaff(a.staff_user_id); setDate(a.attendance_date); setStatus(a.status); setCheckIn(localStamp(a.checked_in_at)); setCheckOut(localStamp(a.checked_out_at)); setNotes(a.notes || ""); }}>Edit</button><button disabled={busy} className={secondary} onClick={() => { if (window.confirm("Delete this attendance record?")) void write(() => supabase.from("staff_attendance").delete().eq("restaurant_id", restaurant).eq("id", a.id), "Attendance deleted."); }}>Delete</button></div></article>) : <p className="mt-2 text-sm">{visible.length ? "No attendance records for today." : "No matching attendance records."}</p>}{!historyDate && (showAllAttendance ? <div className="mt-3 text-center"><button type="button" className={secondary} onClick={() => setShowAllAttendance(false)}>Show today only</button></div> : visible.length > shownAttendance.length && <div className="mt-3 text-center"><button type="button" className={secondary} onClick={() => setShowAllAttendance(true)}>See more ({visible.length - shownAttendance.length} older)</button></div>)}</section>
      </>}
      {section === "shifts" && <>
      <section className="space-y-3 rounded-xl border border-[#596333]/25 p-4">
      <form onSubmit={saveTemplate}><h2 className="text-lg font-black">Shift templates</h2><div className={form}>
        <label className={label}>Name<input required maxLength={40} className={field} value={templateName} onChange={(e) => setTemplateName(e.target.value)} /></label>
        <label className={label}>Start<input required type="time" className={field} value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label className={label}>End<input required type="time" className={field} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active</label>
        <button disabled={busy} className={button}>Save template</button>{editingTemplate && <button type="button" className={secondary} onClick={() => { setEditingTemplate(""); setTemplateName(""); }}>Cancel edit</button>}
      </div></form>
      {templates.length ? templates.map((t) => <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FCFAF2] p-3 text-sm"><span>{t.name} · {t.start_time.slice(0,5)}–{t.end_time.slice(0,5)}{t.end_time < t.start_time && " (+1 day)"} · {t.is_active ? "Active" : "Inactive"}</span><button className={secondary} onClick={() => { setEditingTemplate(t.id); setTemplateName(t.name); setStart(t.start_time.slice(0,5)); setEnd(t.end_time.slice(0,5)); setActive(t.is_active); }}>Edit</button></div>) : <p className="text-sm">No shift templates yet.</p>}
      </section>
      <section className="space-y-3 rounded-xl border border-[#596333]/25 p-4">
      <h2 className="text-lg font-black">Staff shift assignments</h2>
      <form onSubmit={saveShift}><h3 className="font-black">Schedule a shift</h3><div className={form}>
        <label className={label}>Staff{memberSelect(shiftStaff, setShiftStaff)}</label><label className={label}>Date<input required type="date" className={field} value={shiftDate} onChange={(e) => setShiftDate(e.target.value)} /></label>
        <label className={label}>Template<select required className={field} value={shiftTemplate} onChange={(e) => setShiftTemplate(e.target.value)}><option value="">Select shift</option>{templates.filter((t) => t.is_active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <button disabled={busy} className={button}>Save assignment</button>{editingShift && <button type="button" className={secondary} onClick={() => setEditingShift("")}>Cancel edit</button>}
      </div></form>
      <div><h3 className="font-black">Schedule</h3><div className="mt-2 flex flex-wrap gap-2"><input type="date" aria-label="Schedule start date" className={field} value={date} onChange={(e) => setDate(e.target.value)} /><select className={field} value={view} aria-label="Schedule view" onChange={(e) => setView(e.target.value as "daily" | "weekly")}><option value="daily">Daily</option><option value="weekly">Weekly</option></select></div>
        {schedule.length ? schedule.map((s) => <article key={s.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FCFAF2] p-3 text-sm"><span>{s.shift_date} · {memberName(s.staff_user_id)} · {s.start_time.slice(0,5)}–{s.end_time.slice(0,5)}{s.end_time < s.start_time && " (+1 day)"}</span><div className="flex gap-2"><button className={secondary} onClick={() => { setEditingShift(s.id); setShiftStaff(s.staff_user_id); setShiftDate(s.shift_date); setShiftTemplate(s.shift_template_id); }}>Edit</button><button className={secondary} disabled={busy} onClick={() => { if (window.confirm("Remove this shift assignment?")) void write(() => supabase.from("staff_shifts").delete().eq("restaurant_id", restaurant).eq("id", s.id), "Shift removed."); }}>Remove</button></div></article>) : <p className="mt-2 text-sm">No scheduled shifts in this range.</p>}
      </div>
      </section>
      </>}
    </>}
  </section>;
}
