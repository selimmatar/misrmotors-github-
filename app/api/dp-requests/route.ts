import { NextResponse } from "next/server"
import { lineReadiness } from "@/lib/dp-readiness"
import { createAdminClient } from "@/lib/supabase/admin"
import { actorUserId } from "@/lib/auth/actor"
import { knownUserId } from "@/lib/po-history"
import { isMissingRelation } from "@/lib/po-bill"
import { parsePositiveId } from "@/lib/parse-id"
import { checkDpRequest, DP_ORDER_STATUSES, DP_REQUESTS } from "@/lib/dp-requests"
import { requestRoles } from "@/lib/eta/code-roles"

export const dynamic = "force-dynamic"

// Delivery permit requests (lib/dp-requests.ts). The /api/dp-requests rule lets the accountant (and CEO / admin) in;
// creating and cancelling are checked here for the CEO / admin. A request closes by itself when its permit is saved
// (POST /api/delivery-permits with dpRequestId); the accountant can also mark it done when the permit was made another
// way. It is never deleted.
// GET ?soId=N: that order's requests (newest first). GET (no soId): every open request, oldest first.
// POST { soId, items: [{ soItemId, quantity }], note?, wantedDate? }
// PATCH { requestId, action: "cancel" } (CEO) | { requestId, action: "done", permitId? } (accountant / CEO)
const isTop = (request: Request) => requestRoles(request).some((r) => r === "ceo" || r === "admin")
const CEO_ONLY = { error: "Only the CEO can ask for a delivery permit or cancel a request.", errorAr: "طلب إذن التسليم وإلغاؤه للمدير التنفيذي فقط.", code: "CEO_ONLY" }

const DB_UPDATE = { error: "The database update for delivery permit requests has not been applied yet.", errorAr: "لم يتم تطبيق تحديث قاعدة البيانات الخاص بطلبات أذون التسليم بعد.", code: "DB_UPDATE_NEEDED" }

async function withOrders(db: any, rows: any[]) {
  const soIds = [...new Set(rows.map((r) => Number(r.so_id)).filter(Boolean))]
  const userIds = [...new Set(rows.flatMap((r) => [r.requested_by, r.cancelled_by]).filter(Boolean).map(Number))]
  const orders = soIds.length ? (await db.from("sales_orders").select("so_id, so_number, customer_id, customers(customer_name)").in("so_id", soIds)).data || [] : []
  const users = userIds.length ? (await db.from("users").select("user_id, full_name, username").in("user_id", userIds)).data || [] : []
  const permitIds = [...new Set(rows.map((r) => Number(r.permit_id)).filter(Boolean))]
  const permits = permitIds.length ? (await db.from("delivery_permits").select("permit_id, permit_no").in("permit_id", permitIds)).data || [] : []
  // what each asked item is waiting for, so the accountant is not sent to make a permit that cannot be made yet
  // a hint only: if it cannot be read, the items show as before (the permit window still checks)
  const readiness = await lineReadiness(db, rows.flatMap((r) => (Array.isArray(r.items) ? r.items.map((i: any) => Number(i?.soItemId)) : []))).catch((e) => {
    console.error("Delivery permit requests: could not read what the items wait for:", e?.message || e)
    return new Map()
  })
  const userName = (id: unknown) => {
    const u = users.find((x: any) => Number(x.user_id) === Number(id))
    return u ? String(u.full_name || u.username || "") : null
  }
  return rows.map((r) => {
    const so = orders.find((o: any) => Number(o.so_id) === Number(r.so_id))
    return {
      requestId: Number(r.request_id),
      soId: Number(r.so_id),
      soNumber: so?.so_number || `#${r.so_id}`,
      customerName: so?.customers?.customer_name || "",
      items: (Array.isArray(r.items) ? r.items : []).map((i: any) => {
        const ready = readiness.get(Number(i?.soItemId))
        return { ...i, ready: ready ? ready.ready : true, waitingOnPos: ready && !ready.ready ? ready.pos : [] }
      }),
      note: r.note || null,
      wantedDate: r.wanted_date || null,
      status: String(r.status),
      requestedBy: userName(r.requested_by),
      createdAt: r.created_at,
      permitId: r.permit_id ? Number(r.permit_id) : null,
      permitNo: permits.find((p: any) => Number(p.permit_id) === Number(r.permit_id))?.permit_no || null,
      doneAt: r.done_at || null,
      cancelledAt: r.cancelled_at || null,
    }
  })
}

