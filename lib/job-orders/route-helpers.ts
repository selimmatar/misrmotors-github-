// Small helpers shared by the job-orders routes: who is acting, id parsing and the error answer.
import { NextResponse } from "next/server"
import { actorName, actorUserId } from "../auth/actor"
import { parsePositiveId } from "../parse-id"
import type { Actor, Fail } from "./actions"

export function jobActor(request: Request): Actor {
  const id = actorUserId(request)
  return { id: id === null ? null : String(id), name: actorName(request) || "" }
}

export const failResponse = (f: Fail) => NextResponse.json({ error: f.error, errorAr: f.errorAr }, { status: f.status })

export const badRequest = (error: string, errorAr: string) => NextResponse.json({ error, errorAr }, { status: 400 })
export const notFound = (error: string, errorAr: string) => NextResponse.json({ error, errorAr }, { status: 404 })
export const serverError = () => NextResponse.json({ error: "Could not load. Try again.", errorAr: "تعذر التحميل. حاول مرة أخرى." }, { status: 500 })

/** The id from the route address: a number, or the 400 answer to send back. */
export async function idParam(params: Promise<{ id: string }>): Promise<{ id: number } | { response: NextResponse }> {
  const id = parsePositiveId((await params).id)
  if (id === null) return { response: badRequest("Invalid id.", "رقم غير صحيح.") }
  return { id }
}

export async function readBody(request: Request): Promise<Record<string, any>> {
  const body = await request.json().catch(() => null)
  return body && typeof body === "object" ? (body as Record<string, any>) : {}
}
