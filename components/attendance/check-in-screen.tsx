"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Camera, Loader2, LogIn, LogOut, MapPin, SwitchCamera, X } from "lucide-react"
import type { TodayPunch } from "@/lib/attendance/link"
import type { WorkerMonth } from "@/lib/attendance/worker-month"

type Direction = "in" | "out"
type Facing = "user" | "environment"
type Fix = { lat: number; lng: number; accuracy: number }

const ERRORS: Record<string, string> = {
  location: "لازم تسمح للموقع عشان تقدر تسجّل. افتح إعدادات المتصفح واسمح بالموقع ثم جرّب مرة أخرى.",
  camera: "لازم تسمح للكاميرا عشان تقدر تسجّل. افتح إعدادات المتصفح واسمح بالكاميرا ثم جرّب مرة أخرى.",
  inactive: "هذا الرابط متوقف. اطلب رابطًا جديدًا من الإدارة.",
  limit: "عدد التسجيلات اليوم كبير. كلّم الإدارة.",
  no_photo: "الصورة لم تُلتقط. جرّب مرة أخرى.",
  failed: "حصلت مشكلة ولم يتم التسجيل. جرّب مرة أخرى.",
  network: "لا يوجد اتصال بالإنترنت. جرّب مرة أخرى.",
}
const LABEL: Record<Direction, string> = { in: "وصلت", out: "مشيت" }

// Two big buttons. A press takes a live photo (front or back camera, the worker can flip) and sends it with the location
// of that moment. The photo only comes from the live camera: there is no way to upload an old one.
const AR = "٠١٢٣٤٥٦٧٨٩"
const ar = (v: string | number) => String(v).replace(/[0-9]/g, (d) => AR[Number(d)])
/** 2026-11-26 → ٢٦/١١ */
const dm = (day: string) => ar(`${Number(day.slice(8, 10))}/${Number(day.slice(5, 7))}`)

