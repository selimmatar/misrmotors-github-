// Embedded as a data URL so the logo still prints when the page is saved as PDF for the print shop.
export async function loadLogo(origin: string) {
  try {
    const res = await fetch(`${origin}/images/image.png`)
    if (!res.ok) return ""
    return `data:image/png;base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`
  } catch {
    return ""
  }
}
