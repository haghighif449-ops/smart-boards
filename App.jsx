import React, { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";

const socket = io("/", { autoConnect: false });
const PALETTE = ["#2563EB","#DC2626","#059669","#9333EA","#EA580C","#DB2777","#0891B2","#CA8A04"];

export default function App() {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const drawing = useRef(null);
  const [form, setForm] = useState({ classId: "class101", nickname: "", role: "student", pin: "" });
  const [joined, setJoined] = useState(false);
  const [me, setMe] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [strokes, setStrokes] = useState([]);
  const [locked, setLocked] = useState(false);
  const [tool, setTool] = useState("pen");
  const [width, setWidth] = useState(4);
  const [status, setStatus] = useState("آماده اتصال");
  const [error, setError] = useState("");

  useEffect(() => {
    const onConnect = () => setStatus("متصل");
    const onDisconnect = () => setStatus("ارتباط قطع شد؛ در حال تلاش مجدد");
    const onUpsert = s => setStrokes(old => {
      const i = old.findIndex(x => x.id === s.id);
      if (i < 0) return [...old, s];
      const next = [...old]; next[i] = s; return next;
    });
    const onRemove = id => setStrokes(old => old.filter(s => s.id !== id));
    const onClear = () => setStrokes([]);
    const onParticipants = p => setParticipants(p);
    const onLocked = value => setLocked(value);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("stroke:upsert", onUpsert);
    socket.on("stroke:remove", onRemove);
    socket.on("board:cleared", onClear);
    socket.on("participants:update", onParticipants);
    socket.on("board:locked", onLocked);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("stroke:upsert", onUpsert);
      socket.off("stroke:remove", onRemove);
      socket.off("board:cleared", onClear);
      socket.off("participants:update", onParticipants);
      socket.off("board:locked", onLocked);
    };
  }, []);

  useEffect(() => {
    if (!joined) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const resize = () => {
      const rect = wrapRef.current.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      canvas.style.width = rect.width + "px";
      canvas.style.height = rect.height + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      redraw();
    };
    const redraw = () => {
      const rect = wrapRef.current.getBoundingClientRect();
      ctx.clearRect(0, 0, rect.width, rect.height);
      strokes.forEach(s => drawStroke(ctx, s, rect.width, rect.height));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrapRef.current);
    return () => observer.disconnect();
  }, [joined, strokes]);

  function drawStroke(ctx, stroke, w, h) {
    if (!stroke.points?.length) return;
    ctx.save();
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width || 4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(stroke.points[0][0] * w, stroke.points[0][1] * h);
    stroke.points.slice(1).forEach(p => ctx.lineTo(p[0] * w, p[1] * h));
    if (stroke.points.length === 1) ctx.lineTo(stroke.points[0][0] * w + .1, stroke.points[0][1] * h + .1);
    ctx.stroke();
    ctx.restore();
  }

  function join() {
    setError("");
    socket.connect();
    const doJoin = () => socket.emit("class:join", form, result => {
      if (!result.ok) { setError(result.error); return; }
      setMe(result.participant);
      setParticipants(result.participants);
      setStrokes(result.strokes);
      setLocked(result.locked);
      setJoined(true);
    });
    if (socket.connected) doJoin();
    else socket.once("connect", doJoin);
  }

  function pointFromEvent(e) {
    const rect = canvasRef.current.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
            Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))];
  }
  function pointerDown(e) {
    if (locked && me?.role !== "teacher") return;
    if (tool !== "pen") return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const id = `${socket.id}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    drawing.current = { id, points: [pointFromEvent(e)], ownerId: me.id, ownerName: me.nickname, color: me.color, width };
  }
  function pointerMove(e) {
    if (!drawing.current) return;
    drawing.current.points.push(pointFromEvent(e));
    const s = { ...drawing.current, points: [...drawing.current.points] };
    setStrokes(old => {
      const i = old.findIndex(x => x.id === s.id);
      if (i < 0) return [...old, s];
      const next = [...old]; next[i] = s; return next;
    });
    // MVP: broadcast the growing stroke so classmates see it while it is being drawn.
    // For production, batch incremental point segments instead of resending the full path.
    socket.emit("stroke:add", s);
  }
  function pointerUp() {
    if (!drawing.current) return;
    socket.emit("stroke:add", drawing.current);
    drawing.current = null;
  }
  function deleteMine() {
    const mine = strokes.filter(s => s.ownerId === me.id);
    mine.forEach(s => socket.emit("stroke:delete", s.id));
  }
  function leave() {
    socket.disconnect();
    setJoined(false); setMe(null); setStrokes([]); setParticipants([]);
    setStatus("خارج از کلاس");
  }

  if (!joined) return (
    <main className="join-page">
      <section className="join-card">
        <div className="brand-mark">✎</div>
        <h1>تخته هوشمند تعاملی</h1>
        <p>برای ورود به کلاس، مشخصات زیر را وارد کنید.</p>
        <label>کد کلاس</label>
        <input value={form.classId} onChange={e=>setForm({...form,classId:e.target.value})} placeholder="مثلاً class101" />
        <label>نام نمایشی یا نام مستعار</label>
        <input value={form.nickname} onChange={e=>setForm({...form,nickname:e.target.value})} placeholder="مثلاً ستاره آبی" />
        <label>نوع ورود</label>
        <select value={form.role} onChange={e=>setForm({...form,role:e.target.value})}>
          <option value="student">کودک / شرکت‌کننده</option>
          <option value="teacher">مربی</option>
        </select>
        {form.role === "teacher" && <>
          <label>رمز آزمایشی مربی</label>
          <input type="password" value={form.pin} onChange={e=>setForm({...form,pin:e.target.value})} placeholder="رمز مربی" />
        </>}
        {error && <div className="error">{error}</div>}
        <button className="primary" disabled={!form.nickname.trim()} onClick={join}>ورود به کلاس</button>
        <small>نسخه آزمایشی؛ از اطلاعات واقعی یا حساس کودکان استفاده نکنید.</small>
      </section>
    </main>
  );

  return (
    <main className="app-shell">
      <header className="topbar">
        <div><strong>کلاس {form.classId}</strong><span className="muted"> · تخته مشترک</span></div>
        <div className="top-actions">
          <span className="status"><i className={status==="متصل"?"online":""}></i>{status}</span>
          <button className="secondary" onClick={leave}>خروج</button>
        </div>
      </header>
      <section className="workspace">
        <aside className="sidebar">
          <h3>شرکت‌کنندگان <span>{participants.length}</span></h3>
          <div className="people-list">
            {participants.map(p=><div className="person" key={p.id}>
              <i style={{background:p.color}}></i><span>{p.nickname}</span>
              {p.role==="teacher" && <small>مربی</small>}
            </div>)}
          </div>
          <div className="my-identity">
            <small>هویت رنگی شما</small>
            <div><i style={{background:me.color}}></i><b>{me.nickname}</b></div>
          </div>
        </aside>
        <section className="board-panel">
          <div className="toolbar">
            <div className="tools">
              <button className={tool==="pen"?"selected":""} onClick={()=>setTool("pen")}>✎ قلم</button>
              <button onClick={deleteMine}>پاک‌کردن نوشته‌های من</button>
              <label>ضخامت <input type="range" min="2" max="14" value={width} onChange={e=>setWidth(Number(e.target.value))}/></label>
            </div>
            {me.role==="teacher" && <div className="teacher-tools">
              <button className="secondary" onClick={()=>socket.emit("board:lock",!locked)}>{locked?"بازکردن تخته":"قفل تخته"}</button>
              <button className="danger" onClick={()=>{if(confirm("تمام نوشته‌های تخته پاک شود؟")) socket.emit("board:clear")}}>پاک‌کردن همه</button>
            </div>}
          </div>
          {locked && <div className="notice">تخته توسط مربی قفل شده است.</div>}
          <div className="canvas-wrap" ref={wrapRef}>
            <canvas ref={canvasRef} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp} />
            <div className="canvas-hint">اینجا بنویس یا نقاشی کن ✨</div>
          </div>
          <footer className="board-footer">هر کودک با رنگ اختصاصی خود روی تخته مشارکت می‌کند.</footer>
        </section>
      </section>
    </main>
  );
}