export function CheckInScreen({ secret, name, today: first, month }: { secret: string; name: string; today: TodayPunch[]; month: WorkerMonth | null }) {
  const [today, setToday] = useState<TodayPunch[]>(first)
  const [fix, setFix] = useState<Fix | null>(null)
  const [locError, setLocError] = useState(false)
  const [camera, setCamera] = useState<Direction | null>(null)
  const [facing, setFacing] = useState<Facing>("user")
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const video = useRef<HTMLVideoElement | null>(null)
  const stream = useRef<MediaStream | null>(null)

  useEffect(() => {
    if (!("geolocation" in navigator)) {
      setLocError(true)
      return
    }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setLocError(false)
        setFix({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) })
      },
      () => setLocError(true),
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 },
    )
    return () => navigator.geolocation.clearWatch(id)
  }, [])

  const stopCamera = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
    setCamera(null)
  }, [])
  useEffect(() => stopCamera, [stopCamera])

  const open = async (direction: Direction) => {
    setError(null)
    setDone(null)
    if (!fix) {
      setError(ERRORS.location)
      return
    }
    try {
      await startStream(facing)
      setCamera(direction)
    } catch {
      setError(ERRORS.camera)
    }
  }

  // phones open one camera at a time, so the old one is stopped before the other side is asked for
  const startStream = async (side: Facing) => {
    stream.current?.getTracks().forEach((t) => t.stop())
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: side }, width: { ideal: 720 } }, audio: false })
    stream.current = s
    requestAnimationFrame(() => {
      if (video.current) {
        video.current.srcObject = s
        void video.current.play().catch(() => undefined)
      }
    })
  }

  const flip = async () => {
    const next: Facing = facing === "user" ? "environment" : "user"
    setFacing(next)
    try {
      await startStream(next)
    } catch {
      stopCamera()
      setError(ERRORS.camera)
    }
  }

  const capture = async () => {
    const v = video.current
    const direction = camera
    if (!v || !direction || !fix || !v.videoWidth) return
    const scale = Math.min(1, 720 / v.videoWidth)
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(v.videoWidth * scale)
    canvas.height = Math.round(v.videoHeight * scale)
    canvas.getContext("2d")?.drawImage(v, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8))
    stopCamera()
    if (!blob) {
      setError(ERRORS.no_photo)
      return
    }
    setSending(true)
    try {
      const form = new FormData()
      form.set("direction", direction)
      form.set("lat", String(fix.lat))
      form.set("lng", String(fix.lng))
      form.set("accuracy", String(fix.accuracy))
      form.set("photo", new File([blob], "photo.jpg", { type: "image/jpeg" }))
      const res = await fetch(`/a/${secret}/punch`, { method: "POST", body: form })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.ok) {
        setError(ERRORS[json.error] ?? ERRORS.failed)
        return
      }
      setDone(`تم تسجيل «${LABEL[direction]}» الساعة ${json.time}`)
      if (!json.repeated) setToday((list) => [...list, { id: Date.now(), time: json.time, direction, source: "link" }])
    } catch {
      setError(ERRORS.network)
    } finally {
      setSending(false)
    }
  }

  return (
    <div dir="rtl" lang="ar" className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex items-center gap-3 border-b border-border px-4 py-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/image.png" alt="مصر موتورز" className="h-11 w-auto shrink-0" />
        <div>
          <p className="text-lg font-bold">مصر موتورز — الحضور</p>
          <p className="text-base text-muted-foreground">{name}</p>
        </div>
      </header>
      <main className="flex flex-1 flex-col gap-5 px-4 py-5">
        <p className={`flex items-center gap-2 text-base ${locError ? "text-destructive" : "text-muted-foreground"}`}>
          <MapPin className="size-5 shrink-0" aria-hidden="true" />
          {locError ? "الموقع غير مسموح — اسمح بالموقع من إعدادات المتصفح" : fix ? `تم تحديد الموقع (دقة ± ${fix.accuracy} م)` : "جاري تحديد الموقع…"}
        </p>
        <div className="grid grid-cols-1 gap-4">
          <button
            type="button"
            disabled={sending}
            onClick={() => open("in")}
            className="flex min-h-28 items-center justify-center gap-3 rounded-2xl bg-emerald-700 text-3xl font-extrabold text-white disabled:opacity-60"
          >
            <LogIn className="size-9" aria-hidden="true" /> وصلت
          </button>
          <button
            type="button"
            disabled={sending}
            onClick={() => open("out")}
            className="flex min-h-28 items-center justify-center gap-3 rounded-2xl bg-orange-700 text-3xl font-extrabold text-white disabled:opacity-60"
          >
            <LogOut className="size-9" aria-hidden="true" /> مشيت
          </button>
        </div>
        {sending && (
          <p className="flex items-center gap-2 text-xl font-bold">
            <Loader2 className="size-6 animate-spin" aria-hidden="true" /> جاري التسجيل…
          </p>
        )}
        {done && <p className="rounded-xl bg-emerald-50 p-4 text-xl font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{done}</p>}
        {error && <p className="rounded-xl bg-red-50 p-4 text-lg font-bold text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
        <section className="rounded-xl border border-border p-4">
          <h2 className="mb-2 text-lg font-bold">تسجيلات اليوم</h2>
          {today.length === 0 ? (
            <p className="text-base text-muted-foreground">لا يوجد تسجيل اليوم.</p>
          ) : (
            <ul className="space-y-1 text-lg">
              {today.map((p) => (
                <li key={p.id} className="flex justify-between gap-4">
                  <span>{p.direction === "out" ? "مشيت" : p.direction === "in" ? "وصلت" : "بصمة"}{p.source === "device" ? " (جهاز البصمة)" : ""}</span>
                  <span dir="ltr" className="font-bold tabular-nums">{p.time}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        {month && (
          <section className="rounded-xl border border-border p-4">
            <h2 className="text-lg font-bold">شهرك حتى الآن</h2>
            <p className="mb-3 text-sm text-muted-foreground">
              من {dm(month.from)} إلى {dm(month.to)} — الأيام المكتملة فقط
            </p>
            <dl className="grid grid-cols-2 gap-3 text-base">
              {[
                ["أيام التأخير أو الانصراف المبكر", month.late],
                ["الإنذارات المتبقية", month.warningsLeft],
                ["مرات التعويض المتبقية", month.makeUpsLeft],
                ["أيام الغياب", month.absent],
                ["بصمات ناقصة", month.missing],
              ].map(([k, v]) => (
                <div key={String(k)} className="rounded-lg bg-muted/50 p-2">
                  <dt className="text-sm text-muted-foreground">{k}</dt>
                  <dd className="text-2xl font-extrabold tabular-nums">{ar(v)}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        <p className="text-sm leading-relaxed text-muted-foreground">
          عند الضغط فقط يتم حفظ: الوقت، وموقعك في هذه اللحظة، وصورة من الكاميرا. لا يتم تتبّع موقعك طوال اليوم.
        </p>
      </main>
      {camera && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black">
          <video ref={video} playsInline muted autoPlay className="min-h-0 flex-1 object-cover" style={facing === "user" ? { transform: "scaleX(-1)" } : undefined} />
          <div className="flex items-center justify-between gap-3 p-4">
            <button type="button" onClick={stopCamera} className="flex min-h-14 items-center gap-2 rounded-xl bg-white/15 px-4 text-xl font-bold text-white">
              <X className="size-6" aria-hidden="true" /> إلغاء
            </button>
            <button type="button" onClick={flip} aria-label="قلب الكاميرا" className="flex min-h-14 items-center gap-2 rounded-xl bg-white/15 px-4 text-xl font-bold text-white">
              <SwitchCamera className="size-6" aria-hidden="true" /> قلب الكاميرا
            </button>
            <button type="button" onClick={capture} className="flex min-h-14 flex-1 items-center justify-center gap-2 rounded-xl bg-white text-xl font-extrabold text-black">
              <Camera className="size-6" aria-hidden="true" /> التقاط وتسجيل «{LABEL[camera]}»
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