export async function GET(request: Request) {
  try {
    const db = createAdminClient()
    const soParam = new URL(request.url).searchParams.get("soId")
    const soId = soParam === null ? null : parsePositiveId(soParam)
    if (soParam !== null && soId === null) return NextResponse.json({ error: "soId is not valid" }, { status: 400 })
    let q = db.from(DP_REQUESTS).select("*")
    q = soId !== null ? q.eq("so_id", soId) : q.eq("status", "open")
    const { data, error } = await q
    if (error) {
      if (isMissingRelation(error)) return NextResponse.json({ dbReady: false, requests: [] })
      throw error
    }
    const rows = [...(data || [])].sort((a: any, b: any) =>
      soId !== null ? String(b.created_at).localeCompare(String(a.created_at)) : String(a.created_at).localeCompare(String(b.created_at)),
    )
    return NextResponse.json({ dbReady: true, requests: await withOrders(db, rows) })
  } catch (error: any) {
    console.error("Delivery permit requests GET failed:", error?.message || error)
    return NextResponse.json({ error: "Could not read the delivery permit requests." }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    if (!isTop(request)) return NextResponse.json(CEO_ONLY, { status: 403 })
    const body = await request.json().catch(() => null)
    const soId = parsePositiveId(body?.soId == null ? null : String(body.soId))
    if (soId === null) return NextResponse.json({ error: "soId is required" }, { status: 400 })
    const db = createAdminClient()
    const { data: so, error: soError } = await db.from("sales_orders").select("so_id, status").eq("so_id", soId).maybeSingle()
    if (soError) throw soError
    if (!so) return NextResponse.json({ error: "Sales order not found", errorAr: "أمر البيع غير موجود." }, { status: 404 })
    if (!DP_ORDER_STATUSES.includes(String(so.status)))
      return NextResponse.json(
        { error: "A delivery permit can be made only after the accountant approves the order.", errorAr: "لا يمكن عمل إذن تسليم إلا بعد اعتماد المحاسب لأمر البيع.", code: "NOT_APPROVED" },
        { status: 409 },
      )
    const { data: lines, error: linesError } = await db.from("sales_order_items").select("so_item_id, quantity, outsourced_name, products(product_name)").eq("so_id", soId)
    if (linesError) throw linesError
    const checked = checkDpRequest(
      body,
      (lines || []).map((l: any) => ({ so_item_id: Number(l.so_item_id), quantity: Number(l.quantity) || 0, name: l.products?.product_name || l.outsourced_name || "" })),
    )
    if (!checked.ok) return NextResponse.json({ error: checked.error, errorAr: checked.errorAr, code: "BAD_REQUEST" }, { status: 400 })
    const requestedBy = await knownUserId(db, actorUserId(request))
    const { data: row, error } = await db
      .from(DP_REQUESTS)
      .insert({ so_id: soId, items: checked.items, note: checked.note, wanted_date: checked.wantedDate, status: "open", requested_by: requestedBy })
      .select("*")
      .single()
    if (error) {
      if (isMissingRelation(error)) return NextResponse.json(DB_UPDATE, { status: 409 })
      throw error
    }
    const [shown] = await withOrders(db, [row])
    return NextResponse.json({ request: shown })
  } catch (error: any) {
    console.error("Delivery permit request POST failed:", error?.message || error)
    return NextResponse.json({ error: "Could not save the request." }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    const requestId = parsePositiveId(body?.requestId == null ? null : String(body.requestId))
    const action = body?.action
    if (requestId === null || (action !== "cancel" && action !== "done"))
      return NextResponse.json({ error: "requestId and action (cancel or done) are required" }, { status: 400 })
    if (action === "cancel" && !isTop(request)) return NextResponse.json(CEO_ONLY, { status: 403 })
    const db = createAdminClient()
    const now = new Date().toISOString()
    let patch: Record<string, unknown>
    if (action === "cancel") {
      patch = { status: "cancelled", cancelled_by: await knownUserId(db, actorUserId(request)), cancelled_at: now }
    } else {
      // done without the card: optionally the permit that covered it, which must be one of this order's permits
      const permitId = body?.permitId == null || body.permitId === "" ? null : parsePositiveId(String(body.permitId))
      if (body?.permitId != null && body.permitId !== "" && permitId === null) return NextResponse.json({ error: "permitId is not valid" }, { status: 400 })
      if (permitId !== null) {
        const cur = await db.from(DP_REQUESTS).select("so_id").eq("request_id", requestId).maybeSingle()
        if (cur.error && !isMissingRelation(cur.error)) throw cur.error
        const permit = await db.from("delivery_permits").select("permit_id, sales_order_id").eq("permit_id", permitId).maybeSingle()
        if (permit.error) throw permit.error
        if (!permit.data || !cur.data || Number(permit.data.sales_order_id) !== Number(cur.data.so_id))
          return NextResponse.json({ error: "That permit is not for this request's sales order.", errorAr: "هذا الإذن ليس لأمر البيع الخاص بالطلب." }, { status: 400 })
      }
      patch = { status: "done", done_at: now, ...(permitId !== null ? { permit_id: permitId } : {}) }
    }
    const { data, error } = await db.from(DP_REQUESTS).update(patch).eq("request_id", requestId).eq("status", "open").select("request_id")
    if (error) {
      if (isMissingRelation(error)) return NextResponse.json(DB_UPDATE, { status: 409 })
      throw error
    }
    if (!data || data.length === 0)
      return NextResponse.json({ error: "This request is no longer open.", errorAr: "هذا الطلب لم يعد مفتوحًا.", code: "NOT_OPEN" }, { status: 409 })
    return NextResponse.json({ ok: true })
  } catch (error: any) {
    console.error("Delivery permit request PATCH failed:", error?.message || error)
    return NextResponse.json({ error: "Could not change the request." }, { status: 500 })
  }
}
